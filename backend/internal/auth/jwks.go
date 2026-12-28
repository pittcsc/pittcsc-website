package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"sync"
	"time"
)

type signingKey struct {
	algorithm string
	public    any
}

const (
	keyLifetime     = 10 * time.Minute
	refreshInterval = 5 * time.Second
	// Keys older than this are renewed in the background while still trusted.
	// The last attempt leaves enough time before expiry for its throttle to
	// clear, so a failed renewal cannot block the fetch that expiry requires.
	refreshAfter = keyLifetime / 2
	refreshUntil = keyLifetime - 2*refreshInterval
)

type keyCache struct {
	mu          sync.Mutex
	url         string
	client      *http.Client
	keys        map[string]signingKey
	expires     time.Time
	nextRefresh time.Time
	lastError   error
	refreshing  chan struct{} // Closed when the fetch in progress finishes.
	now         func() time.Time
}

// WarmKeys primes the public signing keys on startup. A failed warm-up
// leaves the first authenticated request free to retry immediately.
func (v *Verifier) WarmKeys(ctx context.Context) {
	c := v.keys
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.nextRefresh.IsZero() {
		return
	}
	now := c.now()
	if keys, err := c.fetch(ctx); err == nil && len(keys) > 0 {
		c.keys, c.expires = keys, now.Add(keyLifetime)
		c.nextRefresh = now.Add(refreshInterval)
	}
}

func (c *keyCache) lookup(ctx context.Context, kid, algorithm string) (any, error) {
	for {
		c.mu.Lock()
		now := c.now()
		key, found := c.keys[kid]
		if found && now.Before(c.expires) {
			fetched := c.expires.Add(-keyLifetime)
			if c.refreshing == nil && !now.Before(c.nextRefresh) &&
				!now.Before(fetched.Add(refreshAfter)) && now.Before(fetched.Add(refreshUntil)) {
				c.refresh(ctx, now)
			}
			c.mu.Unlock()
			if key.algorithm != algorithm {
				return nil, ErrUnauthorized
			}
			return key.public, nil
		}
		// Refresh on an unknown kid for rotation, bounded to one fetch every five
		// seconds so arbitrary headers cannot generate unbounded JWKS traffic.
		if c.refreshing == nil {
			if now.Before(c.nextRefresh) {
				err := c.lastError
				c.mu.Unlock()
				if err != nil {
					return nil, ErrUnavailable
				}
				return nil, ErrUnauthorized
			}
			c.refresh(ctx, now)
		}
		done := c.refreshing
		c.mu.Unlock()
		// Wait without the lock: requests whose key is still trusted must not
		// queue behind a slow fetch that any unverified token can start.
		select {
		case <-done:
		case <-ctx.Done():
			return nil, ErrUnavailable
		}
	}
}

// refresh starts the only fetch in progress. The caller must hold c.mu.
func (c *keyCache) refresh(ctx context.Context, now time.Time) {
	c.nextRefresh = now.Add(refreshInterval)
	done := make(chan struct{})
	c.refreshing = done
	// Other requests share this result, so one client disconnecting must not
	// cancel it. The HTTP client's timeout still bounds it.
	ctx = context.WithoutCancel(ctx)
	go func() {
		keys, err := c.fetch(ctx)
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.lastError = err; err == nil {
			c.keys, c.expires = keys, now.Add(keyLifetime)
		}
		c.refreshing = nil
		close(done)
	}()
}

func (c *keyCache) fetch(ctx context.Context) (map[string]signingKey, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.url, nil)
	if err != nil {
		return nil, ErrUnavailable
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, ErrUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, ErrUnavailable
	}
	var set struct {
		Keys []struct {
			Kid string `json:"kid"`
			Kty string `json:"kty"`
			Alg string `json:"alg"`
			Use string `json:"use"`
			Crv string `json:"crv"`
			X   string `json:"x"`
			Y   string `json:"y"`
			N   string `json:"n"`
			E   string `json:"e"`
		} `json:"keys"`
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	if err != nil || len(body) > 1<<20 || json.Unmarshal(body, &set) != nil {
		return nil, ErrUnavailable
	}
	keys := make(map[string]signingKey)
	for _, k := range set.Keys {
		if k.Kid == "" || (k.Use != "" && k.Use != "sig") {
			continue
		}
		var public any
		switch {
		case k.Kty == "EC" && k.Alg == "ES256" && k.Crv == "P-256":
			x, ex := base64.RawURLEncoding.DecodeString(k.X)
			y, ey := base64.RawURLEncoding.DecodeString(k.Y)
			if ex != nil || ey != nil || len(x) != 32 || len(y) != 32 {
				return nil, ErrUnavailable
			}
			pk := &ecdsa.PublicKey{Curve: elliptic.P256(), X: new(big.Int).SetBytes(x), Y: new(big.Int).SetBytes(y)}
			if !pk.Curve.IsOnCurve(pk.X, pk.Y) {
				return nil, ErrUnavailable
			}
			public = pk
		case k.Kty == "RSA" && k.Alg == "RS256":
			n, en := base64.RawURLEncoding.DecodeString(k.N)
			e, ee := base64.RawURLEncoding.DecodeString(k.E)
			if en != nil || ee != nil || len(e) == 0 || len(e) > 4 {
				return nil, ErrUnavailable
			}
			modulus, exponent := new(big.Int).SetBytes(n), new(big.Int).SetBytes(e).Int64()
			if modulus.BitLen() < 2048 || modulus.BitLen() > 8192 || exponent < 3 || exponent > 2147483647 || exponent%2 == 0 {
				return nil, ErrUnavailable
			}
			public = &rsa.PublicKey{N: modulus, E: int(exponent)}
		default:
			continue // Symmetric and unsupported keys are never trusted.
		}
		if _, duplicate := keys[k.Kid]; duplicate {
			return nil, ErrUnavailable
		}
		keys[k.Kid] = signingKey{algorithm: k.Alg, public: public}
	}
	if len(keys) == 0 {
		return nil, ErrUnavailable
	}
	return keys, nil
}
