package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
	"github.com/pittcsc/pittcsc-website/backend/internal/resumereview"
)

type databasePinger interface {
	Ping(context.Context) error
}

type authenticator interface {
	Authenticate(context.Context, string) (auth.Identity, error)
}

// NewHandler serves public readiness and private, authenticated account routes.
func NewHandler(db databasePinger, frontendOrigin string, authentication authenticator, profiles profileStore, roleChanges roleStore, eventRecords eventStore, pointRecords ...pointStore) http.Handler {
	var pointRecord pointStore
	if len(pointRecords) > 0 {
		pointRecord = pointRecords[0]
	}
	return NewHandlerWithDevLogin(db, frontendOrigin, authentication, profiles, roleChanges, eventRecords, pointRecord, DevLoginConfig{})
}

// NewHandlerWithDevLogin builds the API handler and optionally mounts local-only dev routes.
func NewHandlerWithDevLogin(db databasePinger, frontendOrigin string, authentication authenticator, profiles profileStore, roleChanges roleStore, eventRecords eventStore, pointRecord pointStore, devLogin DevLoginConfig) http.Handler {
	var reviewRecord resumeReviewStore
	if pool, ok := db.(*pgxpool.Pool); ok && pool != nil {
		reviewRecord = resumereview.Store{DB: pool}
	}
	return newHandler(db, frontendOrigin, authentication, profiles, roleChanges, eventRecords, pointRecord, reviewRecord, devLogin)
}

func newHandler(db databasePinger, frontendOrigin string, authentication authenticator, profiles profileStore, roleChanges roleStore, eventRecords eventStore, pointRecord pointStore, reviewRecord resumeReviewStore, devLogin ...DevLoginConfig) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if err := db.Ping(ctx); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			_ = json.NewEncoder(w).Encode(map[string]string{
				"status": "unavailable", "database": "unavailable",
			})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{
			"status": "ok", "database": "connected",
		})
	})
	mux.HandleFunc("OPTIONS /health", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	// The deploy workflow compares this with the commit it asked the host to
	// deploy. Render sets RENDER_GIT_COMMIT; elsewhere the value is empty.
	commit := os.Getenv("RENDER_GIT_COMMIT")
	mux.HandleFunc("GET /version", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(map[string]string{"commit": commit})
	})
	mux.HandleFunc("GET /auth/session", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		var identity auth.Identity
		var loadProfile func() (profile.Record, error)
		err := auth.ErrUnavailable
		if authentication != nil && len(r.Header.Values("Authorization")) <= 1 {
			identity, loadProfile, err = authenticateProfile(ctx, authentication, profiles, r.Header.Get("Authorization"))
		} else if len(r.Header.Values("Authorization")) > 1 {
			err = auth.ErrUnauthorized
		}
		if err != nil {
			status, message := http.StatusServiceUnavailable, "Authentication is temporarily unavailable. Try again."
			if errors.Is(err, auth.ErrUnauthorized) {
				status, message = http.StatusUnauthorized, "Please sign in again."
				w.Header().Set("WWW-Authenticate", "Bearer")
			}
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
			return
		}
		roles := []string{}
		complete := false
		if profiles != nil {
			record, err := loadProfile()
			if err != nil {
				writeProfileError(w, err)
				return
			}
			if record.Roles != nil {
				roles = record.Roles
			}
			complete = record.Complete
		}
		_ = json.NewEncoder(w).Encode(struct {
			auth.Identity
			Roles    []string `json:"roles"`
			Complete bool     `json:"complete"`
		}{identity, roles, complete})
	})
	mux.HandleFunc("OPTIONS /auth/session", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	registerProfileRoutes(mux, authentication, profiles)
	registerAssetRoutes(mux, authentication, profiles)
	registerDirectoryRoutes(mux, authentication, profiles)
	registerCompanyRoutes(mux, authentication, profiles)
	registerInterviewRoutes(mux, authentication, profiles)
	registerStaffRoutes(mux, authentication, profiles, roleChanges)
	registerEventRoutes(mux, frontendOrigin, authentication, profiles, eventRecords)
	registerPointRoutes(mux, authentication, profiles, pointRecord)
	registerResumeReviewRoutes(mux, authentication, profiles, reviewRecord)
	if len(devLogin) > 0 {
		registerDevRoutes(mux, devLogin[0])
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Add("Vary", "Origin")
		// The dashboard relies on this header: a fetch with cache "no-store" would
		// also make browsers ignore the cached preflight.
		w.Header().Set("Cache-Control", "no-store")
		if origin := r.Header.Get("Origin"); origin != "" && origin == frontendOrigin {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, PUT, POST, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			// Every authenticated call needs a preflight. Chrome caps this at two hours.
			w.Header().Set("Access-Control-Max-Age", "7200")
		}
		mux.ServeHTTP(w, r)
	})
}
