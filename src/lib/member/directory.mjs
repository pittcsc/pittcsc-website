// Members filters live in the browser history entry, so Back and the profile's
// Members link restore them. They stay out of the URL because page URLs are
// sent to analytics and a search can contain a member's name.
export const DIRECTORY_STATE_KEY = "memberDirectory";

export const DEFAULT_DIRECTORY = Object.freeze({
  name: "",
  company: null,
  interviewCompany: null,
  students: false,
  alumni: false,
  hasResume: false,
  graduationYear: "",
  sort: "name",
  page: 1,
});

export const directorySorts = [
  { value: "name", label: "Name" },
  { value: "class_asc", label: "Oldest class" },
  { value: "class_desc", label: "Newest class" },
];

export const normalizeSearch = (value) =>
  String(value ?? "")
    .trim()
    .replace(/\s+/g, " ");

function savedCompany(value, needsID) {
  if (typeof value?.name !== "string" || !value.name) return null;
  if (needsID && !value.id) return null;
  return value;
}

export function readDirectoryState(historyState) {
  const saved = historyState?.[DIRECTORY_STATE_KEY] ?? {};
  const year = Number(saved.graduationYear);
  return {
    name: typeof saved.name === "string" ? saved.name : "",
    company: savedCompany(saved.company, false),
    interviewCompany: savedCompany(saved.interviewCompany, true),
    students: saved.students === true && saved.alumni !== true,
    alumni: saved.alumni === true,
    hasResume: saved.hasResume === true,
    graduationYear:
      Number.isInteger(year) && year >= 1900 && year <= 2100
        ? String(year)
        : "",
    sort: directorySorts.some(({ value }) => value === saved.sort)
      ? saved.sort
      : DEFAULT_DIRECTORY.sort,
    page: Number.isInteger(saved.page) && saved.page > 0 ? saved.page : 1,
  };
}

// Any change other than paging returns to the first page. Students and alumni
// are exclusive, so choosing one clears the other.
export function changeDirectory(current, patch) {
  return {
    ...current,
    ...(patch.students ? { alumni: false } : {}),
    ...(patch.alumni ? { students: false } : {}),
    page: 1,
    ...patch,
  };
}

export function clearDirectoryFilters(current) {
  return { ...DEFAULT_DIRECTORY, name: current.name, sort: current.sort };
}

export function countDirectoryFilters(filters) {
  return [
    filters.company,
    filters.interviewCompany,
    filters.students,
    filters.alumni,
    filters.hasResume,
    filters.graduationYear,
  ].filter(Boolean).length;
}

export function directoryPath(filters) {
  const params = new URLSearchParams({ page: String(filters.page) });
  if (filters.name) params.set("q", filters.name);
  if (filters.company) params.set("company", filters.company.name);
  if (filters.company?.id) params.set("companyId", filters.company.id);
  if (filters.interviewCompany)
    params.set("interviewCompanyId", filters.interviewCompany.id);
  if (filters.students) params.set("students", "1");
  if (filters.alumni) params.set("alumni", "1");
  if (filters.hasResume) params.set("hasResume", "1");
  if (filters.graduationYear)
    params.set("graduationYear", filters.graduationYear);
  if (filters.sort) params.set("sort", filters.sort);
  return `/members?${params}`;
}

export function classYearOptions(selected, currentYear) {
  const years = Array.from({ length: 27 }, (_, index) =>
    String(currentYear + 6 - index),
  );
  return !selected || years.includes(selected) ? years : [selected, ...years];
}
