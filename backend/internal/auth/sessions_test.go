package auth

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"
)

type scanFunc func(...any) error

func (f scanFunc) Scan(dest ...any) error { return f(dest...) }

type batchDB struct {
	Querier
	rows []scanFunc
	err  error
}

func (d batchDB) SendBatch(_ context.Context, batch *pgx.Batch) pgx.BatchResults {
	return &batchResults{batch: batch, rows: d.rows, err: d.err}
}

// batchResults follows pgx: callbacks run in order until one fails, and none
// run when the batch could not be sent.
type batchResults struct {
	pgx.BatchResults
	batch *pgx.Batch
	rows  []scanFunc
	err   error
}

func (r *batchResults) QueryRow() pgx.Row {
	row := r.rows[0]
	r.rows = r.rows[1:]
	return row
}

func (r *batchResults) Close() error {
	for _, query := range r.batch.QueuedQueries {
		if r.err == nil {
			r.err = query.Fn(r)
		}
	}
	return r.err
}

func TestBatchedSessionLookup(t *testing.T) {
	down := errors.New("connection lost")
	valid := func(dest ...any) error {
		*dest[0].(*string), *dest[1].(*string) = "user", "student@pitt.edu"
		return nil
	}
	fails := func(err error) scanFunc { return func(...any) error { return err } }
	for _, tc := range []struct {
		name      string
		rows      []scanFunc
		sendErr   error
		want      error
		extraRead bool
	}{
		{"valid session", []scanFunc{valid, fails(nil)}, nil, nil, true},
		{"refused session hides the other result", []scanFunc{fails(pgx.ErrNoRows), fails(nil)}, nil, ErrUnauthorized, false},
		{"refused session wins over a failed query", []scanFunc{fails(pgx.ErrNoRows), fails(down)}, nil, ErrUnauthorized, false},
		{"failed query does not refuse a valid session", []scanFunc{valid, fails(down)}, nil, nil, true},
		{"failed session read", []scanFunc{fails(down), fails(nil)}, nil, ErrUnavailable, false},
		{"unsent batch", nil, down, ErrUnavailable, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			extraRead := false
			identity, err := PostgresSessions{DB: batchDB{rows: tc.rows, err: tc.sendErr}}.LookupWith(t.Context(), "user", "session", func(batch *pgx.Batch, userID string) {
				if userID != "user" {
					t.Fatalf("queued for %q", userID)
				}
				batch.Queue("select").QueryRow(func(row pgx.Row) error { extraRead = true; return row.Scan() })
			})
			if !errors.Is(err, tc.want) || extraRead != tc.extraRead || (err != nil && identity != Identity{}) {
				t.Fatalf("identity %v, error %v, other result read %v", identity, err, extraRead)
			}
		})
	}
}
