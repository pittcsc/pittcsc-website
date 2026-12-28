import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createAccountClient } from "../../src/lib/account/client.mjs";
import { openingRequests } from "../../src/lib/dashboard-requests.mjs";
import { createEarlyRequests } from "../../src/lib/early-requests.mjs";
import {
  DEFAULT_DIRECTORY,
  directoryPath,
} from "../../src/lib/member/directory.mjs";
import { attendanceReportPath } from "../../src/lib/staff/attendance.mjs";
import { currentSemester } from "../../src/lib/staff/semesters.mjs";
import { searchPath } from "../../src/lib/staff/user-management.mjs";

const NOW = 1_800_000_000_000;
const stored = (token, life = 3600) => ({
  access_token: token,
  expires_at: NOW / 1000 + life,
});

function fixture(t, respond = () => Response.json({ from: "early" })) {
  const sent = [];
  const clock = { now: NOW };
  const early = createEarlyRequests({
    apiURL: "http://localhost:8080/",
    now: () => clock.now,
    fetchImpl: async (url, options) => {
      sent.push({ url, ...options });
      return respond(url, options);
    },
  });
  t.after(early.drop);
  return { early, sent, clock };
}

function account(early, session, own = []) {
  return createAccountClient({
    getClient: async () => ({
      auth: {
        getSession: async () => ({ data: { session: session() } }),
        refreshSession: async () => ({ data: { session: session() } }),
      },
    }),
    apiURL: "http://localhost:8080",
    early,
    fetchImpl: async (url, options) => {
      own.push({ url, ...options });
      return Response.json({ from: "own" });
    },
  });
}

test("a view takes the early answer once, then sends its own requests", async (t) => {
  const { early, sent } = fixture(t);
  early.start(stored("a"), ["/profile"]);
  assert.equal(sent[0].headers.Authorization, "Bearer a");
  const own = [];
  const request = account(
    early,
    () => ({ access_token: "a", user: { id: "A" } }),
    own,
  );
  assert.deepEqual(await request("/profile", { userID: "A" }), {
    from: "early",
  });
  assert.deepEqual(await request("/profile", { userID: "A" }), { from: "own" });
  assert.equal(sent.length, 1);
  assert.equal(own.length, 1);
});

test("another user's session never receives an early answer", async (t) => {
  const { early } = fixture(t);
  early.start(stored("a"), ["/profile"]);
  const request = account(early, () => ({
    access_token: "b",
    user: { id: "B" },
  }));
  assert.deepEqual(await request("/profile", { userID: "B" }), { from: "own" });
  await assert.rejects(request("/profile", { userID: "A" }), { status: 401 });
});

test("an early answer is discarded when the session ends before it arrives", async (t) => {
  let answer;
  const { early } = fixture(t, () => new Promise((done) => (answer = done)));
  early.start(stored("a"), ["/profile"]);
  let session = { access_token: "a", user: { id: "A" } };
  const pending = account(early, () => session)("/profile", { userID: "A" });
  await new Promise(setImmediate);
  session = null;
  answer(Response.json({ from: "early" }));
  await assert.rejects(pending, { status: 401 });
});

test("dropping, a new start, and a change all cancel unread answers", async (t) => {
  const { early, sent } = fixture(t);
  const session = () => ({ access_token: "a", user: { id: "A" } });
  early.start(stored("a"), ["/profile"]);
  early.drop();
  assert.equal(sent[0].signal.aborted, true);
  assert.equal(await early.take("/profile", "a"), null);
  early.start(stored("a"), ["/profile"]);
  early.start(stored("b"), ["/profile"]);
  assert.equal(sent[1].signal.aborted, true);
  assert.equal(await early.take("/profile", "a"), null);
  early.start(stored("a"), ["/profile"]);
  const request = account(early, session);
  await request("/profile", { userID: "A", method: "PUT", body: "{}" });
  assert.deepEqual(await request("/profile", { userID: "A" }), { from: "own" });
});

test("an answer expires on time even when a suspended tab delays the timer", async (t) => {
  const { early, sent, clock } = fixture(t);
  early.start(stored("a"), ["/auth/session", "/staff/access"]);
  clock.now += 29_999;
  assert.ok(await early.take("/auth/session", "a"));
  clock.now += 1;
  assert.equal(await early.take("/staff/access", "a"), null);
  assert.equal(sent[1].signal.aborted, true);
});

test("nothing is sent early without a usable token", (t) => {
  const { early, sent } = fixture(t);
  for (const session of [null, {}, stored(undefined), stored("a", 60)])
    early.start(session, ["/profile"]);
  early.start({ access_token: "a" }, ["/profile"]);
  assert.equal(sent.length, 0);
});

test("a failed or refused early request behaves like an ordinary one", async (t) => {
  const failed = fixture(t, () => Promise.reject(new TypeError("offline")));
  const session = () => ({ access_token: "a", user: { id: "A" } });
  failed.early.start(stored("a"), ["/profile"]);
  assert.deepEqual(
    await account(failed.early, session)("/profile", { userID: "A" }),
    { from: "own" },
  );
  const refused = fixture(t, () =>
    Response.json({ error: "Access restricted." }, { status: 403 }),
  );
  refused.early.start(stored("a"), ["/staff/access"]);
  await assert.rejects(
    account(refused.early, session)("/staff/access", { userID: "A" }),
    { status: 403, message: "Access restricted." },
  );
});

test("a caller that leaves cancels the early request it waits for", async (t) => {
  const { early, sent } = fixture(
    t,
    (_, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  early.start(stored("a"), ["/profile"]);
  const caller = new AbortController();
  const taken = early.take("/profile", "a", caller.signal);
  caller.abort();
  assert.equal(await taken, null);
  assert.equal(sent[0].signal.aborted, true);
});

test("each page opens with its own requests and only staff pages ask for staff data", () => {
  const open = (pathname, search) => openingRequests({ pathname, search });
  assert.deepEqual(open("/dashboard/"), [
    "/auth/session",
    "/profile",
    "/events/upcoming",
  ]);
  assert.deepEqual(open("/dashboard/staff/user-management"), [
    "/auth/session",
    "/profile",
    "/staff/access",
    "/staff/roles",
    "/staff/users",
  ]);
  assert.ok(
    !open("/dashboard/staff/events", "?template=1").some((path) =>
      path.startsWith("/staff/events"),
    ),
  );
  for (const page of ["/dashboard/resume-review/token", "/login", "/"])
    assert.deepEqual(open(page), []);
  for (const page of ["", "/members", "/foundry", "/points", "/account"])
    assert.ok(
      !open(`/dashboard${page}`).some((path) => path.startsWith("/staff")),
    );
});

test("the opening requests match what the components ask for", () => {
  const opens = (page, ...paths) =>
    assert.deepEqual(
      openingRequests({ pathname: `/dashboard${page}` }).slice(
        page.startsWith("/staff") ? 3 : 2,
      ),
      paths,
    );
  opens("/members", directoryPath(DEFAULT_DIRECTORY));
  opens("/staff/user-management", "/staff/roles", searchPath());
  opens("/staff/attendance", attendanceReportPath({ sort: "desc", page: 1 }));
  opens(
    "/staff/events",
    `/staff/events/semester?${new URLSearchParams({
      semester: currentSemester(),
      filter: "all",
    })}`,
  );
  const id = "bdb1dd10-5679-979c-a82b-28edd1c8ccd2";
  opens(`/members/${id}`, `/members/${id}`);
  for (const [file, ...paths] of [
    ["account/ResumeSharePrompt.js", "/profile"],
    ["account/MyAccount.js", "/profile"],
    ["member/MemberHome.js", "/events/upcoming"],
    ["member/Foundry.js", "/points/foundry"],
    ["member/MyInterviews.js", "/profile/interviews"],
    ["points/PointsProfile.js", "/points/categories", "/points/me"],
    ["staff/StaffDashboard.js", "/staff/access"],
    ["staff/user-management/UserManagement.js", "/staff/roles"],
    ["staff/points/PointClaims.js", "/staff/points/claims"],
    ["staff/points/PointClaims.js", "/points/categories"],
  ]) {
    const source = readFileSync(
      new URL(`../../src/components/${file}`, import.meta.url),
      "utf8",
    );
    for (const path of paths)
      assert.ok(source.includes(`"${path}"`), `${file} ${path}`);
  }
});

test("the opening semester changes with the calendar in Pittsburgh", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  for (const time of [
    "2027-01-01T04:59:59Z",
    "2027-01-01T05:00:00Z",
    "2027-07-01T03:59:59Z",
    "2027-07-01T04:00:00Z",
  ]) {
    t.mock.timers.setTime(Date.parse(time));
    assert.ok(
      openingRequests({ pathname: "/dashboard/staff/events" })
        .at(-1)
        .includes(`semester=${currentSemester()}&`),
      time,
    );
  }
});
