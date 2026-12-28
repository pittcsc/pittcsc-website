package server

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type directoryStore interface {
	Directory(context.Context, profile.DirectorySearch) (profile.DirectoryPage, error)
	PublicMember(context.Context, string, bool) (profile.PublicMember, error)
	MemberAvatar(context.Context, string, bool) (profile.Asset, error)
}

type memberResumeStore interface {
	MemberResume(context.Context, string, string, bool) (profile.Asset, error)
}

var memberIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

func writeDirectoryError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, profile.ErrInvalidSearch):
		writeJSONError(w, http.StatusBadRequest, "Search names with up to 100 characters, companies with up to 160 characters, a valid class year, and a valid page.")
	case errors.Is(err, profile.ErrMemberNotFound):
		writeJSONError(w, http.StatusNotFound, "This member profile is unavailable.")
	default:
		writeJSONError(w, http.StatusServiceUnavailable, "Members are temporarily unavailable. Try again.")
	}
}

func registerDirectoryRoutes(mux *http.ServeMux, authentication authenticator, profiles profileStore) {
	store, _ := profiles.(directoryStore)
	resumeStore, _ := profiles.(memberResumeStore)
	member := func(next func(http.ResponseWriter, *http.Request, bool)) http.HandlerFunc {
		return withCompleteProfile(authentication, profiles, 5*time.Second, func(w http.ResponseWriter, r *http.Request, _ auth.Identity, record profile.Record) {
			if store == nil {
				writeDirectoryError(w, auth.ErrUnavailable)
				return
			}
			next(w, r, slices.Contains(record.Roles, "staff"))
		})
	}
	mux.HandleFunc("GET /members", withCompleteProfile(authentication, profiles, 5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, _ profile.Record) {
		if store == nil {
			writeDirectoryError(w, auth.ErrUnavailable)
			return
		}
		params := r.URL.Query()
		search, err := profile.ParseDirectorySearchFilters(params.Get("q"), params.Get("company"), params.Get("alumni"), params.Get("hasResume"), params.Get("page"))
		if err != nil {
			writeDirectoryError(w, err)
			return
		}
		search.CompanyID = params.Get("companyId")
		search.InterviewCompanyID = params.Get("interviewCompanyId")
		if (search.CompanyID != "" && !profile.ValidCompanyID(search.CompanyID)) ||
			(search.InterviewCompanyID != "" && !profile.ValidCompanyID(search.InterviewCompanyID)) {
			writeDirectoryError(w, profile.ErrInvalidSearch)
			return
		}
		search.ViewerID = identity.ID
		search.ReviewedByMe = params.Get("reviewedByMe") == "1"
		if err := search.ParseClassFilters(params.Get("students"), params.Get("graduationYear"), params.Get("sort")); err != nil {
			writeDirectoryError(w, err)
			return
		}
		result, err := store.Directory(r.Context(), search)
		if err != nil {
			writeDirectoryError(w, err)
			return
		}
		writeJSON(w, result)
	}))
	mux.HandleFunc("GET /members/{id}", member(func(w http.ResponseWriter, r *http.Request, staff bool) {
		if !memberIDPattern.MatchString(r.PathValue("id")) {
			writeDirectoryError(w, profile.ErrMemberNotFound)
			return
		}
		result, err := store.PublicMember(r.Context(), r.PathValue("id"), staff)
		if err != nil {
			writeDirectoryError(w, err)
			return
		}
		writeJSON(w, result)
	}))
	mux.HandleFunc("GET /members/{id}/avatar", member(func(w http.ResponseWriter, r *http.Request, staff bool) {
		if !memberIDPattern.MatchString(r.PathValue("id")) {
			writeDirectoryError(w, profile.ErrMemberNotFound)
			return
		}
		asset, err := store.MemberAvatar(r.Context(), r.PathValue("id"), staff)
		if err != nil {
			writeDirectoryError(w, err)
			return
		}
		w.Header().Set("Content-Type", asset.MediaType)
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		_, _ = w.Write(asset.Bytes)
	}))
	mux.HandleFunc("GET /members/{id}/resume", withCompleteProfile(authentication, profiles, 15*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		if resumeStore == nil {
			writeDirectoryError(w, auth.ErrUnavailable)
			return
		}
		if !memberIDPattern.MatchString(r.PathValue("id")) {
			writeDirectoryError(w, profile.ErrMemberNotFound)
			return
		}
		staff := slices.Contains(record.Roles, "staff")
		asset, err := resumeStore.MemberResume(r.Context(), r.PathValue("id"), identity.ID, staff)
		if err != nil {
			writeDirectoryError(w, err)
			return
		}
		w.Header().Set("Content-Type", asset.MediaType)
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		_, _ = w.Write(asset.Bytes)
	}))
	for _, path := range []string{"/members", "/members/{id}", "/members/{id}/avatar", "/members/{id}/resume"} {
		mux.HandleFunc("OPTIONS "+path, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	}
}
