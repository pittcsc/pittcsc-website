package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

var devPittEmail = regexp.MustCompile(`^[a-z0-9][a-z0-9._%+-]*@pitt\.edu$`)

// DevLoginConfig enables the local-only magic-link helper route when all
// endpoints are loopback and an explicit local dev key is supplied in memory.
type DevLoginConfig struct {
	Enabled        bool
	AuthURL        string
	ServiceRoleKey string
	HTTPClient     *http.Client
}

// IsLoopbackOrigin reports whether rawURL is an http:// URL targeting loopback.
func IsLoopbackOrigin(rawURL string) bool {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Scheme != "http" || u.Hostname() == "" || u.User != nil {
		return false
	}
	return isLoopbackHost(u.Hostname())
}

func isLoopbackHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

func (c DevLoginConfig) active() bool {
	return c.Enabled && strings.TrimSpace(c.ServiceRoleKey) != "" && IsLoopbackOrigin(c.AuthURL)
}

func registerDevRoutes(mux *http.ServeMux, cfg DevLoginConfig) {
	if !cfg.active() {
		return
	}
	client := cfg.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: 5 * time.Second}
	}
	authBase := strings.TrimRight(strings.TrimSpace(cfg.AuthURL), "/")

	mux.HandleFunc("OPTIONS /dev/login", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /dev/login", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")

		mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || mediaType != "application/json" {
			writeJSONError(w, http.StatusUnsupportedMediaType, "Send email as JSON.")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var req *struct {
			Email string `json:"email"`
		}
		if err := decoder.Decode(&req); err != nil || req == nil {
			writeJSONError(w, http.StatusBadRequest, "Send a valid JSON object with an email field.")
			return
		}
		if err := decoder.Decode(new(any)); err != io.EOF {
			writeJSONError(w, http.StatusBadRequest, "Send one JSON object.")
			return
		}
		email := strings.ToLower(strings.TrimSpace(req.Email))
		if !devPittEmail.MatchString(email) {
			writeJSONError(w, http.StatusBadRequest, "Provide a valid @pitt.edu email address.")
			return
		}

		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		payload, _ := json.Marshal(map[string]string{
			"type":  "magiclink",
			"email": email,
		})
		upstreamReq, err := http.NewRequestWithContext(ctx, http.MethodPost, authBase+"/admin/generate_link", bytes.NewReader(payload))
		if err != nil {
			writeJSONError(w, http.StatusServiceUnavailable, "Local dev login is unavailable.")
			return
		}
		upstreamReq.Header.Set("Content-Type", "application/json")
		upstreamReq.Header.Set("apikey", cfg.ServiceRoleKey)
		upstreamReq.Header.Set("Authorization", "Bearer "+cfg.ServiceRoleKey)

		resp, err := client.Do(upstreamReq)
		if err != nil {
			writeJSONError(w, http.StatusServiceUnavailable, "Local Supabase Auth is unavailable.")
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			writeJSONError(w, http.StatusBadGateway, "Local Supabase Auth could not generate a dev sign-in link.")
			return
		}

		var linkResp struct {
			HashedToken      string `json:"hashed_token"`
			VerificationType string `json:"verification_type"`
			Properties       struct {
				HashedToken      string `json:"hashed_token"`
				VerificationType string `json:"verification_type"`
			} `json:"properties"`
		}
		if err := json.NewDecoder(io.LimitReader(resp.Body, 32*1024)).Decode(&linkResp); err != nil {
			writeJSONError(w, http.StatusBadGateway, "Unexpected response from local Supabase Auth.")
			return
		}
		tokenHash := strings.TrimSpace(linkResp.HashedToken)
		if tokenHash == "" {
			tokenHash = strings.TrimSpace(linkResp.Properties.HashedToken)
		}
		if tokenHash == "" {
			writeJSONError(w, http.StatusBadGateway, "Local Supabase Auth did not return a token hash.")
			return
		}
		verificationType := strings.TrimSpace(linkResp.VerificationType)
		if verificationType == "" {
			verificationType = strings.TrimSpace(linkResp.Properties.VerificationType)
		}
		if verificationType == "" {
			verificationType = "magiclink"
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"email":            email,
			"tokenHash":        tokenHash,
			"verificationType": verificationType,
		})
	})
}
