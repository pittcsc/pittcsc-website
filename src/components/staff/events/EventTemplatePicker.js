import React, { useEffect, useRef, useState } from "react";
import { eventSchedule } from "../../../lib/staff/events.mjs";

const statuses = [
  ["", "All"],
  ["draft", "Drafts"],
  ["active", "Published"],
];

export default function EventTemplatePicker({
  identity,
  request,
  denied,
  onApply,
  onClose,
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [results, setResults] = useState(null);
  const [error, setError] = useState("");
  const dialog = useRef(null);
  const search = useRef(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    search.current?.focus();
    return () => element?.close();
  }, []);

  const term = query.trim();
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ filter: "templates", page });
    if (term) params.set("q", term);
    if (status) params.set("status", status);
    async function load() {
      try {
        const value = await request(`/staff/events?${params}`, {
          userID: identity.id,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) setResults(value);
      } catch (failure) {
        if (controller.signal.aborted) return;
        setError(failure.message);
        denied(failure);
      }
    }
    const timer = term ? setTimeout(load, 250) : undefined;
    if (!term) void load();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [identity.id, request, status, term, page, attempt]);

  function resetResults() {
    setResults(null);
    setError("");
  }

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  return (
    <dialog
      ref={dialog}
      id="event-template-picker"
      className="csc-events-template-dialog"
      aria-labelledby="event-template-picker-title"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <header>
        <h2 id="event-template-picker-title">Use an event as a template</h2>
        <button type="button" className="csc-auth-secondary" onClick={dismiss}>
          Close
        </button>
      </header>
      <label htmlFor="event-template-search">Search by title or location</label>
      <input
        ref={search}
        id="event-template-search"
        type="search"
        maxLength={200}
        value={query}
        onChange={(event) => {
          const value = event.target.value;
          setQuery(value);
          if (value.trim() !== term) {
            resetResults();
            setPage(1);
          }
        }}
      />
      <div
        className="csc-events-filters"
        role="group"
        aria-label="Template status"
      >
        {statuses.map(([value, label]) => (
          <button
            key={label}
            type="button"
            className="csc-auth-secondary"
            aria-pressed={status === value}
            onClick={() => {
              if (status === value) return;
              resetResults();
              setPage(1);
              setStatus(value);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className="csc-events-template-results"
        aria-busy={!error && !results}
      >
        {error ? (
          <div role="alert">
            <p>{error}</p>
            <button
              type="button"
              className="csc-auth-secondary"
              onClick={() => {
                resetResults();
                setAttempt((n) => n + 1);
              }}
            >
              Retry loading templates
            </button>
          </div>
        ) : !results ? (
          <p role="status">Loading templates…</p>
        ) : results.events.length === 0 ? (
          <p role="status">
            {term || status
              ? "No events match your search and filters."
              : "No drafts or published events to use as templates."}
          </p>
        ) : (
          <ul className="csc-events-templates">
            {results.events.map((event) => (
              <li key={event.id}>
                <button
                  type="button"
                  className="csc-auth-secondary"
                  onClick={() => {
                    if (onApply(event)) dismiss();
                  }}
                >
                  <span className="csc-events-row-heading">
                    <strong>{event.title}</strong>
                    <span className="csc-events-badge">
                      {event.status === "draft" ? "Draft" : "Published"}
                    </span>
                  </span>
                  <span className="csc-events-note">
                    {eventSchedule(event)}
                    {event.location && ` · ${event.location}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(page > 1 || results?.hasMore) && (
        <nav className="csc-auth-actions" aria-label="Template pages">
          <button
            type="button"
            className="csc-auth-secondary"
            disabled={!results || page === 1}
            onClick={() => {
              resetResults();
              setPage((n) => n - 1);
            }}
          >
            Previous
          </button>
          <span>Page {page}</span>
          <button
            type="button"
            className="csc-auth-secondary"
            disabled={!results?.hasMore}
            onClick={() => {
              resetResults();
              setPage((n) => n + 1);
            }}
          >
            Next
          </button>
        </nav>
      )}
    </dialog>
  );
}
