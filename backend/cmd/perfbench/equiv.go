package main

import (
	"bufio"
	"context"
	"crypto/md5"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgxpool"
)

// fixtureID matches pg_temp.uid in scripts/perf/equiv.sql.
func fixtureID(kind string, n int) string {
	sum := md5.Sum(fmt.Appendf(nil, "equiv:%s:%d", kind, n))
	return fmt.Sprintf("%x-%x-%x-%x-%x", sum[:4], sum[4:6], sum[6:8], sum[8:10], sum[10:])
}

type entry struct {
	Request string              `json:"request"`
	Status  int                 `json:"status"`
	Header  map[string][]string `json:"header"`
	Body    string              `json:"body"`
}

type recorder struct {
	ctx     context.Context
	db      *pgxpool.Pool
	handler http.Handler
	started time.Time
	known   map[string]bool // IDs in the fixtures, always compared exactly.
	mu      sync.Mutex
	fresh   map[string]string // IDs made during the run, by order of appearance.
	viewers map[string]string
	entries []entry
	phase   string
	queue   []func() entry // Reads waiting for flush.
}

var (
	anyUUID = regexp.MustCompile(`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`)
	anyTime = regexp.MustCompile(`\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)`)
	token   = regexp.MustCompile(`("shareToken":")([A-Za-z0-9_-]{20,})"`)
	cmtID   = regexp.MustCompile(`cmt_[A-Za-z0-9_-]{12}`)
)

// normalize replaces only values created during this run: new IDs, share tokens,
// and times within minutes of now (or of a 30-day window opened now).
func (r *recorder) normalize(body []byte) string {
	if !utf8.Valid(body) || len(body) > 1<<20 {
		return fmt.Sprintf("%d bytes, sha256 %x", len(body), sha256.Sum256(body))
	}
	text := anyUUID.ReplaceAllStringFunc(string(body), func(id string) string {
		if r.known[id] {
			return id
		}
		r.mu.Lock()
		defer r.mu.Unlock()
		if r.fresh[id] == "" {
			r.fresh[id] = fmt.Sprintf("<new id %d>", len(r.fresh)+1)
		}
		return r.fresh[id]
	})
	text = anyTime.ReplaceAllStringFunc(text, func(raw string) string {
		at, err := time.Parse(time.RFC3339Nano, raw)
		for label, offset := range map[string]time.Duration{"<now>": 0, "<now+30d>": 720 * time.Hour} {
			if age := time.Since(at.Add(-offset)); err == nil && age > -10*time.Minute && age < time.Since(r.started)+10*time.Minute {
				return label
			}
		}
		return raw
	})
	return cmtID.ReplaceAllString(token.ReplaceAllString(text, `$1<new token>"`), "<new comment>")
}

func (r *recorder) serve(viewer, method, path, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Origin", frontendOrigin)
	if authorization := r.viewers[viewer]; authorization != "" {
		request.Header.Set("Authorization", authorization)
	} else if viewer != "nobody" {
		log.Fatalf("unknown viewer %q", viewer)
	}
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	response := httptest.NewRecorder()
	r.handler.ServeHTTP(response, request)
	return response
}

func (r *recorder) do(viewer, method, path, body string) {
	name := fmt.Sprintf("[%s] %s: %s %s %s", r.phase, viewer, method, path, body)
	run := func() entry {
		response := r.serve(viewer, method, path, body)
		return entry{name, response.Code, response.Header(), r.normalize(response.Body.Bytes())}
	}
	if r.phase == "reads" {
		r.queue = append(r.queue, run)
		return
	}
	r.entries = append(r.entries, run())
}

// flush runs the queued reads from parallel clients, keeping their order in the
// recording, so state leaking between requests shows up as a difference too.
func (r *recorder) flush() {
	entries := make([]entry, len(r.queue))
	var next atomic.Int64
	var wait sync.WaitGroup
	for range 8 {
		wait.Go(func() {
			for i := next.Add(1) - 1; i < int64(len(entries)); i = next.Add(1) - 1 {
				entries[i] = r.queue[i]()
			}
		})
	}
	wait.Wait()
	r.entries, r.queue = append(r.entries, entries...), nil
}

func (r *recorder) get(viewer string, paths ...string) {
	for _, path := range paths {
		r.do(viewer, http.MethodGet, path, "")
	}
}

// state records side effects that no response shows. It names its tables and
// columns, so a candidate migration may add others.
func (r *recorder) state() {
	for _, query := range []string{
		"profiles", "profile_assets", "user_roles", "role_audit", "resume_reviews", "resume_review_revisions", "resume_review_archives",
		"resume_review_audio", "resume_review_quotes", "resume_review_chat_messages", "resume_review_chat_reads", "resume_review_chat_email_notifications", "point_claims", "point_claim_links", "point_claim_audit",
		"foundry_grants", "foundry_grant_audit", "attendance", "member_interviews", "companies", "events", "event_audit",
		`select md5(string_agg(concat_ws('|', auth_user_id, first_name, details_shared, resume_shared, points_leaderboard_shared, resume_asset_id, account_status), ',' order by auth_user_id)) from csc.profiles`,
		`select md5(string_agg(concat_ws('|', candidate_user_id, created_by, version, regexp_replace(annotations_json::text, 'cmt_[A-Za-z0-9_-]{12}', ''), share_permission, omitted_quote_ids), ',' order by candidate_user_id, created_at, created_by, version, annotations_json::text)) from csc.resume_reviews`,
		`select md5(string_agg(concat_ws('|', auth_user_id, url, status, status_reason, points_awarded, category_code), ',' order by auth_user_id, url)) from csc.point_claims`,
	} {
		if !strings.HasPrefix(query, "select") {
			query = "select count(*)::text from csc." + query
		}
		var value string
		if err := r.db.QueryRow(r.ctx, query).Scan(&value); err != nil {
			log.Fatal(err)
		}
		r.entries = append(r.entries, entry{Request: "[" + r.phase + "] state: " + query, Body: value})
	}
}

// probe re-reads what other members and staff can see of a few accounts. Run
// after each change, it catches stale or cached authorization.
func (r *recorder) probe() {
	paths := []string{"/auth/session", "/profile", "/members", "/members?hasResume=1", "/members?hasResume=1&reviewedByMe=1", "/members?q=google&hasResume=1",
		"/points/leaderboard?period=7d", "/points/leaderboard", "/points/me", "/points/foundry", "/resume-reviews/mine/unavailable", "/events/upcoming"}
	for _, n := range []int{1, 3, 5, 19, 22} {
		id := fixtureID("user", n)
		paths = append(paths, "/members/"+id, "/members/"+id+"/avatar", "/members/"+id+"/resume", "/members/"+id+"/resume-review",
			"/members/"+id+"/resume-review/pdf/"+fixtureID("resume", n), "/members/"+id+"/resume-review/pdf/"+fixtureID("oldresume", n), "/points/leaderboard/"+id+"/submissions")
	}
	for _, viewer := range []string{"staff", "member", "u5", "u22"} {
		r.get(viewer, paths...)
	}
	r.get("staff", "/staff/users", "/staff/users?role=staff", "/staff/attendance", "/staff/points/claims", "/staff/points/summary")
	r.get("nobody", "/resume-reviews/shared/token-22-1", "/resume-reviews/shared/token-22-2", "/resume-reviews/shared/token-3-1")
}

func (r *recorder) reads(ids map[string][]string) {
	users := []string{}
	for n := 1; n <= 60; n++ {
		users = append(users, fixtureID("user", n))
	}
	users = append(users, fixtureID("user", 9999), "not-a-uuid", strings.ToUpper(users[2]))
	escape := url.QueryEscape
	google, zurich, real := ids["google"][0], fixtureID("company", 1), fixtureID("company", 3)

	// Every account state, on every kind of route.
	core := []string{"/health", "/auth/session", "/profile", "/profile/interviews", "/profile/avatar", "/profile/resume", "/companies?q=goo", "/companies", "/companies?q=" + escape("é"),
		"/members", "/members?hasResume=1", "/members?hasResume=1&reviewedByMe=1", "/members?reviewedByMe=1", "/members/" + users[2], "/members/" + users[2] + "/avatar", "/members/" + users[4] + "/resume",
		"/members/" + users[2] + "/resume-review", "/members/" + users[4] + "/resume-review", "/members/" + users[3] + "/resume-review/chat", "/resume-reviews/mine/unavailable",
		"/points/categories", "/points/me", "/points/me?page=2", "/points/me?page=3", "/points/me?page=99", "/points/me?page=0", "/points/leaderboard", "/points/leaderboard?period=7d", "/points/leaderboard?period=30d", "/points/foundry",
		"/events/upcoming", "/attendance/" + fixtureID("event", 1), "/attendance/" + fixtureID("event", 7), "/attendance/" + fixtureID("event", 12),
		"/staff/access", "/staff/roles", "/staff/users", "/staff/attendance", "/staff/points/claims", "/staff/points/summary", "/staff/events", "/staff/events/semester", "/staff/events/" + fixtureID("event", 1) + "/attendance"}
	for _, viewer := range slices.Sorted(maps.Keys(r.viewers)) {
		r.get(viewer, core...)
		for _, path := range []string{"/members", "/points/leaderboard", "/staff/users", "/auth/session"} {
			r.do(viewer, http.MethodOptions, path, "")
		}
	}

	// Every directory filter and sort combination, with pages past the end.
	for _, viewer := range []string{"staff", "member", "u5"} {
		for _, q := range []string{"", "ana", "ÁNA", "李", "li", "google", "computer sci", "100%_", `%_\`, "résumé", "nobody matches"} {
			for _, company := range []string{"", "&company=goo", "&company=" + escape("équipe"), "&company=" + escape("100%_"), "&companyId=" + google, "&companyId=" + zurich, "&companyId=" + real,
				"&companyId=" + google + "&company=stealth", "&interviewCompanyId=" + google, "&interviewCompanyId=" + zurich + "&companyId=" + zurich} {
				for _, flags := range []string{"", "&alumni=1", "&hasResume=1", "&hasResume=1&sort=recent", "&hasResume=1&reviewedByMe=1", "&hasResume=1&alumni=1&sort=recent", "&hasResume=1&reviewedByMe=1&sort=recent", "&reviewedByMe=1", "&sort=recent"} {
					r.get(viewer, "/members?q="+escape(q)+company+flags)
					if company == "" {
						for _, page := range []string{"2", "3", "6", "9999"} {
							r.get(viewer, "/members?q="+escape(q)+flags+"&page="+page)
						}
					}
				}
			}
		}
	}
	for _, viewer := range []string{"staff", "member", "u5"} {
		for _, filter := range []string{"", "&students=1", "&alumni=1", "&students=1&alumni=1", "&graduationYear=2025", "&graduationYear=2027&students=1", "&hasResume=1", "&hasResume=1&students=1", "&hasResume=1&reviewedByMe=1", "&q=li"} {
			for _, sort := range []string{"", "&sort=name", "&sort=class_asc", "&sort=class_desc", "&sort=recent", "&sort=unknown"} {
				for _, page := range []string{"1", "2", "4", "9999"} {
					r.get(viewer, "/members?page="+page+filter+sort)
				}
			}
		}
	}
	r.get("member", "/members?students=0", "/members?graduationYear=27", "/members?graduationYear=x", "/members?page=0", "/members?page=x", "/members?alumni=2", "/members?hasResume=0", "/members?companyId=x", "/members?companyId="+fixtureID("company", 99), "/members?q=%00", "/members?q=%ff", "/members?q="+strings.Repeat("a", 101))

	// Each member, seen by staff, a member, an author of reviews, and themselves.
	for i, id := range users {
		for _, viewer := range []string{"staff", "member", "u5", "u17"} {
			r.get(viewer, "/members/"+id, "/members/"+id+"/avatar", "/members/"+id+"/resume", "/members/"+id+"/resume-review", "/points/leaderboard/"+id+"/submissions", "/points/leaderboard/"+id+"/submissions?page=2", "/members/"+id+"/resume-review/chat")
			if i < 60 {
				r.get(viewer, "/members/"+id+"/resume-review/pdf/"+fixtureID("resume", i+1), "/members/"+id+"/resume-review/pdf/"+fixtureID("oldresume", i+1), "/members/"+id+"/resume-review/pdf/"+fixtureID("resume", i+2))
			}
		}
	}
	for _, pair := range ids["reviews"] {
		candidate, review, _ := strings.Cut(pair, " ")
		r.get("staff", "/members/"+candidate+"/resume-review?reviewId="+review)
		r.get("member", "/members/"+candidate+"/resume-review?reviewId="+review)
	}
	for _, pair := range ids["archives"] {
		candidate, archive, _ := strings.Cut(pair, " ")
		r.get("staff", "/members/"+candidate+"/resume-review/archives/"+archive)
		r.get("member", "/members/"+candidate+"/resume-review/archives/"+archive, "/members/"+candidate+"/resume-review/archives/"+archive+"/pdf")
	}
	r.get("staff", "/members/"+users[2]+"/resume-review?reviewId="+fixtureID("review1", 30), "/members/"+users[2]+"/resume-review?reviewId=x")
	for _, share := range append(ids["tokens"], "missing") {
		r.get("nobody", "/resume-reviews/shared/"+share, "/resume-reviews/shared/"+share+"/pdf")
	}
	for _, pair := range ids["audio"] {
		audio, share, _ := strings.Cut(pair, " ")
		r.get("nobody", "/resume-reviews/audio/"+audio, "/resume-reviews/audio/"+audio+"?token="+share)
		r.get("member", "/resume-reviews/audio/"+audio)
		r.get("staff", "/resume-reviews/audio/"+audio)
	}

	// Staff lists.
	for _, q := range []string{"", "ana", "ÁNA", "li", "李", "%", "_", `\`, "equiv1", "EQUIV2@pitt", "ana li", "zzz"} {
		for _, role := range []string{"", "staff", "alumni", "foundry", "member", "nope", "Bad"} {
			for _, page := range []string{"", "2", "5", "99"} {
				r.get("staff", "/staff/users?q="+escape(q)+"&role="+role+"&page="+page)
			}
		}
		for _, order := range []string{"", "asc", "desc", "bad"} {
			for _, rest := range []string{"", "&page=2", "&page=40", "&year=2025", "&year=2025&page=2", "&year=2024", "&year=1999", "&year=1998", "&year=2099", "&minEvents=1", "&minEvents=5&year=2025", "&minEvents=-1", "&format=csv", "&format=csv&year=2025&minEvents=2"} {
				r.get("staff", "/staff/attendance?q="+escape(q)+"&sort="+order+rest)
			}
		}
	}
	for _, page := range []string{"1", "2", "3", "20", "44", "9999", "10001", "x"} {
		r.get("staff", "/staff/points/claims?page="+page)
		for _, filter := range []string{"", "upcoming", "past", "cancelled", "drafts", "all", "templates", "templates&q=100%25_", "templates&q=R%C3%89SUM%C3%89&status=active", "templates&status=draft", "bad"} {
			r.get("staff", "/staff/events?filter="+filter+"&page="+page)
		}
	}
	for _, semester := range []string{"", "2026-07-01", "2026-01-01", "2025-07-01", "2025-01-01", "2020-01-01", "2026-02-01", "x"} {
		for _, filter := range []string{"", "all", "drafts", "cancelled", "past", "upcoming", "bad"} {
			r.get("staff", "/staff/events/semester?semester="+semester+"&filter="+filter)
		}
	}
	for n := 1; n <= 71; n++ {
		path := "/staff/events/" + fixtureID("event", n)
		r.get("staff", path, path+"/attendance", path+"/attendance?page=2", path+"/attendance?page=50", path+"/attendance.csv", path+"/history", path+"/expenses")
		r.get("member", "/attendance/"+fixtureID("event", n))
	}
	r.get("staff", "/staff/events/"+fixtureID("event", 1)+"/history?before=30", "/staff/events/"+fixtureID("draft", 1)+"/attendance", "/staff/events/"+fixtureID("draft", 2))
}

// writes covers the mutating routes a store change could affect, successes and
// refusals alike, followed by the resulting state.
func (r *recorder) writes(ids map[string][]string) {
	me, other := fixtureID("user", 3), fixtureID("user", 22)
	send := func(viewer, method, path, body string) { r.do(viewer, method, path, body) }
	claim := `{"category":"leetcode","url":"https://leetcode.com/problems/two-sum/submissions/123/","affirmed":true,"summary":"Résumé <x>"}`
	send("member", "POST", "/points/claims", claim)
	send("member", "POST", "/points/claims", claim)
	send("incomplete", "POST", "/points/claims", claim)
	send("member", "POST", "/points/claims", `{"category":"legacy","url":"https://example.com/x","affirmed":true}`)
	for _, id := range ids["claims"] {
		send("member", "DELETE", "/points/claims/"+id, "")
		send("staff", "POST", "/staff/points/claims/"+id+"/revoke", `{"reason":"Wrong link"}`)
		send("staff", "POST", "/staff/points/claims/"+id+"/restore", `{"reason":"Checked"}`)
	}
	send("staff", "PUT", "/staff/points/claims/"+ids["claims"][0], `{"category":"paper","url":"https://example.com/corrected","reason":"Fix"}`)
	send("member", "POST", "/staff/points/claims/"+ids["claims"][0]+"/revoke", `{"reason":"No"}`)
	r.probe()

	review := "/members/" + other + "/resume-review"
	feedback := func(asset, extra string) string {
		return `{"resumeAssetId":"` + fixtureID(asset, 22) + `","annotationsJson":{"comments":[{"id":"n1","body":"New 李","resolved":false}]}` + extra + `}`
	}
	send("u17", "PUT", review, feedback("oldresume", ""))
	send("u17", "PUT", review, `{"resumeAssetId":"`+fixtureID("resume", 22)+`","annotationsJson":{"comments":[]}}`)
	draft := fixtureID("draftreview", 1)
	r.known[draft] = true
	send("u17", "PUT", review, feedback("resume", `,"draftId":"`+draft+`"`))
	send("u17", "PUT", review, feedback("resume", `,"draftId":"`+draft+`"`))
	send("u17", "PUT", review+"?reviewId="+draft, feedback("resume", `,"expectedVersion":1`))
	send("u17", "PUT", review+"?reviewId="+draft, feedback("resume", `,"expectedVersion":2`))
	send("member", "PUT", review+"?reviewId="+draft, feedback("resume", ""))
	send("u22", "POST", review+"/respond?reviewId="+draft, `{"commentId":"n1","resolved":true}`)
	send("u22", "POST", review+"/share?reviewId="+draft, `{"sharePermission":"comment"}`)
	send("member", "POST", review+"/new", `{"title":"Mine"}`)
	send("member", "POST", review+"/fork/"+draft, "")
	send("nobody", "POST", "/resume-reviews/shared/"+ids["commentable"][0]+"/comments", `{"comment":{"body":"Guest note"}}`)
	send("member", "POST", review+"/chat", `{"body":"Hello"}`)
	send("member", "POST", review+"/chat/read", "")
	r.get("nobody", "/resume-reviews/shared/"+ids["commentable"][0])
	r.get("staff", review, review+"?reviewId="+draft, review+"/chat")
	r.probe()
	send("member", "DELETE", review+"?reviewId="+draft, "")
	send("u17", "DELETE", review+"?reviewId="+draft, "")

	send("member", "PUT", "/profile", `{"firstName":"New","lastName":"Name","graduationYear":2020,"majors":["Física"],"currentCompany":"Google"}`)
	send("member", "PUT", "/profile/alumni", "")
	send("incomplete", "PUT", "/profile", `{"firstName":"Now","lastName":"Complete","graduationYear":2027,"majors":["CS"]}`)
	send("member", "PUT", "/profile/resume-sharing", `{"shared":false}`)
	r.probe()
	send("member", "PUT", "/profile/resume-sharing", `{"shared":true}`)
	send("member", "PUT", "/profile/sharing", `{"shared":false}`)
	r.probe()
	send("member", "PUT", "/profile/sharing", `{"shared":true}`)
	send("staff", "PUT", "/staff/users/"+me+"/roles/staff", "")
	send("member", "DELETE", "/staff/users/"+me+"/roles/staff", "")
	r.get("member", "/staff/users", "/members/"+fixtureID("user", 4)+"/resume-review")
	send("staff", "DELETE", "/staff/users/"+me+"/roles/staff", "")
	r.get("member", "/staff/users", "/members/"+fixtureID("user", 4)+"/resume-review")
	grant := `{"requestId":"` + fixtureID("grantrequest", 1) + `"}`
	send("staff", "POST", "/staff/users/"+me+"/foundry-grant", grant)
	send("staff", "POST", "/staff/users/"+me+"/foundry-grant", grant)
	send("member", "POST", "/attendance/"+fixtureID("event", 1), "")
	for _, n := range []int{7, 11, 11, 12, 13} {
		send("u22", "POST", "/attendance/"+fixtureID("event", n), "")
		send("no_points", "POST", "/attendance/"+fixtureID("event", n), "")
	}
	r.probe()
	r.state()
}

// revocations changes accounts behind the API's back, as Supabase Auth or an
// administrator would. The very next request must see each change.
func (r *recorder) revocations() {
	user := func(n int) string { return "'" + fixtureID("user", n) + "'" }
	for _, change := range []string{
		`update csc.profiles set details_shared = false where auth_user_id = ` + user(5),
		`update csc.profiles set details_shared = true, resume_shared = true where auth_user_id = ` + user(5),
		`update csc.profiles set first_name = 'Renamed' where auth_user_id = ` + user(19),
		`update csc.companies set name = 'Google (renamed)' where name = 'Google'`,
		`update csc.point_claims set status = 'withdrawn' where auth_user_id = ` + user(22),
		`update csc.resume_reviews set annotations_json = '{"comments":[{"id":"a","body":" "}]}' where candidate_user_id = ` + user(22),
		`insert into csc.resume_review_audio (review_id, comment_id, media_type, bytes) select id, 'late', 'audio/ogg', 'x' from csc.resume_reviews where candidate_user_id = ` + user(22),
		`delete from csc.resume_review_audio a using csc.resume_reviews r where r.id = a.review_id and r.candidate_user_id = ` + user(22),
		`update csc.resume_reviews set annotations_json = '{"strokes":[{"id":"s"}]}' where candidate_user_id = ` + user(22),
		`update csc.profiles set account_status = 'suspended' where auth_user_id = ` + user(19),
		`update auth.users set banned_until = now() + interval '1 day' where id = ` + user(5),
		`update auth.users set banned_until = null, email_confirmed_at = null where id = ` + user(5),
		`update auth.users set email_confirmed_at = now(), is_anonymous = true where id = ` + user(5),
		`update auth.users set is_anonymous = false, deleted_at = now() where id = ` + user(5),
		`delete from auth.sessions where user_id = ` + user(3),
		`delete from csc.user_roles where role = 'staff' and auth_user_id = ` + user(1),
		`update csc.profiles set account_status = 'suspended' where auth_user_id = ` + user(1),
	} {
		if _, err := r.db.Exec(r.ctx, change); err != nil {
			log.Fatalf("%s: %v", change, err)
		}
		r.phase = "after " + anyUUID.ReplaceAllString(change, "ID")
		r.probe()
	}
}

func recordEquivalence(ctx context.Context, db *pgxpool.Pool, handler http.Handler, signer signer, path string) {
	r := &recorder{ctx: ctx, db: db, handler: handler, started: time.Now(), known: map[string]bool{}, fresh: map[string]string{}}
	hour := time.Hour
	user := func(n int) string {
		return signer.bearer(fixtureID("user", n), fixtureID("session", n), fmt.Sprintf("equiv%d@pitt.edu", n), hour)
	}
	r.viewers = map[string]string{
		"nobody": "", "staff": user(1), "staff_incomplete": user(2), "member": user(3), "unshared": user(4), "u5": user(5), "incomplete": user(6), "no_profile": user(7),
		"suspended_staff": user(8), "banned_staff": user(9), "ban_expired": user(10), "deleted": user(11), "unconfirmed": user(12), "anonymous": user(13),
		"session_expired": user(14), "session_dated": user(15), "session_revoked": user(16), "u17": user(17), "future_alum": user(18), "granted": user(19),
		"grant_expired": user(20), "grant_revoked": user(21), "u22": user(22), "forty_points": user(23), "no_resume": user(24), "no_points": user(25), "withdrawn_only": user(26),
		"token_expired":     signer.bearer(fixtureID("user", 3), fixtureID("session", 3), "equiv3@pitt.edu", -time.Minute),
		"session_of_other":  signer.bearer(fixtureID("user", 3), fixtureID("session", 1), "equiv3@pitt.edu", hour),
		"token_forged":      newSigner().bearer(fixtureID("user", 1), fixtureID("session", 1), "equiv1@pitt.edu", hour),
		"token_wrong_email": signer.bearer(fixtureID("user", 3), fixtureID("session", 3), "equiv3@example.com", hour),
		"token_malformed":   "Bearer x",
	}
	ids := map[string][]string{}
	for name, query := range map[string]string{
		"google":   `select id::text from csc.companies where name = 'Google'`,
		"reviews":  `select candidate_user_id || ' ' || id from csc.resume_reviews order by created_at, id`,
		"archives": `select candidate_user_id || ' ' || id from csc.resume_review_archives order by id`,
		"tokens":   `select share_token from csc.resume_reviews where share_token is not null order by 1`,
		"commentable": `select r.share_token from csc.resume_reviews r join csc.profiles p on p.resume_asset_id = r.resume_asset_id join auth.users u on u.id = p.auth_user_id
			where r.share_permission = 'comment' and p.details_shared and p.resume_shared and p.account_status = 'active' and u.deleted_at is null and not u.is_anonymous
			and coalesce(u.banned_until, now()) <= now() and jsonb_typeof(r.annotations_json) = 'object' and jsonb_typeof(r.annotations_json->'comments') = 'array' order by r.created_at limit 1`,
		"audio":  `select a.id || ' ' || coalesce(r.share_token, 'none') from csc.resume_review_audio a join csc.resume_reviews r on r.id = a.review_id order by a.id`,
		"claims": `select distinct on (status) id::text from csc.point_claims where auth_user_id = '` + fixtureID("user", 3) + `' order by status, id`,
	} {
		rows := must(db.Query(ctx, query))
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				log.Fatal(err)
			}
			ids[name] = append(ids[name], id)
		}
		if rows.Err() != nil || len(ids[name]) == 0 {
			log.Fatalf("no %s fixtures: %v", name, rows.Err())
		}
	}
	// Collect every ID in the fixtures so one row can never pass for another.
	var columns string
	if err := db.QueryRow(ctx, `select string_agg(format('select %I::text from %I.%I', a.attname, n.nspname, c.relname), ' union ')
		from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
		where a.atttypid = 'uuid'::regtype and a.attnum > 0 and c.relkind = 'r' and (n.nspname = 'csc' or (n.nspname = 'auth' and c.relname = 'users'))`).Scan(&columns); err != nil {
		log.Fatal(err)
	}
	rows := must(db.Query(ctx, columns))
	for rows.Next() {
		var id *string
		if err := rows.Scan(&id); err != nil {
			log.Fatal(err)
		}
		if id != nil {
			r.known[*id] = true
		}
	}

	r.phase = "reads"
	r.reads(ids)
	r.flush()
	r.phase = "writes"
	r.writes(ids)
	r.revocations()

	file := must(os.Create(path))
	buffer := bufio.NewWriter(file)
	encoder := json.NewEncoder(buffer)
	statuses := map[int]int{}
	for _, e := range r.entries {
		statuses[e.Status]++
		if err := encoder.Encode(e); err != nil {
			log.Fatal(err)
		}
	}
	if err := buffer.Flush(); err != nil {
		log.Fatal(err)
	}
	_ = file.Close()
	fmt.Printf("%d checks in %.1fs, by status %v\n", len(r.entries), time.Since(r.started).Seconds(), statuses)
}

func readRecording(path string) []entry {
	file := must(os.Open(path))
	defer file.Close()
	decoder := json.NewDecoder(file)
	var entries []entry
	for decoder.More() {
		var e entry
		if err := decoder.Decode(&e); err != nil {
			log.Fatal(err)
		}
		entries = append(entries, e)
	}
	return entries
}

// differences names what changed, ignoring nothing: a body that is the same JSON
// in other bytes is still reported, as "bytes only".
func differences(a, b entry) []string {
	var kinds []string
	if a.Status != b.Status {
		kinds = append(kinds, fmt.Sprintf("status %d -> %d", a.Status, b.Status))
	}
	if a.Body != b.Body {
		var x, y any
		if json.Unmarshal([]byte(a.Body), &x) == nil && json.Unmarshal([]byte(b.Body), &y) == nil && reflect.DeepEqual(x, y) {
			kinds = append(kinds, "body bytes only")
		} else {
			kinds = append(kinds, "body")
		}
	}
	names := maps.Clone(a.Header)
	if names == nil {
		names = map[string][]string{}
	}
	maps.Copy(names, b.Header)
	for _, name := range slices.Sorted(maps.Keys(names)) {
		if !slices.Equal(a.Header[name], b.Header[name]) {
			kinds = append(kinds, "header "+name)
		}
	}
	return kinds
}

func excerpt(a, b string) string {
	at := 0
	for at < len(a) && at < len(b) && a[at] == b[at] {
		at++
	}
	cut := func(s string) string { return strings.ToValidUTF8(s[max(0, at-60):min(len(s), at+100)], "?") }
	return fmt.Sprintf("    base      ...%s\n    candidate ...%s", cut(a), cut(b))
}

func diffRecordings(paths []string) int {
	if len(paths) != 3 {
		log.Fatal("-diff takes base,base-again,candidate")
	}
	base, again, candidate := readRecording(paths[0]), readRecording(paths[1]), readRecording(paths[2])
	if len(base) == 0 || len(base) != len(again) || len(base) != len(candidate) {
		fmt.Printf("FAIL: %d, %d, and %d checks; the recordings are not comparable\n", len(base), len(again), len(candidate))
		return 1
	}
	counts := map[string]int{}
	failed, unstable, shown := 0, 0, 0
	for i := range base {
		if base[i].Request != candidate[i].Request || base[i].Request != again[i].Request {
			fmt.Printf("FAIL: check %d is %q in base but %q in candidate\n", i, base[i].Request, candidate[i].Request)
			return 1
		}
		kinds := differences(base[i], again[i])
		label := "UNSTABLE in base"
		right := again[i]
		if len(kinds) > 0 {
			unstable++
		} else if kinds = differences(base[i], candidate[i]); len(kinds) > 0 {
			failed++
			label, right = "DIFF", candidate[i]
		} else {
			continue
		}
		for _, kind := range kinds {
			counts[label+": "+kind]++
		}
		if shown++; shown <= 25 {
			fmt.Printf("%s %s\n    %s\n%s\n", label, base[i].Request, strings.Join(kinds, "; "), excerpt(base[i].Body, right.Body))
		}
	}
	for _, kind := range slices.Sorted(maps.Keys(counts)) {
		fmt.Printf("%6d %s\n", counts[kind], kind)
	}
	if failed+unstable > 0 {
		fmt.Printf("FAIL: %d of %d checks differ, %d more are unstable in base\n", failed, len(base), unstable)
		return 1
	}
	fmt.Printf("PASS: %d checks identical (status, headers, body)\n", len(base))
	return 0
}
