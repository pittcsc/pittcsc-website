// Local-only, synthetic Auth fixtures. No tokens, keys, or personal records are
// logged. Exercises real HTTP authorization, Postgres, and a fake calendar.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { parse } from "dotenv";
import { createClient } from "@supabase/supabase-js";

const clients = [];
let stage = "local configuration";
const check = (condition, message) => {
  if (!condition)
    throw Object.assign(new Error(message), { testFailure: true });
};
function localURL(raw) {
  const url = new URL(raw);
  check(
    url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname),
    "Nonlocal service refused",
  );
  return url.origin;
}
function sql(query) {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      "supabase_db_pittcsc-website",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-tA",
    ],
    {
      input: query,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    },
  ).trim();
}

async function main() {
  const frontend = parse(
    readFileSync(new URL("../.env.development", import.meta.url)),
  );
  const backend = parse(
    readFileSync(new URL("../backend/.env", import.meta.url)),
  );
  const authURL = localURL(frontend.GATSBY_SUPABASE_URL);
  const apiURL = localURL(process.env.TEST_API_URL || frontend.GATSBY_API_URL);
  const mailURL = "http://127.0.0.1:54324";
  const databaseURL = process.env.DATABASE_URL || backend.DATABASE_URL;
  check(
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseURL).hostname),
    "Nonlocal database refused",
  );
  check(
    (process.env.GOOGLE_CALENDAR_MODE ||
      backend.GOOGLE_CALENDAR_MODE ||
      "disabled") === "disabled",
    "Use disabled calendar mode for local API fixtures",
  );
  const suffix = randomUUID();
  async function fixture(name) {
    const email = `csc-events-test-${name}-${suffix}@pitt.edu`;
    const client = createClient(
      authURL,
      frontend.GATSBY_SUPABASE_PUBLISHABLE_KEY,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          storageKey: email,
        },
      },
    );
    clients.push(client);
    const sent = await client.auth.signInWithOtp({ email });
    check(
      !sent.error,
      `OTP request failed (${sent.error?.code || sent.error?.status || "unknown"})`,
    );
    let code;
    for (let n = 0; n < 30 && !code; n++) {
      const result = await (
        await fetch(
          `${mailURL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
        )
      ).json();
      if (result.messages?.length) {
        const message = await (
          await fetch(`${mailURL}/api/v1/message/${result.messages[0].ID}`)
        ).json();
        code = (message.Text || message.HTML || "").match(/\b\d{6}\b/)?.[0];
      }
      if (!code) await delay(250);
    }
    check(code, "Mail not received");
    const verified = await client.auth.verifyOtp({
      email,
      token: code,
      type: "email",
    });
    check(!verified.error && verified.data.session, "OTP verification failed");
    const id = verified.data.user.id;
    check(/^[a-f0-9-]{36}$/.test(id), "Invalid fixture ID");
    return { id, email, client, token: verified.data.session.access_token };
  }
  const api = (user, path, method = "GET", body) =>
    fetch(`${apiURL}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(user && { Authorization: `Bearer ${user.token}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const json = async (response, code = 200) => {
    check(
      response.status === code,
      `Unexpected HTTP status ${response.status}`,
    );
    return response.json();
  };

  stage = "synthetic staff and member fixtures";
  const [a, b, member] = await Promise.all(["a", "b", "member"].map(fixture));
  for (const account of [a, b, member])
    await json(await api(account, "/auth/session"));
  for (const [index, account] of [a, b, member].entries())
    await json(
      await api(account, "/profile", "PUT", {
        firstName: "EventsFixture",
        lastName: `Member${index}`,
        graduationYear: 2028,
        majors: ["Computer Science"],
      }),
    );
  for (const account of [a, b]) {
    execFileSync(
      "go",
      [
        "run",
        "./cmd/grant-staff",
        "--email",
        account.email,
        "--operator",
        "local-events-test",
      ],
      {
        cwd: new URL("../backend/", import.meta.url),
        env: { ...process.env, DATABASE_URL: databaseURL },
        stdio: "pipe",
      },
    );
  }
  check(
    (await json(await api(a, "/staff/events"))).calendarEnabled === false,
    "The running API must have calendar delivery disabled before fixture writes",
  );
  stage = "member event list authorization and response fields";
  check(
    (await api(null, "/events/upcoming")).status === 401,
    "Anonymous event list read",
  );
  const memberEvents = await json(await api(member, "/events/upcoming"));
  check(
    Array.isArray(memberEvents.events) && memberEvents.events.length <= 3,
    "Invalid member event list",
  );
  for (const listed of memberEvents.events)
    check(
      Object.keys(listed).every((key) =>
        [
          "id",
          "title",
          "location",
          "description",
          "startsAt",
          "endsAt",
          "foundryEvent",
          "eligible",
        ].includes(key),
      ),
      "Member event list exposed staff fields",
    );
  const id = randomUUID();
  const path = `/staff/events/${id}`;
  const input = {
    title: "[Local fixture] Upcoming workshop",
    location: "Test room",
    description: "Synthetic local event",
    start: "2040-10-20T18:00",
    end: "2040-10-20T19:00",
    version: 0,
  };

  stage = "anonymous and non-staff access denial";
  const operations = [
    ["GET", "/staff/events"],
    ["GET", "/staff/events/semester"],
    ["GET", path],
    ["GET", `${path}/history`],
    ["PUT", path, input],
    ["POST", `${path}/sync`],
    ["POST", `${path}/cancel`, { version: 1 }],
  ];
  for (const [method, route, body] of operations) {
    check(
      (await api(null, route, method, body)).status === 401,
      "Anonymous event access",
    );
    check(
      (await api(member, route, method, body)).status === 403,
      "Member event access",
    );
  }
  for (const role of ["foundry", "alumni"]) {
    sql(
      `insert into csc.user_roles (auth_user_id, role) values ('${member.id}', '${role}')`,
    );
    check(
      (await api(member, "/staff/events")).status === 403,
      "Non-staff role combination allowed",
    );
  }

  stage = "validation and trusted fields";
  for (const invalid of [
    { ...input, role: "staff" },
    { ...input, calendarId: "other" },
    { ...input, timezone: "UTC" },
    { ...input, foundryEvent: "yes" },
    { ...input, location: "" },
    { ...input, end: input.start },
    { ...input, start: "2027-03-14T02:30", end: "2027-03-14T04:00" },
  ])
    check(
      (await api(a, path, "PUT", invalid)).status === 400,
      "Invalid event accepted",
    );

  stage = "semester planner placement, filters, and private notes";
  const plannerPath = `/staff/events/${randomUUID()}`;
  const plannerList = async (semester, filter) => {
    const params = new URLSearchParams({ semester, filter });
    return json(await api(a, `/staff/events/semester?${params}`));
  };
  const currentPlan = await plannerList("", "drafts");
  const legacy = await json(
    await api(a, plannerPath, "PUT", { title: "Legacy idea", draft: true }),
  );
  check(
    currentPlan.semester &&
      (await plannerList("", "all")).events.some(
        (e) => e.id === legacy.id && !e.placement,
      ),
    "Unassigned draft was not shown in the current semester",
  );
  const spring = "2040-01-01";
  const fall = "2040-07-01";
  const draftPlan = {
    title: "Planner fixture",
    draft: true,
    version: legacy.version,
    food: "Private menu",
    speakers: "Private invitations",
    placement: { semester: spring, week: "2040-02-06" },
  };
  check(
    (
      await api(a, plannerPath, "PUT", {
        ...draftPlan,
        placement: { semester: spring, week: fall },
      })
    ).status === 400,
    "Out-of-semester target week accepted",
  );
  const planned = await json(await api(a, plannerPath, "PUT", draftPlan));
  const retry = await json(await api(a, plannerPath, "PUT", draftPlan));
  check(
    retry.version === planned.version,
    "Draft planning retry duplicated the edit",
  );
  check(
    (await plannerList(spring, "drafts")).events.some(
      (e) =>
        e.id === planned.id &&
        e.placement?.week === "2040-02-06" &&
        e.food === draftPlan.food &&
        e.speakers === draftPlan.speakers,
    ),
    "Target-week draft was not returned with its planning notes",
  );
  check(
    !(await plannerList("", "all")).events.some((e) => e.id === planned.id) ||
      currentPlan.semester === spring,
    "Assigned draft still appeared in the current semester",
  );
  const moved = await json(
    await api(b, plannerPath, "PUT", {
      ...draftPlan,
      version: planned.version,
      placement: { date: "2040-07-01" },
    }),
  );
  check(
    moved.placement?.semester === fall &&
      !(await plannerList(spring, "all")).events.some(
        (e) => e.id === moved.id,
      ) &&
      (await plannerList(fall, "all")).events.some((e) => e.id === moved.id) &&
      !(await plannerList(fall, "upcoming")).events.some(
        (e) => e.id === moved.id,
      ),
    "Date-only draft did not move to Fall or was included in Upcoming",
  );
  let plannerEvent = await json(
    await api(a, plannerPath, "PUT", {
      ...input,
      title: moved.title,
      version: moved.version,
      start: "2040-07-01T00:00",
      end: "2040-07-01T01:00",
    }),
  );
  check(
    !plannerEvent.placement &&
      plannerEvent.food === draftPlan.food &&
      (await plannerList(fall, "upcoming")).events.some(
        (e) => e.id === moved.id,
      ) &&
      !(await plannerList(fall, "drafts")).events.some(
        (e) => e.id === moved.id,
      ),
    "Publishing did not use the actual start date or preserve omitted notes",
  );
  const publicView = await json(await api(member, `/attendance/${moved.id}`));
  check(
    !Object.hasOwn(publicView, "food") &&
      !Object.hasOwn(publicView, "speakers"),
    "Private notes leaked to a member view",
  );
  plannerEvent = await json(
    await api(a, `${plannerPath}/cancel`, "POST", {
      version: plannerEvent.version,
    }),
  );
  check(
    (await plannerList(fall, "cancelled")).events.some(
      (e) => e.id === plannerEvent.id,
    ) &&
      !(await plannerList(fall, "all")).events.some(
        (e) => e.id === plannerEvent.id,
      ),
    "Cancelled event was not exclusive to the Cancelled filter",
  );
  const pastPlannerEvent = await json(
    await api(a, `/staff/events/${randomUUID()}`, "PUT", {
      ...input,
      start: "2001-06-30T23:59",
      end: "2001-07-01T01:00",
    }),
  );
  check(
    (await plannerList("2001-01-01", "past")).events.some(
      (e) => e.id === pastPlannerEvent.id,
    ) &&
      !(await plannerList("2001-07-01", "past")).events.some(
        (e) => e.id === pastPlannerEvent.id,
      ),
    "An overnight past event was not grouped solely by its Pittsburgh start date",
  );

  stage = "Foundry event eligibility, staff grants, and idempotent retries";
  const foundryID = randomUUID();
  const foundryPath = `/staff/events/${foundryID}`;
  const foundryInput = {
    ...input,
    title: "[Local fixture] Foundry event",
    foundryEvent: true,
  };
  stage = "Foundry event save";
  const foundrySave = await api(a, foundryPath, "PUT", foundryInput);
  check(
    foundrySave.status === 200,
    `Foundry save returned ${foundrySave.status}: ${foundrySave.status === 400 ? (await foundrySave.json()).error : "unexpected status"}`,
  );
  const foundryEvent = await foundrySave.json();
  check(foundryEvent.foundryEvent, "Foundry event flag was not saved");
  const foundryAttendance = `/attendance/${foundryID}`;
  let foundryState = await json(await api(member, foundryAttendance));
  check(
    foundryState.foundryEvent && !foundryState.eligible,
    "Legacy Foundry role incorrectly granted eligibility",
  );
  check(
    (await api(member, foundryAttendance, "POST")).status === 403,
    "Ineligible member checked in",
  );
  const grantPath = `/staff/users/${member.id}/foundry-grant`;
  const grantRequest = { requestId: randomUUID() };
  check(
    (await api(null, grantPath, "POST", grantRequest)).status === 401 &&
      (await api(member, grantPath, "POST", grantRequest)).status === 403,
    "Non-staff grant accepted",
  );
  check(
    (await api(a, grantPath, "POST", { requestId: "bad" })).status === 400,
    "Invalid grant request accepted",
  );
  stage = "Foundry grant creation and retry";
  const granted = await json(await api(a, grantPath, "POST", grantRequest));
  check(Boolean(granted.foundryGrantExpiresAt), "Staff grant was not saved");
  const retriedGrant = await json(
    await api(a, grantPath, "POST", grantRequest),
  );
  check(
    retriedGrant.foundryGrantExpiresAt === granted.foundryGrantExpiresAt,
    "Grant retry extended the 30-day window",
  );
  const concurrentGrants = await Promise.all([
    api(a, grantPath, "POST", grantRequest),
    api(b, grantPath, "POST", grantRequest),
  ]);
  for (const response of concurrentGrants)
    check(
      (await json(response)).foundryGrantExpiresAt ===
        granted.foundryGrantExpiresAt,
      "Concurrent retry extended the grant",
    );
  check(
    sql(
      `select count(*) from csc.foundry_grant_audit where request_id='${grantRequest.requestId}'`,
    ) === "1",
    "Grant retry duplicated audit",
  );
  check(
    sql(
      `select extract(epoch from expires_at - granted_at)::bigint from csc.foundry_grants where auth_user_id='${member.id}'`,
    ) === "2592000",
    "Grant did not last exactly 30 days",
  );
  let foundryStatus = await json(await api(member, "/points/foundry"));
  check(
    foundryStatus.active &&
      foundryStatus.points < 50 &&
      foundryStatus.grantExpiresAt === granted.foundryGrantExpiresAt,
    "Member Foundry status did not reflect staff grant",
  );
  foundryState = await json(await api(member, foundryAttendance));
  check(foundryState.eligible, "Staff grant did not enable Foundry check-in");
  const checkedIn = await json(await api(member, foundryAttendance, "POST"));
  check(Boolean(checkedIn.checkedInAt), "Granted member was not checked in");
  stage = "Foundry grant renewal and revocation";
  const renewed = await json(
    await api(b, grantPath, "POST", { requestId: randomUUID() }),
  );
  check(
    Date.parse(renewed.foundryGrantExpiresAt) >=
      Date.parse(granted.foundryGrantExpiresAt),
    "Renewal shortened the grant",
  );
  const revokePath = `${grantPath}/revoke`;
  const revokeRequest = { requestId: randomUUID() };
  const revoked = await json(await api(b, revokePath, "POST", revokeRequest));
  check(revoked.foundryGrantExpiresAt === null, "Grant revocation failed");
  const retriedRevoke = await json(
    await api(b, revokePath, "POST", revokeRequest),
  );
  check(
    retriedRevoke.foundryGrantExpiresAt === null,
    "Revoke retry restored the grant",
  );
  check(
    sql(
      `select count(*) from csc.foundry_grant_audit where request_id='${revokeRequest.requestId}'`,
    ) === "1",
    "Revoke retry duplicated audit",
  );
  check(
    (await json(await api(member, foundryAttendance, "POST"))).checkedInAt ===
      checkedIn.checkedInAt,
    "Check-in retry after grant revocation lost the original attendance",
  );

  const toggleID = randomUUID();
  const togglePath = `/staff/events/${toggleID}`;
  let toggleEvent = await json(
    await api(a, togglePath, "PUT", {
      ...input,
      title: "[Local fixture] Toggle event",
      foundryEvent: false,
    }),
  );
  const toggleAttendance = `/attendance/${toggleID}`;
  check(
    (await json(await api(member, toggleAttendance))).eligible,
    "Ordinary event was restricted",
  );
  toggleEvent = await json(
    await api(a, togglePath, "PUT", {
      ...input,
      title: "[Local fixture] Toggle event",
      version: toggleEvent.version,
      foundryEvent: true,
    }),
  );
  check(
    toggleEvent.foundryEvent &&
      !(await json(await api(member, toggleAttendance))).eligible &&
      (await api(member, toggleAttendance, "POST")).status === 403,
    "Changing event audience did not restrict future check-ins",
  );

  stage = "Foundry earned points eligibility";
  for (let n = 0; n < 5; n++) {
    await json(
      await api(member, "/points/claims", "POST", {
        category: "paper",
        url: `https://example.com/foundry-fixture/${suffix}/${n}`,
        summary:
          "Synthetic paper summary for the local Foundry eligibility check.",
        affirmed: true,
      }),
      201,
    );
  }
  foundryStatus = await json(await api(member, "/points/foundry"));
  check(
    foundryStatus.active &&
      foundryStatus.points >= 50 &&
      foundryStatus.grantExpiresAt === null,
    "Honor-system points did not earn Foundry status after grant revocation",
  );
  check(
    (await json(await api(member, toggleAttendance))).eligible,
    "Points did not enable Foundry check-in",
  );
  await json(await api(member, toggleAttendance, "POST"));
  check(
    (await json(await api(b, foundryAttendance))).eligible,
    "Staff without points was not eligible",
  );

  stage = "staff-only event spending and receipts";
  const spendingID = randomUUID();
  const spendingPath = `/staff/events/${spendingID}`;
  await json(await api(a, spendingPath, "PUT", input));
  const receiptRoute = `${spendingPath}/receipts/${randomUUID()}`;
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  const putReceipt = (user, amount = "4250", body = png) =>
    fetch(`${apiURL}${receiptRoute}?amountCents=${amount}`, {
      method: "PUT",
      headers: {
        "Content-Type": "image/png",
        ...(user && { Authorization: `Bearer ${user.token}` }),
      },
      body,
    });
  for (const [user, code] of [
    [null, 401],
    [member, 403],
  ]) {
    check(
      (await api(user, `${spendingPath}/expenses`)).status === code &&
        (await putReceipt(user)).status === code &&
        (await api(user, receiptRoute)).status === code &&
        (await api(user, receiptRoute, "DELETE")).status === code,
      "Non-staff spending access",
    );
  }
  check(
    (await putReceipt(a, "-1")).status === 400 &&
      (await putReceipt(a, "12.50")).status === 400 &&
      (await putReceipt(a, "4250", Buffer.from("<svg/>"))).status === 400,
    "Invalid receipt accepted",
  );
  check(
    (await api(a, `${spendingPath}/expenses`, "PUT", { totalCents: 1 }))
      .status === 405,
    "Spending total is writable",
  );
  for (let n = 0; n < 2; n++)
    check((await putReceipt(a)).status === 204, "Receipt upload failed");
  check(
    (await putReceipt(b, "1")).status === 409,
    "Receipt amount changed by ID reuse",
  );
  const withReceipt = await json(await api(b, `${spendingPath}/expenses`));
  check(
    withReceipt.receipts.length === 1 &&
      withReceipt.receipts[0].amountCents === 4250 &&
      withReceipt.totalCents === 4250,
    "Retried receipt duplicated or total not derived from receipts",
  );
  for (const [user, code] of [
    [null, 401],
    [member, 403],
  ])
    check(
      (
        await api(user, `${receiptRoute}/amount`, "PUT", {
          amountCents: 1,
          previousAmountCents: 4250,
        })
      ).status === code &&
        (await api(user, `${spendingPath}/budget-package`)).status === code,
      "Non-staff receipt edit or budget export",
    );
  const edited = await json(
    await api(b, `${receiptRoute}/amount`, "PUT", {
      amountCents: 5000,
      previousAmountCents: 4250,
    }),
  );
  check(
    edited.totalCents === 5000 && edited.receipts[0].amountCents === 5000,
    "Receipt edit not reflected in total",
  );
  check(
    (
      await api(a, `${receiptRoute}/amount`, "PUT", {
        amountCents: 1,
        previousAmountCents: 4250,
      })
    ).status === 409,
    "Stale receipt edit accepted",
  );
  await json(await api(member, `/attendance/${spendingID}`, "POST"));
  const budget = await api(a, `${spendingPath}/budget-package`);
  const pdf = Buffer.from(await budget.arrayBuffer());
  check(
    budget.status === 200 &&
      budget.headers.get("content-type") === "application/pdf" &&
      pdf.subarray(0, 5).toString() === "%PDF-" &&
      pdf.includes("/Subtype /Image"),
    "Budget package missing or without receipt image",
  );
  const image = await api(b, receiptRoute);
  check(
    image.status === 200 && image.headers.get("content-type") === "image/png",
    "Receipt image not returned",
  );
  for (let n = 0; n < 2; n++)
    check(
      (await api(b, receiptRoute, "DELETE")).status === 204,
      "Receipt removal failed",
    );
  check(
    (await api(a, receiptRoute)).status === 404,
    "Removed receipt still readable",
  );
  check(
    (await json(await api(a, `${spendingPath}/expenses`))).totalCents === 0,
    "Removed receipt still counted",
  );

  stage = "real Postgres with simulated Google failure, retry, and concurrency";
  execFileSync(
    "go",
    [
      "test",
      "-race",
      "./internal/events",
      "-run",
      "Test(StoreIntegration|MemberUpcomingIntegration|ExpensesIntegration)",
      "-count=1",
    ],
    {
      cwd: new URL("../backend/", import.meta.url),
      env: {
        ...process.env,
        EVENTS_TEST_DATABASE_URL: databaseURL,
        EVENTS_TEST_ACTOR_ID: a.id,
        EVENTS_TEST_ACTOR_B_ID: b.id,
        EVENTS_TEST_MEMBER_ID: member.id,
      },
      stdio: "pipe",
    },
  );

  stage = "concurrent creation and disabled integration";
  const writes = await Promise.all(
    Array.from({ length: 6 }, () => api(a, path, "PUT", input)),
  );
  check(
    writes.every((response) => response.status === 200),
    "Concurrent creation failed",
  );
  let event = await writes[0].json();
  check(
    event.syncStatus === "disabled" && event.status === "active",
    "Start the test API with GOOGLE_CALENDAR_MODE=disabled",
  );
  check(
    event.timezone === "America/New_York" &&
      event.startsAt === "2040-10-20T22:00:00Z",
    "Incorrect timezone",
  );
  let history = await json(await api(a, `${path}/history`));
  check(
    history.entries.filter((entry) => entry.action === "created").length === 1,
    "Duplicate creation audit",
  );

  stage = "attendance URL, explicit check-in, and private roster";
  const attendancePath = `/attendance/${id}`;
  check(
    event.attendanceUrl ===
      `${localURL(backend.FRONTEND_ORIGIN || "http://localhost:8000")}${attendancePath}`,
    "Attendance QR destination must use the configured frontend origin",
  );
  check(
    (await api(null, attendancePath)).status === 401,
    "Anonymous attendance read",
  );
  check(
    (await api(null, attendancePath, "POST")).status === 401,
    "Anonymous check-in",
  );
  const initial = await json(await api(member, attendancePath));
  check(
    initial.title === event.title && !initial.checkedInAt,
    "GET recorded attendance",
  );
  const submissions = await Promise.all(
    Array.from({ length: 6 }, () => api(member, attendancePath, "POST")),
  );
  check(
    submissions.every((response) => response.status === 200),
    "Concurrent check-ins failed",
  );
  const submitted = await Promise.all(
    submissions.map((response) => response.json()),
  );
  check(
    submitted.every((value) => value.checkedInAt === submitted[0].checkedInAt),
    "Retry changed the original check-in time",
  );
  check(
    (await api(member, `${path}/attendance`)).status === 403,
    "Member reached private roster",
  );
  const roster = await json(await api(a, `${path}/attendance`));
  check(
    roster.count === 1 &&
      roster.attendees.length === 1 &&
      roster.attendees[0].email === member.email,
    "Roster lost or duplicated attendance",
  );
  check(
    !("attendees" in (await json(await api(member, attendancePath)))),
    "Member response leaked roster",
  );

  stage = "staff attendance CSV export";
  const csvPath = `${path}/attendance.csv`;
  check((await api(null, csvPath)).status === 401, "Anonymous CSV export");
  check((await api(member, csvPath)).status === 403, "Member CSV export");
  const csvResponse = await api(a, csvPath);
  check(csvResponse.status === 200, "Staff CSV export failed");
  check(
    csvResponse.headers.get("content-type") === "text/csv; charset=utf-8" &&
      csvResponse.headers.get("content-disposition")?.includes("attachment;") &&
      csvResponse.headers.get("cache-control") === "no-store",
    "CSV download headers are missing",
  );
  check(
    (await csvResponse.text()) ===
      `Name,Email\nEventsFixture Member2,${member.email}\n`,
    "CSV must contain only the checked-in member's name and email",
  );

  stage = "staff attendance report across academic years";
  const reportPath = "/staff/attendance";
  check(
    (await api(null, reportPath)).status === 401,
    "Anonymous attendance report",
  );
  check(
    (await api(member, reportPath)).status === 403,
    "Member reached attendance report",
  );
  const { currentYear } = await json(await api(a, reportPath));
  const fixtureName = `Attendance ${suffix}`;
  const reportMember = await fixture("report");
  await json(await api(reportMember, "/auth/session"));
  for (const [account, lastName] of [
    [reportMember, "Member2"],
    [b, "Member1"],
  ]) {
    await json(
      await api(account, "/profile", "PUT", {
        firstName: fixtureName,
        lastName,
        graduationYear: 2028,
        majors: ["Computer Science"],
      }),
    );
  }
  for (const [date, time, end] of [
    [`${currentYear}-07-31`, "23:59", `${currentYear}-08-01T00:30`],
    [`${currentYear}-08-01`, "00:00", `${currentYear}-08-01T00:30`],
    [`${currentYear}-08-01`, "18:00", `${currentYear}-08-01T19:00`],
  ]) {
    const eventID = randomUUID();
    await json(
      await api(a, `/staff/events/${eventID}`, "PUT", {
        ...input,
        title: `[Local fixture] ${date} ${time}`,
        start: `${date}T${time}`,
        end,
      }),
    );
    await json(await api(reportMember, `/attendance/${eventID}`, "POST"));
  }
  const matching = `${reportPath}?q=${encodeURIComponent(fixtureName)}`;
  const current = await json(await api(a, matching));
  check(
    current.year === currentYear && current.members.length === 2,
    "Search did not return both active fixture members",
  );
  check(
    current.members[0].id === reportMember.id &&
      current.members[0].eventsAttended === 2 &&
      current.members[0].lastEventTitle ===
        `[Local fixture] ${currentYear}-08-01 18:00` &&
      Date.parse(current.members[0].lastEventStart) ===
        Date.parse(`${currentYear}-08-01T22:00:00Z`),
    "Current academic year count or last event is incorrect",
  );
  const previous = await json(
    await api(a, `${matching}&year=${currentYear - 1}&sort=asc`),
  );
  check(
    previous.members[0].id === b.id &&
      previous.members[0].eventsAttended === 0 &&
      previous.members[0].lastEventStart === null &&
      previous.members[1].id === reportMember.id &&
      previous.members[1].eventsAttended === 1 &&
      previous.members[1].lastEventTitle ===
        `[Local fixture] ${currentYear}-07-31 23:59`,
    "Previous academic year or ascending sort is incorrect",
  );
  const minimum = await json(await api(a, `${matching}&minEvents=2`));
  check(
    minimum.members.length === 1 && minimum.members[0].id === reportMember.id,
    "Minimum event count must include members at the threshold and exclude lower counts",
  );
  const reportCSV = await api(
    a,
    `${matching}&year=${currentYear - 1}&minEvents=1&format=csv&page=2`,
  );
  const csvRows = (await reportCSV.text()).trimEnd().split("\n");
  check(
    reportCSV.ok &&
      reportCSV.headers.get("content-type")?.startsWith("text/csv") &&
      csvRows.length === 2 &&
      csvRows[1].startsWith(fixtureName) &&
      csvRows[1].includes(`,1,[Local fixture] ${currentYear}-07-31 23:59,`),
    "CSV must apply the selected year and minimum while ignoring the page",
  );

  stage = "accountless guest attendance";
  const guestID = randomUUID();
  const guestEventPath = `/staff/events/${guestID}`;
  const guestPath = `/attendance/${guestID}/guest`;
  const guestEvent = await json(
    await api(a, guestEventPath, "PUT", {
      ...input,
      title: "[Local fixture] Guest check-in",
      start: `${currentYear}-08-02T18:00`,
      end: `${currentYear}-08-02T19:00`,
    }),
  );
  const guest = {
    firstName: "  Guest",
    lastName: "O’Neil Smith  ",
    graduationYear: 2029,
    email: `csc-guest-${suffix}@pitt.edu`,
  };
  const postGuest = (fields, destination = guestPath) =>
    api(null, destination, "POST", fields);
  const summary = await json(await api(null, guestPath));
  check(
    summary.title === guestEvent.title &&
      Object.keys(summary).sort().join(",") === "foundryEvent,status,title" &&
      (await json(await api(a, `${guestEventPath}/attendance`))).count === 0,
    "Public lookup mutated attendance or returned private event data",
  );
  for (const fields of [
    {},
    { ...guest, firstName: " " },
    { ...guest, graduationYear: 2101 },
    { ...guest, email: "person@pitt.edu.example" },
    { ...guest, email: "not an address@pitt.edu" },
    { ...guest, authUserID: member.id },
  ]) {
    check(
      (await postGuest(fields)).status === 400,
      "Invalid guest input accepted",
    );
  }
  const hiddenID = randomUUID();
  await json(
    await api(a, `/staff/events/${hiddenID}`, "PUT", {
      ...input,
      draft: true,
      title: "[Local fixture] Private guest event",
    }),
  );
  for (const unavailableID of [hiddenID, randomUUID()]) {
    const unavailable = `/attendance/${unavailableID}/guest`;
    check(
      (await api(null, unavailable)).status === 404 &&
        (await postGuest(guest, unavailable)).status === 404,
      "Missing or draft event accepted a guest check-in",
    );
  }
  const restricted = `${foundryAttendance}/guest`;
  const restrictedSummary = await json(await api(null, restricted));
  check(
    restrictedSummary.foundryEvent &&
      !restrictedSummary.title &&
      (await postGuest(guest, restricted)).status === 403,
    "Guest endpoint disclosed a Foundry title or bypassed Foundry eligibility",
  );
  const guestRetries = await Promise.all(
    Array.from({ length: 6 }, () =>
      postGuest({ ...guest, email: ` ${guest.email.toUpperCase()} ` }),
    ),
  );
  check(
    guestRetries.every((response) => response.status === 204),
    "Concurrent guest retries failed",
  );
  check(
    (await postGuest({ ...guest, firstName: "Replacement" })).status === 204,
    "Duplicate guest response differs from the original",
  );
  const firstGuestRoster = await json(
    await api(a, `${guestEventPath}/attendance`),
  );
  check(
    firstGuestRoster.count === 1 &&
      firstGuestRoster.attendees[0]?.guest &&
      firstGuestRoster.attendees[0].name === "Guest O’Neil Smith" &&
      firstGuestRoster.attendees[0].email === guest.email &&
      firstGuestRoster.attendees[0].graduationYear === 2029,
    "Guest roster lost, duplicated or overwrote the check-in",
  );
  check(
    (await api(null, `${guestEventPath}/attendance`)).status === 401 &&
      (await api(member, `${guestEventPath}/attendance`)).status === 403,
    "Guest roster is not staff-only",
  );
  check(
    (await postGuest({ ...guest, email: b.email })).status === 204,
    "An existing account prevented guest check-in",
  );
  check(
    (await json(await api(a, matching))).members.find((row) => row.id === b.id)
      ?.eventsAttended === 0,
    "Guest check-in was attributed to a member in the annual report",
  );
  await json(await api(b, `/attendance/${guestID}`, "POST"));
  await json(await api(member, `/attendance/${guestID}`, "POST"));
  check(
    (await postGuest({ ...guest, email: member.email })).status === 204,
    "Prior verified check-in changed the guest response",
  );
  const combined = await json(await api(a, `${guestEventPath}/attendance`));
  check(
    combined.count === 3 &&
      combined.attendees.length === 3 &&
      combined.attendees.filter((row) => row.guest).length === 1 &&
      [b, member].every((account) =>
        combined.attendees.some((row) => row.id === account.id && !row.guest),
      ),
    "Verified member check-in did not take precedence in both submission orders",
  );
  const beyondPage = await json(
    await api(a, `${guestEventPath}/attendance?page=2`),
  );
  check(
    beyondPage.count === 3 && beyondPage.attendees.length === 0,
    "Empty roster page lost the total",
  );
  const combinedCSV = (
    await (await api(a, `${guestEventPath}/attendance.csv`)).text()
  )
    .trimEnd()
    .split("\n");
  check(
    combinedCSV.length === 4 &&
      combinedCSV[0] === "Name,Email" &&
      combinedCSV.includes(`Guest O’Neil Smith,${guest.email}`) &&
      [b, member].every(
        (account) =>
          combinedCSV.filter((line) => line.endsWith(`,${account.email}`))
            .length === 1,
      ),
    "Event CSV does not match the combined roster",
  );
  const reclassified = await json(
    await api(a, guestEventPath, "PUT", {
      ...input,
      title: guestEvent.title,
      start: `${currentYear}-08-02T18:00`,
      end: `${currentYear}-08-02T19:00`,
      foundryEvent: true,
      version: guestEvent.version,
    }),
  );
  check(
    (await postGuest(guest)).status === 403 &&
      (await json(await api(a, `${guestEventPath}/attendance`))).count === 3,
    "Foundry reclassification did not close guest check-in or preserve attendance",
  );
  await json(
    await api(a, `${guestEventPath}/cancel`, "POST", {
      version: reclassified.version,
    }),
  );
  check(
    (await postGuest(guest)).status === 409 &&
      (await json(await api(a, `${guestEventPath}/attendance`))).count === 3,
    "Cancellation did not close guest check-in or preserve the combined roster",
  );

  stage = "other staff edits and stale version conflicts";
  const edit = {
    ...input,
    title: "[Local fixture] Updated workshop",
    description: "",
    version: event.version,
  };
  event = await json(await api(b, path, "PUT", edit));
  check(event.title === edit.title && event.version === 2, "Edit failed");
  check(
    event.attendanceUrl.endsWith(attendancePath) &&
      (await json(await api(member, attendancePath))).title === edit.title,
    "Event edit broke stable attendance link",
  );
  check(
    (await api(a, path, "PUT", { ...edit, title: "Stale change" })).status ===
      409,
    "Stale write accepted",
  );
  history = await json(await api(a, `${path}/history`));
  check(
    history.entries.some(
      (entry) =>
        entry.action === "updated" &&
        entry.actorId === b.id &&
        entry.snapshot.title === edit.title,
    ),
    "Edit audit missing actor or snapshot",
  );
  await json(await api(a, `${path}/sync`, "POST"));

  stage = "cancellation and retained history";
  event = await json(
    await api(a, `${path}/cancel`, "POST", { version: event.version }),
  );
  check(event.status === "cancelled", "Cancellation not saved");
  check(
    (await api(b, attendancePath, "POST")).status === 409 &&
      (await json(await api(member, attendancePath))).status === "cancelled" &&
      (await json(await api(a, `${path}/attendance`))).count === 1,
    "Cancellation did not close check-in and retain roster",
  );
  await json(await api(a, `${path}/cancel`, "POST", { version: 1 }));
  check(
    (await api(a, path, "PUT", { ...edit, version: event.version })).status ===
      409,
    "Cancelled event editable",
  );
  await json(await api(b, `${path}/sync`, "POST"));
  check(
    (await json(await api(a, "/staff/events?filter=cancelled"))).events.some(
      (value) => value.id === id,
    ),
    "Cancelled event hidden",
  );

  stage = "upcoming and past local fixtures";
  for (const [title, start, end] of [
    [
      "[Local fixture] Upcoming workshop",
      "2040-11-20T18:00",
      "2040-11-20T19:00",
    ],
    ["[Local fixture] Past workshop", "2020-01-20T18:00", "2020-01-20T19:00"],
  ])
    await json(
      await api(a, `/staff/events/${randomUUID()}`, "PUT", {
        ...input,
        title,
        start,
        end,
      }),
    );
  for (const filter of ["upcoming", "past", "cancelled", "all"]) {
    const list = await json(await api(a, `/staff/events?filter=${filter}`));
    check(
      list.events.length <= 25 && list.pageSize === 25,
      "Unbounded event list",
    );
    if (filter === "upcoming" || filter === "past")
      check(
        list.events.every((value) => value.status === "active"),
        "Cancelled event in active list",
      );
  }
  for (const query of ["filter=draft", "page=0", "page=bad"])
    check(
      (await api(a, `/staff/events?${query}`)).status === 400,
      "Invalid list query accepted",
    );

  stage = "staff revocation, suspension, and logout";
  sql(
    `delete from csc.user_roles where auth_user_id='${b.id}' and role='staff'`,
  );
  check(
    (await api(b, `${path}/sync`, "POST")).status === 403,
    "Revoked staff retained event access",
  );
  sql(
    `update csc.profiles set account_status='suspended' where auth_user_id='${a.id}'`,
  );
  try {
    check(
      (await api(a, "/staff/events")).status === 403,
      "Suspended staff retained event access",
    );
  } finally {
    sql(
      `update csc.profiles set account_status='active' where auth_user_id='${a.id}'`,
    );
  }
  check(
    !(await a.client.auth.signOut({ scope: "local" })).error,
    "Logout failed",
  );
  check(
    (await api(a, "/staff/events")).status === 401,
    "Logged-out session accepted",
  );
  console.log(
    "PASS: semester planning, Foundry eligibility and grants, member and guest check-in with retries and verified precedence, staff-only attendance and spending, roster and exports, cancellation, simulated Google retries, revocation, suspension, and logout",
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `FAIL: ${stage}. ${error.status ? `Subprocess exited ${error.status}.` : "Inspect the local implementation and rerun."}`,
  );
  if (error.testFailure) console.error(error.message);
  // Go test diagnostics contain only synthetic fixture assertions; never print
  // child process configuration, environment, Auth responses, or credentials.
  if (stage.startsWith("real Postgres") && error.stdout)
    console.error(error.stdout.toString());
  process.exitCode = 1;
} finally {
  for (const client of clients) {
    try {
      await client.auth.signOut({ scope: "local" });
    } catch {
      /* best effort */
    }
    client.auth.stopAutoRefresh();
  }
}
