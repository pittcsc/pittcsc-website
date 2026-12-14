export function normalizeDirectoryText(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ");
}

// The badge counts the filter controls that are on. A name in the search
// pill is not one of those controls.
export function appliedFilterCount(filters, { resumeMode = false } = {}) {
  return (
    Number(Boolean(normalizeDirectoryText(filters.company))) +
    Number(Boolean(filters.alumni)) +
    Number(Boolean(filters.student)) +
    Number(!resumeMode && Boolean(filters.hasResume)) +
    Number(Boolean(filters.sortClass))
  );
}

export function directoryQuery(filters) {
  const params = new URLSearchParams();
  const name = normalizeDirectoryText(filters.name);
  const company = normalizeDirectoryText(filters.company);
  if (name) params.set("q", name);
  if (company) params.set("company", company);
  if (filters.alumni) params.set("alumni", "1");
  if (filters.student && !filters.alumni) params.set("student", "1");
  if (filters.hasResume) params.set("hasResume", "1");
  if (filters.sortClass) params.set("sort", "class");
  if (Number(filters.page) > 1) params.set("page", String(filters.page));
  return params;
}

export function filtersFromSearch(search = "") {
  const params = new URLSearchParams(
    String(search).startsWith("?") ? String(search).slice(1) : search,
  );
  const alumni = params.get("alumni") === "1";
  const page = Number(params.get("page"));
  return {
    name: normalizeDirectoryText(params.get("q") || ""),
    company: normalizeDirectoryText(params.get("company") || ""),
    alumni,
    student: params.get("student") === "1" && !alumni,
    hasResume: params.get("hasResume") === "1",
    sortClass: params.get("sort") === "class",
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}
