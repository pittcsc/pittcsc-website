import React from "react";
import {
  FIRST_SEMESTER,
  LAST_SEMESTER,
  semesterLabel,
  semesterWeeks,
  shiftSemester,
  weekLabel,
} from "../../../lib/staff/semesters.mjs";

const semesters = [];
for (
  let term = FIRST_SEMESTER;
  term <= LAST_SEMESTER;
  term = shiftSemester(term, 1)
) {
  semesters.push(term);
}

export default function DraftSchedule({ placement, onChange, showDate }) {
  const weeks = placement.semester ? semesterWeeks(placement.semester) : [];
  return (
    <div
      className="csc-events-draft-placement"
      role="group"
      aria-labelledby="draft-placement"
    >
      <p id="draft-placement" className="csc-events-note">
        {showDate
          ? "Draft placement: leave unscheduled, choose a target week, or pick a date with the time TBD."
          : "Draft placement: leave unscheduled or choose a target week."}
      </p>
      <div className="csc-events-times">
        <div>
          <label htmlFor="draft-semester">Semester</label>
          <select
            id="draft-semester"
            value={placement.semester}
            disabled={Boolean(placement.date)}
            onChange={(e) =>
              onChange({ ...placement, semester: e.target.value, week: "" })
            }
          >
            <option value="">No semester assigned</option>
            {semesters.map((semester) => (
              <option value={semester} key={semester}>
                {semesterLabel(semester)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="draft-week">Target week</label>
          <select
            id="draft-week"
            value={placement.week}
            disabled={!placement.semester || Boolean(placement.date)}
            onChange={(e) => onChange({ ...placement, week: e.target.value })}
          >
            <option value="">No target week</option>
            {weeks.map((week) => (
              <option value={week.start} key={week.start}>
                {weekLabel(week)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {showDate && (
        <>
          <label htmlFor="draft-date">Date with time TBD</label>
          <input
            id="draft-date"
            type="date"
            min="2000-01-01"
            max="2100-12-31"
            value={placement.date}
            onChange={(e) =>
              onChange({ ...placement, date: e.target.value, week: "" })
            }
          />
        </>
      )}
    </div>
  );
}
