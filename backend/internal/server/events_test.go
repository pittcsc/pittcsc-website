package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/events"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type eventsStub struct {
	calls           int
	actor, id       string
	input           events.Input
	deletedVersion  int
	templateQuery   string
	templateStatus  string
	templatePage    int
	semesterFilter  string
	err             error
	attendanceCalls int
	exportRows      []events.AttendanceExportRow
	memberEvents    events.MemberEvents
	expenseCalls    int
	amount          int64
	previous        int64
	receipt         string
	receiptMedia    string
	receiptBytes    []byte
}

func (s *eventsStub) List(context.Context, string, int) (events.Page, error) {
	s.calls++
	return events.Page{Events: []events.Event{}}, s.err
}
func (s *eventsStub) ListSemester(_ context.Context, semester, filter string) (events.SemesterEvents, error) {
	s.calls++
	s.semesterFilter = filter
	return events.SemesterEvents{Semester: semester, Events: []events.Event{}}, s.err
}
func (s *eventsStub) ListTemplates(_ context.Context, query, status string, page int) (events.Page, error) {
	s.calls++
	s.templateQuery, s.templateStatus, s.templatePage = query, status, page
	return events.Page{Events: []events.Event{}, Page: page}, s.err
}
func (s *eventsStub) ListUpcoming(_ context.Context, actor string) (events.MemberEvents, error) {
	s.calls++
	s.actor = actor
	return s.memberEvents, s.err
}
func (s *eventsStub) Get(context.Context, string) (events.Event, error) {
	s.calls++
	return events.Event{}, s.err
}
func (s *eventsStub) History(context.Context, string, int64) (events.History, error) {
	s.calls++
	return events.History{Entries: []events.Audit{}}, s.err
}
func (s *eventsStub) Save(_ context.Context, actor, id string, input events.Input) (events.Event, error) {
	s.calls++
	s.actor, s.id, s.input = actor, id, input
	if input.Draft {
		return events.Event{ID: id, Title: input.Title, Status: "draft", SyncStatus: "not_published"}, s.err
	}
	return events.Event{ID: id, Title: input.Title, SyncStatus: "failed", SyncError: "Calendar sync failed."}, s.err
}
func (s *eventsStub) DeleteDraft(_ context.Context, actor, id string, version int) error {
	s.calls++
	s.actor, s.id, s.deletedVersion = actor, id, version
	return s.err
}
func (s *eventsStub) Cancel(_ context.Context, actor, id string, _ int) (events.Event, error) {
	s.calls++
	s.actor, s.id = actor, id
	return events.Event{Status: "cancelled"}, s.err
}
func (s *eventsStub) Sync(_ context.Context, actor, id string) (events.Event, error) {
	s.calls++
	s.actor, s.id = actor, id
	return events.Event{}, s.err
}
func (s *eventsStub) CheckInStatus(_ context.Context, actor, id string) (events.CheckInStatus, error) {
	s.attendanceCalls++
	s.actor, s.id = actor, id
	return events.CheckInStatus{ID: id, Title: "Workshop", Status: "active"}, s.err
}
func (s *eventsStub) CheckIn(_ context.Context, actor, id string) (events.CheckInStatus, error) {
	s.attendanceCalls++
	s.actor, s.id = actor, id
	return events.CheckInStatus{ID: id, Title: "Workshop", Status: "active"}, s.err
}
func (s *eventsStub) Attendance(_ context.Context, id string, page int) (events.AttendancePage, error) {
	s.attendanceCalls++
	s.id = id
	return events.AttendancePage{Attendees: []events.Attendee{}, Page: page}, s.err
}
func (s *eventsStub) AttendanceExport(_ context.Context, id string) ([]events.AttendanceExportRow, error) {
	s.attendanceCalls++
	s.id = id
	return s.exportRows, s.err
}

const validEventJSON = `{"title":"Workshop","location":"Room 101","start":"2027-01-15T18:00","end":"2027-01-15T19:00","version":0}`

func eventRequest(p *profilesStub, store eventStore, method, path, body, token string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	NewHandler(nil, "http://localhost:8000", verifiedAuth(), p, nil, store).ServeHTTP(w, r)
	return w
}

func TestEventsAuthorizeEveryOperation(t *testing.T) {
	for _, operation := range []struct{ method, path, body string }{
		{"GET", "/staff/events", ""}, {"GET", "/staff/events/test", ""}, {"GET", "/staff/events/test/history", ""},
		{"GET", "/staff/events?filter=templates&q=Workshop&status=draft", ""},
		{"GET", "/staff/events/semester?semester=2027-01-01&filter=drafts", ""},
		{"GET", "/staff/events/test/attendance", ""}, {"GET", "/staff/events/test/attendance.csv", ""},
		{"PUT", "/staff/events/test", validEventJSON}, {"POST", "/staff/events/test/cancel", `{"version":1}`}, {"POST", "/staff/events/test/sync", ""},
		{"PUT", "/staff/events/test", `{"title":"Workshop","draft":true}`}, {"DELETE", "/staff/events/test?version=1", ""},
	} {
		for mask := 0; mask < 16; mask++ {
			assigned := []string{}
			for i, role := range []string{"member", "foundry", "staff", "alumni"} {
				if mask&(1<<i) != 0 {
					assigned = append(assigned, role)
				}
			}
			s := &eventsStub{}
			separator := "?"
			if strings.Contains(operation.path, "?") {
				separator = "&"
			}
			w := eventRequest(&profilesStub{roles: assigned}, s, operation.method, operation.path+separator+"role=staff&userId=attacker", operation.body, "valid")
			allowed := mask&4 != 0
			if (w.Code >= 200 && w.Code < 300) != allowed || (s.calls+s.attendanceCalls > 0) != allowed {
				t.Fatalf("authorization failed for %s %s roles %v: %d", operation.method, operation.path, assigned, w.Code)
			}
			if w.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("private response cached")
			}
		}
		for _, tc := range []struct {
			token string
			err   error
			code  int
		}{
			{"", nil, 401}, {"invalid", nil, 401}, {"valid", profile.ErrSuspended, 403},
		} {
			s := &eventsStub{}
			w := eventRequest(&profilesStub{roles: []string{"staff"}, err: tc.err}, s, operation.method, operation.path, operation.body, tc.token)
			if w.Code != tc.code || s.calls+s.attendanceCalls != 0 {
				t.Fatal("unauthorized event operation reached storage")
			}
		}
	}
}

func TestTemplateSearchRoute(t *testing.T) {
	staff := &profilesStub{roles: []string{"staff"}}
	store := &eventsStub{}
	w := eventRequest(staff, store, "GET", "/staff/events?filter=templates&q=Room+2&status=draft&page=3", "", "valid")
	if w.Code != 200 || store.templateQuery != "Room 2" || store.templateStatus != "draft" || store.templatePage != 3 {
		t.Fatalf("template request did not reach the store: %d", w.Code)
	}
}

func TestSemesterEventsRoute(t *testing.T) {
	store := &eventsStub{}
	w := eventRequest(&profilesStub{roles: []string{"staff"}}, store, "GET", "/staff/events/semester?semester=2027-01-01&filter=drafts", "", "valid")
	if w.Code != 200 || store.semesterFilter != "drafts" || !strings.Contains(w.Body.String(), `"semester":"2027-01-01"`) {
		t.Fatalf("semester request did not reach the store: %d %s", w.Code, w.Body)
	}
}

func TestDraftEventSaveAndDelete(t *testing.T) {
	staff := &profilesStub{roles: []string{"staff"}}
	store := &eventsStub{}
	path := "/staff/events/draft-id"
	w := eventRequest(staff, store, "PUT", path, `{"title":" Workshop ","draft":true}`, "valid")
	if w.Code != 200 || !store.input.Draft || store.input.Title != "Workshop" {
		t.Fatalf("title-only draft was not accepted: %d %s", w.Code, w.Body)
	}
	var result map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || result["status"] != "draft" {
		t.Fatalf("unexpected draft response: %s", w.Body)
	}
	for _, field := range []string{"attendanceUrl", "startsAt", "endsAt"} {
		if _, ok := result[field]; ok {
			t.Fatalf("draft response contained unset %s", field)
		}
	}
	w = eventRequest(staff, store, "PUT", path, `{"title":"Workshop"}`, "valid")
	if w.Code != 400 || store.calls != 1 {
		t.Fatal("incomplete publication reached storage")
	}
	w = eventRequest(staff, store, "DELETE", path+"?version=0", "", "valid")
	if w.Code != 400 || store.calls != 1 {
		t.Fatal("unversioned deletion reached storage")
	}
	w = eventRequest(staff, store, "DELETE", path+"?version=2", "", "valid")
	if w.Code != 204 || store.deletedVersion != 2 || store.id != "draft-id" {
		t.Fatal("draft deletion did not use the requested event and version")
	}
}

func TestMemberUpcomingEventsAccessAndFields(t *testing.T) {
	start := time.Date(2026, 11, 2, 18, 0, 0, 0, time.UTC)
	for mask := 0; mask < 16; mask++ {
		assigned := []string{}
		for i, role := range []string{"member", "foundry", "staff", "alumni"} {
			if mask&(1<<i) != 0 {
				assigned = append(assigned, role)
			}
		}
		s := &eventsStub{memberEvents: events.MemberEvents{Events: []events.MemberEvent{{
			ID: "event-id", Title: "Workshop", Location: "Room 101", Description: "Bring a laptop",
			StartsAt: start, EndsAt: start.Add(time.Hour),
		}}}}
		w := eventRequest(&profilesStub{roles: assigned}, s, "GET", "/events/upcoming?role=staff&userId=attacker", "", "valid")
		if w.Code != 200 || s.calls != 1 || s.actor != "verified-owner" || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("active role combination %v could not read events: %d", assigned, w.Code)
		}
		var result map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || len(result["events"].([]any)) != 1 {
			t.Fatal("member event response malformed")
		}
		for _, private := range []string{"createdBy", "calendarId", "calendarEventId", "syncStatus", "syncError", "attendanceUrl", "version", "food", "speakers", "placement"} {
			if strings.Contains(w.Body.String(), private) {
				t.Fatalf("private field %s leaked to members", private)
			}
		}
	}
	for _, tc := range []struct {
		token string
		err   error
		code  int
	}{
		{"", nil, 401}, {"invalid", nil, 401}, {"valid", profile.ErrSuspended, 403},
	} {
		s := &eventsStub{}
		w := eventRequest(&profilesStub{roles: []string{"member"}, err: tc.err}, s, "GET", "/events/upcoming", "", tc.token)
		if w.Code != tc.code || s.calls != 0 {
			t.Fatal("unauthorized member event request reached storage")
		}
	}
	s := &eventsStub{err: errors.New("secret database detail")}
	w := eventRequest(&profilesStub{roles: []string{"member"}}, s, "GET", "/events/upcoming", "", "valid")
	if w.Code != 503 || strings.Contains(w.Body.String(), "secret") {
		t.Fatal("member event failure exposed storage detail")
	}
}

func TestEventFieldsAndActor(t *testing.T) {
	p := &profilesStub{roles: []string{"staff"}}
	s := &eventsStub{}
	w := eventRequest(p, s, "PUT", "/staff/events/client-uuid?actor=attacker", validEventJSON, "valid")
	if w.Code != 200 || s.actor != "verified-owner" || s.id != "client-uuid" || s.input.Title != "Workshop" {
		t.Fatal("unverified actor or input")
	}
	var saved events.Event
	if json.Unmarshal(w.Body.Bytes(), &saved) != nil || saved.SyncStatus != "failed" {
		t.Fatal("calendar failure must return saved event status")
	}
	if saved.AttendanceURL != "http://localhost:8000/attendance/client-uuid" {
		t.Fatal("attendance URL must use configured frontend origin and stable event ID")
	}
	for _, body := range []string{"null", "[]", "{}", validEventJSON + `{}`, strings.Replace(validEventJSON, `"version":0`, `"actor":"attacker"`, 1), strings.Replace(validEventJSON, `"version":0`, `"status":"cancelled"`, 1), strings.Replace(validEventJSON, `"version":0`, `"calendarId":"attacker"`, 1), strings.Replace(validEventJSON, `"version":0`, `"timezone":"UTC"`, 1), strings.Replace(validEventJSON, "19:00", "17:00", 1), strings.Repeat("x", 33000)} {
		s = &eventsStub{}
		w = eventRequest(p, s, "PUT", "/staff/events/id", body, "valid")
		if w.Code != 400 || s.calls != 0 {
			t.Fatalf("invalid event accepted: %d", w.Code)
		}
	}
	for _, body := range []string{"null", "{}", `{"version":0}`, `{"version":1,"actor":"attacker"}`} {
		w = eventRequest(p, &eventsStub{}, "POST", "/staff/events/id/cancel", body, "valid")
		if w.Code != 400 {
			t.Fatal("invalid cancellation accepted")
		}
	}
}

func TestEventErrorMappingAndPreflight(t *testing.T) {
	for _, tc := range []struct {
		err  error
		code int
	}{
		{events.ErrInvalid, 400}, {events.ErrTime, 400}, {events.ErrNotFound, 404}, {events.ErrConflict, 409},
		{events.ErrCancelled, 409}, {events.ErrForbidden, 403}, {events.ErrIneligible, 403}, {errors.New("secret credentials"), 503},
	} {
		w := eventRequest(&profilesStub{roles: []string{"staff"}}, &eventsStub{err: tc.err}, "POST", "/staff/events/id/sync", "", "valid")
		if w.Code != tc.code || strings.Contains(w.Body.String(), "secret") {
			t.Fatal("unsafe event error")
		}
	}
	r := httptest.NewRequest("OPTIONS", "/staff/events/id/sync", nil)
	r.Header.Set("Origin", "http://localhost:8000")
	w := httptest.NewRecorder()
	NewHandler(nil, "http://localhost:8000", nil, nil, nil, nil).ServeHTTP(w, r)
	if w.Code != 204 || !strings.Contains(w.Header().Get("Access-Control-Allow-Methods"), "POST") {
		t.Fatal("event CORS preflight failed")
	}
}
