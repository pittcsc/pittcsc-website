import React, { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowUpRightFromSquare,
  faChevronLeft,
  faChevronRight,
  faCircleInfo,
} from "@fortawesome/free-solid-svg-icons";
import {
  auditLabels,
  calendarLink,
  eventFilters,
  eventForm,
  eventSaveFields,
  eventPath,
  eventSchedule,
  eventTemplateFields,
  formatEventTime,
  syncLabel,
  syncMessage,
  templateReplacesEdits,
} from "../../../lib/staff/events.mjs";
import {
  currentSemester,
  eventSemester,
  FIRST_SEMESTER,
  LAST_SEMESTER,
  semesterForDate,
  semesterLabel,
  shiftSemester,
} from "../../../lib/staff/semesters.mjs";
import "../../../styles/staff/events.scss";
import EventAttendance from "./EventAttendance";
import EventExpenses from "./EventExpenses";
import EventTemplatePicker from "./EventTemplatePicker";
import DraftSchedule from "./DraftSchedule";
import SemesterPlanner from "./SemesterPlanner";
import MemberLink from "../../member/MemberLink";
import StaffBreadcrumb from "../StaffBreadcrumb";

export default function Events({ identity, request, revalidate, search = "" }) {
  const [semester, setSemester] = useState(currentSemester);
  const [filter, setFilter] = useState("all");
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState(() => {
    const templateID = new URLSearchParams(search).get("template");
    return templateID
      ? { id: crypto.randomUUID(), isNew: true, templateID }
      : null;
  });
  const headingRef = useRef(null);
  const previousSelection = useRef(selected?.id);

  function startEvent(template) {
    setSavedNotice(null);
    setSelected({ id: crypto.randomUUID(), isNew: true, template });
  }

  function openEvent(id) {
    setSavedNotice(null);
    setSelected({ id });
  }

  function browseSemester(offset) {
    setSavedNotice(null);
    setLoading(true);
    setSemester((old) => shiftSemester(old, offset));
  }

  function closeEditor() {
    if (selected.templateID) {
      const url = new URL(window.location.href);
      url.searchParams.delete("template");
      window.history.replaceState(window.history.state, "", url);
    }
    setLoading(true);
    setSelected(null);
  }

  function finishSave(value, message) {
    const destination = eventSemester(value) || currentSemester();
    setSemester(destination);
    if (filter !== "drafts" || value.status !== "draft") setFilter("all");
    setSavedNotice({
      message: `${message} ${value.title} is in ${semesterLabel(destination)}.`,
      calendar: value.status === "active" && syncMessage(value),
    });
    closeEditor();
  }

  const denied = (failure) => {
    if (failure.status === 401 || failure.status === 403) void revalidate();
  };

  useEffect(() => {
    if (selected) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    request(
      `/staff/events/semester?${new URLSearchParams({ semester, filter })}`,
      {
        userID: identity.id,
        signal: controller.signal,
      },
    )
      .then((value) => {
        if (!controller.signal.aborted) setResults(value);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setError(failure.message);
        denied(failure);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [identity.id, request, filter, semester, attempt, selected]);

  useEffect(() => {
    if (previousSelection.current !== selected?.id) {
      headingRef.current?.focus();
      previousSelection.current = selected?.id;
    }
  }, [selected]);

  return (
    <section className="csc-staff csc-staff-events">
      {selected ? (
        <EventEditor
          key={selected.id}
          selected={selected}
          semester={semester}
          headingRef={headingRef}
          identity={identity}
          request={request}
          denied={denied}
          onUseSource={startEvent}
          onBack={closeEditor}
          onSaved={finishSave}
        />
      ) : (
        <>
          <StaffBreadcrumb current="Events" />
          <div className="csc-events-heading">
            <div>
              <h1 ref={headingRef} tabIndex={-1}>
                Events
              </h1>
              <p>Plan and manage CSC events by semester.</p>
            </div>
            <button onClick={() => startEvent()}>New event</button>
          </div>
          <nav className="csc-events-semester-nav" aria-label="Event semesters">
            <button
              type="button"
              aria-label="Previous semester"
              disabled={semester <= FIRST_SEMESTER}
              onClick={() => browseSemester(-1)}
            >
              <FontAwesomeIcon icon={faChevronLeft} aria-hidden="true" />
            </button>
            <h2 aria-live="polite">{semesterLabel(semester)}</h2>
            <button
              type="button"
              aria-label="Next semester"
              disabled={semester >= LAST_SEMESTER}
              onClick={() => browseSemester(1)}
            >
              <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" />
            </button>
          </nav>
          <div className="csc-events-toolbar">
            <div
              className="csc-events-filters"
              role="group"
              aria-label="Filter events"
            >
              {eventFilters.map(([value, label]) => (
                <button
                  key={value}
                  className="csc-auth-secondary"
                  aria-pressed={filter === value}
                  onClick={() => {
                    if (filter === value) return;
                    setSavedNotice(null);
                    setLoading(true);
                    setFilter(value);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="csc-events-chip">Eastern Time</span>
          </div>
          {savedNotice && (
            <div className="csc-events-planner-notice">
              <p role="status">{savedNotice.message}</p>
              {savedNotice.calendar && <p>{savedNotice.calendar}</p>}
            </div>
          )}
          {error && (
            <div role="alert">
              <p>{error}</p>
              <button
                className="csc-auth-secondary"
                onClick={() => setAttempt((n) => n + 1)}
              >
                Retry loading events
              </button>
            </div>
          )}
          {loading ? (
            <p role="status">Loading events…</p>
          ) : (
            !error &&
            results && (
              <SemesterPlanner
                semester={results.semester}
                filter={filter}
                events={results.events}
                onOpen={openEvent}
              />
            )
          )}
        </>
      )}
    </section>
  );
}

function SyncStatus({ record }) {
  return (
    <span className={`csc-events-sync csc-events-sync-${record.syncStatus}`}>
      <span className="csc-events-sync-dot" aria-hidden="true" />
      {syncLabel(record)}
    </span>
  );
}

function EventEditor({
  selected,
  semester,
  headingRef,
  identity,
  request,
  denied,
  onBack,
  onSaved,
  onUseSource,
}) {
  const [record, setRecord] = useState(null);
  const initialForm = () => {
    const value = eventForm();
    value.placement.semester = semester;
    return value;
  };
  const [form, setForm] = useState(() => ({
    ...initialForm(),
    ...(selected.template && eventTemplateFields(selected.template)),
  }));
  const [loading, setLoading] = useState(
    !selected.isNew || Boolean(selected.templateID),
  );
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState(() =>
    selected.template
      ? `Template applied from “${selected.template.title}”.`
      : "",
  );
  const [showCopyToast, setShowCopyToast] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [historyBusy, setHistoryBusy] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const templateButton = useRef(null);
  const lifetime = useRef(null);
  const busy = useRef(false);

  const call = (path, options = {}) =>
    request(path, {
      userID: identity.id,
      signal: lifetime.current.signal,
      ...options,
    });
  const accept = (value, replaceForm = true) => {
    setRecord(value);
    if (replaceForm) setForm(eventForm(value));
  };
  const dirty =
    JSON.stringify(form) !==
    JSON.stringify(record ? eventForm(record) : initialForm());

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    if (!selected.isNew) void reload();
    if (selected.templateID) {
      setLoading(true);
      call(eventPath(selected.templateID), { signal: controller.signal })
        .then((source) => {
          if (controller.signal.aborted) return;
          if (source.status === "cancelled") {
            setError("That event was cancelled. Choose another template.");
            return;
          }
          setForm({ ...initialForm(), ...eventTemplateFields(source) });
          setNotice(`Template applied from “${source.title}”.`);
        })
        .catch((failure) => {
          if (controller.signal.aborted) return;
          setError(
            failure.status === 404
              ? "That template is no longer available."
              : failure.message,
          );
          denied(failure);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }
    return () => controller.abort();
  }, [selected.id, identity.id, request]);

  async function loadHistory(before = 0) {
    setHistoryBusy(true);
    setHistoryError("");
    try {
      const value = await call(
        `${eventPath(selected.id, "history")}${before ? `?before=${before}` : ""}`,
      );
      if (lifetime.current.signal.aborted) return;
      setHistory((old) => ({
        ...value,
        entries: before
          ? [...(old?.entries || []), ...value.entries]
          : value.entries,
      }));
    } catch (failure) {
      if (lifetime.current.signal.aborted) return;
      setHistoryError(failure.message);
      denied(failure);
    } finally {
      if (!lifetime.current.signal.aborted) setHistoryBusy(false);
    }
  }

  async function reload() {
    if (busy.current) return;
    setLoading(true);
    setError("");
    try {
      const value = await call(eventPath(selected.id));
      if (lifetime.current.signal.aborted) return;
      accept(value);
      setConflict(false);
      setConfirming(false);
      void loadHistory();
    } catch (failure) {
      if (lifetime.current.signal.aborted) return;
      setError(failure.message);
      denied(failure);
    } finally {
      if (!lifetime.current.signal.aborted) setLoading(false);
    }
  }

  async function mutate(action) {
    if (busy.current) return;
    busy.current = true;
    setPending(action);
    setError("");
    setNotice("");
    setConfirming(false);
    try {
      const path = eventPath(selected.id);
      if (action === "delete") {
        await call(`${path}?version=${record.version}`, {
          method: "DELETE",
          responseType: "empty",
        });
        if (!lifetime.current.signal.aborted) onBack();
        return;
      }
      const saving = action === "save" || action === "draft";
      const value = await call(saving ? path : eventPath(selected.id, action), {
        method: saving ? "PUT" : "POST",
        ...(action !== "sync" && {
          contentType: "application/json",
          body: JSON.stringify(
            saving
              ? { ...eventSaveFields(form), draft: action === "draft" }
              : { version: record.version },
          ),
        }),
      });
      if (lifetime.current.signal.aborted) return;
      if (saving) {
        onSaved(
          value,
          action === "draft"
            ? "Draft saved."
            : record?.status === "draft"
              ? "Event published."
              : "Event saved.",
        );
        return;
      }
      accept(value);
      setConflict(false);
      setNotice(
        action === "cancel"
          ? "Event cancelled."
          : value.syncStatus === "synced"
            ? "Calendar updated."
            : "Calendar sync needs attention.",
      );
      void loadHistory();
    } catch (failure) {
      if (lifetime.current.signal.aborted) return;
      setError(failure.message);
      setConflict(failure.status === 409);
      denied(failure);
    } finally {
      busy.current = false;
      if (!lifetime.current.signal.aborted) setPending("");
    }
  }

  const discardMessage = "Discard your unsaved event changes?";
  const draft = record?.status === "draft";
  const published = Boolean(record) && !draft;
  const previousSemester = (record && eventSemester(record)) || semester;
  const scheduleDate = selected.isNew
    ? form.date
    : form.start || form.end || form.placement.date;
  const scheduleSemester =
    semesterForDate(scheduleDate) || form.placement.semester;
  const movedSemester =
    scheduleSemester && scheduleSemester !== previousSemester;
  const showDraftPlacement = selected.isNew
    ? !form.date
    : !published && !form.start && !form.end;

  function changeTime(field, value) {
    setForm((old) => {
      const updated = { ...old, [field]: value };
      if (
        !selected.isNew &&
        !updated.start &&
        !updated.end &&
        !old.placement.semester
      ) {
        updated.placement = { ...old.placement, semester: previousSemester };
      }
      return updated;
    });
  }

  function back() {
    if (!dirty || window.confirm(discardMessage)) onBack();
  }

  function applyTemplate(event) {
    const template = eventTemplateFields(event);
    if (
      templateReplacesEdits(form, template) &&
      !window.confirm(
        "Replace the edited event details with this template? Your dates will be kept.",
      )
    )
      return false;
    setForm({ ...form, ...template });
    setNotice(`Template applied from “${event.title}”.`);
    return true;
  }

  function closeTemplates() {
    setShowTemplates(false);
    templateButton.current?.focus();
  }

  const cancelled = record?.status === "cancelled";
  const url = calendarLink(record?.calendarUrl);
  const disabled = Boolean(pending) || cancelled;
  const heading = record
    ? cancelled
      ? "Cancelled event"
      : draft
        ? "Edit draft"
        : "Edit event"
    : selected.isNew
      ? "Create event"
      : "Event";
  // An unconfirmed calendar state offers its recovery beside the warning, near
  // the top of the page; otherwise the same action sits with Cancel event.
  const needsSync = published && record.syncStatus !== "synced";
  const syncAction = published && (
    <button
      type="button"
      className="csc-auth-secondary"
      disabled={Boolean(pending) || dirty}
      aria-describedby={dirty ? "event-sync-dirty" : undefined}
      onClick={() => void mutate("sync")}
    >
      {pending === "sync"
        ? "Syncing…"
        : cancelled
          ? "Retry calendar removal"
          : "Sync to Calendar"}
    </button>
  );
  const dirtyNote = dirty && (
    <p className="csc-events-note" id="event-sync-dirty">
      Save your changes before syncing the calendar.
    </p>
  );
  const messages = (
    <>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {(conflict || (!record && !selected.isNew && error)) && (
        <button
          type="button"
          className="csc-auth-secondary"
          onClick={() => {
            if (
              !dirty ||
              window.confirm(
                "Reload the saved event and discard your unsaved changes?",
              )
            )
              void reload();
          }}
        >
          Reload saved event
        </button>
      )}
    </>
  );

  return (
    <>
      <StaffBreadcrumb
        current={heading}
        onLeave={(event) => {
          if (dirty && !window.confirm(discardMessage)) event.preventDefault();
        }}
      >
        <button type="button" disabled={Boolean(pending)} onClick={back}>
          {semesterLabel(semester)}
        </button>
      </StaffBreadcrumb>
      <div className="csc-events-heading">
        <div>
          <h1 ref={headingRef} tabIndex={-1}>
            {heading}
          </h1>
          {record && <p>{record.title}</p>}
          {record && !cancelled && (
            <div className="csc-events-source-action">
              {dirty && !pending ? (
                <a
                  href={`/dashboard/staff/events/?${new URLSearchParams({ template: record.id })}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setShowCopyToast(true)}
                >
                  Use as template{" "}
                  <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                </a>
              ) : (
                <button
                  type="button"
                  className="csc-auth-secondary"
                  disabled={Boolean(pending)}
                  onClick={() => onUseSource(record)}
                >
                  Use as template
                </button>
              )}
            </div>
          )}
        </div>
        {draft && <span className="csc-events-badge">Draft</span>}
        {published && (
          <div className="csc-events-delivery">
            <SyncStatus record={record} />
            {url && !cancelled && (
              <a href={url} target="_blank" rel="noopener noreferrer">
                Open in Google Calendar
                <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
              </a>
            )}
          </div>
        )}
      </div>
      {loading ? (
        <p role="status">Loading event…</p>
      ) : (
        <>
          {needsSync && (
            <div
              className={`csc-events-sync-alert csc-events-sync-alert-${record.syncStatus}`}
            >
              <div>
                <p role="alert">{syncMessage(record)}</p>
                {dirtyNote}
              </div>
              {syncAction}
            </div>
          )}
          {record || selected.isNew ? (
            <div className="csc-events-layout">
              <div className="csc-events-column">
                <section className="csc-events-card csc-events-details">
                  <h2>Event details</h2>
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      const savingDraft =
                        event.nativeEvent.submitter?.value === "draft";
                      if (savingDraft && !form.title.trim()) {
                        setError("Enter a title before saving the draft.");
                        event.currentTarget
                          .querySelector("#event-title")
                          ?.focus();
                        return;
                      }
                      if (
                        selected.isNew &&
                        form.date &&
                        form.start &&
                        form.end &&
                        form.end <= form.start
                      ) {
                        setError("End time must be later than start time.");
                        return;
                      }
                      void mutate(savingDraft ? "draft" : "save");
                    }}
                  >
                    <fieldset disabled={disabled} className="csc-events-fields">
                      {!record && (
                        <div>
                          <button
                            type="button"
                            className="csc-auth-secondary"
                            ref={templateButton}
                            aria-haspopup="dialog"
                            aria-controls={
                              showTemplates
                                ? "event-template-picker"
                                : undefined
                            }
                            onClick={() => setShowTemplates(true)}
                          >
                            Use an event as a template
                          </button>
                        </div>
                      )}
                      <div>
                        <label htmlFor="event-title">Title</label>
                        <input
                          id="event-title"
                          required
                          maxLength={200}
                          value={form.title}
                          onChange={(e) =>
                            setForm({ ...form, title: e.target.value })
                          }
                        />
                      </div>
                      <div>
                        <label htmlFor="event-location">Location</label>
                        <input
                          id="event-location"
                          required
                          maxLength={500}
                          value={form.location}
                          onChange={(e) =>
                            setForm({ ...form, location: e.target.value })
                          }
                        />
                      </div>
                      <div role="group" aria-labelledby="event-datetime">
                        <div className="csc-events-datetime">
                          <span id="event-datetime">Date &amp; time</span>
                          <span className="csc-events-chip" id="event-timezone">
                            America/New_York (Eastern Time)
                          </span>
                        </div>
                        {selected.isNew && (
                          <div>
                            <label className="sr-only" htmlFor="event-date">
                              Event date
                            </label>
                            <input
                              id="event-date"
                              type="date"
                              required
                              min="2000-01-01"
                              max="2100-12-31"
                              aria-describedby="event-timezone"
                              value={form.date}
                              onChange={(e) =>
                                changeTime("date", e.target.value)
                              }
                            />
                          </div>
                        )}
                        <div className="csc-events-times">
                          <div>
                            <label htmlFor="event-start">
                              {selected.isNew ? "Start time" : "Start"}
                            </label>
                            <input
                              id="event-start"
                              type={selected.isNew ? "time" : "datetime-local"}
                              required
                              min={
                                selected.isNew ? undefined : "2000-01-01T00:00"
                              }
                              max={
                                selected.isNew ? undefined : "2100-12-31T23:59"
                              }
                              step={60}
                              aria-describedby="event-timezone"
                              value={form.start}
                              onChange={(e) =>
                                changeTime("start", e.target.value)
                              }
                            />
                          </div>
                          <div>
                            <label htmlFor="event-end">
                              {selected.isNew ? "End time" : "End"}
                            </label>
                            <input
                              id="event-end"
                              type={selected.isNew ? "time" : "datetime-local"}
                              required
                              min={
                                selected.isNew
                                  ? undefined
                                  : form.start || "2000-01-01T00:00"
                              }
                              max={
                                selected.isNew ? undefined : "2100-12-31T23:59"
                              }
                              step={60}
                              aria-describedby="event-timezone"
                              value={form.end}
                              onChange={(e) =>
                                changeTime("end", e.target.value)
                              }
                            />
                          </div>
                        </div>
                      </div>
                      {showDraftPlacement && (
                        <DraftSchedule
                          showDate={!selected.isNew}
                          placement={form.placement}
                          onChange={(placement) =>
                            setForm({ ...form, placement })
                          }
                        />
                      )}
                      {movedSemester && (
                        <p className="csc-events-note">
                          This event will appear in{" "}
                          {semesterLabel(scheduleSemester)} after saving.
                        </p>
                      )}
                      <div>
                        <label htmlFor="event-description">
                          Description{" "}
                          <span className="csc-events-optional">
                            (optional)
                          </span>
                        </label>
                        <textarea
                          id="event-description"
                          rows={5}
                          maxLength={5000}
                          placeholder="What should attendees know?"
                          value={form.description}
                          onChange={(e) =>
                            setForm({ ...form, description: e.target.value })
                          }
                        />
                      </div>
                      <div className="csc-events-times">
                        <div>
                          <label htmlFor="event-food">Food (staff only)</label>
                          <input
                            id="event-food"
                            maxLength={500}
                            value={form.food}
                            onChange={(e) =>
                              setForm({ ...form, food: e.target.value })
                            }
                          />
                        </div>
                        <div>
                          <label htmlFor="event-speakers">
                            Speaker(s) (staff only)
                          </label>
                          <input
                            id="event-speakers"
                            maxLength={500}
                            value={form.speakers}
                            onChange={(e) =>
                              setForm({ ...form, speakers: e.target.value })
                            }
                          />
                        </div>
                      </div>
                      <label
                        className="csc-events-foundry-toggle"
                        htmlFor="event-foundry"
                      >
                        <input
                          id="event-foundry"
                          type="checkbox"
                          checked={form.foundryEvent}
                          onChange={(e) =>
                            setForm({ ...form, foundryEvent: e.target.checked })
                          }
                        />
                        Foundry event
                      </label>
                    </fieldset>
                    <div className="csc-events-messages">{messages}</div>
                    {!cancelled && (
                      <div className="csc-events-save">
                        <p>
                          <FontAwesomeIcon icon={faCircleInfo} />
                          <span>
                            Save event publishes these details to the public CSC
                            Google Calendar.
                            {!published &&
                              " Only a title is required to save a draft."}
                          </span>
                        </p>
                        <div className="csc-auth-actions">
                          <button
                            type="submit"
                            disabled={Boolean(pending) || conflict}
                          >
                            {pending === "save"
                              ? "Saving and syncing…"
                              : "Save event"}
                          </button>
                          {!published && (
                            <button
                              type="submit"
                              value="draft"
                              formNoValidate
                              className="csc-auth-secondary"
                              disabled={Boolean(pending) || conflict}
                            >
                              {pending === "draft"
                                ? "Saving draft…"
                                : "Save draft"}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </form>
                </section>
                {draft && (
                  <div className="csc-events-card">
                    <button
                      type="button"
                      className="csc-auth-secondary csc-events-danger"
                      disabled={Boolean(pending) || conflict}
                      onClick={() => {
                        if (
                          window.confirm(`Delete the draft “${record.title}”?`)
                        )
                          void mutate("delete");
                      }}
                    >
                      {pending === "delete"
                        ? "Deleting draft…"
                        : "Delete draft"}
                    </button>
                  </div>
                )}
                {published && (!needsSync || !cancelled) && (
                  <section
                    className="csc-events-card csc-events-manage"
                    aria-label="Manage event"
                  >
                    <div className="csc-events-manage-row">
                      <div>
                        <h2>Manage event</h2>
                        <p className="csc-events-note">
                          {cancelled
                            ? "Cancelled events stay here with their history."
                            : needsSync
                              ? "Cancelling removes the event from Google Calendar."
                              : "Resend the saved details to Google Calendar, or cancel the event."}
                        </p>
                        {!needsSync && dirtyNote}
                      </div>
                      <div className="csc-auth-actions">
                        {!needsSync && syncAction}
                        {!cancelled && (
                          <button
                            type="button"
                            className="csc-auth-secondary csc-events-danger"
                            disabled={Boolean(pending)}
                            onClick={() => setConfirming(true)}
                          >
                            Cancel event
                          </button>
                        )}
                      </div>
                    </div>
                    {confirming && (
                      <div
                        className="csc-events-confirm"
                        role="group"
                        aria-label="Confirm cancellation"
                      >
                        <p>
                          Cancel “{record.title}” and remove it from Google
                          Calendar? The event and its history will remain here.
                        </p>
                        <div className="csc-auth-actions">
                          <button
                            type="button"
                            onClick={() => void mutate("cancel")}
                          >
                            Yes, cancel event
                          </button>
                          <button
                            type="button"
                            className="csc-auth-secondary"
                            onClick={() => setConfirming(false)}
                          >
                            Keep event
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                )}
                {published && (
                  <EventExpenses
                    record={record}
                    identity={identity}
                    request={request}
                    denied={denied}
                  />
                )}
                {record && (
                  <section
                    className="csc-events-card csc-events-history"
                    aria-label="Event history"
                  >
                    <h2>History</h2>
                    {historyError && (
                      <>
                        <p role="alert">{historyError}</p>
                        <button
                          type="button"
                          className="csc-auth-secondary"
                          disabled={historyBusy}
                          onClick={() => void loadHistory()}
                        >
                          Retry history
                        </button>
                      </>
                    )}
                    <ol>
                      {history?.entries.map((entry) => (
                        <li key={entry.id}>
                          <strong>
                            {auditLabels[entry.action] || entry.action}
                          </strong>
                          <span>
                            <MemberLink id={entry.actorID}>
                              {entry.actorName}
                            </MemberLink>{" "}
                            · {formatEventTime(entry.createdAt)}
                          </span>
                          <details>
                            <summary>View recorded details</summary>
                            <p>{entry.snapshot.title}</p>
                            <p>{entry.snapshot.location}</p>
                            <p>{eventSchedule(entry.snapshot)}</p>
                            {entry.snapshot.description && (
                              <p className="csc-events-description">
                                {entry.snapshot.description}
                              </p>
                            )}
                            {entry.snapshot.foundryEvent && (
                              <p>Foundry event</p>
                            )}
                            <p>
                              Status: {entry.snapshot.status} ·{" "}
                              {syncLabel(entry.snapshot)}
                            </p>
                          </details>
                        </li>
                      ))}
                    </ol>
                    {historyBusy && <p role="status">Loading history…</p>}
                    {history?.hasMore && (
                      <button
                        type="button"
                        className="csc-auth-secondary"
                        disabled={historyBusy}
                        onClick={() =>
                          void loadHistory(history.entries.at(-1).id)
                        }
                      >
                        Load older entries
                      </button>
                    )}
                  </section>
                )}
              </div>
              <div className="csc-events-column">
                {published ? (
                  <EventAttendance
                    record={record}
                    identity={identity}
                    request={request}
                    denied={denied}
                  />
                ) : (
                  !draft && (
                    <section className="csc-events-card csc-event-attendance">
                      <h2>Attendance</h2>
                      <p className="csc-events-note">
                        Save this event to get its QR code and check-in link.
                      </p>
                    </section>
                  )
                )}
              </div>
            </div>
          ) : (
            messages
          )}
        </>
      )}
      {showTemplates && (
        <EventTemplatePicker
          identity={identity}
          request={request}
          denied={denied}
          onApply={applyTemplate}
          onClose={closeTemplates}
        />
      )}
      {showCopyToast && (
        <div className="csc-events-toast">
          <p role="status">
            The new tab uses the saved version. Your unsaved edits are still
            here.
          </p>
          <button
            type="button"
            className="csc-auth-secondary"
            onClick={() => setShowCopyToast(false)}
          >
            Dismiss
          </button>
        </div>
      )}
    </>
  );
}
