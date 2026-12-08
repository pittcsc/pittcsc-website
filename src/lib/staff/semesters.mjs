import { localEventTime } from "./events.mjs";

export const FIRST_SEMESTER = "2000-01-01";
export const LAST_SEMESTER = "2100-07-01";

export function semesterForDate(date) {
  if (!date) return "";
  const [year, month] = date.split("-");
  return `${year}-${Number(month) < 7 ? "01" : "07"}-01`;
}

export function currentSemester(now = new Date()) {
  return semesterForDate(localEventTime(now));
}

export function semesterLabel(semester) {
  return `${semester.slice(5, 7) === "01" ? "Spring" : "Fall"} ${semester.slice(0, 4)}`;
}

// These UTC dates represent calendar days, not event instants, so arithmetic
// and labels are independent of daylight saving and the browser's time zone.
export function semesterDay(date) {
  return new Date(`${date}T00:00:00Z`);
}

function dateKey(day) {
  return day.toISOString().slice(0, 10);
}

export function shiftSemester(semester, offset) {
  const day = semesterDay(semester);
  day.setUTCMonth(day.getUTCMonth() + 6 * offset);
  return dateKey(day);
}

export function semesterWeeks(semester) {
  const end = shiftSemester(semester, 1);
  const day = semesterDay(semester);
  const weeks = [];
  while (dateKey(day) < end) {
    const start = dateKey(day);
    const daysUntilMonday = 7 - ((day.getUTCDay() + 6) % 7);
    day.setUTCDate(day.getUTCDate() + daysUntilMonday - 1);
    const lastDay = dateKey(day);
    if (lastDay >= end) {
      day.setTime(semesterDay(end).getTime());
      day.setUTCDate(day.getUTCDate() - 1);
    }
    weeks.push({ start, end: dateKey(day) });
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return weeks;
}

export function weekLabel(week) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).formatRange(semesterDay(week.start), semesterDay(week.end));
}

export function eventDate(event) {
  return (
    localEventTime(event.startsAt || event.endsAt).slice(0, 10) ||
    event.placement?.date ||
    ""
  );
}

export function eventSemester(event) {
  return semesterForDate(eventDate(event)) || event.placement?.semester || "";
}

export function semesterGroups(semester, events, showEmpty) {
  const weeks = semesterWeeks(semester).map((week) => ({
    ...week,
    events: [],
  }));
  const ideas = [];
  for (const event of events) {
    const date = eventDate(event);
    const target = date || event.placement?.week;
    const week = weeks.find(
      ({ start, end }) => target >= start && target <= end,
    );
    (week?.events || ideas).push({ event, date });
  }
  // Dates first, then times within a date. Target-week-only drafts come last.
  const slot = ({ event, date }) =>
    `${date || "~"}${event.startsAt || event.endsAt || "~"}`;
  for (const { events: rows } of weeks) {
    rows.sort((a, b) => {
      const left = slot(a);
      const right = slot(b);
      return (left > right) - (left < right);
    });
  }
  return {
    weeks: showEmpty ? weeks : weeks.filter((week) => week.events.length),
    ideas,
  };
}
