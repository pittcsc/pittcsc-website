import React from "react";
import {
  EVENT_TIMEZONE,
  localEventTime,
  syncLabel,
} from "../../../lib/staff/events.mjs";
import {
  semesterDay,
  semesterGroups,
  semesterLabel,
  weekLabel,
} from "../../../lib/staff/semesters.mjs";

const dayName = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
});
const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});
const timeLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: EVENT_TIMEZONE,
  timeStyle: "short",
});
const dateAndTime = new Intl.DateTimeFormat("en-US", {
  timeZone: EVENT_TIMEZONE,
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function timeRange(event, date) {
  const { startsAt, endsAt } = event;
  if (startsAt && endsAt) {
    if (localEventTime(endsAt).slice(0, 10) !== date) {
      return `${timeLabel.format(new Date(startsAt))} – ${dateAndTime.format(new Date(endsAt))}`;
    }
    return timeLabel.formatRange(new Date(startsAt), new Date(endsAt));
  }
  if (startsAt) return `Starts ${timeLabel.format(new Date(startsAt))}`;
  if (endsAt) return `Ends ${timeLabel.format(new Date(endsAt))}`;
  return "TBD";
}

function EventRow({ row: { event, date }, onOpen }) {
  const day = date && semesterDay(date);
  return (
    <tr>
      <td>
        {day ? <time dateTime={date}>{dateLabel.format(day)}</time> : "TBD"}
      </td>
      <td>{day ? dayName.format(day) : "—"}</td>
      <td>{timeRange(event, date)}</td>
      <th scope="row">
        <button className="csc-events-title" onClick={() => onOpen(event.id)}>
          {event.title}
        </button>
        <div className="csc-events-planner-badges">
          {event.status === "draft" && (
            <span className="csc-events-badge">Draft</span>
          )}
          {event.status === "cancelled" && (
            <span className="csc-events-badge">Cancelled</span>
          )}
          {!date && !event.placement?.semester && (
            <span className="csc-events-badge">No semester assigned</span>
          )}
          {event.foundryEvent && (
            <span className="csc-events-badge">Foundry</span>
          )}
          {["pending", "failed"].includes(event.syncStatus) && (
            <span
              className={`csc-events-sync csc-events-sync-${event.syncStatus}`}
            >
              {syncLabel(event)}
            </span>
          )}
        </div>
      </th>
      <td>{event.location || "—"}</td>
      <td>{event.food || "—"}</td>
      <td>{event.speakers || "—"}</td>
    </tr>
  );
}

function PlannerRows({ title, rows, onOpen, ideas = false }) {
  return (
    <tbody id={ideas ? "event-ideas" : undefined}>
      <tr className="csc-events-planner-group">
        <th scope="rowgroup" colSpan={7}>
          {title}
        </th>
      </tr>
      {rows.length ? (
        rows.map((row) => (
          <EventRow key={row.event.id} row={row} onOpen={onOpen} />
        ))
      ) : (
        <tr>
          <td className="csc-events-empty" colSpan={7}>
            {ideas ? "No unscheduled ideas." : "No events planned."}
          </td>
        </tr>
      )}
    </tbody>
  );
}

export default function SemesterPlanner({ semester, filter, events, onOpen }) {
  const showEmpty = filter === "all";
  if (!showEmpty && !events.length) {
    return (
      <p role="status" className="csc-events-card csc-events-empty">
        No {filter === "drafts" ? "drafts" : `${filter} events`} in this
        semester.
      </p>
    );
  }
  const { weeks, ideas } = semesterGroups(semester, events, showEmpty);
  const label = `${semesterLabel(semester)} event planner`;
  const showIdeas = showEmpty || ideas.length > 0;
  return (
    <>
      {showIdeas && (
        <a className="csc-events-ideas-link" href="#event-ideas">
          Jump to Ideas / Unscheduled
        </a>
      )}
      <div
        className="csc-events-planner-scroll"
        role="region"
        aria-label={label}
        tabIndex={0}
      >
        <table className="csc-events-planner" aria-label={label}>
          <thead>
            <tr>
              {[
                "Date",
                "Day",
                "Time",
                "Event",
                "Location",
                "Food",
                "Speaker(s)",
              ].map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          {weeks.map((week) => (
            <PlannerRows
              key={week.start}
              title={weekLabel(week)}
              rows={week.events}
              onOpen={onOpen}
            />
          ))}
          {showIdeas && (
            <PlannerRows
              title="Ideas / Unscheduled"
              rows={ideas}
              onOpen={onOpen}
              ideas
            />
          )}
        </table>
      </div>
    </>
  );
}
