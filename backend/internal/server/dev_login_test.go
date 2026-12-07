package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDevLoginDisabledByDefault(t *testing.T) {
	handler := NewHandler(nil, "http://localhost:8000", nil, nil, nil, nil)
	res := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/dev/login", strings.NewReader(`{"email":"csc-demo-member@pitt.edu"}`))
	req.Header.Set("Content-Type", "application/json")
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when dev login is disabled, got %d", res.Code)
	}
}

func TestDevLoginRefusesNonLoopbackAuthURL(t *testing.T) {
	handler := NewHandlerWithDevLogin(nil, "http://localhost:8000", nil, nil, nil, nil, nil, DevLoginConfig{
		Enabled:        true,
		AuthURL:        "https://example.supabase.co/auth/v1",
		ServiceRoleKey: "secret",
	})
	res := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/dev/login", strings.NewReader(`{"email":"csc-demo-member@pitt.edu"}`))
	req.Header.Set("Content-Type", "application/json")
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for nonlocal AuthURL, got %d", res.Code)
	}
}

func TestDevLoginValidationAndTokenHash(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/auth/v1/admin/generate_link" {
			t.Fatalf("unexpected path %s", r.URL.Path)
		}
		if r.Header.Get("apikey") != "local-key" || r.Header.Get("Authorization") != "Bearer local-key" {
			t.Fatal("missing local service key headers")
		}
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Fatalf("decode upstream body: %v", err)
		}
		if body["type"] != "magiclink" || body["email"] != "csc-demo-member@pitt.edu" {
			t.Fatalf("unexpected upstream payload %#v", body)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"properties": map[string]string{"hashed_token": "hash-123"},
		})
	}))
	defer upstream.Close()

	handler := NewHandlerWithDevLogin(nil, "http://localhost:8000", nil, nil, nil, nil, nil, DevLoginConfig{
		Enabled:        true,
		AuthURL:        upstream.URL + "/auth/v1",
		ServiceRoleKey: "local-key",
		HTTPClient:     upstream.Client(),
	})

	t.Run("rejects non-pitt email", func(t *testing.T) {
		res := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/dev/login", strings.NewReader(`{"email":"user@example.com"}`))
		req.Header.Set("Content-Type", "application/json")
		handler.ServeHTTP(res, req)
		if res.Code != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d", res.Code)
		}
	})

	t.Run("returns tokenHash for valid pitt email", func(t *testing.T) {
		res := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/dev/login", strings.NewReader(`{"email":"  CSC-DEMO-MEMBER@PITT.EDU "}`))
		req.Header.Set("Content-Type", "application/json")
		handler.ServeHTTP(res, req)
		if res.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", res.Code, res.Body.String())
		}
		if res.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("expected Cache-Control: no-store")
		}
		var out map[string]string
		if err := json.Unmarshal(res.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if out["email"] != "csc-demo-member@pitt.edu" || out["tokenHash"] != "hash-123" || out["verificationType"] != "magiclink" {
			t.Fatalf("unexpected response %#v", out)
		}
	})
}
