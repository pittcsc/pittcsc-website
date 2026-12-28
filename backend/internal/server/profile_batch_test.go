package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

// batchAuthStub answers the queued profile read with the session check, as the
// real verifier does, and skips it when the session is refused.
type batchAuthStub struct{ err error }

func (a batchAuthStub) Authenticate(context.Context, string) (auth.Identity, error) {
	panic("the batched path was not used")
}

func (a batchAuthStub) AuthenticateWith(_ context.Context, _ string, queue func(*pgx.Batch, string)) (auth.Identity, error) {
	batch := new(pgx.Batch)
	queue(batch, "user")
	if a.err != nil {
		return auth.Identity{}, a.err
	}
	return auth.Identity{ID: "user", Email: "student@pitt.edu"}, batch.QueuedQueries[0].Fn(nil)
}

type batchProfilesStub struct {
	profilesStub
	found   bool
	readErr error
	created int
}

func (s *batchProfilesStub) QueueGet(batch *pgx.Batch, _ string, read func(profile.Record, bool, error)) {
	batch.Queue("select").Fn = func(pgx.BatchResults) error {
		read(profile.Record{Majors: []string{}, Complete: true}, s.found, s.readErr)
		return nil
	}
}

func (s *batchProfilesStub) GetOrCreate(ctx context.Context, id string) (profile.Record, error) {
	s.created++
	return s.profilesStub.GetOrCreate(ctx, id)
}

func TestSessionAndProfileInOneRoundTrip(t *testing.T) {
	for _, tc := range []struct {
		name    string
		authErr error
		found   bool
		readErr error
		status  int
		created int
	}{
		{"existing member", nil, true, nil, http.StatusOK, 0},
		{"first use creates the profile", nil, false, nil, http.StatusOK, 1},
		{"suspended", nil, true, profile.ErrSuspended, http.StatusForbidden, 0},
		{"refused session wins over suspension", auth.ErrUnauthorized, true, profile.ErrSuspended, http.StatusUnauthorized, 0},
		{"refused session never creates a profile", auth.ErrUnauthorized, false, nil, http.StatusUnauthorized, 0},
		{"unavailable", auth.ErrUnavailable, false, nil, http.StatusServiceUnavailable, 0},
	} {
		for _, path := range []string{"/auth/session", "/profile"} {
			t.Run(tc.name+path, func(t *testing.T) {
				profiles := &batchProfilesStub{found: tc.found, readErr: tc.readErr}
				handler := NewHandler(nil, "", batchAuthStub{tc.authErr}, profiles, nil, nil)
				response := httptest.NewRecorder()
				handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
				if response.Code != tc.status || profiles.created != tc.created {
					t.Fatalf("status %d, profiles created %d", response.Code, profiles.created)
				}
			})
		}
	}
}
