package points

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Store struct{ DB *pgxpool.Pool }

func scanClaim(row pgx.Row) (Claim, error) {
	var c Claim
	err := row.Scan(&c.ID, &c.Category, &c.URL, &c.Points, &c.Status, &c.AwardedAt, &c.ChangedAt, &c.StatusReason, &c.Summary)
	return c, err
}

const claimColumns = `id, category_code, url, points_awarded, status, awarded_at, changed_at, status_reason, summary`

func (s Store) Categories(ctx context.Context) ([]Category, error) {
	rows, err := s.DB.Query(ctx, `select code, label, points from csc.point_categories where active order by code`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []Category{}
	for rows.Next() {
		var item Category
		if err := rows.Scan(&item.Code, &item.Label, &item.Points); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s Store) Create(ctx context.Context, userID string, input Input) (Claim, error) {
	if !input.Affirmed {
		return Claim{}, ErrInvalid
	}
	summary, err := NormalizeSummary(input.Summary)
	if err != nil {
		return Claim{}, err
	}
	normalized, err := NormalizeURL(input.Category, input.URL)
	if err != nil {
		return Claim{}, err
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Claim{}, err
	}
	defer tx.Rollback(ctx)
	claim, err := scanClaim(tx.QueryRow(ctx, `
		insert into csc.point_claims (auth_user_id, category_code, url, normalized_url, points_awarded, summary)
		select $1::uuid, code, $3, $3, points, nullif($4, '') from csc.point_categories
		where code = $2 and active
		returning `+claimColumns, userID, input.Category, normalized, summary))
	if errors.Is(err, pgx.ErrNoRows) {
		return Claim{}, ErrInvalid
	}
	if isUnique(err) {
		return Claim{}, ErrDuplicate
	}
	if err != nil {
		return Claim{}, err
	}
	_, err = tx.Exec(ctx, `insert into csc.point_claim_links (auth_user_id, normalized_url, claim_id)
		values ($1::uuid, $2, $3::uuid)`, userID, normalized, claim.ID)
	if isUnique(err) {
		return Claim{}, ErrDuplicate
	}
	if err != nil {
		return Claim{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Claim{}, err
	}
	return claim, nil
}

func (s Store) Mine(ctx context.Context, userID string, page int) (Mine, error) {
	result := Mine{Claims: []Claim{}}
	err := s.DB.QueryRow(ctx, `
		select coalesce(sum(points_awarded), 0)::integer,
		  coalesce(sum(points_awarded) filter (where awarded_at >= now() - interval '720 hours'), 0)::integer
		from csc.point_claims where auth_user_id = $1::uuid and status = 'awarded'
	`, userID).Scan(&result.AllTime, &result.Last30Days)
	if err != nil {
		return Mine{}, err
	}
	rows, err := s.DB.Query(ctx, `select `+claimColumns+` from csc.point_claims
		where auth_user_id = $1::uuid order by awarded_at desc, id desc limit $2 offset $3`,
		userID, PageSize+1, (page-1)*PageSize)
	if err != nil {
		return Mine{}, err
	}
	defer rows.Close()
	for rows.Next() {
		claim, err := scanClaim(rows)
		if err != nil {
			return Mine{}, err
		}
		if len(result.Claims) == PageSize {
			result.HasMore = true
			break
		}
		result.Claims = append(result.Claims, claim)
	}
	return result, rows.Err()
}

// Foundry totals the owner's awarded points over the rolling 30-day window.
// Restored claims keep their original award time.
//
// Walking claims newest first, the first one whose running total reaches the
// threshold is the oldest claim the status depends on; it lapses once that
// claim leaves the window.
func (s Store) Foundry(ctx context.Context, userID string) (FoundryStatus, error) {
	var name string
	var total int
	var activeUntil *time.Time
	var grantUntil *time.Time
	err := s.DB.QueryRow(ctx, `
		with recent as (
		  select awarded_at,
		    sum(points_awarded) over (order by awarded_at desc, id desc) as running
		  from csc.point_claims
		  where auth_user_id = $1::uuid and status = 'awarded'
		    and awarded_at >= now() - make_interval(hours => $3 * 24)
		)
		select coalesce(nullif(btrim(concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)), ''), 'CSC member'),
		  (select coalesce(max(running), 0)::integer from recent),
		  (select max(awarded_at) + make_interval(hours => $3 * 24) from recent where running >= $2),
		  (select expires_at from csc.foundry_grants g where g.auth_user_id = p.auth_user_id
		    and g.revoked_at is null and g.expires_at > now())
		from csc.profiles p
		where p.auth_user_id = $1::uuid
	`, userID, FoundryThreshold, FoundryWindowDays).Scan(&name, &total, &activeUntil, &grantUntil)
	if errors.Is(err, pgx.ErrNoRows) {
		return FoundryStatus{}, ErrNotFound
	}
	if err != nil {
		return FoundryStatus{}, err
	}
	return NewFoundryStatus(name, total, activeUntil, grantUntil), nil
}

func (s Store) Leaderboard(ctx context.Context, userID, period string) (Leaderboard, error) {
	if period != "all" && period != "7d" {
		return Leaderboard{}, ErrInvalid
	}
	result := Leaderboard{Period: period, Entries: []Standing{}}
	rows, err := s.DB.Query(ctx, `
		with totals as (
		  select p.auth_user_id,
		    coalesce(nullif(btrim(concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)), ''), 'CSC member') as name,
		    sum(c.points_awarded)::integer as points
		  from csc.point_claims c join csc.profiles p on p.auth_user_id = c.auth_user_id
		  join auth.users u on u.id = c.auth_user_id
		  where `+sharedPointsMemberSQL+`
		    and c.status = 'awarded'
		    and ($2 = 'all' or c.awarded_at >= now() - interval '168 hours')
		  group by p.auth_user_id, p.preferred_name, p.first_name, p.last_name
		), ranked as (
		  select auth_user_id, name, points, rank() over (order by points desc)::integer as rank,
		    row_number() over (order by points desc, name, auth_user_id)::integer as place
		  from totals
		)
		select auth_user_id::text, auth_user_id = $1::uuid, name, points, rank, place from ranked
		where place <= 10 or auth_user_id = $1::uuid order by place
	`, userID, period)
	if err != nil {
		return Leaderboard{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var item Standing
		var place int
		if err := rows.Scan(&item.ID, &item.IsYou, &item.Name, &item.Points, &item.Rank, &place); err != nil {
			return Leaderboard{}, err
		}
		if place <= 10 {
			result.Entries = append(result.Entries, item)
		} else if item.IsYou {
			copy := item
			result.Own = &copy
		}
	}
	return result, rows.Err()
}

const sharedPointsMemberSQL = `p.points_leaderboard_shared and p.account_status = 'active'
	and u.email_confirmed_at is not null and u.deleted_at is null and not u.is_anonymous
	and (u.banned_until is null or u.banned_until <= now())
	and p.first_name is not null and p.last_name is not null
	and p.graduation_year is not null and cardinality(p.majors) > 0`

func (s Store) SharedHistory(ctx context.Context, memberID string, page int) (SharedHistory, error) {
	// Check visibility in the same statement that reads the history, including empty pages.
	var result SharedHistory
	err := s.DB.QueryRow(ctx, `
		select coalesce(jsonb_agg(to_jsonb(submission) order by submission."awardedAt" desc, submission.id desc)
		  filter (where submission.id is not null), '[]'::jsonb)
		from csc.profiles p join auth.users u on u.id = p.auth_user_id
		left join lateral (
		  select c.id, v.label, c.url, c.summary, c.points_awarded as points, c.status, c.awarded_at as "awardedAt"
		  from csc.point_claims c join csc.point_categories v on v.code = c.category_code
		  where c.auth_user_id = p.auth_user_id
		  order by awarded_at desc, id desc limit $2 offset $3
		) submission on true
		where p.auth_user_id = $1::uuid and `+sharedPointsMemberSQL+`
		group by p.auth_user_id`, memberID, PageSize+1, (page-1)*PageSize).Scan(&result.Claims)
	if errors.Is(err, pgx.ErrNoRows) {
		return SharedHistory{}, ErrHistoryUnavailable
	}
	if err != nil {
		return SharedHistory{}, err
	}
	if len(result.Claims) > PageSize {
		result.Claims = result.Claims[:PageSize]
		result.HasMore = true
	}
	return result, nil
}

func (s Store) StaffList(ctx context.Context, page int) (StaffPage, error) {
	result := StaffPage{Claims: []Claim{}}
	rows, err := s.DB.Query(ctx, `select c.`+claimColumns+`, c.auth_user_id,
		coalesce(nullif(btrim(concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)), ''), 'CSC member')
		from csc.point_claims c join csc.profiles p on p.auth_user_id = c.auth_user_id
		order by c.awarded_at desc, c.id desc limit $1 offset $2`, PageSize+1, (page-1)*PageSize)
	if err != nil {
		return StaffPage{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var claim Claim
		if err := rows.Scan(&claim.ID, &claim.Category, &claim.URL, &claim.Points, &claim.Status,
			&claim.AwardedAt, &claim.ChangedAt, &claim.StatusReason, &claim.Summary, &claim.MemberID, &claim.MemberName); err != nil {
			return StaffPage{}, err
		}
		if len(result.Claims) == PageSize {
			result.HasMore = true
			break
		}
		result.Claims = append(result.Claims, claim)
	}
	return result, rows.Err()
}

const staffSummaryMembersSQL = `
	select p.auth_user_id::text,
		coalesce(nullif(btrim(concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)), ''), 'CSC member'),
		sum(c.points_awarded)::integer,
		count(*)::integer
	from csc.point_claims c
	join csc.profiles p on p.auth_user_id = c.auth_user_id
	where c.status = 'awarded'
	group by p.auth_user_id, p.preferred_name, p.first_name, p.last_name
	having sum(c.points_awarded) > 0
	order by sum(c.points_awarded) desc,
		lower(coalesce(nullif(btrim(concat_ws(' ', coalesce(p.preferred_name, p.first_name), p.last_name)), ''), 'CSC member')),
		p.auth_user_id`

// StaffSummary totals awarded points for the staff charts. Withdrawn and
// revoked claims contribute no points. Members with no awarded points are
// omitted.
func (s Store) StaffSummary(ctx context.Context) (Summary, error) {
	summary := Summary{Activities: []ActivityTotal{}, Members: []MemberTotal{}}
	activities, err := s.DB.Query(ctx, `
		select v.code, v.label,
			coalesce(sum(c.points_awarded) filter (where c.status = 'awarded'), 0)::integer,
			(count(c.id) filter (where c.status = 'awarded'))::integer,
			(count(c.id) filter (where c.status = 'revoked'))::integer,
			(count(c.id) filter (where c.status = 'withdrawn'))::integer
		from csc.point_categories v
		left join csc.point_claims c on c.category_code = v.code
		group by v.code, v.label, v.active
		having count(c.id) > 0 or v.active
		order by v.label, v.code`)
	if err != nil {
		return Summary{}, err
	}
	defer activities.Close()
	for activities.Next() {
		var item ActivityTotal
		if err := activities.Scan(&item.Code, &item.Label, &item.Points, &item.Awarded, &item.Revoked, &item.Withdrawn); err != nil {
			return Summary{}, err
		}
		summary.Activities = append(summary.Activities, item)
	}
	if err := activities.Err(); err != nil {
		return Summary{}, err
	}

	members, err := s.DB.Query(ctx, staffSummaryMembersSQL)
	if err != nil {
		return Summary{}, err
	}
	defer members.Close()
	for members.Next() {
		var item MemberTotal
		if err := members.Scan(&item.ID, &item.Name, &item.Points, &item.Claims); err != nil {
			return Summary{}, err
		}
		summary.Members = append(summary.Members, item)
	}
	if err := members.Err(); err != nil {
		return Summary{}, err
	}
	return summary, nil
}

func (s Store) Withdraw(ctx context.Context, userID, claimID string) (Claim, error) {
	return s.change(ctx, userID, claimID, userID, "withdraw", "")
}

func (s Store) Moderate(ctx context.Context, actorID, claimID, action, reason string) (Claim, error) {
	if action != "revoke" && action != "restore" {
		return Claim{}, ErrInvalid
	}
	reason, err := ValidReason(reason)
	if err != nil {
		return Claim{}, err
	}
	return s.change(ctx, actorID, claimID, "", action, reason)
}

func (s Store) change(ctx context.Context, actorID, claimID, ownerID, action, reason string) (Claim, error) {
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Claim{}, err
	}
	defer tx.Rollback(ctx)
	query := `select ` + claimColumns + ` from csc.point_claims where id = $1::uuid`
	args := []any{claimID}
	if ownerID != "" {
		query += ` and auth_user_id = $2::uuid`
		args = append(args, ownerID)
	}
	old, err := scanClaim(tx.QueryRow(ctx, query+` for update`, args...))
	if errors.Is(err, pgx.ErrNoRows) {
		return Claim{}, ErrNotFound
	}
	if err != nil {
		return Claim{}, err
	}
	status := map[string]string{"withdraw": "withdrawn", "revoke": "revoked", "restore": "awarded"}[action]
	if old.Status == status {
		return old, nil
	}
	if action == "withdraw" && old.Status != "awarded" {
		return Claim{}, ErrConflict
	}
	if action == "restore" && old.Status == "awarded" {
		return old, nil
	}
	var statusReason any
	if action == "revoke" {
		statusReason = reason
	}
	claim, err := scanClaim(tx.QueryRow(ctx, `update csc.point_claims
		set status = $2, status_reason = $3, status_actor = $4::uuid, changed_at = now()
		where id = $1::uuid returning `+claimColumns, claimID, status, statusReason, actorID))
	if err != nil {
		return Claim{}, err
	}
	if err := insertAudit(ctx, tx, claimID, actorID, action, reason, old, claim); err != nil {
		return Claim{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Claim{}, err
	}
	return claim, nil
}

func (s Store) Correct(ctx context.Context, actorID, claimID string, input Correction) (Claim, error) {
	reason, err := ValidReason(input.Reason)
	if err != nil {
		return Claim{}, err
	}
	normalized, err := NormalizeURL(input.Category, input.URL)
	if err != nil {
		return Claim{}, err
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return Claim{}, err
	}
	defer tx.Rollback(ctx)
	old, err := scanClaim(tx.QueryRow(ctx, `select `+claimColumns+` from csc.point_claims where id = $1::uuid for update`, claimID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Claim{}, ErrNotFound
	}
	if err != nil {
		return Claim{}, err
	}
	if old.Category == input.Category && old.URL == normalized {
		return old, nil
	}
	_, err = tx.Exec(ctx, `insert into csc.point_claim_links (auth_user_id, normalized_url, claim_id)
		select auth_user_id, $2, id from csc.point_claims where id = $1::uuid
		on conflict (auth_user_id, normalized_url) do nothing`, claimID, normalized)
	if err != nil {
		return Claim{}, err
	}
	var linkClaimID string
	err = tx.QueryRow(ctx, `select l.claim_id from csc.point_claim_links l
		join csc.point_claims c on c.auth_user_id = l.auth_user_id
		where c.id = $1::uuid and l.normalized_url = $2`, claimID, normalized).Scan(&linkClaimID)
	if err != nil {
		return Claim{}, err
	}
	if linkClaimID != claimID {
		return Claim{}, ErrDuplicate
	}
	claim, err := scanClaim(tx.QueryRow(ctx, `update csc.point_claims c
		set category_code = v.code, url = $2, normalized_url = $2,
		  points_awarded = case when c.category_code = v.code then c.points_awarded else v.points end,
		  changed_at = now(), status_actor = $4::uuid
		from csc.point_categories v
		where c.id = $1::uuid and v.code = $3 and v.active
		returning c.`+claimColumns, claimID, normalized, input.Category, actorID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Claim{}, ErrInvalid
	}
	if isUnique(err) {
		return Claim{}, ErrDuplicate
	}
	if err != nil {
		return Claim{}, err
	}
	if err := insertAudit(ctx, tx, claimID, actorID, "correct", reason, old, claim); err != nil {
		return Claim{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Claim{}, err
	}
	return claim, nil
}

func insertAudit(ctx context.Context, tx pgx.Tx, claimID, actorID, action, reason string, old, claim Claim) error {
	before, err := json.Marshal(old)
	if err != nil {
		return err
	}
	after, err := json.Marshal(claim)
	if err != nil {
		return err
	}
	var why any
	if reason != "" {
		why = reason
	}
	_, err = tx.Exec(ctx, `insert into csc.point_claim_audit
		(claim_id, actor_user_id, action, reason, old_claim, new_claim)
		values ($1::uuid, $2::uuid, $3, $4, $5::jsonb, $6::jsonb)`, claimID, actorID, action, why, before, after)
	return err
}

func isUnique(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}
