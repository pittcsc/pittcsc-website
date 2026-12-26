package events

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type memoryCalendar struct {
	mu           sync.Mutex
	events       map[string]Event
	deleted      map[string]bool
	fail         bool
	loseResponse bool
	inserts      int
	entered      chan struct{}
	release      chan struct{}
}

func (m *memoryCalendar) Upsert(ctx context.Context, e Event) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.entered != nil {
		close(m.entered)
		m.entered = nil
		select {
		case <-m.release:
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}
	if m.fail {
		return "", ErrCalendar
	}
	if m.deleted[e.CalendarEventID] {
		return "", ErrGone
	}
	if _, ok := m.events[e.CalendarEventID]; !ok {
		m.inserts++
	}
	m.events[e.CalendarEventID] = e
	if m.loseResponse {
		m.loseResponse = false
		return "", ErrCalendar
	}
	return "https://calendar.google.com/calendar/event?eid=local-fixture", nil
}
func (m *memoryCalendar) Remove(_ context.Context, e Event) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail {
		return ErrCalendar
	}
	delete(m.events, e.CalendarEventID)
	m.deleted[e.CalendarEventID] = true
	return nil
}
func fixtureID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	raw := hex.EncodeToString(b[:])
	return raw[:8] + "-" + raw[8:12] + "-" + raw[12:16] + "-" + raw[16:20] + "-" + raw[20:]
}

type blockedCalendar struct{ entered, release chan struct{} }

func (c blockedCalendar) Upsert(ctx context.Context, _ Event) (string, error) {
	c.entered <- struct{}{}
	select {
	case <-c.release:
		return "https://calendar.google.com/calendar/event?eid=local-fixture", nil
	case <-ctx.Done():
		return "", ctx.Err()
	}
}
func (blockedCalendar) Remove(context.Context, Event) error { return nil }

func testSlowCalendarLeavesConnection(t *testing.T, ctx context.Context, dsn, actor string) {
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	config.MaxConns = 5 // Matches cmd/api.
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	calendar := blockedCalendar{make(chan struct{}, 8), make(chan struct{})}
	s := Store{DB: pool, Calendar: calendar, CalendarID: "local-slow-calendar-test"}
	ids := make([]string, cap(eventSlots))
	var wg sync.WaitGroup
	for i := range ids {
		ids[i] = fixtureID()
		wg.Go(func() {
			if e, err := s.Save(ctx, actor, ids[i], validInput()); err != nil || e.SyncStatus != "synced" {
				t.Errorf("save behind a slow calendar failed: %v (status %s)", err, e.SyncStatus)
			}
		})
	}
	for range ids {
		<-calendar.entered
	}
	// Draft actions wait for the same event locks, so they must not take the
	// last connection while they wait.
	wg.Go(func() {
		if _, err := s.Save(ctx, actor, ids[0], Input{Title: "Stale draft", Draft: true}); !errors.Is(err, ErrPublished) {
			t.Errorf("draft save behind a slow calendar: %v", err)
		}
	})
	wg.Go(func() {
		if err := s.DeleteDraft(ctx, actor, ids[1], 1); !errors.Is(err, ErrPublished) {
			t.Errorf("draft deletion behind a slow calendar: %v", err)
		}
	})
	time.Sleep(200 * time.Millisecond) // Lets both draft actions reach the lock.
	probe, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if err := pool.Ping(probe); err != nil {
		t.Error("slow calendar calls used every database connection", err)
	}
	close(calendar.release)
	wg.Wait()
}

func TestStoreIntegration(t *testing.T) {
	dsn := os.Getenv("EVENTS_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("run mise run test:events for local Postgres integration")
	}
	u, err := url.Parse(dsn)
	if err != nil || (u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost" && u.Hostname() != "::1") {
		t.Fatal("nonlocal database refused")
	}
	actor, other, member := os.Getenv("EVENTS_TEST_ACTOR_ID"), os.Getenv("EVENTS_TEST_ACTOR_B_ID"), os.Getenv("EVENTS_TEST_MEMBER_ID")
	for _, id := range []string{actor, other, member} {
		if !uuidPattern.MatchString(id) {
			t.Fatal("synthetic actor fixtures required")
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal("local database unavailable")
	}
	defer pool.Close()
	t.Run("template search", func(t *testing.T) {
		testTemplateSearch(t, ctx, Store{DB: pool}, actor)
	})
	t.Run("draft lifecycle", func(t *testing.T) {
		calendar := &memoryCalendar{events: map[string]Event{}, deleted: map[string]bool{}}
		testDraftLifecycle(t, ctx, Store{DB: pool, Calendar: calendar, CalendarID: "local-draft-test"}, calendar, actor, other, member)
	})
	t.Run("slow calendar", func(t *testing.T) {
		testSlowCalendarLeavesConnection(t, ctx, dsn, actor)
	})
	m := &memoryCalendar{events: map[string]Event{}, deleted: map[string]bool{}}
	s := Store{DB: pool, Calendar: m, CalendarID: "local-event-test"}
	id := fixtureID()
	in := validInput()
	if _, err := s.Save(ctx, member, fixtureID(), in); !errors.Is(err, ErrForbidden) {
		t.Fatal("non-staff storage mutation accepted")
	}

	// Concurrent creation retries commit one event and one creation audit entry.
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			if e, err := s.Save(ctx, actor, id, in); err != nil || e.SyncStatus != "synced" {
				t.Errorf("concurrent create failed: %v (status %s)", err, e.SyncStatus)
			}
		})
	}
	wg.Wait()
	var count int
	if err := pool.QueryRow(ctx, `select count(*) from csc.event_audit where event_id=$1::uuid and action='created'`, id).Scan(&count); err != nil || count != 1 || m.inserts != 1 {
		t.Fatal("duplicate creation or audit")
	}
	e, err := s.Get(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	in.Version, in.Title = e.Version, "Edited by other staff"
	e, err = s.Save(ctx, other, id, in)
	if err != nil || e.Version != 2 || m.events[e.CalendarEventID].Title != in.Title {
		t.Fatal("other staff edit not delivered")
	}
	stale := in
	stale.Title = "Stale overwrite"
	if _, err := s.Save(ctx, actor, id, stale); !errors.Is(err, ErrConflict) {
		t.Fatal("stale edit silently overwritten")
	}

	// An outage preserves the edit and audit, then explicit sync sends latest data.
	m.fail = true
	in.Version, in.Title = e.Version, "Saved through outage"
	e, err = s.Save(ctx, actor, id, in)
	if err != nil || e.SyncStatus != "failed" || e.Title != in.Title {
		t.Fatal("outage lost saved event")
	}
	m.fail = false
	e, err = s.Sync(ctx, actor, id)
	if err != nil || e.SyncStatus != "synced" || m.events[e.CalendarEventID].Title != in.Title {
		t.Fatal("manual retry failed")
	}

	// Deleted Google IDs are tombstones; replacement identity must be durable.
	oldID := e.CalendarEventID
	delete(m.events, oldID)
	m.deleted[oldID] = true
	m.loseResponse = true
	e, err = s.Sync(ctx, actor, id)
	if err != nil || e.SyncStatus != "failed" || e.CalendarEventID == oldID {
		t.Fatal("replacement ID not saved before uncertain insert")
	}
	newID := e.CalendarEventID
	e, err = s.Sync(ctx, actor, id)
	if err != nil || e.CalendarEventID != newID || e.SyncStatus != "synced" || len(m.events) != 1 {
		t.Fatal("replacement retry duplicated event")
	}

	// Cancellation stays saved during a removal failure; subsequent retries are safe.
	m.fail = true
	e, err = s.Cancel(ctx, other, id, e.Version)
	if err != nil || e.Status != "cancelled" || e.SyncStatus != "failed" {
		t.Fatal("cancellation lost on outage")
	}
	m.fail = false
	e, err = s.Sync(ctx, actor, id)
	if err != nil || e.SyncStatus != "synced" || len(m.events) != 0 {
		t.Fatal("removal retry failed")
	}
	if _, err := s.Cancel(ctx, actor, id, 1); err != nil {
		t.Fatal("duplicate cancellation failed")
	}
	if _, err := s.Save(ctx, actor, id, in); !errors.Is(err, ErrCancelled) {
		t.Fatal("cancelled event edited")
	}
	h, err := s.History(ctx, id, 0)
	if err != nil || len(h.Entries) < 6 {
		t.Fatal("audit history missing")
	}
	if err := pool.QueryRow(ctx, `select count(*) from csc.event_audit where event_id=$1::uuid and action='cancelled'`, id).Scan(&count); err != nil || count != 1 {
		t.Fatal("duplicate cancellation audit")
	}

	// A slow sync and a simultaneous cancellation serialize without resurrection.
	id2 := fixtureID()
	e2, err := s.Save(ctx, actor, id2, validInput())
	if err != nil {
		t.Fatal(err)
	}
	entered, release := make(chan struct{}), make(chan struct{})
	m.entered, m.release = entered, release
	synced := make(chan error, 1)
	go func() { _, err := s.Sync(ctx, actor, id2); synced <- err }()
	select {
	case <-entered:
	case <-ctx.Done():
		t.Fatal("sync did not start")
	}
	cancelled := make(chan error, 1)
	go func() { _, err := s.Cancel(ctx, other, id2, e2.Version); cancelled <- err }()
	close(release)
	if err := <-synced; err != nil {
		t.Fatal(err)
	}
	if err := <-cancelled; err != nil {
		t.Fatal(err)
	}
	e2, _ = s.Get(ctx, id2)
	if e2.Status != "cancelled" || len(m.events) != 0 {
		t.Fatal("concurrent sync resurrected cancelled event")
	}

	// A disabled connector still saves records and surfaces setup status.
	disabled := Store{DB: pool}
	e3, err := disabled.Save(ctx, actor, fixtureID(), validInput())
	if err != nil || e3.SyncStatus != "disabled" {
		t.Fatal("disabled mode prevents saving")
	}
	state, err := disabled.CheckInStatus(ctx, member, e3.ID)
	if err != nil || state.CheckedInAt != nil || state.Title != e3.Title {
		t.Fatal("attendance GET must only read the current user's state")
	}
	for range 8 {
		wg.Go(func() {
			if _, err := disabled.CheckIn(ctx, member, e3.ID); err != nil {
				t.Errorf("concurrent check-in: %v", err)
			}
		})
	}
	wg.Wait()
	roster, err := disabled.Attendance(ctx, e3.ID, 1)
	if err != nil || roster.Count != 1 || len(roster.Attendees) != 1 || roster.Attendees[0].Email == "" {
		t.Fatal("duplicate check-in or private roster lookup failed")
	}
	state, err = disabled.CheckInStatus(ctx, member, e3.ID)
	if err != nil || state.CheckedInAt == nil {
		t.Fatal("check-in state was not persisted")
	}
	if _, err := disabled.CheckIn(ctx, fixtureID(), e3.ID); !errors.Is(err, profile.ErrSuspended) {
		t.Fatal("unknown account checked in")
	}
	if _, err := pool.Exec(ctx, `update csc.profiles set account_status='suspended' where auth_user_id=$1::uuid`, member); err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(context.Background(), `update csc.profiles set account_status='active' where auth_user_id=$1::uuid`, member)
	if _, err := disabled.CheckIn(ctx, member, e3.ID); !errors.Is(err, profile.ErrSuspended) {
		t.Fatal("suspended account checked in")
	}
	if _, err := pool.Exec(ctx, `update csc.profiles set account_status='active' where auth_user_id=$1::uuid`, member); err != nil {
		t.Fatal(err)
	}
	e3, err = disabled.Cancel(ctx, actor, e3.ID, e3.Version)
	if err != nil || !strings.Contains(e3.SyncError, "publicly visible") {
		t.Fatal("disabled cancellation must warn that Google removal is unconfirmed")
	}
	if _, err := disabled.CheckIn(ctx, other, e3.ID); !errors.Is(err, ErrCancelled) {
		t.Fatal("cancelled event accepted check-in")
	}
	roster, err = disabled.Attendance(ctx, e3.ID, 1)
	if err != nil || roster.Count != 1 {
		t.Fatal("cancellation lost existing attendance")
	}
}

func testTemplateSearch(t *testing.T, ctx context.Context, s Store, actor string) {
	t.Helper()
	calendar := "template-search-" + fixtureID()
	t.Cleanup(func() {
		if _, err := s.DB.Exec(context.Background(), `delete from csc.events where calendar_id=$1`, calendar); err != nil {
			t.Errorf("remove template search fixtures: %v", err)
		}
	})
	_, err := s.DB.Exec(ctx, `
		insert into csc.events
		(id, title, location, starts_at, ends_at, status, created_by, calendar_id, calendar_event_id, sync_status, updated_at)
		select gen_random_uuid(), title, location, '2025-01-02T00:00:00Z', '2025-01-02T01:00:00Z', status,
		  $1::uuid, $2, 'csc' || replace(gen_random_uuid()::text, '-', ''),
		  case when status = 'draft' then 'not_published' else 'pending' end, updated_at
		from (
		  select 'Recent workshop ' || i as title, 'Main room' as location, 'active' as status, now() as updated_at
		  from generate_series(1, 26) i
		  union all values
		    ('Workshop from last year', 'Rare Lab', 'active', now() - interval '30 days'),
		    ('Rare orientation', 'Library', 'draft', now() - interval '29 days'),
		    ('Rare cancelled', 'Annex', 'cancelled', now() - interval '28 days')
		) fixtures`, actor, calendar)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		query, status string
		want          []string
	}{
		{" rARE ", "", []string{"Rare orientation", "Workshop from last year"}},
		{"rARE", "draft", []string{"Rare orientation"}},
		{"rARE", "active", []string{"Workshop from last year"}},
		{"no matching template", "", nil},
	} {
		result, err := s.ListTemplates(ctx, tc.query, tc.status, 1)
		if err != nil || result.HasMore || len(result.Events) != len(tc.want) {
			t.Fatalf("search %q status %q: got %d results, want %d, error %v", tc.query, tc.status, len(result.Events), len(tc.want), err)
		}
		for i, event := range result.Events {
			if event.Title != tc.want[i] {
				t.Fatalf("unexpected template %q, want %q", event.Title, tc.want[i])
			}
		}
	}
	if _, err := s.ListTemplates(ctx, "", "cancelled", 1); !errors.Is(err, ErrInvalid) {
		t.Fatalf("unexpected error for cancelled template status: %v", err)
	}
}

func testDraftLifecycle(t *testing.T, ctx context.Context, s Store, calendar *memoryCalendar, actor, other, member string) {
	t.Helper()
	id := fixtureID()
	input := Input{Title: "Draft workshop", Draft: true}
	if _, err := s.Save(ctx, member, id, input); !errors.Is(err, ErrForbidden) {
		t.Fatalf("draft creation by a member: %v", err)
	}
	for range 2 {
		draft, err := s.Save(ctx, actor, id, input)
		if err != nil || draft.Version != 1 || draft.Status != "draft" || draft.SyncStatus != "not_published" ||
			!draft.StartsAt.IsZero() || !draft.EndsAt.IsZero() || draft.CalendarURL != "" {
			t.Fatalf("save or retry title-only draft: %+v, %v", draft, err)
		}
	}
	history, err := s.History(ctx, id, 0)
	if err != nil || len(history.Entries) != 1 || history.Entries[0].Action != "draft_created" {
		t.Fatalf("draft creation history: %+v, %v", history, err)
	}
	input.Version = 1
	input.Start, input.End = "2099-01-15T18:00", "2099-01-15T19:00"
	draft, err := s.Save(ctx, other, id, input)
	if err != nil || draft.Version != 2 || draft.StartsAt.IsZero() || draft.EndsAt.IsZero() {
		t.Fatalf("another staff member could not edit the draft: %+v, %v", draft, err)
	}
	for _, filter := range []string{"drafts", "upcoming", "past", "cancelled", "templates"} {
		page, err := s.List(ctx, filter, 1)
		found := false
		for _, event := range page.Events {
			found = found || event.ID == id
		}
		if err != nil || found != (filter == "drafts" || filter == "templates") {
			t.Fatalf("draft visibility for %s: %t, %v", filter, found, err)
		}
	}
	for _, check := range []struct {
		name string
		run  func() error
	}{
		{"member attendance lookup", func() error { _, err := s.CheckInStatus(ctx, member, id); return err }},
		{"member check-in", func() error { _, err := s.CheckIn(ctx, member, id); return err }},
		{"staff roster", func() error { _, err := s.Attendance(ctx, id, 1); return err }},
		{"staff attendance export", func() error { _, err := s.AttendanceExport(ctx, id); return err }},
		{"spending", func() error { _, err := s.Expenses(ctx, id); return err }},
		{"budget export", func() error { _, err := s.BudgetPackage(ctx, id); return err }},
		{"receipt removal", func() error { return s.DeleteReceipt(ctx, other, id, fixtureID()) }},
		{"calendar sync", func() error { _, err := s.Sync(ctx, other, id); return err }},
		{"cancel", func() error { _, err := s.Cancel(ctx, other, id, draft.Version); return err }},
	} {
		if err := check.run(); !errors.Is(err, ErrNotFound) {
			t.Errorf("%s was available on a draft: %v", check.name, err)
		}
	}
	if calendar.inserts != 0 || len(calendar.deleted) != 0 {
		t.Fatal("draft contacted Calendar")
	}
	if err := s.DeleteDraft(ctx, other, id, 1); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale deletion was accepted: %v", err)
	}
	input.Draft, input.Version = false, draft.Version
	if _, err := s.Save(ctx, other, id, input); !errors.Is(err, ErrInvalid) {
		t.Fatalf("publication without a location was accepted: %v", err)
	}
	input.Location = "Room 101"
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			event, err := s.Save(ctx, other, id, input)
			if err != nil || event.ID != id || event.Version != 3 || event.Status != "active" || event.SyncStatus != "synced" {
				t.Errorf("publish or retry: %+v, %v", event, err)
			}
		})
	}
	wg.Wait()
	history, err = s.History(ctx, id, 0)
	published := 0
	for _, entry := range history.Entries {
		if entry.Action == "published" {
			published++
		}
	}
	if err != nil || calendar.inserts != 1 || published != 1 {
		t.Fatalf("publication retries duplicated the event or audit: %d calendar inserts, %d publication entries, %v", calendar.inserts, published, err)
	}
	templates, err := s.List(ctx, "templates", 1)
	if err != nil || len(templates.Events) == 0 || templates.Events[0].ID != id || templates.Events[0].Status != "active" {
		t.Fatalf("newly published upcoming event missing from templates: %v", err)
	}
	if _, err := s.CheckInStatus(ctx, member, id); err != nil {
		t.Fatalf("published event unavailable for check-in: %v", err)
	}
	if err := s.DeleteDraft(ctx, other, id, 3); !errors.Is(err, ErrPublished) {
		t.Fatalf("published event deletion: %v", err)
	}
	input.Draft, input.Version = true, 3
	if _, err := s.Save(ctx, other, id, input); !errors.Is(err, ErrPublished) {
		t.Fatalf("published event returned to draft: %v", err)
	}

	deletedID := fixtureID()
	if _, err := s.Save(ctx, actor, deletedID, Input{Title: "Discarded draft", Draft: true}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := s.DeleteDraft(ctx, other, deletedID, 1); err != nil {
			t.Fatalf("delete draft or retry: %v", err)
		}
	}
	if _, err := s.Get(ctx, deletedID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deleted draft still exists: %v", err)
	}
	if _, err := s.Cancel(ctx, other, id, 3); err != nil {
		t.Fatal(err)
	}
	templates, err = s.List(ctx, "templates", 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, event := range templates.Events {
		if event.Status == "cancelled" {
			t.Fatal("cancelled event was offered as a template")
		}
	}
}
