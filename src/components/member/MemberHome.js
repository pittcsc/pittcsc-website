import React, { useEffect, useMemo, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faCalendarDays,
  faCalendarPlus,
  faClock,
  faLocationDot,
} from "@fortawesome/free-solid-svg-icons";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import {
  ADD_CSC_CALENDAR_URL,
  eventDateBadge,
  eventExcerpt,
  formatEventTimes,
  isInProgress,
} from "../../lib/member/events.mjs";
import "../../styles/member.scss";

function EventDate({ date, dateTime }) {
  return (
    <time className="csc-member-event-date" dateTime={dateTime}>
      <span aria-hidden="true">{date.month}</span>
      <strong aria-hidden="true">{date.day}</strong>
      <span aria-hidden="true">{date.weekday}</span>
      <span className="sr-only">{date.label}</span>
    </time>
  );
}

function EventCard({ event }) {
  const start = eventDateBadge(event.startsAt);
  const end = eventDateBadge(event.endsAt);
  const inProgress = isInProgress(event);

  return (
    <li className="csc-member-event">
      <div className="csc-member-event-top">
        <h2>{event.title}</h2>
        <div className="csc-member-event-dates">
          <EventDate date={start} dateTime={event.startsAt} />
          {start.label !== end.label && (
            <>
              <span aria-hidden="true">–</span>
              <span className="sr-only">to</span>
              <EventDate date={end} dateTime={event.endsAt} />
            </>
          )}
        </div>
        <div className="csc-member-event-details">
          <p className="csc-member-event-meta">
            <FontAwesomeIcon icon={faClock} aria-hidden="true" />
            <span>{formatEventTimes(event)}</span>
          </p>
          <p className="csc-member-event-meta">
            <FontAwesomeIcon icon={faLocationDot} aria-hidden="true" />
            {event.location}
          </p>
        </div>
      </div>
      {event.description && (
        <p className="csc-member-event-description">
          {eventExcerpt(event.description)}
        </p>
      )}
      {(inProgress || event.foundryEvent) && (
        <div className="csc-member-event-badges">
          {inProgress && <span className="csc-member-live">In progress</span>}
          {event.foundryEvent && (
            <>
              <span className="csc-member-foundry">Foundry event</span>
              <span
                className={
                  event.eligible
                    ? "csc-member-eligible"
                    : "csc-member-ineligible"
                }
              >
                {event.eligible ? "Eligible" : "Not eligible"}
              </span>
            </>
          )}
        </div>
      )}
    </li>
  );
}

export default function MemberHome({ identity, revalidate }) {
  const [events, setEvents] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );

  useEffect(() => {
    let pending;
    const load = () => {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      setEvents(null);
      setError("");
      request("/events/upcoming", {
        userID: identity.id,
        signal: controller.signal,
      })
        .then((result) => {
          if (controller.signal.aborted) return;
          if (!Array.isArray(result.events))
            throw new Error("Events are temporarily unavailable. Try again.");
          setEvents(result.events);
        })
        .catch((failure) => {
          if (controller.signal.aborted) return;
          setError(failure.message);
          if (failure.status === 401 || failure.status === 403)
            void revalidate();
        });
    };
    const visible = () => {
      if (document.visibilityState === "visible") load();
    };
    load();
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", visible);
    return () => {
      pending?.abort();
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [identity.id, request, revalidate, attempt]);

  return (
    <section className="csc-member-home" aria-labelledby="member-events-title">
      <header className="csc-crm-heading">
        <h1 id="member-events-title">Upcoming Events</h1>
        <div className="csc-member-calendar">
          <p id="member-calendar-hint">Haven’t added the CSC calendar yet?</p>
          <a
            href={ADD_CSC_CALENDAR_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby="member-calendar-hint"
          >
            <FontAwesomeIcon icon={faCalendarPlus} aria-hidden="true" />
            Add to Google Calendar
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </header>
      {error ? (
        <div className="csc-member-state" role="alert">
          <p>{error}</p>
          <button
            className="csc-auth-secondary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry loading events
          </button>
        </div>
      ) : events === null ? (
        <p role="status" className="csc-member-state">
          Loading events…
        </p>
      ) : events.length === 0 ? (
        <div className="csc-member-state csc-member-empty">
          <span className="csc-member-empty-icon" aria-hidden="true">
            <FontAwesomeIcon icon={faCalendarDays} />
          </span>
          <div>
            <h2>No upcoming events</h2>
            <p>Check back soon for the next CSC event.</p>
          </div>
        </div>
      ) : (
        <ul className="csc-member-events">
          {events.map((event) => (
            <EventCard key={event.id} event={event} />
          ))}
        </ul>
      )}
    </section>
  );
}
