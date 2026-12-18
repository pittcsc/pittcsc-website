import React, { useEffect, useState } from "react";
import { Link, navigate } from "gatsby";
import { loginURL, normalizePittEmail } from "../../lib/auth/policy.mjs";

async function guestRequest(eventID, { input, signal } = {}) {
  const base = process.env.GATSBY_API_URL;
  const unavailable = "Event check-in is temporarily unavailable. Try again.";
  if (!base) throw new Error(unavailable);

  const response = await fetch(
    `${base.replace(/\/$/, "")}/attendance/${eventID}/guest`,
    {
      credentials: "omit",
      cache: "no-store",
      signal,
      ...(input && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }),
    },
  ).catch(() => {
    throw new Error(unavailable);
  });
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}));
    throw new Error(error || unavailable);
  }
  if (!input) return response.json();
}

export default function GuestAttendance({ eventID, guestPage, returnTo }) {
  const path = `/attendance/${eventID}`;
  const [event, setEvent] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    guestRequest(eventID, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setEvent(value);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setLoadError(failure.message);
      });
    return () => controller.abort();
  }, [eventID, attempt]);

  async function checkIn(e) {
    e.preventDefault();
    if (submitting) return;
    const fields = new FormData(e.currentTarget);
    const email = normalizePittEmail(fields.get("email"));
    if (!email) {
      setSubmitError("Enter your @pitt.edu email address.");
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    try {
      await guestRequest(eventID, {
        input: {
          firstName: fields.get("firstName"),
          lastName: fields.get("lastName"),
          graduationYear: Number(fields.get("graduationYear")),
          email,
        },
      });
      await navigate("/", {
        replace: true,
        state: { guestCheckIn: true },
      });
    } catch (failure) {
      setSubmitError(failure.message);
      setSubmitting(false);
    }
  }

  return (
    <>
      <header className="csc-crm-heading">
        <p className="csc-crm-kicker">
          {guestPage ? "Guest check-in" : "Event check-in"}
        </p>
        <h1>{event?.title || "Event attendance"}</h1>
      </header>
      {loadError ? (
        <>
          <p role="alert">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setLoadError("");
              setAttempt((value) => value + 1);
            }}
          >
            Retry
          </button>
        </>
      ) : !event ? (
        <p role="status">Loading event…</p>
      ) : event.status === "cancelled" ? (
        <p role="status">Check-in is closed for this cancelled event.</p>
      ) : event.foundryEvent ? (
        <>
          <p>Sign in to check eligibility for this Foundry event.</p>
          <Link className="csc-auth-website" to={loginURL(returnTo)}>
            Sign in
          </Link>
        </>
      ) : guestPage ? (
        <form className="grid gap-4" onSubmit={checkIn}>
          <p>Event staff can see the details you submit.</p>
          <label>
            First name
            <input
              name="firstName"
              autoComplete="given-name"
              maxLength={100}
              required
            />
          </label>
          <label>
            Last name
            <input
              name="lastName"
              autoComplete="family-name"
              maxLength={100}
              required
            />
          </label>
          <label>
            Graduation year
            <input
              name="graduationYear"
              type="number"
              inputMode="numeric"
              min={1900}
              max={2100}
              required
            />
          </label>
          <label>
            Pitt email
            <input
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
            />
          </label>
          {submitError && <p role="alert">{submitError}</p>}
          <button type="submit" disabled={submitting}>
            {submitting ? "Checking in…" : "Check in"}
          </button>
          <Link className="csc-auth-website" to={path}>
            Back to event check-in
          </Link>
        </form>
      ) : (
        <div className="csc-auth-actions flex-wrap">
          <Link className="csc-auth-website" to={loginURL(returnTo)}>
            Sign in
          </Link>
          <Link className="csc-auth-website" to={`${path}/guest`}>
            Check in as a guest
          </Link>
        </div>
      )}
    </>
  );
}
