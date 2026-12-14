import assert from "node:assert/strict";
import test from "node:test";
import {
  appliedFilterCount,
  directoryQuery,
  filtersFromSearch,
} from "../../src/lib/member/directory-search.mjs";

test("the filter count matches the controls that are on", () => {
  assert.equal(appliedFilterCount({ company: "", alumni: false }), 0);
  assert.equal(
    appliedFilterCount({ company: "   ", alumni: false, hasResume: false }),
    0,
  );
  assert.equal(
    appliedFilterCount({
      company: "",
      alumni: false,
      student: true,
      hasResume: false,
      sortClass: true,
    }),
    2,
  );
  assert.equal(
    appliedFilterCount(
      { company: "", hasResume: true },
      { resumeMode: true },
    ),
    0,
  );
});

test("a directory search round-trips through the members URL", () => {
  const filters = {
    name: "Casey",
    company: "Google",
    alumni: false,
    student: true,
    hasResume: true,
    sortClass: true,
    page: 2,
  };
  const search = directoryQuery(filters).toString();
  assert.deepEqual(filtersFromSearch(search), filters);
  assert.equal(filtersFromSearch("").page, 1);
  assert.equal(filtersFromSearch("?alumni=1&student=1").student, false);
  assert.equal(filtersFromSearch("?alumni=1&student=1").alumni, true);
});
