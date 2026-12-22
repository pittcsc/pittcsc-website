package events

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type CheckInStatus struct {
	ID           string     `json:"id"`
	Title        string     `json:"title"`
	Status       string     `json:"status"`
	CheckedInAt  *time.Time `json:"checkedInAt"`
	FoundryEvent bool       `json:"foundryEvent"`
	Eligible     bool       `json:"eligible"`
}

type Attendee struct {
	ID             string    `json:"id"`
	Name           string    `json:"name"`
	Email          string    `json:"email"`
	CheckedInAt    time.Time `json:"checkedInAt"`
	Guest          bool      `json:"guest"`
	GraduationYear *int      `json:"graduationYear,omitempty"`
}

type AttendancePage struct {
	Attendees []Attendee `json:"attendees"`
	Count     int        `json:"count"`
	Page      int        `json:"page"`
	HasMore   bool       `json:"hasMore"`
}

type AttendanceExportRow struct {
	Name  string
	Email string
}

// CheckInStatus reads only the requested event and the current user's own row.
func (s Store) CheckInStatus(ctx context.Context, userID, eventID string) (CheckInStatus, error) {
	if !uuidPattern.MatchString(eventID) {
		return CheckInStatus{}, ErrNotFound
	}
	var result CheckInStatus
	err := s.DB.QueryRow(ctx, `select e.id::text, e.title, e.status, a.checked_in_at, e.foundry_event
		from csc.events e left join csc.attendance a
		on a.event_id = e.id and a.auth_user_id = $2::uuid
		where e.id = $1::uuid and e.status <> 'draft'`, eventID, userID).
		Scan(&result.ID, &result.Title, &result.Status, &result.CheckedInAt, &result.FoundryEvent)
	if errors.Is(err, pgx.ErrNoRows) {
		return CheckInStatus{}, ErrNotFound
	}
	if err != nil {
		return CheckInStatus{}, err
	}
	result.Eligible = true
	if result.FoundryEvent && result.CheckedInAt == nil {
		result.Eligible, err = foundryAccess(ctx, s.DB, userID)
	}
	return result, err
}

// CheckIn locks the event and profile until commit. Cancellation and suspension
// cannot slip between the status checks and insert, even across API instances.
func (s Store) CheckIn(ctx context.Context, userID, eventID string) (CheckInStatus, error) {
	if !uuidPattern.MatchString(eventID) {
		return CheckInStatus{}, ErrNotFound
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return CheckInStatus{}, err
	}
	defer tx.Rollback(ctx)
	var result CheckInStatus
	err = tx.QueryRow(ctx, `select id::text, title, status, foundry_event from csc.events
		where id = $1::uuid and status <> 'draft' for share`, eventID).
		Scan(&result.ID, &result.Title, &result.Status, &result.FoundryEvent)
	if errors.Is(err, pgx.ErrNoRows) {
		return CheckInStatus{}, ErrNotFound
	}
	if err != nil {
		return CheckInStatus{}, err
	}
	if result.Status != "active" {
		return CheckInStatus{}, ErrCancelled
	}
	var profileID string
	err = tx.QueryRow(ctx, `select id::text from csc.profiles
		where auth_user_id = $1::uuid and account_status = 'active' for share`, userID).Scan(&profileID)
	if errors.Is(err, pgx.ErrNoRows) {
		return CheckInStatus{}, profile.ErrSuspended
	}
	if err != nil {
		return CheckInStatus{}, err
	}
	// A successful earlier submission remains idempotent if points or a grant
	// subsequently expire. It does not need a second eligibility decision.
	err = tx.QueryRow(ctx, `select checked_in_at from csc.attendance
		where event_id = $1::uuid and auth_user_id = $2::uuid`, eventID, userID).Scan(&result.CheckedInAt)
	if err == nil {
		result.Eligible = true
		if err := tx.Commit(ctx); err != nil {
			return CheckInStatus{}, err
		}
		return result, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return CheckInStatus{}, err
	}
	result.Eligible = true
	if result.FoundryEvent {
		result.Eligible, err = foundryAccess(ctx, tx, userID)
		if err != nil {
			return CheckInStatus{}, err
		}
		if !result.Eligible {
			return CheckInStatus{}, ErrIneligible
		}
	}
	_, err = tx.Exec(ctx, `insert into csc.attendance (event_id, auth_user_id)
		values ($1::uuid, $2::uuid) on conflict do nothing`, eventID, userID)
	if err != nil {
		return CheckInStatus{}, err
	}
	err = tx.QueryRow(ctx, `select checked_in_at from csc.attendance
		where event_id = $1::uuid and auth_user_id = $2::uuid`, eventID, userID).Scan(&result.CheckedInAt)
	if err != nil {
		return CheckInStatus{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return CheckInStatus{}, err
	}
	return result, nil
}

func (s Store) Attendance(ctx context.Context, eventID string, page int) (AttendancePage, error) {
	if !uuidPattern.MatchString(eventID) {
		return AttendancePage{}, ErrNotFound
	}
	if page < 1 || page > 10000 {
		return AttendancePage{}, ErrInvalid
	}
	result := AttendancePage{Attendees: []Attendee{}, Page: page}
	// Read the total and page from the same snapshot, including when the
	// requested page has no attendees.
	rows, err := s.DB.Query(ctx, `with roster as materialized (
			select id, name, email, checked_in_at, guest, graduation_year
			from csc.event_attendees where event_id = $1::uuid
		)
		select (select count(*) from roster), coalesce(a.id::text, ''),
			coalesce(a.name, ''), coalesce(a.email, ''), a.checked_in_at,
			coalesce(a.guest, false), a.graduation_year
		from csc.events e left join lateral (
			select * from roster order by checked_in_at desc, id limit $2 offset $3
		) a on true
		where e.id = $1::uuid and e.status <> 'draft'
		order by a.checked_in_at desc, a.id`, eventID, PageSize+1, (page-1)*PageSize)
	if err != nil {
		return AttendancePage{}, err
	}
	defer rows.Close()
	found := false
	for rows.Next() {
		found = true
		var attendee Attendee
		var checkedInAt *time.Time
		if err := rows.Scan(&result.Count, &attendee.ID, &attendee.Name, &attendee.Email, &checkedInAt,
			&attendee.Guest, &attendee.GraduationYear); err != nil {
			return AttendancePage{}, err
		}
		if checkedInAt != nil {
			attendee.CheckedInAt = *checkedInAt
			result.Attendees = append(result.Attendees, attendee)
		}
	}
	if err := rows.Err(); err != nil {
		return AttendancePage{}, err
	}
	if !found {
		return AttendancePage{}, ErrNotFound
	}
	if len(result.Attendees) > PageSize {
		result.Attendees = result.Attendees[:PageSize]
		result.HasMore = true
	}
	return result, nil
}

// AttendanceExport returns the full roster for a staff-only CSV download.
func (s Store) AttendanceExport(ctx context.Context, eventID string) ([]AttendanceExportRow, error) {
	if !uuidPattern.MatchString(eventID) {
		return nil, ErrNotFound
	}
	var exists bool
	if err := s.DB.QueryRow(ctx, `select exists(select 1 from csc.events where id = $1::uuid and status <> 'draft')`, eventID).Scan(&exists); err != nil {
		return nil, err
	}
	if !exists {
		return nil, ErrNotFound
	}
	rows, err := s.DB.Query(ctx, `select name, email from csc.event_attendees
		where event_id = $1::uuid order by checked_in_at desc, id`, eventID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []AttendanceExportRow{}
	for rows.Next() {
		var attendee AttendanceExportRow
		if err := rows.Scan(&attendee.Name, &attendee.Email); err != nil {
			return nil, err
		}
		result = append(result, attendee)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return result, nil
}
