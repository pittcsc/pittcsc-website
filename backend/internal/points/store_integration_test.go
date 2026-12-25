package points

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

// Set these only for a local synthetic Auth/profile fixture. The regular check
// suite runs the pure validation and HTTP authorization tests without Docker.
func TestStoreIntegration(t *testing.T) {
	dsn, userID := os.Getenv("POINTS_TEST_DATABASE_URL"), os.Getenv("POINTS_TEST_USER_ID")
	if dsn == "" || userID == "" {
		t.Skip("local synthetic points fixture not configured")
	}
	u, err := url.Parse(dsn)
	if err != nil || (u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost" && u.Hostname() != "::1") {
		t.Fatal("nonlocal database refused")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	var email string
	err = pool.QueryRow(ctx, `select u.email from auth.users u join csc.profiles p on p.auth_user_id = u.id
		where u.id = $1::uuid and p.account_status = 'active' and p.points_leaderboard_shared`, userID).Scan(&email)
	if err != nil {
		t.Fatalf("fixture lookup failed: %v", err)
	}
	if !strings.HasPrefix(email, "csc-") || !strings.Contains(email, "test-") || !strings.HasSuffix(email, "@pitt.edu") {
		t.Fatal("synthetic active profile opted in to the leaderboard required")
	}
	s := Store{DB: pool}
	base, err := s.Mine(ctx, userID, 1)
	if err != nil {
		t.Fatal(err)
	}
	baseFoundry, err := s.Foundry(ctx, userID)
	if err != nil {
		t.Fatal(err)
	}
	categories, err := s.Categories(ctx)
	if err != nil || len(categories) < 3 {
		t.Fatal("point categories missing")
	}
	firstURL := fmt.Sprintf("https://example.org/csc-points-test/%d", time.Now().UnixNano())
	input := Input{Category: "paper", URL: firstURL + "?utm_source=first", Affirmed: true, Summary: strings.Repeat("é", 100)}
	claims := make(chan Claim, 2)
	errorsCh := make(chan error, 2)
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); claim, err := s.Create(ctx, userID, input); claims <- claim; errorsCh <- err }()
	}
	wg.Wait()
	close(claims)
	close(errorsCh)
	var created Claim
	for claim := range claims {
		if claim.ID != "" {
			created = claim
		}
	}
	if created.ID == "" {
		t.Fatal("concurrent claim was not created")
	}
	t.Cleanup(func() {
		cleanupCtx, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		if _, err := pool.Exec(cleanupCtx, `delete from csc.point_claims where id = $1::uuid`, created.ID); err != nil {
			t.Errorf("clean synthetic point claim: %v", err)
		}
	})
	var successes, duplicates int
	for err := range errorsCh {
		if err == nil {
			successes++
		} else if errors.Is(err, ErrDuplicate) {
			duplicates++
		} else {
			t.Fatal(err)
		}
	}
	if successes != 1 || duplicates != 1 {
		t.Fatalf("concurrent claims: %d success, %d duplicate", successes, duplicates)
	}
	if _, err := s.Create(ctx, userID, Input{Category: "paper", URL: firstURL + "#other", Affirmed: true, Summary: strings.Repeat("é", 100)}); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("variant duplicate: %v", err)
	}
	mine, err := s.Mine(ctx, userID, 1)
	if err != nil || mine.AllTime != base.AllTime+10 || mine.Last30Days != base.Last30Days+10 {
		t.Fatalf("award not counted: %+v, %v", mine, err)
	}
	foundry, err := s.Foundry(ctx, userID)
	if err != nil || foundry.Points != baseFoundry.Points+10 || foundry.Points != mine.Last30Days || foundry.Name == "" {
		t.Fatalf("award not counted toward Foundry window: %+v, %v", foundry, err)
	}
	if baseFoundry.Points == 0 {
		testFoundryWindow(ctx, t, pool, s, userID, firstURL)
	} else {
		t.Log("fixture already has recent points; skipping Foundry window dates")
	}
	board, err := s.Leaderboard(ctx, userID, "7d")
	if err != nil {
		t.Fatal(err)
	}
	found := board.Own != nil
	for _, entry := range board.Entries {
		found = found || entry.IsYou
	}
	if !found {
		t.Fatal("active member omitted from leaderboard")
	}
	summary, err := s.StaffSummary(ctx)
	if err != nil || !slices.ContainsFunc(summary.Members, func(m MemberTotal) bool { return m.ID == userID && m.Points == mine.AllTime }) {
		t.Fatalf("staff summary omits the member's total: %v", err)
	}
	if !slices.ContainsFunc(summary.Activities, func(a ActivityTotal) bool { return a.Code == "paper" && a.Awarded > 0 }) {
		t.Fatal("staff summary omits the claimed activity")
	}
	history, err := s.SharedHistory(ctx, userID, 1)
	if err != nil || len(history.Claims) == 0 || history.Claims[0].ID != created.ID ||
		history.Claims[0].Summary == nil || *history.Claims[0].Summary != input.Summary {
		t.Fatalf("shared history did not include the new claim: %v", err)
	}
	empty, err := s.SharedHistory(ctx, userID, 100000)
	if err != nil || len(empty.Claims) != 0 || empty.HasMore {
		t.Fatalf("shared history did not return an empty page: %v", err)
	}
	if _, err := s.SharedHistory(ctx, "00000000-0000-0000-0000-000000000000", 1); !errors.Is(err, ErrHistoryUnavailable) {
		t.Fatalf("unknown history target returned %v", err)
	}
	testLeaderboardOptOut(ctx, t, pool, s, userID, mine.AllTime)
	withdrawn, err := s.Withdraw(ctx, userID, created.ID)
	if err != nil || withdrawn.Status != "withdrawn" {
		t.Fatalf("withdraw failed: %v", err)
	}
	if again, err := s.Withdraw(ctx, userID, created.ID); err != nil || again.Status != "withdrawn" {
		t.Fatal("withdraw retry changed claim")
	}
	mine, err = s.Mine(ctx, userID, 1)
	if err != nil || mine.AllTime != base.AllTime {
		t.Fatal("withdraw did not deduct points")
	}
	if foundry, err := s.Foundry(ctx, userID); err != nil || foundry.Points != baseFoundry.Points {
		t.Fatal("withdraw did not deduct Foundry points")
	}
	revoked, err := s.Moderate(ctx, userID, created.ID, "revoke", "Invalid claim")
	if err != nil || revoked.Status != "revoked" || revoked.StatusReason == nil {
		t.Fatal("staff revocation failed")
	}
	restored, err := s.Moderate(ctx, userID, created.ID, "restore", "Reviewed")
	if err != nil || restored.Status != "awarded" || !restored.AwardedAt.Equal(created.AwardedAt) {
		t.Fatal("restore changed original award date")
	}
	// Simulate an earlier rate: fixing only the URL must keep the original
	// award amount even if the category's current value later changes.
	if _, err := pool.Exec(ctx, `update csc.point_claims set points_awarded = 17 where id = $1::uuid`, created.ID); err != nil {
		t.Fatal(err)
	}
	secondURL := firstURL + "-corrected"
	corrected, err := s.Correct(ctx, userID, created.ID, Correction{Category: "paper", URL: secondURL, Reason: "Fixed link"})
	if err != nil || corrected.URL != secondURL || corrected.Points != 17 {
		t.Fatalf("correction failed: %v", err)
	}
	if again, err := s.Correct(ctx, userID, created.ID, Correction{Category: "paper", URL: secondURL, Reason: "Fixed link"}); err != nil || !again.ChangedAt.Equal(corrected.ChangedAt) {
		t.Fatal("correction retry changed claim")
	}
	for _, link := range []string{firstURL, secondURL} {
		if _, err := s.Create(ctx, userID, Input{Category: "paper", URL: link, Affirmed: true, Summary: strings.Repeat("é", 100)}); !errors.Is(err, ErrDuplicate) {
			t.Fatalf("lifetime link reused: %v", err)
		}
	}
	var audits int
	if err := pool.QueryRow(ctx, `select count(*) from csc.point_claim_audit where claim_id = $1::uuid`, created.ID).Scan(&audits); err != nil || audits != 4 {
		t.Fatalf("audit count: %d, %v", audits, err)
	}
}

func testLeaderboardOptOut(ctx context.Context, t *testing.T, pool *pgxpool.Pool, s Store, userID string, total int) {
	t.Helper()
	profiles := profile.Store{DB: pool}
	member, err := profiles.PublicMember(ctx, userID, false)
	if err != nil || !member.PointsLeaderboardShared || member.AllTimePoints != total {
		t.Fatalf("opted-in profile did not show its score: %v", err)
	}
	t.Cleanup(func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := pool.Exec(cleanupCtx, `update csc.profiles set points_leaderboard_shared = true where auth_user_id = $1::uuid`, userID); err != nil {
			t.Errorf("restore fixture sharing: %v", err)
		}
	})
	if _, err := pool.Exec(ctx, `update csc.profiles set points_leaderboard_shared = false where auth_user_id = $1::uuid`, userID); err != nil {
		t.Fatal(err)
	}
	for _, period := range []string{"all", "7d"} {
		board, err := s.Leaderboard(ctx, userID, period)
		if err != nil || board.Own != nil {
			t.Fatalf("opted-out profile received a rank for %s: %v", period, err)
		}
		for _, entry := range board.Entries {
			if entry.ID == userID {
				t.Fatalf("opted-out profile appeared on the %s leaderboard", period)
			}
		}
	}
	if _, err := s.SharedHistory(ctx, userID, 1); !errors.Is(err, ErrHistoryUnavailable) {
		t.Fatalf("direct history link remained available after opt-out: %v", err)
	}
	member, err = profiles.PublicMember(ctx, userID, false)
	if err != nil || member.PointsLeaderboardShared || member.AllTimePoints != 0 || member.Rank7Days != nil {
		t.Fatalf("opted-out profile leaked points or rank: %v", err)
	}
	own, err := s.Mine(ctx, userID, 1)
	if err != nil || own.AllTime != total || len(own.Claims) == 0 {
		t.Fatalf("opt-out affected the owner's points or submissions: %v", err)
	}
}

// testFoundryWindow places claims at known ages. Newest first, the running
// total reaches the threshold at the 20-day-old claim, so the status lapses
// 10 days from now; the 40-day-old claim is outside the window entirely.
func testFoundryWindow(ctx context.Context, t *testing.T, pool *pgxpool.Pool, s Store, userID, baseURL string) {
	t.Helper()
	var ids []string
	remove := func(ctx context.Context) error {
		_, err := pool.Exec(ctx, `delete from csc.point_claims where id = any($1::uuid[])`, ids)
		return err
	}
	// Remove them before the caller's later score checks; the cleanup only
	// covers an early failure.
	t.Cleanup(func() {
		cleanupCtx, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		if err := remove(cleanupCtx); err != nil {
			t.Errorf("clean synthetic Foundry claims: %v", err)
		}
	})
	for i, claim := range []struct{ days, points int }{{5, 30}, {20, 20}, {25, 15}, {40, 100}} {
		var id string
		link := fmt.Sprintf("%s/foundry-%d", baseURL, i)
		err := pool.QueryRow(ctx, `insert into csc.point_claims
			(auth_user_id, category_code, url, normalized_url, points_awarded, awarded_at)
			values ($1::uuid, 'paper', $2, $2, $3, now() - make_interval(days => $4)) returning id`,
			userID, link, claim.points, claim.days).Scan(&id)
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	// The concurrent-claim test's 10-point award from today is also in the window.
	status, err := s.Foundry(ctx, userID)
	if err != nil || !status.Active || status.Points != 75 || status.ActiveUntil == nil {
		t.Fatalf("Foundry window status: %+v, %v", status, err)
	}
	if lapse := time.Until(*status.ActiveUntil); lapse < 9*24*time.Hour || lapse > 11*24*time.Hour {
		t.Fatalf("Foundry status lapses in %v, want about 10 days", lapse)
	}
	if err := remove(ctx); err != nil {
		t.Fatal(err)
	}
}
