package server

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

type interviewsStub struct {
	profilesStub
	actor  string
	writes int
}

func (s *interviewsStub) Interviews(_ context.Context, actor string) ([]profile.Company, error) {
	s.actor = actor
	return []profile.Company{}, nil
}

func (s *interviewsStub) AddInterview(_ context.Context, actor string, _, _ *string) (profile.Company, error) {
	s.actor = actor
	s.writes++
	return profile.Company{ID: fixtureMemberID, Name: "Example"}, nil
}

func (s *interviewsStub) RemoveInterview(_ context.Context, actor, _ string) error {
	s.actor = actor
	s.writes++
	return nil
}

func TestInterviewsRequireCompletedVerifiedOwner(t *testing.T) {
	for _, scenario := range []struct {
		name, method, path, token, body string
		incomplete                      bool
		roles                           []string
		status, writes                  int
	}{
		{name: "unsigned", method: "POST", token: "", body: `{"companyName":"Example"}`, status: 401},
		{name: "incomplete staff", method: "GET", token: "valid", incomplete: true, roles: []string{"staff", "member"}, status: 403},
		{name: "protected field", method: "POST", token: "valid", body: `{"companyName":"Example","userId":"someone-else"}`, status: 400},
		{name: "invalid company ID", method: "PUT", path: "/bad-id", token: "valid", status: 400},
		{name: "owner read", method: "GET", token: "valid", path: "?userId=someone-else", status: 200},
		{name: "owner add", method: "PUT", token: "valid", path: "/" + fixtureMemberID, status: 200, writes: 1},
		{name: "owner remove as alumni and staff", method: "DELETE", token: "valid", path: "/" + fixtureMemberID + "?userId=someone-else", roles: []string{"alumni", "member", "staff"}, status: 204, writes: 1},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			store := &interviewsStub{profilesStub: profilesStub{incomplete: scenario.incomplete, roles: scenario.roles}}
			req := httptest.NewRequest(scenario.method, "/profile/interviews"+scenario.path, strings.NewReader(scenario.body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+scenario.token)
			w := httptest.NewRecorder()
			NewHandler(nil, "http://localhost:8000", verifiedAuth(), store, nil, nil).ServeHTTP(w, req)
			if w.Code != scenario.status || store.writes != scenario.writes {
				t.Fatalf("expected status %d and %d writes, got %d and %d", scenario.status, scenario.writes, w.Code, store.writes)
			}
			if w.Code < 300 && (store.actor != "verified-owner" || w.Header().Get("Cache-Control") != "no-store") {
				t.Fatal("request did not use the verified owner or private cache policy")
			}
			if w.Code >= 400 && store.actor != "" {
				t.Fatal("denied request reached the store")
			}
		})
	}
}
