package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"slices"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
	"github.com/pittcsc/pittcsc-website/backend/internal/roles"
)

type roleStore interface {
	Catalog(context.Context, []string) ([]roles.Role, error)
	Search(context.Context, roles.Search) (roles.Page, error)
	AttendanceReport(context.Context, roles.AttendanceSearch) (roles.AttendanceReport, error)
	Change(ctx context.Context, actorID, targetID, role string, grant bool) (roles.Member, error)
	ChangeFoundryGrant(ctx context.Context, actorID, targetID, requestID string, grant bool) (roles.Member, error)
}

// withStaff checks the current database profile/status/roles on every request.
// Future staff operations must use this guard as well as record-specific checks.
func withStaff(authentication authenticator, profiles profileStore, next func(http.ResponseWriter, *http.Request, auth.Identity, profile.Record)) http.HandlerFunc {
	return withStaffTimeout(authentication, profiles, 5*time.Second, next)
}

func withStaffTimeout(authentication authenticator, profiles profileStore, timeout time.Duration, next func(http.ResponseWriter, *http.Request, auth.Identity, profile.Record)) http.HandlerFunc {
	return withCompleteProfile(authentication, profiles, timeout, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		if !slices.Contains(record.Roles, "staff") {
			writeJSONError(w, http.StatusForbidden, "Access restricted. Staff access is required.")
			return
		}
		next(w, r, identity, record)
	})
}

func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}

func writeRoleError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, roles.ErrInvalidSearch):
		writeJSONError(w, http.StatusBadRequest, "Search with up to 100 characters, an existing role, and a valid page.")
	case errors.Is(err, roles.ErrInvalidGrant):
		writeJSONError(w, http.StatusBadRequest, "Send a unique request ID for this Foundry grant action.")
	case errors.Is(err, roles.ErrUnknownRole):
		writeJSONError(w, http.StatusNotFound, "That role doesn't exist.")
	case errors.Is(err, roles.ErrReadOnlyRole):
		writeJSONError(w, http.StatusForbidden, "This role can't be changed from the dashboard.")
	case errors.Is(err, roles.ErrForbidden):
		writeJSONError(w, http.StatusForbidden, "Access restricted. Staff access is required.")
	case errors.Is(err, roles.ErrNotFound):
		writeJSONError(w, http.StatusNotFound, "That account is no longer active.")
	case errors.Is(err, roles.ErrSelfRevoke):
		writeJSONError(w, http.StatusConflict, "You can't remove this role from your own account.")
	case errors.Is(err, roles.ErrLastHolder):
		writeJSONError(w, http.StatusConflict, "This is the last active account with this role. Grant it to someone else first.")
	default:
		writeJSONError(w, http.StatusServiceUnavailable, "Roles are temporarily unavailable. Try again.")
	}
}

func registerStaffRoutes(mux *http.ServeMux, authentication authenticator, profiles profileStore, store roleStore) {
	mux.HandleFunc("GET /staff/access", withStaff(authentication, profiles, func(w http.ResponseWriter, r *http.Request, _ auth.Identity, _ profile.Record) {
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("GET /staff/roles", withStaff(authentication, profiles, func(w http.ResponseWriter, r *http.Request, _ auth.Identity, record profile.Record) {
		if store == nil {
			writeRoleError(w, auth.ErrUnavailable)
			return
		}
		catalog, err := store.Catalog(r.Context(), record.Roles)
		if err != nil {
			writeRoleError(w, err)
			return
		}
		writeJSON(w, map[string]any{"roles": catalog})
	}))
	mux.HandleFunc("GET /staff/users", withStaff(authentication, profiles, func(w http.ResponseWriter, r *http.Request, _ auth.Identity, _ profile.Record) {
		query := r.URL.Query()
		search, err := roles.ParseSearch(query.Get("q"), query.Get("role"), query.Get("page"))
		if err == nil && store == nil {
			err = auth.ErrUnavailable
		}
		var page roles.Page
		if err == nil {
			page, err = store.Search(r.Context(), search)
		}
		if err != nil {
			writeRoleError(w, err)
			return
		}
		writeJSON(w, page)
	}))
	mux.HandleFunc("GET /staff/attendance", withStaff(authentication, profiles, func(w http.ResponseWriter, r *http.Request, _ auth.Identity, _ profile.Record) {
		query := r.URL.Query()
		format := query.Get("format")
		search, err := roles.ParseAttendanceSearch(query.Get("q"), query.Get("page"), query.Get("year"), query.Get("sort"), query.Get("minEvents"), time.Now())
		if err != nil || (format != "" && format != "csv") {
			writeJSONError(w, http.StatusBadRequest, "Choose a valid academic year, sort order, page, minimum event count, and format. Search can contain up to 100 characters.")
			return
		}
		search.Unpaged = format == "csv" || query.Get("all") == "1"
		if store != nil {
			report, err := store.AttendanceReport(r.Context(), search)
			if err == nil {
				if format == "csv" {
					writeAttendanceCSV(w, report)
				} else {
					writeJSON(w, report)
				}
				return
			}
		}
		writeJSONError(w, http.StatusServiceUnavailable, "Attendance is temporarily unavailable. Try again.")
	}))
	change := func(grant bool) http.HandlerFunc {
		return withStaff(authentication, profiles, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, _ profile.Record) {
			if store == nil {
				writeRoleError(w, auth.ErrUnavailable)
				return
			}
			member, err := store.Change(r.Context(), identity.ID, r.PathValue("id"), r.PathValue("role"), grant)
			if err != nil {
				writeRoleError(w, err)
				return
			}
			writeJSON(w, member)
		})
	}
	mux.HandleFunc("PUT /staff/users/{id}/roles/{role}", change(true))
	mux.HandleFunc("DELETE /staff/users/{id}/roles/{role}", change(false))
	changeFoundryGrant := func(grant bool) http.HandlerFunc {
		return withStaff(authentication, profiles, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, _ profile.Record) {
			if store == nil {
				writeRoleError(w, auth.ErrUnavailable)
				return
			}
			mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
			if err != nil || mediaType != "application/json" {
				writeJSONError(w, http.StatusUnsupportedMediaType, "Send the grant request as JSON.")
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 1024)
			var body struct {
				RequestID string `json:"requestId"`
			}
			decoder := json.NewDecoder(r.Body)
			decoder.DisallowUnknownFields()
			if decoder.Decode(&body) != nil || decoder.Decode(new(any)) != io.EOF {
				writeRoleError(w, roles.ErrInvalidGrant)
				return
			}
			if !roles.ValidGrantRequestID(body.RequestID) {
				writeRoleError(w, roles.ErrInvalidGrant)
				return
			}
			member, err := store.ChangeFoundryGrant(r.Context(), identity.ID, r.PathValue("id"), body.RequestID, grant)
			if err != nil {
				writeRoleError(w, err)
				return
			}
			writeJSON(w, member)
		})
	}
	mux.HandleFunc("POST /staff/users/{id}/foundry-grant", changeFoundryGrant(true))
	mux.HandleFunc("POST /staff/users/{id}/foundry-grant/revoke", changeFoundryGrant(false))
	for _, path := range []string{"/staff/access", "/staff/roles", "/staff/users", "/staff/attendance", "/staff/users/{id}/roles/{role}", "/staff/users/{id}/foundry-grant", "/staff/users/{id}/foundry-grant/revoke"} {
		mux.HandleFunc("OPTIONS "+path, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	}
}
