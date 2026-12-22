package server

import (
	"context"
	"net/http"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type companyStore interface {
	SearchCompanies(context.Context, string) (profile.CompanySearch, error)
}

func registerCompanyRoutes(mux *http.ServeMux, authentication authenticator, profiles profileStore) {
	store, _ := profiles.(companyStore)
	// Profile editing also uses company lookup before setup is complete.
	mux.HandleFunc("GET /companies", withProfile(authentication, profiles, 5*time.Second, func(w http.ResponseWriter, r *http.Request, _ auth.Identity, _ profile.Record) {
		if store == nil {
			writeProfileError(w, auth.ErrUnavailable)
			return
		}
		result, err := store.SearchCompanies(r.Context(), r.URL.Query().Get("q"))
		if err != nil {
			writeProfileError(w, err)
			return
		}
		writeJSON(w, result)
	}))
	mux.HandleFunc("OPTIONS /companies", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
}
