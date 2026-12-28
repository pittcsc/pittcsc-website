package auth

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

type Querier interface {
	QueryRow(context.Context, string, ...any) pgx.Row
	SendBatch(context.Context, *pgx.Batch) pgx.BatchResults
}
type PostgresSessions struct{ DB Querier }

// Read only Supabase-managed records. Auth remains the sole owner of session
// creation, refresh, and deletion. Check the current email as well as JWT claims.
const sessionSQL = `
		select u.id::text, u.email
		from auth.sessions s join auth.users u on u.id = s.user_id
		where s.id = $1::uuid and u.id = $2::uuid
		  and (s.not_after is null or s.not_after > now())
		  and u.email_confirmed_at is not null
		  and (u.banned_until is null or u.banned_until <= now())
		  and u.deleted_at is null and not u.is_anonymous
	`

func (s PostgresSessions) Lookup(ctx context.Context, userID, sessionID string) (Identity, error) {
	return scanSession(s.DB.QueryRow(ctx, sessionSQL, sessionID, userID))
}

func (s PostgresSessions) LookupWith(ctx context.Context, userID, sessionID string, queue func(*pgx.Batch, string)) (Identity, error) {
	var identity Identity
	err := ErrUnavailable
	batch := new(pgx.Batch)
	// The session is read first. When it is refused, its error stops the batch
	// before any later result is read.
	batch.Queue(sessionSQL, sessionID, userID).QueryRow(func(row pgx.Row) error {
		identity, err = scanSession(row)
		return err
	})
	queue(batch, userID)
	// A failure after the session was read belongs to the caller's own queries.
	_ = s.DB.SendBatch(ctx, batch).Close()
	return identity, err
}

func scanSession(row pgx.Row) (Identity, error) {
	var identity Identity
	err := row.Scan(&identity.ID, &identity.Email)
	if errors.Is(err, pgx.ErrNoRows) {
		return Identity{}, ErrUnauthorized
	}
	if err != nil {
		return Identity{}, ErrUnavailable
	}
	return identity, nil
}
