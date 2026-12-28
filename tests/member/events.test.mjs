import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ADD_CSC_CALENDAR_URL,
  eventDateBadge,
  eventExcerpt,
  formatEventTimes,
  isInProgress,
} from "../../src/lib/member/events.mjs";

test("event card dates use Pittsburgh's calendar day, even across a UTC month boundary", () => {
  assert.deepEqual(eventDateBadge("2027-01-01T03:30:00Z"), {
    weekday: "Thu",
    month: "Dec",
    day: "31",
    label: "Thu, Dec 31, 2026",
  });
  assert.deepEqual(eventDateBadge("2027-01-01T06:00:00Z"), {
    weekday: "Fri",
    month: "Jan",
    day: "1",
    label: "Fri, Jan 1, 2027",
  });
});

test("the clock row shows only the time range, including changes in Eastern offset", () => {
  assert.equal(
    formatEventTimes({
      startsAt: "2026-07-10T22:00:00Z",
      endsAt: "2026-07-10T23:00:00Z",
    }),
    "6:00 PM EDT – 7:00 PM EDT",
  );
  assert.equal(
    formatEventTimes({
      startsAt: "2027-01-11T04:00:00Z",
      endsAt: "2027-01-11T06:00:00Z",
    }),
    "11:00 PM EST – 1:00 AM EST",
  );
  assert.equal(
    formatEventTimes({
      startsAt: "2026-11-01T05:30:00Z",
      endsAt: "2026-11-01T06:30:00Z",
    }),
    "1:30 AM EDT – 1:30 AM EST",
  );
});

test("an event is in progress from its start until, but not including, its end", () => {
  const event = {
    startsAt: "2026-11-02T18:00:00Z",
    endsAt: "2026-11-02T19:00:00Z",
  };
  assert.equal(isInProgress(event, Date.parse("2026-11-02T17:59:59Z")), false);
  assert.equal(isInProgress(event, Date.parse(event.startsAt)), true);
  assert.equal(isInProgress(event, Date.parse(event.endsAt)), false);
});

test("descriptions are compact and whitespace is normalized", () => {
  assert.equal(
    eventExcerpt("  Bring a laptop\n and a friend.  "),
    "Bring a laptop and a friend.",
  );
  assert.equal(
    eventExcerpt("A long description with more details", 20),
    "A long description…",
  );
});

test("the calendar link offers the same calendar that published events go to", () => {
  const source = readFileSync(
    new URL("../../backend/internal/events/event.go", import.meta.url),
    "utf8",
  );
  const [, clubCalendarID] = source.match(/ClubCalendarID = "([^"]+)"/);
  const link = new URL(ADD_CSC_CALENDAR_URL);
  assert.equal(link.origin, "https://calendar.google.com");
  assert.deepEqual([...link.searchParams], [["cid", clubCalendarID]]);
});
