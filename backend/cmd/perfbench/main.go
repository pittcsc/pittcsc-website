// Command perfbench measures the real API handler against a disposable local
// database (see scripts/perf/db.sh). It signs its own test tokens and refuses
// any database that is not on loopback.
package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"runtime"
	"runtime/pprof"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pittcsc/pittcsc-website/backend/internal/auth"
	"github.com/pittcsc/pittcsc-website/backend/internal/events"
	"github.com/pittcsc/pittcsc-website/backend/internal/points"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
	"github.com/pittcsc/pittcsc-website/backend/internal/roles"
	"github.com/pittcsc/pittcsc-website/backend/internal/server"
)

type route struct {
	name, path string
	viewer     int // Index into viewers; 0 is a staff member.
}

type result struct {
	Name        string  `json:"name"`
	Concurrency int     `json:"concurrency"`
	Requests    int     `json:"requests"`
	P50         float64 `json:"p50ms"`
	// Omitted when fewer than five samples lie above the percentile.
	P95 float64 `json:"p95ms,omitempty"`
	P99 float64 `json:"p99ms,omitempty"`
	// Spread is (max-min)/median of the per-round p50, with -repeat above 1.
	Spread     float64 `json:"p50Spread,omitempty"`
	RPS        float64 `json:"rps"`
	Bytes      int     `json:"bytes"`
	Allocs     uint64  `json:"allocsPerOp,omitempty"`
	AllocBytes uint64  `json:"allocBytesPerOp,omitempty"`
	RoundTrips float64 `json:"dbRoundTrips,omitempty"`
}

func must[T any](value T, err error) T {
	if err != nil {
		log.Fatal(err)
	}
	return value
}

// proxy forwards Postgres traffic, adding rtt/2 each way and counting client
// flights (a write burst after a server reply), i.e. network round trips summed
// over connections: queries run in parallel count once each. It models latency
// only, not bandwidth or TCP slow start, so large bodies look cheaper than they are.
func proxy(target string, rtt time.Duration, flights *atomic.Int64) string {
	listener := must(net.Listen("tcp", "127.0.0.1:0"))
	go func() {
		for {
			client, err := listener.Accept()
			if err != nil {
				return
			}
			upstream := must(net.Dial("tcp", target))
			var awaiting atomic.Bool
			type packet struct {
				due  time.Time
				data []byte
			}
			pipe := func(dst, src net.Conn, outbound bool) {
				queue := make(chan packet, 1024)
				go func() {
					for p := range queue {
						// Sleeps overshoot by up to a millisecond; spin through the last one.
						time.Sleep(time.Until(p.due) - time.Millisecond)
						for time.Now().Before(p.due) {
							runtime.Gosched()
						}
						_, _ = dst.Write(p.data)
					}
					_ = dst.Close()
				}()
				buffer := make([]byte, 256<<10)
				for {
					n, err := src.Read(buffer)
					if n > 0 {
						if outbound && awaiting.CompareAndSwap(false, true) {
							flights.Add(1)
						} else if !outbound {
							awaiting.Store(false)
						}
						queue <- packet{time.Now().Add(rtt / 2), slices.Clone(buffer[:n])}
					}
					if err != nil {
						close(queue)
						return
					}
				}
			}
			go pipe(upstream, client, true)
			go pipe(client, upstream, false)
		}
	}()
	return listener.Addr().String()
}

// sink discards a response so allocation counts exclude recorder buffers.
type sink struct {
	header http.Header
	code   int
}

func (s *sink) Header() http.Header         { return s.header }
func (s *sink) WriteHeader(code int)        { s.code = code }
func (s *sink) Write(b []byte) (int, error) { return len(b), nil }

// signer issues access tokens the real verifier accepts, from a local key.
type signer struct {
	key    *ecdsa.PrivateKey
	issuer string
}

func newSigner() signer {
	key := must(ecdsa.GenerateKey(elliptic.P256(), rand.Reader))
	encode := func(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }
	x, y := make([]byte, 32), make([]byte, 32)
	key.X.FillBytes(x)
	key.Y.FillBytes(y)
	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{
			"kid": "perf", "kty": "EC", "alg": "ES256", "use": "sig", "crv": "P-256", "x": encode(x), "y": encode(y)}}})
	}))
	return signer{key, jwks.URL + "/auth/v1"}
}

func (s signer) bearer(userID, sessionID, email string, lifetime time.Duration) string {
	token := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.MapClaims{"iss": s.issuer, "aud": "authenticated", "sub": userID,
		"session_id": sessionID, "role": "authenticated", "email": email, "iat": time.Now().Add(-time.Hour).Unix(), "exp": time.Now().Add(lifetime).Unix()})
	token.Header["kid"] = "perf"
	return "Bearer " + must(token.SignedString(s.key))
}

func (s signer) handler(pool *pgxpool.Pool) http.Handler {
	verifier := must(auth.NewVerifier(s.issuer, auth.PostgresSessions{DB: pool}))
	return server.NewHandler(pool, frontendOrigin, verifier, profile.Store{DB: pool}, roles.Store{DB: pool},
		events.Store{DB: pool, CalendarID: "perf"}, points.Store{DB: pool})
}

const frontendOrigin = "http://localhost:8000"

func main() {
	database := flag.String("db", "postgres://postgres:perf-local-only@127.0.0.1:55432/perf_800?sslmode=disable", "loopback benchmark database")
	rtt := flag.Duration("rtt", 0, "simulated API-to-database network round trip")
	filter := flag.String("run", "", "regexp of route names")
	budget := flag.Duration("time", 700*time.Millisecond, "measured time per route, concurrency, and round")
	minimum := flag.Int("min", 100, "keep measuring past -time, up to 10 times as long, until this many samples exist")
	repeat := flag.Int("repeat", 1, "rounds over all routes; reports the median p50 and its spread")
	levels := flag.String("c", "1,16", "comma-separated concurrency levels")
	cpuFile := flag.String("cpuprofile", "", "write a handler-only CPU profile")
	memFile := flag.String("memprofile", "", "write an allocation profile")
	output := flag.String("json", "", "write results as JSON")
	dump := flag.String("dump", "", "write each response body to this directory, for equivalence checks")
	record := flag.String("record", "", "run the equivalence requests of equiv.sh, which modify the database, and write them here")
	diff := flag.String("diff", "", "compare recordings: base,base-again,candidate")
	flag.Parse()
	if *diff != "" {
		os.Exit(diffRecordings(strings.Split(*diff, ",")))
	}

	config := must(pgxpool.ParseConfig(*database))
	if ip := net.ParseIP(config.ConnConfig.Host); ip == nil || !ip.IsLoopback() {
		log.Fatal("perfbench only runs against a loopback database")
	}
	config.MaxConns = 5 // Matches cmd/api.
	ctx := context.Background()
	proxied := config.Copy()
	// The direct pool keeps the proxy's copying and scheduling out of allocation
	// counts, profiles, and timings that need no simulated latency.
	direct := must(pgxpool.NewWithConfig(ctx, config))
	defer direct.Close()
	signer := newSigner()
	handler := signer.handler(direct)
	if *record != "" {
		recordEquivalence(ctx, direct, handler, signer, *record)
		return
	}
	var flights atomic.Int64
	address := proxy(fmt.Sprintf("%s:%d", config.ConnConfig.Host, config.ConnConfig.Port), *rtt, &flights)
	host, port, _ := net.SplitHostPort(address)
	proxied.ConnConfig.Host = host
	_, _ = fmt.Sscan(port, &proxied.ConnConfig.Port)
	proxied.ConnConfig.Fallbacks = nil
	proxiedPool := must(pgxpool.NewWithConfig(ctx, proxied))
	defer proxiedPool.Close()
	proxiedHandler := signer.handler(proxiedPool)

	var member, avatar, candidate, asset, event string
	if err := direct.QueryRow(ctx, `select md5('user:4')::uuid::text,
		md5('user:2')::uuid::text, md5('user:7')::uuid::text, md5('resume:7')::uuid::text,
		(select event_id::text from csc.attendance group by event_id order by count(*) desc, event_id limit 1)`).
		Scan(&member, &avatar, &candidate, &asset, &event); err != nil {
		log.Fatal(err)
	}
	// Viewer 0 is staff. Viewer 1 is the staff member with the most reviews the
	// directory can show, so reviewedByMe does not measure an empty result.
	viewers := []string{}
	for _, query := range []string{`select md5('user:1')::uuid`, `select r.created_by from csc.visible_resume_reviews r
		join csc.profiles p on p.auth_user_id = r.candidate_user_id and p.details_shared and p.resume_shared
		join csc.user_roles s on s.auth_user_id = r.created_by and s.role = 'staff'
		group by r.created_by order by count(*) desc, r.created_by limit 1`} {
		var userID, sessionID, email string
		if err := direct.QueryRow(ctx, `select u.id::text, s.id::text, u.email from auth.users u
			join auth.sessions s on s.user_id = u.id where u.id = (`+query+`) limit 1`).Scan(&userID, &sessionID, &email); err != nil {
			log.Fatal(err)
		}
		viewers = append(viewers, signer.bearer(userID, sessionID, email, 24*time.Hour))
	}

	routes := []route{
		{"session", "/auth/session", 0},
		{"profile", "/profile", 0},
		{"directory", "/members", 0},
		{"directory_search", "/members?q=perfson01", 0},
		{"directory_resumes", "/members?hasResume=1", 0},
		{"directory_resumes_mine", "/members?hasResume=1&reviewedByMe=1", 1},
		{"member", "/members/" + member, 0},
		{"member_avatar", "/members/" + avatar + "/avatar", 0},
		{"review", "/members/" + candidate + "/resume-review", 0},
		{"review_pdf", "/members/" + candidate + "/resume-review/pdf/" + asset, 0},
		{"companies", "/companies?q=goo", 0},
		{"points_me", "/points/me", 0},
		{"leaderboard_7d", "/points/leaderboard?period=7d", 0},
		{"leaderboard_all", "/points/leaderboard?period=all", 0},
		{"foundry", "/points/foundry", 0},
		{"events_upcoming", "/events/upcoming", 0},
		{"staff_users", "/staff/users", 0},
		{"staff_attendance", "/staff/attendance", 0},
		{"staff_claims", "/staff/points/claims", 0},
		{"staff_summary", "/staff/points/summary", 0},
		{"staff_semester", "/staff/events/semester", 0},
		{"staff_event_attendance", "/staff/events/" + event + "/attendance", 0},
	}
	pattern := regexp.MustCompile(*filter)
	routes = slices.DeleteFunc(routes, func(r route) bool { return !pattern.MatchString(r.name) })
	request := func(base string, r route) *http.Request {
		request := must(http.NewRequest(http.MethodGet, base+r.path, nil))
		request.Header.Set("Authorization", viewers[r.viewer])
		return request
	}
	call := func(handler http.Handler, r route) {
		handler.ServeHTTP(&sink{header: http.Header{}}, request("", r))
	}

	// Handler-only pass: warm caches, check status, count allocations and round trips.
	alloc := map[string]result{}
	for _, r := range routes {
		for range 8 {
			call(handler, r)
			call(proxiedHandler, r)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request("", r))
		if response.Code != http.StatusOK {
			log.Fatalf("%s: HTTP %d %s", r.name, response.Code, response.Body)
		}
		if strings.HasPrefix(r.path, "/members?") && strings.Contains(response.Body.String(), `"total":0`) {
			log.Fatalf("%s: the fixtures return no members, so its timing would mean nothing", r.name)
		}
		if *dump != "" {
			if err := os.WriteFile(*dump+"/"+r.name, response.Body.Bytes(), 0o600); err != nil {
				log.Fatal(err)
			}
		}
		const n = 20
		var before, after runtime.MemStats
		runtime.ReadMemStats(&before)
		for range n {
			call(handler, r)
		}
		runtime.ReadMemStats(&after)
		flights.Store(0)
		for range n {
			call(proxiedHandler, r)
		}
		alloc[r.name] = result{Bytes: response.Body.Len(), Allocs: (after.Mallocs - before.Mallocs) / n,
			AllocBytes: (after.TotalAlloc - before.TotalAlloc) / n, RoundTrips: float64(flights.Load()) / n}
	}
	if *cpuFile != "" {
		file := must(os.Create(*cpuFile))
		if err := pprof.StartCPUProfile(file); err != nil {
			log.Fatal(err)
		}
		for _, r := range routes {
			for start := time.Now(); time.Since(start) < *budget; {
				call(handler, r)
			}
		}
		pprof.StopCPUProfile()
		_ = file.Close()
	}
	if *memFile != "" {
		file := must(os.Create(*memFile))
		_ = pprof.Lookup("allocs").WriteTo(file, 0)
		_ = file.Close()
	}

	served := handler
	if *rtt > 0 {
		served = proxiedHandler
	}
	api := httptest.NewServer(served)
	defer api.Close()
	client := &http.Client{Transport: &http.Transport{MaxIdleConnsPerHost: 64}}
	// load sends requests from c clients until the budget and sample count are met.
	load := func(r route, c, minimum int, budget time.Duration) ([]float64, float64) {
		var mu sync.Mutex
		var samples []float64
		var total atomic.Int64
		var wait sync.WaitGroup
		start := time.Now()
		for range c {
			wait.Go(func() {
				var own []float64
				for elapsed := time.Duration(0); elapsed < budget || (total.Load() < int64(minimum) && elapsed < 10*budget); elapsed = time.Since(start) {
					began := time.Now()
					response, err := client.Do(request(api.URL, r))
					if err != nil {
						log.Fatal(err)
					}
					_, _ = io.Copy(io.Discard, response.Body)
					_ = response.Body.Close()
					if response.StatusCode != http.StatusOK {
						log.Fatalf("%s: HTTP %d", r.name, response.StatusCode)
					}
					own = append(own, float64(time.Since(began).Microseconds())/1000)
					total.Add(1)
				}
				mu.Lock()
				samples = append(samples, own...)
				mu.Unlock()
			})
		}
		wait.Wait()
		return samples, time.Since(start).Seconds()
	}
	quantile := func(sorted []float64, q float64) float64 {
		if float64(len(sorted))*(1-q) < 4.999 {
			return 0
		}
		return sorted[int(q*float64(len(sorted)-1))]
	}
	concurrency := []int{}
	for level := range strings.SplitSeq(*levels, ",") {
		concurrency = append(concurrency, must(strconv.Atoi(level)))
	}
	type key struct {
		name string
		c    int
	}
	samples, medians, seconds := map[key][]float64{}, map[key][]float64{}, map[key]float64{}
	for range *repeat {
		for _, r := range routes {
			for _, c := range concurrency {
				// Prepare statements and settle plans on every pooled connection first.
				load(r, c, 12*min(c, 5), time.Millisecond*20)
				own, elapsed := load(r, c, *minimum, *budget)
				slices.Sort(own)
				k := key{r.name, c}
				samples[k] = append(samples[k], own...)
				medians[k] = append(medians[k], own[len(own)/2])
				seconds[k] += elapsed
			}
		}
	}
	var results []result
	fmt.Printf("%-24s %3s %7s %9s %7s %9s %9s %9s %9s %7s %4s\n", "route", "c", "n", "p50ms", "spread", "p95ms", "p99ms", "rps", "bytes", "allocs", "rt")
	for _, r := range routes {
		for _, c := range concurrency {
			k := key{r.name, c}
			pooled, rounds := samples[k], medians[k]
			slices.Sort(pooled)
			slices.Sort(rounds)
			item := alloc[r.name]
			item.Name, item.Concurrency, item.Requests = r.name, c, len(pooled)
			item.P50, item.P95, item.P99, item.RPS = rounds[len(rounds)/2], quantile(pooled, .95), quantile(pooled, .99), float64(len(pooled))/seconds[k]
			item.Spread = (rounds[len(rounds)-1] - rounds[0]) / item.P50
			results = append(results, item)
			fmt.Printf("%-24s %3d %7d %9.2f %6.0f%% %9.2f %9.2f %9.0f %9d %7d %4.1f\n", item.Name, c, item.Requests, item.P50, 100*item.Spread, item.P95, item.P99, item.RPS, item.Bytes, item.Allocs, item.RoundTrips)
		}
	}
	if *output != "" {
		if err := os.WriteFile(*output, must(json.MarshalIndent(results, "", "  ")), 0o644); err != nil {
			log.Fatal(err)
		}
	}
}
