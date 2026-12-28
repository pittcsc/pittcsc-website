export const EVENT_TIMEZONE = "America/New_York";

// Opens Google Calendar's own prompt to add the public CSC calendar to the
// member's list. It subscribes them as a viewer and grants no edit access.
export const ADD_CSC_CALENDAR_URL =
  "https://calendar.google.com/calendar/u/0/render?cid=f64u131to44gn3tn8g62ov2u1s%40group.calendar.google.com";

const timeOnly = new Intl.DateTimeFormat("en-US", {
  timeZone: EVENT_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
const dateBadge = new Intl.DateTimeFormat("en-US", {
  timeZone: EVENT_TIMEZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function eventDateBadge(timestamp) {
  const parts = dateBadge.formatToParts(new Date(timestamp));
  return {
    weekday: parts.find(({ type }) => type === "weekday").value,
    month: parts.find(({ type }) => type === "month").value,
    day: parts.find(({ type }) => type === "day").value,
    label: parts.map(({ value }) => value).join(""),
  };
}

export function formatEventTimes({ startsAt, endsAt }) {
  return `${timeOnly.format(new Date(startsAt))} – ${timeOnly.format(new Date(endsAt))}`;
}

export function isInProgress(event, now = Date.now()) {
  return (
    new Date(event.startsAt).getTime() <= now &&
    new Date(event.endsAt).getTime() > now
  );
}

export function eventExcerpt(description, limit = 180) {
  const text = description.trim().replace(/\s+/g, " ");
  if (text.length <= limit) return text;
  const clipped = text.slice(0, limit - 1);
  const lastSpace = clipped.lastIndexOf(" ");
  return `${(lastSpace > limit / 2 ? clipped.slice(0, lastSpace) : clipped).trimEnd()}…`;
}
