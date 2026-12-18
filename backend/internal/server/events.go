package server

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/events"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type eventStore interface {
	List(context.Context, string, int) (events.Page, error)
	ListSemester(context.Context, string, string) (events.SemesterEvents, error)
	ListTemplates(context.Context, string, string, int) (events.Page, error)
	ListUpcoming(context.Context, string) (events.MemberEvents, error)
	Get(context.Context, string) (events.Event, error)
	History(context.Context, string, int64) (events.History, error)
	Save(context.Context, string, string, events.Input) (events.Event, error)
	DeleteDraft(context.Context, string, string, int) error
	Cancel(context.Context, string, string, int) (events.Event, error)
	Sync(context.Context, string, string) (events.Event, error)
}

type attendanceStore interface {
	CheckInStatus(context.Context, string, string) (events.CheckInStatus, error)
	CheckIn(context.Context, string, string) (events.CheckInStatus, error)
	Attendance(context.Context, string, int) (events.AttendancePage, error)
	AttendanceExport(context.Context, string) ([]events.AttendanceExportRow, error)
}

func attendanceCSV(rows []events.AttendanceExportRow) ([]byte, error) {
	var buffer bytes.Buffer
	writer := csv.NewWriter(&buffer)
	if err := writer.Write([]string{"Name", "Email"}); err != nil {
		return nil, err
	}
	for _, row := range rows {
		if err := writer.Write([]string{safeCSVCell(row.Name), safeCSVCell(row.Email)}); err != nil {
			return nil, err
		}
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		return nil, err
	}
	return buffer.Bytes(), nil
}

// Spreadsheet apps may evaluate a cell that starts with a formula marker.
func safeCSVCell(value string) string {
	trimmed := strings.TrimLeft(value, " \t\r\n")
	if trimmed != "" && strings.ContainsRune("=+-@", rune(trimmed[0])) {
		return "'" + value
	}
	return value
}

func writeEventError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, events.ErrPlanning):
		writeJSONError(w, 400, "Choose a valid semester, week, or draft date. Food and speakers must each be at most 500 characters on one line.")
	case errors.Is(err, events.ErrInvalid):
		writeJSONError(w, 400, "Check the event fields: title (200 characters), location (500), optional description (5,000), and a valid list page.")
	case errors.Is(err, events.ErrTime):
		writeJSONError(w, 400, "Use valid New York dates and times from 2000–2100, with the end after the start. Times skipped or repeated during daylight-saving changes cannot be used.")
	case errors.Is(err, events.ErrNotFound):
		writeJSONError(w, 404, "That event was not found.")
	case errors.Is(err, events.ErrConflict):
		writeJSONError(w, 409, "Another staff member changed this event. Reload it before saving your changes.")
	case errors.Is(err, events.ErrCancelled):
		writeJSONError(w, 409, "This event has been cancelled and cannot be edited.")
	case errors.Is(err, events.ErrPublished):
		writeJSONError(w, 409, "This event is already published. Reload it before making changes.")
	case errors.Is(err, events.ErrIneligible):
		writeJSONError(w, 403, "You are not eligible to check in to this Foundry event.")
	case errors.Is(err, events.ErrForbidden):
		writeJSONError(w, 403, "Access restricted. Staff access is required.")
	default:
		writeJSONError(w, 503, "Events are temporarily unavailable. Try again.")
	}
}

func decodeEventBody(w http.ResponseWriter, r *http.Request, value any) bool {
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		writeJSONError(w, 415, "Send event fields as JSON.")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32*1024)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		writeJSONError(w, 400, "Send only editable event fields in a valid JSON object.")
		return false
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		writeJSONError(w, 400, "Send one event object.")
		return false
	}
	return true
}

func registerEventRoutes(mux *http.ServeMux, frontendOrigin string, authentication authenticator, profiles profileStore, store eventStore) {
	attendance, _ := store.(attendanceStore)
	if guest, ok := store.(guestAttendanceStore); ok {
		registerGuestAttendanceRoutes(mux, guest)
	}
	withAttendanceURL := func(e events.Event) events.Event {
		if e.Status != "draft" {
			e.AttendanceURL = strings.TrimRight(frontendOrigin, "/") + "/attendance/" + e.ID
		}
		return e
	}
	guard := func(next func(http.ResponseWriter, *http.Request, auth.Identity)) http.HandlerFunc {
		return withStaffTimeout(authentication, profiles, 24*time.Second, func(w http.ResponseWriter, r *http.Request, actor auth.Identity, _ profile.Record) {
			if store == nil {
				writeEventError(w, auth.ErrUnavailable)
				return
			}
			next(w, r, actor)
		})
	}
	registerExpenseRoutes(mux, guard, store)
	mux.HandleFunc("GET /events/upcoming", withCompleteProfile(authentication, profiles, 5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, _ profile.Record) {
		if store == nil {
			writeEventError(w, auth.ErrUnavailable)
			return
		}
		result, err := store.ListUpcoming(r.Context(), identity.ID)
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, result)
	}))
	mux.HandleFunc("GET /staff/events", guard(func(w http.ResponseWriter, r *http.Request, _ auth.Identity) {
		query := r.URL.Query()
		page, err := events.ParsePage(query.Get("page"))
		if err != nil {
			writeEventError(w, err)
			return
		}
		filter := query.Get("filter")
		var result events.Page
		if filter == "templates" {
			result, err = store.ListTemplates(r.Context(), query.Get("q"), query.Get("status"), page)
		} else {
			result, err = store.List(r.Context(), filter, page)
		}
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, result)
	}))
	mux.HandleFunc("GET /staff/events/semester", guard(func(w http.ResponseWriter, r *http.Request, _ auth.Identity) {
		query := r.URL.Query()
		result, err := store.ListSemester(r.Context(), query.Get("semester"), query.Get("filter"))
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, result)
	}))
	mux.HandleFunc("GET /staff/events/{id}", guard(func(w http.ResponseWriter, r *http.Request, _ auth.Identity) {
		e, err := store.Get(r.Context(), r.PathValue("id"))
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, withAttendanceURL(e))
	}))
	mux.HandleFunc("GET /staff/events/{id}/attendance", guard(func(w http.ResponseWriter, r *http.Request, _ auth.Identity) {
		if attendance == nil {
			writeEventError(w, auth.ErrUnavailable)
			return
		}
		page, err := events.ParsePage(r.URL.Query().Get("page"))
		if err != nil {
			writeEventError(w, err)
			return
		}
		result, err := attendance.Attendance(r.Context(), r.PathValue("id"), page)
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, result)
	}))
	mux.HandleFunc("GET /staff/events/{id}/attendance.csv", guard(func(w http.ResponseWriter, r *http.Request, _ auth.Identity) {
		if attendance == nil {
			writeEventError(w, auth.ErrUnavailable)
			return
		}
		rows, err := attendance.AttendanceExport(r.Context(), r.PathValue("id"))
		if err != nil {
			writeEventError(w, err)
			return
		}
		data, err := attendanceCSV(rows)
		if err != nil {
			writeEventError(w, err)
			return
		}
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="event-attendance.csv"`)
		w.Write(data)
	}))
	mux.HandleFunc("GET /staff/events/{id}/history", guard(func(w http.ResponseWriter, r *http.Request, _ auth.Identity) {
		var before int64
		var err error
		if raw := r.URL.Query().Get("before"); raw != "" {
			before, err = strconv.ParseInt(raw, 10, 64)
		}
		if err != nil || before < 0 {
			writeEventError(w, events.ErrInvalid)
			return
		}
		h, err := store.History(r.Context(), r.PathValue("id"), before)
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, h)
	}))
	mux.HandleFunc("PUT /staff/events/{id}", guard(func(w http.ResponseWriter, r *http.Request, actor auth.Identity) {
		var input *events.Input
		if !decodeEventBody(w, r, &input) {
			return
		}
		if input == nil {
			writeEventError(w, events.ErrInvalid)
			return
		}
		if err := input.Validate(); err != nil {
			writeEventError(w, err)
			return
		}
		e, err := store.Save(r.Context(), actor.ID, r.PathValue("id"), *input)
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, withAttendanceURL(e))
	}))
	mux.HandleFunc("POST /staff/events/{id}/cancel", guard(func(w http.ResponseWriter, r *http.Request, actor auth.Identity) {
		var input *struct {
			Version int `json:"version"`
		}
		if !decodeEventBody(w, r, &input) {
			return
		}
		if input == nil || input.Version < 1 {
			writeEventError(w, events.ErrInvalid)
			return
		}
		e, err := store.Cancel(r.Context(), actor.ID, r.PathValue("id"), input.Version)
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, withAttendanceURL(e))
	}))
	mux.HandleFunc("DELETE /staff/events/{id}", guard(func(w http.ResponseWriter, r *http.Request, actor auth.Identity) {
		version, err := strconv.ParseInt(r.URL.Query().Get("version"), 10, 32)
		if err != nil || version < 1 {
			writeEventError(w, events.ErrInvalid)
			return
		}
		if err := store.DeleteDraft(r.Context(), actor.ID, r.PathValue("id"), int(version)); err != nil {
			writeEventError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("POST /staff/events/{id}/sync", guard(func(w http.ResponseWriter, r *http.Request, actor auth.Identity) {
		e, err := store.Sync(r.Context(), actor.ID, r.PathValue("id"))
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, withAttendanceURL(e))
	}))
	if attendance != nil {
		member := func(next func(http.ResponseWriter, *http.Request, auth.Identity)) http.HandlerFunc {
			return withCompleteProfile(authentication, profiles, 5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, _ profile.Record) {
				next(w, r, identity)
			})
		}
		mux.HandleFunc("GET /attendance/{id}", member(func(w http.ResponseWriter, r *http.Request, identity auth.Identity) {
			result, err := attendance.CheckInStatus(r.Context(), identity.ID, r.PathValue("id"))
			if err != nil {
				writeEventError(w, err)
				return
			}
			writeJSON(w, result)
		}))
		mux.HandleFunc("POST /attendance/{id}", member(func(w http.ResponseWriter, r *http.Request, identity auth.Identity) {
			result, err := attendance.CheckIn(r.Context(), identity.ID, r.PathValue("id"))
			if errors.Is(err, events.ErrCancelled) {
				writeJSONError(w, http.StatusConflict, "Check-in is closed for this cancelled event.")
				return
			}
			if err != nil {
				writeEventError(w, err)
				return
			}
			writeJSON(w, result)
		}))
	}
	for _, path := range []string{"/events/upcoming", "/staff/events", "/staff/events/semester", "/staff/events/{id}", "/staff/events/{id}/history", "/staff/events/{id}/attendance", "/staff/events/{id}/attendance.csv", "/staff/events/{id}/cancel", "/staff/events/{id}/sync", "/attendance/{id}"} {
		mux.HandleFunc("OPTIONS "+path, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	}
}
