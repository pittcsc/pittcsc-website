import assert from "node:assert/strict";
import { test } from "node:test";
import {
  currentSemester,
  eventSemester,
  semesterGroups,
  semesterWeeks,
  shiftSemester,
} from "../../src/lib/staff/semesters.mjs";

test("semester boundaries use New York midnight and weeks clip at both ends", () => {
  assert.equal(currentSemester("2027-07-01T03:59:59Z"), "2027-01-01");
  assert.equal(currentSemester("2027-07-01T04:00:00Z"), "2027-07-01");
  assert.equal(currentSemester("2028-01-01T04:59:59Z"), "2027-07-01");
  assert.equal(currentSemester("2028-01-01T05:00:00Z"), "2028-01-01");
  assert.equal(shiftSemester("2027-01-01", -1), "2026-07-01");
  assert.equal(shiftSemester("2027-07-01", 1), "2028-01-01");

  const spring = semesterWeeks("2027-01-01");
  assert.deepEqual(spring[0], { start: "2027-01-01", end: "2027-01-03" });
  assert.deepEqual(spring.at(-1), { start: "2027-06-28", end: "2027-06-30" });
  const dst = spring.find((week) => week.start === "2027-03-08");
  assert.equal(dst.end, "2027-03-14");
});

test("planner groups precise times, tentative dates, target weeks and ideas", () => {
  const events = [
    { id: "idea", placement: { semester: "2027-01-01" } },
    { id: "week", placement: { semester: "2027-01-01", week: "2027-06-28" } },
    { id: "date", placement: { semester: "2027-01-01", date: "2027-06-29" } },
    { id: "legacy" },
    {
      id: "scheduled",
      startsAt: "2027-07-01T02:00:00Z",
      endsAt: "2027-07-01T05:00:00Z",
    },
    { id: "end-only", endsAt: "2027-07-01T01:00:00Z" },
  ];
  const filtered = semesterGroups("2027-01-01", events, false);
  assert.equal(filtered.weeks.length, 1);
  assert.deepEqual(
    filtered.weeks[0].events.map(({ event, date }) => [event.id, date]),
    [
      ["date", "2027-06-29"],
      ["end-only", "2027-06-30"],
      ["scheduled", "2027-06-30"],
      ["week", ""],
    ],
  );
  assert.deepEqual(
    filtered.ideas.map(({ event }) => event.id),
    ["idea", "legacy"],
  );
  assert.equal(semesterGroups("2027-01-01", [], true).weeks.length, 27);
  assert.equal(eventSemester(events[4]), "2027-01-01");
  assert.equal(
    eventSemester({ startsAt: "2027-07-01T04:00:00Z" }),
    "2027-07-01",
  );
});
