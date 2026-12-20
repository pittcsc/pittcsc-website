package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pittcsc/pittcsc-website/backend/internal/points"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

const fixtureClaimID = "123e4567-e89b-12d3-a456-426614174000"

type pointsStub struct {
	userID, actorID, claimID, action, reason string
	input                                    points.Input
	createErr                                error
	writes                                   int
}

func (s *pointsStub) Categories(context.Context) ([]points.Category, error) {
	return []points.Category{}, nil
}
func (s *pointsStub) Create(_ context.Context, userID string, input points.Input) (points.Claim, error) {
	s.userID, s.input = userID, input
	s.writes++
	return points.Claim{ID: fixtureClaimID}, s.createErr
}
func (s *pointsStub) Mine(_ context.Context, userID string, _ int) (points.Mine, error) {
	s.userID = userID
	return points.Mine{Claims: []points.Claim{}}, nil
}
func (s *pointsStub) SharedHistory(_ context.Context, memberID string, page int) (points.SharedHistory, error) {
	s.userID = memberID
	return points.SharedHistory{}, points.ErrHistoryUnavailable
}

func (s *pointsStub) Leaderboard(_ context.Context, userID, period string) (points.Leaderboard, error) {
	s.userID = userID
	if period != "all" && period != "7d" {
		return points.Leaderboard{}, points.ErrInvalid
	}
	return points.Leaderboard{Period: period, Entries: []points.Standing{}}, nil
}
func (s *pointsStub) Foundry(_ context.Context, userID string) (points.FoundryStatus, error) {
	s.userID = userID
	return points.NewFoundryStatus("Ada Lovelace", 20, nil, nil), nil
}
func (s *pointsStub) Withdraw(_ context.Context, userID, claimID string) (points.Claim, error) {
	s.userID, s.claimID = userID, claimID
	return points.Claim{ID: claimID, Status: "withdrawn"}, nil
}
func (s *pointsStub) StaffList(context.Context, int) (points.StaffPage, error) {
	return points.StaffPage{Claims: []points.Claim{}}, nil
}
func (s *pointsStub) StaffSummary(context.Context) (points.Summary, error) {
	return points.Summary{
		Activities: []points.ActivityTotal{{
			Code: "paper", Label: "Research paper read", Points: 10, Awarded: 1,
		}},
		Members: []points.MemberTotal{{
			ID: fixtureClaimID, Name: "Ada Lovelace", Points: 10, Claims: 1,
		}},
	}, nil
}
func (s *pointsStub) Moderate(_ context.Context, actorID, claimID, action, reason string) (points.Claim, error) {
	s.actorID, s.claimID, s.action, s.reason = actorID, claimID, action, reason
	return points.Claim{ID: claimID}, nil
}
func (s *pointsStub) Correct(_ context.Context, actorID, claimID string, _ points.Correction) (points.Claim, error) {
	s.actorID, s.claimID = actorID, claimID
	return points.Claim{ID: claimID}, nil
}

func pointRequest(roles []string, store *pointsStub, method, path, body, token string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	NewHandler(nil, "http://localhost:8000", verifiedAuth(), &profilesStub{roles: roles}, nil, nil, store).ServeHTTP(w, r)
	return w
}

func TestPointClaimsRequireIdentityAndAcceptOnlyAllowedFields(t *testing.T) {
	s := &pointsStub{}
	const summary = "Caching helped most on repeated queries."
	const valid = `{"category":"paper","url":"https://example.org/paper","affirmed":true,"summary":"` + summary + `"}`
	if w := pointRequest(nil, s, "POST", "/points/claims", valid, ""); w.Code != 401 || s.writes != 0 {
		t.Fatal("anonymous claim accepted")
	}
	for _, body := range []string{
		`{"category":"paper","url":"https://example.org/paper","affirmed":true,"userID":"someone-else"}`,
		`{"category":"paper","url":"https://example.org/paper","affirmed":true,"points":1000}`,
		`null`, `{} {}`,
		strings.Replace(valid, summary, `text\u0000`, 1),
		strings.Replace(valid, summary, strings.Repeat("🌱", 10001), 1),
	} {
		if w := pointRequest(nil, s, "POST", "/points/claims", body, "valid"); w.Code != 400 || s.writes != 0 {
			t.Fatalf("invalid payload accepted: %d", w.Code)
		}
	}
	w := pointRequest(nil, s, "POST", "/points/claims", valid, "valid")
	if w.Code != 201 || s.userID != "verified-owner" || !s.input.Affirmed || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("claim failed: %d", w.Code)
	}
	large := strings.Replace(valid, summary, strings.Repeat("🌱", points.MaxSummaryLength), 1)
	if w := pointRequest(nil, s, "POST", "/points/claims", large, "valid"); w.Code != 201 {
		t.Fatalf("maximum length Unicode solution failed: %d", w.Code)
	}
	s.createErr = points.ErrDuplicate
	if w := pointRequest(nil, s, "POST", "/points/claims", valid, "valid"); w.Code != 409 {
		t.Fatal("duplicate did not conflict")
	}
	if w := pointRequest(nil, s, "DELETE", "/points/claims/"+fixtureClaimID, "", "valid"); w.Code != 200 || s.userID != "verified-owner" {
		t.Fatal("withdraw did not use verified owner")
	}
	if w := pointRequest(nil, s, "DELETE", "/points/claims/not-a-uuid", "", "valid"); w.Code != 400 {
		t.Fatal("invalid claim ID accepted")
	}
}

func TestPointClaimsAcceptOptionalSummary(t *testing.T) {
	for _, category := range []struct{ code, url string }{
		{"leetcode", "https://leetcode.com/problems/two-sum/submissions/12345/"},
		{"paper", "https://example.org/paper"},
		{"project", "https://github.com/pittcsc/site/pull/1"},
	} {
		for _, note := range []string{"", `,"summary":""`, `,"summary":" \t\u0085\u00a0"`} {
			s := &pointsStub{}
			body := `{"category":"` + category.code + `","url":"` + category.url + `","affirmed":true` + note + `}`
			w := pointRequest(nil, s, "POST", "/points/claims", body, "valid")
			if w.Code != 201 || s.writes != 1 || s.userID != "verified-owner" {
				t.Fatalf("optional summary rejected for %s: %d", category.code, w.Code)
			}
		}
	}
}

func TestSharedSubmissionHistoryAuthorization(t *testing.T) {
	s := &pointsStub{}
	path := "/points/leaderboard/" + fixtureClaimID + "/submissions"
	if w := pointRequest(nil, s, "GET", path, "", ""); w.Code != 401 || s.userID != "" {
		t.Fatal("anonymous request reached shared history store")
	}
	if w := pointRequest(nil, s, "GET", path+"?page=0", "", "valid"); w.Code != 400 || s.userID != "" {
		t.Fatal("invalid page reached shared history store")
	}
	if w := pointRequest(nil, s, "GET", path+"?page=2", "", "valid"); w.Code != 404 || s.userID != fixtureClaimID {
		t.Fatal("history did not use the selected member or enforce the store's visibility decision")
	}
}

func TestLeaderboardAndModerationAuthorization(t *testing.T) {
	s := &pointsStub{}
	if w := pointRequest(nil, s, "GET", "/points/leaderboard?period=7d", "", "valid"); w.Code != 200 || s.userID != "verified-owner" {
		t.Fatal("member leaderboard failed")
	}
	for _, period := range []string{"year", "30d"} {
		if w := pointRequest(nil, s, "GET", "/points/leaderboard?period="+period, "", "valid"); w.Code != 400 {
			t.Fatalf("invalid period %q accepted", period)
		}
	}
	path := "/staff/points/claims/" + fixtureClaimID + "/revoke"
	if w := pointRequest(nil, s, "POST", path, `{"reason":"Duplicate"}`, "valid"); w.Code != 403 || s.actorID != "" {
		t.Fatal("member reached moderation")
	}
	if w := pointRequest([]string{"staff"}, s, "POST", path, `{"reason":"Duplicate"}`, ""); w.Code != 401 || s.actorID != "" {
		t.Fatal("anonymous moderation accepted")
	}
	if w := pointRequest([]string{"staff"}, s, "POST", path, `{"reason":""}`, "valid"); w.Code != 400 || s.actorID != "" {
		t.Fatal("empty moderation reason accepted")
	}
	if w := pointRequest([]string{"staff"}, s, "POST", path, `{"reason":"Duplicate"}`, "valid"); w.Code != 200 || s.actorID != "verified-owner" || s.action != "revoke" {
		t.Fatal("staff moderation failed")
	}
	if w := pointRequest([]string{"staff"}, s, "GET", "/staff/points/claims", "", "valid"); w.Code != 200 {
		t.Fatal("staff list failed")
	}
	if w := pointRequest(nil, s, "GET", "/staff/points/summary", "", "valid"); w.Code != 403 {
		t.Fatal("member reached point summary")
	}
	if w := pointRequest([]string{"staff"}, s, "GET", "/staff/points/summary", "", ""); w.Code != 401 {
		t.Fatal("anonymous point summary accepted")
	}
	if w := pointRequest([]string{"staff"}, s, "GET", "/staff/points/summary", "", "valid"); w.Code != 200 || !strings.Contains(w.Body.String(), `"name":"Ada Lovelace"`) || !strings.Contains(w.Body.String(), `"points":10`) || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("staff summary failed: %d %s", w.Code, w.Body.String())
	}
	r := httptest.NewRequest("OPTIONS", "/points/claims", nil)
	r.Header.Set("Origin", "http://localhost:8000")
	w := httptest.NewRecorder()
	NewHandler(nil, "http://localhost:8000", verifiedAuth(), &profilesStub{}, nil, nil, s).ServeHTTP(w, r)
	if w.Code != http.StatusNoContent || !strings.Contains(w.Header().Get("Access-Control-Allow-Methods"), "POST") {
		t.Fatal("points preflight failed")
	}
}

func TestFoundryStatusUsesVerifiedOwner(t *testing.T) {
	s := &pointsStub{}
	if w := pointRequest(nil, s, "GET", "/points/foundry", "", ""); w.Code != 401 || s.userID != "" {
		t.Fatal("anonymous Foundry status returned")
	}
	if w := pointRequest(nil, s, "GET", "/points/foundry?userID=someone-else", "", "invalid"); w.Code != 401 || s.userID != "" {
		t.Fatal("unverified Foundry status returned")
	}
	w := pointRequest(nil, s, "GET", "/points/foundry?userID=someone-else", "", "valid")
	if w.Code != 200 || s.userID != "verified-owner" || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Foundry status failed: %d", w.Code)
	}
	for _, profiles := range []*profilesStub{{err: profile.ErrSuspended}, {incomplete: true}} {
		denied := &pointsStub{}
		r := httptest.NewRequest("GET", "/points/foundry", nil)
		r.Header.Set("Authorization", "Bearer valid")
		recorder := httptest.NewRecorder()
		NewHandler(nil, "http://localhost:8000", verifiedAuth(), profiles, nil, nil, denied).ServeHTTP(recorder, r)
		if recorder.Code != 403 || denied.userID != "" {
			t.Fatalf("inactive or incomplete account reached Foundry status: %d", recorder.Code)
		}
	}
	body := w.Body.String()
	if !strings.Contains(body, `"points":20`) || !strings.Contains(body, `"threshold":50`) || !strings.Contains(body, `"active":false`) || !strings.Contains(body, `"windowDays":30`) {
		t.Fatalf("unexpected Foundry status: %s", body)
	}
}

func TestCreatePointClaimLeetCodeValidationMessages(t *testing.T) {
	const validLink = "https://leetcode.com/problems/two-sum/submissions/12345/"
	const invalidLinkMessage = "Use an HTTPS link to your LeetCode submission. " +
		"Open the Submissions tab, select your submission, and copy the URL. " +
		"It should look like https://leetcode.com/problems/<problem>/submissions/<id>/, with a numeric ID."
	for _, tc := range []struct {
		name, link, message string
		affirmed            bool
	}{
		{
			name:     "problem description",
			link:     "https://leetcode.com/problems/two-sum/description/",
			message:  invalidLinkMessage,
			affirmed: true,
		},
		{
			name:     "published solution",
			link:     "https://leetcode.com/problems/two-sum/solutions/12345/",
			message:  invalidLinkMessage,
			affirmed: true,
		},
		{
			name:    "missing confirmation",
			link:    validLink,
			message: "Check the box to confirm you completed this activity.",
		},
		{name: "individual submission", link: validLink, affirmed: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &pointsStub{}
			body, err := json.Marshal(points.Input{
				Category: "leetcode",
				URL:      tc.link,
				Summary:  strings.Repeat("a", 100),
				Affirmed: tc.affirmed,
			})
			if err != nil {
				t.Fatal(err)
			}
			w := pointRequest(nil, store, http.MethodPost, "/points/claims", string(body), "valid")
			if tc.message == "" {
				if w.Code != http.StatusCreated || store.writes != 1 {
					t.Fatalf("valid claim not created: status %d, writes %d", w.Code, store.writes)
				}
				return
			}
			var response struct {
				Error string `json:"error"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			if w.Code != http.StatusBadRequest || response.Error != tc.message || store.writes != 0 {
				t.Fatalf("status %d, error %q, writes %d", w.Code, response.Error, store.writes)
			}
		})
	}
}
