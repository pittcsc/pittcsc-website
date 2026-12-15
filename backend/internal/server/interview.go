package server

import (
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"strings"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type interviewStore interface {
	Interviews(context.Context, string) ([]profile.Company, error)
	AddInterview(context.Context, string, *string, *string) (profile.Company, error)
	RemoveInterview(context.Context, string, string) error
}

func registerInterviewRoutes(mux *http.ServeMux, authentication authenticator, profiles profileStore) {
	store, _ := profiles.(interviewStore)
	handle := func(next func(http.ResponseWriter, *http.Request, auth.Identity, profile.Record)) http.HandlerFunc {
		return withCompleteProfile(authentication, profiles, 5*time.Second, func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
			if store == nil {
				writeProfileError(w, auth.ErrUnavailable)
				return
			}
			next(w, r, identity, record)
		})
	}

	mux.HandleFunc("GET /profile/interviews", handle(func(w http.ResponseWriter, r *http.Request, identity auth.Identity, record profile.Record) {
		companies, err := store.Interviews(r.Context(), identity.ID)
		if err != nil {
			writeProfileError(w, err)
			return
		}
		contactReady := record.DetailsShared && (record.LinkedInUsername != nil ||
			(record.ContactEmail != nil && !strings.EqualFold(*record.ContactEmail, identity.Email)))
		writeJSON(w, struct {
			Companies    []profile.Company `json:"companies"`
			ContactReady bool              `json:"contactReady"`
		}{companies, contactReady})
	}))
	mux.HandleFunc("POST /profile/interviews", handle(func(w http.ResponseWriter, r *http.Request, identity auth.Identity, _ profile.Record) {
		mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || mediaType != "application/json" {
			writeJSONError(w, http.StatusUnsupportedMediaType, "Send the company name as JSON.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 2048)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var input struct {
			CompanyName *string `json:"companyName"`
		}
		if err := decoder.Decode(&input); err != nil || input.CompanyName == nil || decoder.Decode(new(any)) != io.EOF {
			writeJSONError(w, http.StatusBadRequest, "Send one company name.")
			return
		}
		company, err := store.AddInterview(r.Context(), identity.ID, nil, input.CompanyName)
		if err != nil {
			writeProfileError(w, err)
			return
		}
		writeJSON(w, company)
	}))
	mux.HandleFunc("PUT /profile/interviews/{id}", handle(func(w http.ResponseWriter, r *http.Request, identity auth.Identity, _ profile.Record) {
		id := r.PathValue("id")
		if !profile.ValidCompanyID(id) || r.ContentLength != 0 {
			writeProfileError(w, profile.ErrInvalidCompany)
			return
		}
		company, err := store.AddInterview(r.Context(), identity.ID, &id, nil)
		if err != nil {
			writeProfileError(w, err)
			return
		}
		writeJSON(w, company)
	}))
	mux.HandleFunc("DELETE /profile/interviews/{id}", handle(func(w http.ResponseWriter, r *http.Request, identity auth.Identity, _ profile.Record) {
		id := r.PathValue("id")
		if !profile.ValidCompanyID(id) || r.ContentLength != 0 {
			writeProfileError(w, profile.ErrInvalidCompany)
			return
		}
		if err := store.RemoveInterview(r.Context(), identity.ID, id); err != nil {
			writeProfileError(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	for _, path := range []string{"/profile/interviews", "/profile/interviews/{id}"} {
		mux.HandleFunc("OPTIONS "+path, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	}
}
