import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calendarLink,
  eventForm,
  eventPath,
  eventSaveFields,
  eventSchedule,
  eventTemplateFields,
  localEventTime,
  syncLabel,
  syncMessage,
  templateReplacesEdits,
} from "../../src/lib/staff/events.mjs";

test("event forms always use New York wall time, across winter and summer", () => {
  assert.equal(localEventTime("2027-01-15T23:00:00Z"), "2027-01-15T18:00");
  assert.equal(localEventTime("2027-07-15T22:00:00Z"), "2027-07-15T18:00");
  assert.equal(localEventTime("2027-01-16T05:00:00Z"), "2027-01-16T00:00");
  assert.equal(eventForm().version, 0);
  assert.deepEqual(
    eventForm({
      title: "Workshop",
      location: "Room 1",
      version: 3,
      startsAt: "2027-01-15T23:00:00Z",
      endsAt: "2027-01-16T00:00:00Z",
    }),
    {
      title: "Workshop",
      location: "Room 1",
      description: "",
      start: "2027-01-15T18:00",
      end: "2027-01-15T19:00",
      food: "",
      speakers: "",
      placement: { semester: "", week: "", date: "" },
      foundryEvent: false,
      version: 3,
    },
  );
});

test("event form keeps the Foundry checkbox when editing", () => {
  assert.equal(eventForm().foundryEvent, false);
  assert.equal(eventForm({ foundryEvent: true }).foundryEvent, true);
});

test("an event template copies only editable details and preserves the new schedule", () => {
  const template = eventTemplateFields({
    id: "old-event",
    title: "Workshop",
    location: "Room 101",
    description: "Bring your resume.",
    foundryEvent: true,
    startsAt: "2027-01-15T23:00:00Z",
    endsAt: "2027-01-16T00:00:00Z",
    version: 7,
    calendarEventId: "old-calendar-event",
    attendanceUrl: "/attendance/old-event",
    food: "Last year's pizza",
    speakers: "Last year's speaker",
    placement: { semester: "2027-01-01", date: "2027-02-22" },
  });
  const form = { ...eventForm(), date: "2027-02-15", start: "18:00" };
  assert.equal(templateReplacesEdits(form, template), false);
  assert.equal(
    templateReplacesEdits({ ...form, location: "My room" }, template),
    true,
  );
  assert.equal(
    templateReplacesEdits({ ...form, title: "Workshop" }, template),
    false,
  );
  assert.deepEqual(
    { ...form, ...template },
    {
      title: "Workshop",
      location: "Room 101",
      description: "Bring your resume.",
      date: "2027-02-15",
      start: "18:00",
      end: "21:00",
      food: "",
      speakers: "",
      placement: { semester: "", week: "", date: "" },
      foundryEvent: true,
      version: 0,
    },
  );
});

test("new event defaults do not schedule a draft until a date is selected", () => {
  const form = eventForm();
  const unscheduled = eventSaveFields(form);
  assert.equal(unscheduled.start, "");
  assert.equal(unscheduled.end, "");
  assert.deepEqual(unscheduled.placement, form.placement);

  const date = "2027-02-15";
  const timed = eventSaveFields({ ...form, date });
  assert.equal(timed.start, `${date}T20:00`);
  assert.equal(timed.end, `${date}T21:00`);
  const timeTBD = eventSaveFields({ ...form, date, start: "", end: "" });
  assert.equal(timeTBD.start, "");
  assert.equal(timeTBD.end, "");
  assert.deepEqual(timeTBD.placement, { date });
});

test("editor round-trips staff notes and draft placement", () => {
  const placement = { semester: "2027-01-01", week: "", date: "2027-02-15" };
  const form = eventForm({ food: "Pizza", speakers: "Jamie", placement });
  assert.equal(form.food, "Pizza");
  assert.equal(form.speakers, "Jamie");
  assert.deepEqual(form.placement, placement);
});

test("draft schedules accept absent or partial times", () => {
  assert.equal(eventSchedule({}), "Date and time unset");
  assert.match(eventSchedule({ endsAt: "2027-01-16T00:00:00Z" }), /^Ends /);
  assert.equal(eventForm({ status: "draft", version: 2 }).start, "");
  assert.equal(syncLabel({ syncStatus: "not_published" }), "Unpublished");
});

test("sync messages distinguish saved records from calendar delivery and removal", () => {
  assert.equal(
    syncLabel({ status: "active", syncStatus: "failed" }),
    "Calendar sync failed",
  );
  assert.equal(
    syncLabel({ status: "cancelled", syncStatus: "failed" }),
    "Calendar removal failed",
  );
  assert.equal(
    syncLabel({ status: "cancelled", syncStatus: "synced" }),
    "Removed from calendar",
  );
  assert.match(
    syncMessage({ status: "cancelled", syncStatus: "pending" }),
    /publicly visible/,
  );
  assert.match(
    syncMessage({ status: "active", syncStatus: "pending" }),
    /Saved in the CRM/,
  );
});

test("calendar links and record URLs cannot inject an external destination", () => {
  assert.equal(eventPath("a/b", "sync"), "/staff/events/a%2Fb/sync");
  for (const raw of [
    "javascript:alert(1)",
    "https://calendar.google.com.evil.test/",
    "http://calendar.google.com/",
    "https://www.google.com/url?q=evil",
    "https://user@calendar.google.com/",
  ])
    assert.equal(calendarLink(raw), null);
  assert.ok(calendarLink("https://www.google.com/calendar/event?eid=test"));
});
