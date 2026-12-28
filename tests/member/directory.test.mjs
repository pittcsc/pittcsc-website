import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changeDirectory,
  classYearOptions,
  clearDirectoryFilters,
  countDirectoryFilters,
  DEFAULT_DIRECTORY,
  DIRECTORY_STATE_KEY,
  directoryPath,
  readDirectoryState,
} from "../../src/lib/member/directory.mjs";

const google = { id: "11111111-1111-4111-8111-111111111111", name: "Google" };

test("filters survive a round trip through the history entry", () => {
  const filters = changeDirectory(DEFAULT_DIRECTORY, {
    name: "Ada",
    company: google,
    interviewCompany: google,
    hasResume: true,
    students: true,
    graduationYear: "2027",
    sort: "class_desc",
    page: 3,
  });
  const saved = structuredClone({ key: "1", [DIRECTORY_STATE_KEY]: filters });
  assert.deepEqual(readDirectoryState(saved), filters);
});

test("a fresh or malformed history entry shows every member", () => {
  for (const state of [
    null,
    undefined,
    {},
    {
      [DIRECTORY_STATE_KEY]: {
        name: 4,
        company: "Google",
        interviewCompany: { name: "No id" },
        graduationYear: "soon",
        sort: "email",
        page: -1,
        hasResume: "yes",
      },
    },
  ]) {
    assert.deepEqual(readDirectoryState(state), { ...DEFAULT_DIRECTORY });
  }
});

test("changing a filter returns to page one and paging keeps filters", () => {
  const paged = changeDirectory(
    { ...DEFAULT_DIRECTORY, hasResume: true },
    { page: 2 },
  );
  assert.equal(paged.page, 2);
  assert.equal(paged.hasResume, true);
  assert.equal(changeDirectory(paged, { sort: "class_asc" }).page, 1);
});

test("students and alumni are exclusive", () => {
  const students = changeDirectory(DEFAULT_DIRECTORY, { students: true });
  const alumni = changeDirectory(students, { alumni: true });
  assert.deepEqual([alumni.students, alumni.alumni], [false, true]);
  const back = changeDirectory(alumni, { students: true });
  assert.deepEqual([back.students, back.alumni], [true, false]);
});

test("the badge counts applied filters and unchecking clears it", () => {
  assert.equal(countDirectoryFilters(DEFAULT_DIRECTORY), 0);
  const applied = changeDirectory(DEFAULT_DIRECTORY, {
    hasResume: true,
    graduationYear: "2027",
    company: { name: "PNC" },
  });
  assert.equal(countDirectoryFilters(applied), 3);
  const cleared = clearDirectoryFilters({
    ...applied,
    name: "Ada",
    sort: "class_asc",
  });
  assert.equal(countDirectoryFilters(cleared), 0);
  assert.deepEqual([cleared.name, cleared.sort], ["Ada", "class_asc"]);
  const unchecked = changeDirectory(
    { ...DEFAULT_DIRECTORY, hasResume: true },
    { hasResume: false },
  );
  assert.equal(countDirectoryFilters(unchecked), 0);
});

test("requests carry only the applied filters", () => {
  assert.equal(directoryPath(DEFAULT_DIRECTORY), "/members?page=1&sort=name");
  assert.equal(
    directoryPath({
      ...DEFAULT_DIRECTORY,
      name: "A & B",
      company: google,
      interviewCompany: google,
      students: true,
      hasResume: true,
      graduationYear: "2027",
      sort: "class_asc",
      page: 2,
    }),
    `/members?page=2&q=A+%26+B&company=Google&companyId=${google.id}&interviewCompanyId=${google.id}&students=1&hasResume=1&graduationYear=2027&sort=class_asc`,
  );
});

test("class years include upcoming classes and an older saved year", () => {
  const years = classYearOptions("", 2026);
  assert.deepEqual([years[0], years.at(-1)], ["2032", "2006"]);
  assert.equal(classYearOptions("1999", 2026)[0], "1999");
  assert.equal(classYearOptions("2027", 2026).length, years.length);
});
