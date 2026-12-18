package events

import (
	"context"
	"errors"
	"net/mail"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/pittcsc/pittcsc-website/backend/internal/profile"
)

// GuestEvent exposes only the information a signed-out visitor needs.
type GuestEvent struct {
	Title        string `json:"title,omitempty"`
	Status       string `json:"status"`
	FoundryEvent bool   `json:"foundryEvent"`
}

type GuestInput struct {
	FirstName      string `json:"firstName"`
	LastName       string `json:"lastName"`
	GraduationYear int    `json:"graduationYear"`
	Email          string `json:"email"`
}

var ErrInvalidGuest = errors.New("invalid guest check-in fields")

func (input *GuestInput) normalize() error {
	for _, name := range []*string{&input.FirstName, &input.LastName} {
		*name = strings.TrimSpace(*name)
		if *name == "" || utf8.RuneCountInString(*name) > 100 || strings.ContainsFunc(*name, unicode.IsControl) {
			return ErrInvalidGuest
		}
	}
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	address, err := mail.ParseAddress(input.Email)
	local, domain, found := strings.Cut(input.Email, "@")
	if err != nil || address.Address != input.Email || !found || local == "" ||
		domain != "pitt.edu" || len(input.Email) > 254 || !profile.ValidGraduationYear(input.GraduationYear) {
		return ErrInvalidGuest
	}
	return nil
}

func (s Store) GuestEvent(ctx context.Context, eventID string) (GuestEvent, error) {
	if !uuidPattern.MatchString(eventID) {
		return GuestEvent{}, ErrNotFound
	}
	var event GuestEvent
	err := s.DB.QueryRow(ctx, `select case when foundry_event then '' else title end, status, foundry_event
		from csc.events where id = $1::uuid and status <> 'draft'`, eventID).
		Scan(&event.Title, &event.Status, &event.FoundryEvent)
	if errors.Is(err, pgx.ErrNoRows) {
		return GuestEvent{}, ErrNotFound
	}
	return event, err
}

func (s Store) GuestCheckIn(ctx context.Context, eventID string, input GuestInput) error {
	if !uuidPattern.MatchString(eventID) {
		return ErrNotFound
	}
	if err := input.normalize(); err != nil {
		return err
	}
	tx, err := s.DB.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	// Match member check-in's event lock: cancellation and edits to the
	// Foundry flag must serialize with the availability check and insert.
	var status string
	var foundry bool
	err = tx.QueryRow(ctx, `select status, foundry_event from csc.events
		where id = $1::uuid and status <> 'draft' for share`, eventID).Scan(&status, &foundry)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if status != "active" {
		return ErrCancelled
	}
	if foundry {
		return ErrIneligible
	}
	_, err = tx.Exec(ctx, `insert into csc.guest_attendance (event_id, first_name, last_name, graduation_year, email)
		values ($1::uuid, $2, $3, $4, $5) on conflict (event_id, email) do nothing`,
		eventID, input.FirstName, input.LastName, input.GraduationYear, input.Email)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
