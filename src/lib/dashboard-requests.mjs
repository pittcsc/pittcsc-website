// This is in the script that every public page loads, so the paths are written
// out here instead of importing the staff modules that build them. A test
// compares the two.
const semester = () => {
  const [year, month] = new Date()
    .toLocaleDateString("en-CA", { timeZone: "America/New_York" })
    .split("-");
  return `${year}-${month < 7 ? "01" : "07"}-01`;
};

const views = {
  "": () => ["/events/upcoming"],
  "/members": () => ["/members?page=1&sort=name"],
  "/members/my-interviews": () => ["/profile/interviews"],
  "/foundry": () => ["/points/foundry"],
  "/points": () => [
    "/points/categories",
    "/points/me",
    "/points/leaderboard?period=all",
    "/points/leaderboard?period=7d",
  ],
  "/points/submissions": () => ["/points/categories", "/points/me"],
  "/staff/user-management": () => ["/staff/roles", "/staff/users"],
  "/staff/events": () => [
    `/staff/events/semester?semester=${semester()}&filter=all`,
  ],
  "/staff/point-claims": () => ["/staff/points/claims", "/points/categories"],
  "/staff/attendance": () => ["/staff/attendance"],
};

// The requests that a dashboard page sends when it opens, session check first.
// They must match what the page's components ask for: a path that differs is
// only a wasted request, because the component then sends its own.
export function openingRequests({ pathname, search = "" }) {
  const dashboard = /^\/dashboard(\/.*)?$/.exec(pathname.replace(/\/+$/, ""));
  if (!dashboard) return [];
  const page = dashboard[1] || "";
  // Shared reviews also open without an account and load themselves.
  if (page.startsWith("/resume-review/")) return [];
  const requests = ["/auth/session", "/profile"];
  if (/^\/staff(\/|$)/.test(page)) requests.push("/staff/access");
  const member = /^\/members\/[0-9a-f-]{36}$/i.test(page);
  if (member) requests.push(page);
  // A query string can open a page on something else than its first list.
  else if (!search && Object.hasOwn(views, page))
    requests.push(...views[page]());
  return requests;
}
