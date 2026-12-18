package server

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/pittcsc/pittcsc-website/backend/internal/events"
)

type guestAttendanceStore interface {
	GuestEvent(context.Context, string) (events.GuestEvent, error)
	GuestCheckIn(context.Context, string, events.GuestInput) error
}

func registerGuestAttendanceRoutes(mux *http.ServeMux, store guestAttendanceStore) {
	const path = "/attendance/{id}/guest"
	mux.HandleFunc("OPTIONS "+path, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		event, err := store.GuestEvent(ctx, r.PathValue("id"))
		if err != nil {
			writeEventError(w, err)
			return
		}
		writeJSON(w, event)
	})
	mux.HandleFunc("POST "+path, func(w http.ResponseWriter, r *http.Request) {
		var input events.GuestInput
		if !decodeEventBody(w, r, &input) {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		err := store.GuestCheckIn(ctx, r.PathValue("id"), input)
		switch {
		case errors.Is(err, events.ErrInvalidGuest):
			writeJSONError(w, http.StatusBadRequest, "Enter first and last names (up to 100 characters each), a graduation year from 1900 to 2100, and a valid @pitt.edu email address.")
		case errors.Is(err, events.ErrIneligible):
			writeJSONError(w, http.StatusForbidden, "Guest check-in is not available for this Foundry event.")
		case errors.Is(err, events.ErrCancelled):
			writeJSONError(w, http.StatusConflict, "Check-in is closed for this cancelled event.")
		case err != nil:
			writeEventError(w, err)
		default:
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusNoContent)
		}
	})
}
