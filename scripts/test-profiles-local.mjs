// Real local Auth/Go/Postgres fixtures. No tokens, keys, or member data are logged.
// Creates synthetic accounts through Auth, never by editing managed Auth tables.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { parse } from "dotenv";
import { createClient } from "@supabase/supabase-js";

const clients = [];
let stage = "local configuration";
class FixtureAssertion extends Error {}
function check(condition, message) {
  if (!condition) throw new FixtureAssertion(message);
}
function localURL(value) {
  const url = new URL(value);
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
    { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}
function fixturePDF(label) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
  ];
  const stream = `BT /F1 12 Tf 72 720 Td (${label}) Tj ET`;
  objects.push(
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  );
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

async function main() {
  const config = parse(
    readFileSync(new URL("../.env.development", import.meta.url)),
  );
  const authURL = localURL(config.GATSBY_SUPABASE_URL);
  const apiURL = localURL(process.env.TEST_API_URL || config.GATSBY_API_URL);
  const mailURL = "http://127.0.0.1:54324";
  const key = config.GATSBY_SUPABASE_PUBLISHABLE_KEY;
  check(key, "Public key missing");
  const suffix = randomUUID();
  async function fixture(name) {
    const email = `csc-profile-test-${name}-${suffix}@pitt.edu`;
    const client = createClient(authURL, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: email,
      },
    });
    clients.push(client);
    check(
      !(await client.auth.signInWithOtp({ email })).error,
      "OTP request failed",
    );
    let code;
    for (let attempt = 0; attempt < 30 && !code; attempt++) {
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
    check(!verified.error && verified.data.session, "Verification failed");
    const id = verified.data.user.id;
    check(/^[a-f0-9-]{36}$/.test(id), "Invalid fixture ID");
    return { id, email, client, token: verified.data.session.access_token };
  }
  const api = (
    user,
    path,
    method = "GET",
    body,
    contentType = "application/json",
  ) =>
    fetch(`${apiURL}${path}`, {
      method,
      body,
      headers: {
        ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
        "Content-Type": contentType,
      },
    });
  const put = (user, input) =>
    api(user, "/profile", "PUT", JSON.stringify(input));
  const count = (table, id) =>
    Number(
      sql(
        `select count(*) from csc.${table} where auth_user_id = '${id}'::uuid;`,
      ),
    );

  stage = "unauthenticated requests";
  for (const path of [
    "/profile",
    "/profile/avatar",
    "/profile/resume",
    "/companies?q=SIG",
    "/profile/interviews",
  ]) {
    const response = await api(null, path);
    check(
      response.status === 401,
      `Missing token accepted at ${path} (${response.status})`,
    );
  }
  stage = "synthetic Auth fixtures";
  const owner = await fixture("owner");
  const other = await fixture("other");
  stage = "concurrent first-use provisioning";
  check(
    count("profiles", owner.id) === 0,
    "Profile existed before authenticated API use",
  );
  const firstUses = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      api(owner, i % 2 ? "/auth/session" : "/profile"),
    ),
  );
  check(
    firstUses.every((response) => response.status === 200),
    "Concurrent provisioning failed",
  );
  check(count("profiles", owner.id) === 1, "Duplicate profile created");
  const initial = await (await api(owner, "/profile")).json();
  check(
    initial.firstName === null &&
      !initial.complete &&
      initial.majors.length === 0 &&
      initial.email === owner.email,
    "Initial profile was not empty",
  );
  check(
    (await api(owner, "/profile/interviews")).status === 403,
    "Incomplete account could read interview data",
  );
  stage = "partial and complete saves";
  const partial = await put(owner, { firstName: "Fixture" });
  check(
    partial.status === 200 && !(await partial.json()).complete,
    "Partial save failed",
  );
  const complete = {
    firstName: "Fixture",
    lastName: `Member${suffix.slice(0, 8)}`,
    preferredName: "Test",
    graduationYear: Number(
      new Intl.DateTimeFormat("en-US", {
        year: "numeric",
        timeZone: "America/New_York",
      }).format(new Date()),
    ),
    majors: ["Computer Science", "Mathematics"],
  };
  const saved = await put(owner, complete);
  check(
    saved.status === 200 && (await saved.json()).complete,
    "Complete save failed",
  );
  check(
    (await put(owner, complete)).status === 200 &&
      count("profiles", owner.id) === 1,
    "Retry duplicated profile",
  );
  const career = {
    ...complete,
    currentCompany: "PNC Bank",
    jobTitle: "Software Engineer",
    location: "Pittsburgh",
    bio: "Happy to meet CSC members.",
    personalWebsite: "https://example.com/about",
    contactEmail: "fixture-contact@example.org",
    offersCoffee: true,
    offersMentorship: true,
  };
  check(
    (await put(owner, career)).status === 200,
    "Optional career details could not be saved",
  );
  check(
    (await put(owner, { ...career, personalWebsite: "javascript:alert(1)" }))
      .status === 400,
    "Unsafe website accepted",
  );
  check(
    (await put(owner, { ...career, contactEmail: owner.email.toUpperCase() }))
      .status === 400,
    "Sign-in email accepted as contact email",
  );
  check(
    (await put(owner, { ...career, contactEmail: "alternate@pitt.edu" }))
      .status === 200 && (await put(owner, career)).status === 200,
    "An alternate Pitt contact address was rejected",
  );
  check(
    (await api(owner, "/profile")).headers.get("cache-control") === "no-store",
    "Private cache policy missing",
  );
  stage = "protected fields and ownership";
  for (const input of [
    { roles: ["staff"] },
    { account_status: "suspended" },
    { email: other.email },
    { auth_user_id: other.id },
    { avatar_asset_id: other.id },
    { graduationYear: 2028.5 },
    { majors: ["Math", "math"] },
  ]) {
    check(
      (await put(owner, input)).status === 400,
      "Invalid or protected field accepted",
    );
  }
  const ownOnly = await (
    await api(other, `/profile?userId=${owner.id}`)
  ).json();
  check(
    ownOnly.firstName === null && ownOnly.email === other.email,
    "Another profile was exposed",
  );
  check(
    (await api(other, `/profile/${owner.id}`)).status === 404,
    "Other-profile route available",
  );

  stage = "member directory and profile visibility";
  check(
    (await api(null, "/members")).status === 401,
    "Anonymous directory access accepted",
  );
  check(
    (await api(other, "/members")).status === 403,
    "Incomplete member reached directory",
  );
  check(
    (await api(other, `/members/${owner.id}`)).status === 403,
    "Incomplete member read a profile",
  );
  check(
    (
      await api(
        other,
        "/profile/sharing",
        "PUT",
        JSON.stringify({ shared: true }),
      )
    ).status === 403,
    "Incomplete member changed sharing",
  );
  check(
    (
      await put(other, {
        firstName: "Directory",
        lastName: `Viewer${suffix.slice(0, 8)}`,
        graduationYear: complete.graduationYear + 1,
        majors: ["Mathematics"],
      })
    ).status === 200,
    "Directory viewer setup failed",
  );
  for (const name of [
    `Fixture Member${suffix.slice(0, 8)}`,
    `Test Member${suffix.slice(0, 8)}`,
  ]) {
    const directory = await (
      await api(other, `/members?q=${encodeURIComponent(name)}`)
    ).json();
    check(
      directory.members.some((member) => member.id === owner.id),
      "First or preferred name search missed a member",
    );
  }
  const searchFixture = (filters) =>
    `/members?q=${encodeURIComponent(`Fixture Member${suffix.slice(0, 8)}`)}&${filters}`;
  const companyMatches = await (
    await api(other, searchFixture("company=pnC&alumni=1"))
  ).json();
  check(
    companyMatches.total === 0,
    "Alumni filter included an unclaimed member",
  );
  check(
    (await api(other, "/profile/alumni", "PUT")).status === 409,
    "Future graduation year was allowed to claim alumni status",
  );
  check(
    (await (await api(other, searchFixture("company=pnC"))).json()).total === 0,
    "Unshared company leaked through search",
  );
  const hidden = await (await api(other, `/members/${owner.id}`)).json();
  check(
    hidden.currentCompany === null &&
      hidden.contactEmail === null &&
      hidden.githubUsername === null &&
      !hidden.offersMentorship &&
      !hidden.hasAvatar,
    "Optional member details were visible before sharing",
  );
  for (const body of [
    JSON.stringify({ shared: true, userId: other.id }),
    JSON.stringify({ shared: "yes" }),
  ]) {
    check(
      (await api(owner, "/profile/sharing", "PUT", body)).status === 400,
      "Invalid sharing body was accepted",
    );
  }
  const share = (shared) =>
    api(owner, "/profile/sharing", "PUT", JSON.stringify({ shared }));
  for (let i = 0; i < 2; i++) {
    check((await share(true)).status === 200, "Sharing retry failed");
  }
  stage = "shared company catalog";
  async function privateJSON(response) {
    check(
      response.ok && response.headers.get("cache-control") === "no-store",
      "Private read or write failed",
    );
    return response.json();
  }
  const companySearch = (query) =>
    api(other, `/companies?${new URLSearchParams({ q: query })}`).then(
      privateJSON,
    );
  const sigSearch = await companySearch("SIG");
  const sig = sigSearch.companies[0];
  const fullSearch = await companySearch("Susquehanna International Group");
  const typoSearch = await companySearch("gooogle");
  const pnc = (await companySearch("PNC Bank")).companies[0];
  check(
    sigSearch.exactMatch &&
      sig.name === "Susquehanna International Group" &&
      sig.logo &&
      fullSearch.exactMatch &&
      fullSearch.companies[0].id === sig.id &&
      !typoSearch.exactMatch &&
      typoSearch.companies.some(({ name }) => name === "Google") &&
      pnc.name === "PNC",
    "Known aliases, logos, or typo suggestions were missing",
  );
  const novel = `Example Company ${suffix}`;
  const rolledBackName = `Rolled Back ${suffix}`;
  check(
    (
      await put(owner, {
        ...career,
        currentCompany: rolledBackName,
        createCompany: true,
        contactEmail: owner.email,
      })
    ).status === 400 && !(await companySearch(rolledBackName)).exactMatch,
    "A failed profile update created a company",
  );
  const legacy = `PNC Legacy Employer ${suffix}`;
  const legacyProfile = await put(owner, {
    ...career,
    currentCompany: legacy,
  }).then(privateJSON);
  check(
    legacyProfile.currentCompany === legacy &&
      !legacyProfile.currentCompanyId &&
      !(await companySearch(legacy)).exactMatch,
    "A legacy company label entered the shared catalog without confirmation",
  );
  const employerResults = (filters) =>
    api(other, searchFixture(new URLSearchParams(filters))).then(privateJSON);
  const pncFilter = { company: pnc.name, companyId: pnc.id };
  check(
    (await employerResults({ company: "Legacy Employer" })).total === 1 &&
      (await employerResults(pncFilter)).total === 1 &&
      (await employerResults({ ...pncFilter, alumni: "1" })).total === 0,
    "Legacy employer search failed or bypassed the alumni filter",
  );
  check(
    (await share(false)).ok &&
      (await employerResults(pncFilter)).total === 0 &&
      (await share(true)).ok,
    "Combined company filter matched private employer text",
  );
  const seededEmployer = await put(owner, {
    ...career,
    currentCompanyId: pnc.id,
  }).then(privateJSON);
  check(
    seededEmployer.currentCompany === "PNC" &&
      seededEmployer.currentCompanyId === pnc.id,
    "Catalog employer could not be saved",
  );
  const linkedResults = await employerResults(pncFilter);
  check(
    linkedResults.total === 1 &&
      linkedResults.members.length === 1 &&
      (await employerResults({ ...pncFilter, companyId: sig.id })).total === 0,
    "Catalog selection duplicated a match or returned a different linked company",
  );
  check((await put(owner, career)).ok, "Could not restore the profile fixture");

  stage = "interview opt-in, contact eligibility and retries";
  const interview = `/profile/interviews/${sig.id}`;
  const addCompany = (user, companyName) =>
    api(user, "/profile/interviews", "POST", JSON.stringify({ companyName }));
  const myInterviews = (user) =>
    api(user, "/profile/interviews").then(privateJSON);
  const interviewResults = (filters = "") =>
    api(other, searchFixture(`interviewCompanyId=${sig.id}${filters}`)).then(
      privateJSON,
    );
  check(
    (await interviewResults()).total === 0,
    "Unreported interview appeared in results",
  );
  check(
    (await api(owner, "/profile/interviews/not-a-company", "PUT")).status ===
      400 &&
      (
        await api(
          owner,
          "/profile/interviews/00000000-0000-4000-8000-000000000000",
          "PUT",
        )
      ).status === 404 &&
      (await addCompany(owner, "…")).status === 400,
    "Invalid interview inputs were accepted",
  );
  const concurrentCompanies = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      addCompany(
        i % 2 ? owner : other,
        i % 2 ? novel : `  ${novel.toUpperCase()}  `,
      ).then(privateJSON),
    ),
  );
  check(
    new Set(concurrentCompanies.map(({ id }) => id)).size === 1 &&
      (await myInterviews(owner)).companies.length === 1 &&
      (await myInterviews(other)).companies.length === 1,
    "Concurrent normalized company creation or interview writes produced duplicates",
  );
  const savedInterviews = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      (i % 2 ? api(owner, interview, "PUT") : addCompany(owner, "SIG")).then(
        privateJSON,
      ),
    ),
  );
  check(
    savedInterviews.every(({ id }) => id === sig.id) &&
      (await myInterviews(owner)).companies.filter(({ id }) => id === sig.id)
        .length === 1 &&
      !(await myInterviews(other)).companies.some(({ id }) => id === sig.id),
    "Interview repetition or alias writes duplicated records or exposed another member's list",
  );
  const matched = await interviewResults(`&companyId=${pnc.id}`);
  const unmatched = await interviewResults(`&companyId=${sig.id}`);
  check(
    matched.total === 1 &&
      matched.members[0].interviewedAt === sig.name &&
      !("contactEmail" in matched.members[0]) &&
      unmatched.total === 0 &&
      !(
        "interviewedAt" in
        (await api(other, `/members/${owner.id}`).then(privateJSON))
      ) &&
      !(
        "interviewedAt" in
        (await api(other, searchFixture("")).then(privateJSON)).members[0]
      ),
    "Company filters failed to combine or interview/contact details appeared outside the filtered directory",
  );
  check(
    (await put(owner, { ...career, contactEmail: null })).ok &&
      !(await myInterviews(owner)).contactReady &&
      (await interviewResults()).total === 0,
    "Members without a shared contact method were discoverable",
  );
  check(
    (
      await put(owner, {
        ...career,
        contactEmail: null,
        linkedinUsername: "local-interview-fixture",
      })
    ).ok &&
      (await myInterviews(owner)).contactReady &&
      (await interviewResults()).total === 1,
    "A shared LinkedIn profile did not qualify",
  );
  check(
    (await share(false)).ok &&
      (await myInterviews(owner)).companies.some(({ id }) => id === sig.id) &&
      (await interviewResults()).total === 0,
    "Unsharing did not immediately hide an interview or removed the owner's selection",
  );
  check(
    (await put(owner, career)).ok &&
      (await share(true)).ok &&
      (await interviewResults()).total === 1 &&
      (await api(owner, interview, "DELETE")).status === 204 &&
      (await api(owner, interview, "DELETE")).status === 204 &&
      (await interviewResults()).total === 0,
    "Repeated interview removal failed",
  );

  stage = "alumni and career search";
  const claims = await Promise.all(
    Array.from({ length: 8 }, () => api(owner, "/profile/alumni", "PUT")),
  );
  check(
    claims.every((response) => response.status === 200),
    "Concurrent alumni claims failed",
  );
  check(
    sql(
      `select count(*) from csc.role_audit where target_user_id = '${owner.id}' and role = 'alumni' and action = 'grant'`,
    ) === "1",
    "Alumni claim was not idempotently audited",
  );
  const claimedSession = await (await api(owner, "/auth/session")).json();
  check(
    claimedSession.roles.includes("member") &&
      claimedSession.roles.includes("alumni") &&
      !claimedSession.roles.includes("staff") &&
      (
        await api(
          owner,
          "/profile/alumni",
          "PUT",
          JSON.stringify({ role: "staff" }),
        )
      ).status === 400,
    "Alumni self-service changed another role or accepted role fields",
  );
  const alumniMatches = await (
    await api(other, searchFixture("company=pnC&alumni=1"))
  ).json();
  check(
    alumniMatches.members.some(
      (member) =>
        member.id === owner.id &&
        member.currentCompany === "PNC" &&
        member.jobTitle === "Software Engineer" &&
        member.isAlumni,
    ),
    "Combined alumni and partial company filter missed the member",
  );
  const listed = async (filters) =>
    (await (await api(other, searchFixture(filters))).json()).members.some(
      (member) => member.id === owner.id,
    );
  check(
    !(await listed("students=1")) &&
      (await listed(`graduationYear=${career.graduationYear}`)) &&
      !(await listed(`graduationYear=${career.graduationYear + 1}`)),
    "Student or class year filter disagreed with the alumni label",
  );
  for (const [sort, direction] of [
    ["class_asc", 1],
    ["class_desc", -1],
  ]) {
    const { members } = await (
      await api(other, `/members?sort=${sort}`)
    ).json();
    check(
      members.every(
        ({ graduationYear }, index) =>
          index === 0 ||
          (graduationYear - members[index - 1].graduationYear) * direction >= 0,
      ),
      `${sort} returned classes out of order`,
    );
  }
  sql(
    `insert into csc.user_roles (auth_user_id, role) values ('${owner.id}', 'foundry')`,
  );
  check(
    (
      await api(
        owner,
        "/profile/alumni",
        "DELETE",
        JSON.stringify({ userId: other.id }),
      )
    ).status === 400,
    "Alumni removal accepted a target user",
  );
  const removals = await Promise.all(
    Array.from({ length: 8 }, () => api(owner, "/profile/alumni", "DELETE")),
  );
  check(
    removals.every((response) => response.status === 200),
    "Concurrent alumni removals failed",
  );
  const unclaimed = await (await api(owner, "/profile")).json();
  const unclaimedSession = await (await api(owner, "/auth/session")).json();
  check(
    !unclaimed.alumniClaimed &&
      !unclaimed.isAlumni &&
      unclaimedSession.roles.includes("member") &&
      unclaimedSession.roles.includes("foundry") &&
      !unclaimedSession.roles.includes("alumni") &&
      !(await (await api(other, "/members?alumni=1")).json()).members.some(
        (member) => member.id === owner.id,
      ) &&
      sql(
        `select count(*) from csc.role_audit where target_user_id = '${owner.id}' and role = 'alumni' and action = 'revoke'`,
      ) === "1",
    "Alumni removal did not clear only the label or was not idempotently audited",
  );
  check(
    (await api(owner, "/profile/alumni", "PUT")).status === 200,
    "Alumni reclaim after removal failed",
  );
  check(
    (
      await put(owner, {
        ...career,
        graduationYear: complete.graduationYear + 1,
      })
    ).status === 200,
    "Future-year profile edit failed",
  );
  check(
    (await (await api(owner, "/profile")).json()).alumniClaimed &&
      !(await (await api(owner, "/profile")).json()).isAlumni &&
      !(await (await api(other, "/members?alumni=1")).json()).members.some(
        (member) => member.id === owner.id,
      ) &&
      (await (await api(other, `/members/${owner.id}`)).json())
        .currentCompany === "PNC" &&
      (await listed("students=1")),
    "Future year kept alumni presentation or incorrectly hid shared member details",
  );
  check(
    (await api(owner, "/profile/alumni", "DELETE")).status === 200 &&
      !(await (await api(owner, "/profile")).json()).alumniClaimed,
    "Future graduation year prevented alumni removal",
  );
  check(
    (await put(owner, career)).status === 200,
    "Eligible graduation year restore failed",
  );
  check(
    (await api(owner, "/profile/alumni", "PUT")).status === 200,
    "Alumni reclaim after graduation year restore failed",
  );
  check(
    (await (await api(other, searchFixture("company=google&alumni=1"))).json())
      .total === 0,
    "Company filter included a different employer",
  );
  const privateSearch = await (
    await api(other, `/members?q=${encodeURIComponent(owner.email)}`)
  ).json();
  check(privateSearch.total === 0, "Email leaked into member search");
  const publicProfile = await (await api(other, `/members/${owner.id}`)).json();
  check(
    publicProfile.id === owner.id &&
      publicProfile.name === `Test Member${suffix.slice(0, 8)}` &&
      publicProfile.allTimePoints === 0 &&
      publicProfile.rank7Days === null &&
      publicProfile.currentCompany === "PNC" &&
      publicProfile.location === "Pittsburgh" &&
      publicProfile.contactEmail === career.contactEmail &&
      publicProfile.offersMentorship === true &&
      !("email" in publicProfile) &&
      publicProfile.hasResume === false,
    "Public profile exposed private fields or wrong points",
  );
  check((await share(false)).status === 200, "Unsharing failed");
  check(
    (await (await api(other, searchFixture("company=pnC"))).json()).total ===
      0 &&
      (await (await api(other, `/members/${owner.id}`)).json()).contactEmail ===
        null,
    "Unshared details leaked through search or profile",
  );
  check((await share(true)).status === 200, "Re-sharing failed");

  stage = "resume uploads and concurrent replacement";
  const pdf = fixturePDF("Synthetic CSC resume fixture");
  const replacements = await Promise.all(
    Array.from({ length: 8 }, () =>
      api(owner, "/profile/resume", "PUT", pdf, "application/pdf"),
    ),
  );
  check(
    replacements.every((response) => response.status === 204) &&
      count("profile_assets", owner.id) === 1,
    "File upload duplicated records",
  );
  const downloaded = await api(owner, "/profile/resume");
  check(
    downloaded.status === 200 &&
      downloaded.headers.get("content-disposition").includes("attachment"),
    "Resume was not a private download",
  );
  check(
    Buffer.from(await downloaded.arrayBuffer()).equals(pdf),
    "Resume bytes changed",
  );
  check(
    (await api(other, "/profile/resume")).status === 404,
    "Another member received the resume",
  );
  const resumeEmployerMatches = (q) =>
    api(other, `/members?${new URLSearchParams({ q, hasResume: "1" })}`).then(
      privateJSON,
    );
  const aliasMatches = await resumeEmployerMatches("PNC Financial Services");
  check(
    aliasMatches.members.some(
      (member) => member.id === owner.id && member.currentCompany === pnc.name,
    ),
    "Resume Reviews search missed a catalog employer alias",
  );
  const replacementPDF = fixturePDF("Replacement CSC resume fixture");
  check(
    (
      await api(
        owner,
        "/profile/resume",
        "PUT",
        replacementPDF,
        "application/pdf",
      )
    ).status === 204,
    "Resume replacement failed",
  );
  check(
    Buffer.from(
      await (await api(owner, "/profile/resume")).arrayBuffer(),
    ).equals(replacementPDF),
    "Old resume remained after replacement",
  );

  stage = "resume review drafts and concurrent first saves";
  const reviewPath = `/members/${owner.id}/resume-review`;
  const state = (who, id = "") =>
    api(who, id ? `${reviewPath}?reviewId=${id}` : reviewPath).then((result) =>
      result.json(),
    );
  const originalAsset = (await state(owner)).currentResumeAssetId;
  const reviewInput = (body, extra = {}) => ({
    resumeAssetId: originalAsset,
    draftId: randomUUID(),
    annotationsJson: { comments: [{ id: `cmt_${randomUUID()}`, body }] },
    ...extra,
  });
  const saveReview = (who, input, id = "") =>
    api(
      who,
      id ? `${reviewPath}?reviewId=${id}` : reviewPath,
      "PUT",
      JSON.stringify(input),
    );
  const deleteReview = (who, id) =>
    api(who, `${reviewPath}?reviewId=${id}`, "DELETE");
  const draft = await api(other, `${reviewPath}/new`, "POST");
  check(draft.ok && !(await draft.json()).id, "Opening New Review saved a row");
  check(
    (await saveReview(other, reviewInput("   "))).status === 400,
    "Blank feedback was saved",
  );
  check(
    (await state(owner)).reviews.length === 0,
    "Blank drafts appeared in history",
  );
  const writes = ["Add an outcome", "Describe the impact"].map((text) =>
    reviewInput(text),
  );
  const concurrent = await Promise.all(
    writes.map((input) => saveReview(other, input)),
  );
  const winner = concurrent.findIndex((response) => response.ok);
  check(
    winner !== -1 && concurrent[1 - winner].status === 409,
    "Daily limit failed under concurrent first saves",
  );
  const source = await concurrent[winner].json();
  check(
    (await (await saveReview(other, writes[winner])).json()).id === source.id,
    "Retry made a duplicate review",
  );
  check(
    source.annotationsJson.comments[0].authorId === other.id,
    "Comment author was not stamped",
  );
  check(
    (
      await saveReview(
        other,
        reviewInput("", { annotationsJson: {} }),
        source.id,
      )
    ).status === 400,
    "Clearing the saved review was accepted without deleting it",
  );

  stage = "building from a review and source deletion";
  const build = await api(owner, `${reviewPath}/fork/${source.id}`, "POST");
  const draftBuild = await build.json();
  check(
    build.ok &&
      !draftBuild.id &&
      draftBuild.quotes[0].sourceReviewId === source.id,
    "Build did not return a draft with attribution",
  );
  check(
    (await saveReview(owner, reviewInput("", { sourceReviewId: source.id })))
      .status === 400,
    "Quoted feedback alone was saved",
  );
  const audioDraft = randomUUID();
  const audioResponse = await api(
    owner,
    `${reviewPath}/audio?assetId=${originalAsset}&draftId=${audioDraft}&sourceReviewId=${source.id}&commentId=general&audioId=${randomUUID()}`,
    "POST",
    Buffer.from("synthetic audio fixture"),
    "audio/webm",
  );
  check(
    audioResponse.status === 201,
    `First voice note failed (${audioResponse.status})`,
  );
  const built = await state(owner, (await audioResponse.json()).reviewId);
  check(
    built.audioNotes.length === 1 && built.quotes.length === 1,
    "Voice-note build did not preserve its source",
  );
  check(
    (await deleteReview(other, built.id)).status === 404,
    "An unrelated reviewer could delete feedback",
  );
  check(
    (await deleteReview(owner, source.id)).status === 204,
    "Resume owner could not delete a review",
  );
  check(
    (await state(owner, built.id)).quotes.length === 0,
    "Deleted source feedback survived as a quote",
  );
  const retryAfterDelete = await saveReview(
    other,
    reviewInput("Add a project metric"),
  );
  check(retryAfterDelete.ok, "Deleting a review did not free its daily slot");
  const peerReview = await retryAfterDelete.json();

  stage = "version changes, review history, and link revocation";
  const shareReview = (id) =>
    api(
      owner,
      `${reviewPath}/share?reviewId=${id}`,
      "POST",
      JSON.stringify({ sharePermission: "comment" }),
    );
  const settings = await shareReview(peerReview.id);
  check(settings.ok, "Could not enable a review link");
  const link = `/resume-reviews/shared/${(await settings.json()).shareToken}`;
  check(
    !(await state(other, peerReview.id)).shareToken,
    "Peer could see a share token without the link",
  );
  const sharedComment = await api(
    null,
    `${link}/comments`,
    "POST",
    JSON.stringify({
      comment: { id: `cmt_${randomUUID()}`, body: "Guest feedback" },
    }),
  );
  check(sharedComment.ok, "Guest could not contribute to the existing review");
  check(
    (
      await api(
        owner,
        "/profile/resume",
        "PUT",
        replacementPDF,
        "application/pdf",
      )
    ).status === 204 &&
      (await state(owner)).currentResumeAssetId === originalAsset,
    "Identical upload created another version",
  );
  check(
    (await api(owner, "/profile/resume", "PUT", pdf, "application/pdf"))
      .status === 204,
    "New version failed",
  );
  const newAsset = (await state(owner)).currentResumeAssetId;
  const oldPDF = await api(other, `${reviewPath}/pdf/${originalAsset}`);
  check(
    newAsset !== originalAsset &&
      oldPDF.ok &&
      Buffer.from(await oldPDF.arrayBuffer()).equals(replacementPDF),
    "History did not retain its exact PDF",
  );
  check(
    (await api(null, `${link}/pdf`)).status === 404,
    "Replacement did not revoke the old share link",
  );
  check(
    (await saveReview(other, reviewInput("Late draft after upload"))).status ===
      409 &&
      (
        await saveReview(
          other,
          reviewInput("Late edit after upload"),
          peerReview.id,
        )
      ).status === 409,
    "A stale draft or edit wrote to the new resume",
  );
  const currentSave = await saveReview(
    other,
    reviewInput("Feedback for new version", { resumeAssetId: newAsset }),
  );
  check(
    currentSave.ok,
    "A different PDF version did not get its own daily slot",
  );
  const currentReview = await currentSave.json();
  const activeSettings = await shareReview(currentReview.id);
  check(activeSettings.ok, "Could not share the current review");
  let activeLink = `/resume-reviews/shared/${(await activeSettings.json()).shareToken}`;
  const chatPath = `/members/${owner.id}/resume-review/chat`;
  const sendChat = (user, payload) =>
    api(user, chatPath, "POST", JSON.stringify(payload));
  const chatRetryId = randomUUID();
  const question = {
    body: "Is one page correct for a second-year student?",
    clientMessageId: chatRetryId,
  };
  const firstChat = await sendChat(other, { ...question, authorId: owner.id });
  const firstMessage = await firstChat.json();
  const retriedChat = await sendChat(other, question);
  check(
    firstChat.status === 201 &&
      firstMessage.authorId === other.id &&
      retriedChat.status === 200 &&
      (await retriedChat.json()).id === firstMessage.id,
    "A chat retry or a spoofed author created a wrong message",
  );
  const racedId = randomUUID();
  const raced = await Promise.all(
    [0, 1].map(() =>
      sendChat(owner, {
        body: "Yes, keep one page.",
        clientMessageId: racedId,
      }),
    ),
  );
  check(
    raced
      .map(({ status }) => status)
      .sort()
      .join() === "200,201",
    "Concurrent chat sends with one id did not create exactly one message",
  );
  const thread = await (await api(owner, chatPath)).json();
  check(
    thread.messages.length === 2 &&
      thread.messages[0].id === firstMessage.id &&
      thread.messages[1].authorId === owner.id,
    "Chat did not return one message per send in order",
  );
  check(
    (await sendChat(other, { body: "x".repeat(2001) })).status === 400 &&
      (await sendChat(other, { body: "a\u0000b" })).status === 400 &&
      (await sendChat(other, { body: "   " })).status === 400 &&
      (await api(null, chatPath)).status === 401,
    "An invalid or anonymous chat request was accepted",
  );
  check(
    (await api(owner, `${chatPath}/${firstMessage.id}`, "DELETE")).status ===
      403 && (await api(other, `${chatPath}/read`, "POST")).status === 204,
    "A member deleted another author's chat message",
  );
  const shareResume = (shared) =>
    api(owner, "/profile/resume-sharing", "PUT", JSON.stringify({ shared }));
  for (let i = 0; i < 2; i++) {
    check((await shareResume(false)).ok, "Resume withdrawal retry failed");
  }
  const withdrawn = await (await api(other, `/members/${owner.id}`)).json();
  check(
    (await api(other, reviewPath)).status === 403 &&
      !(await api(other, `${reviewPath}/pdf/${newAsset}`)).ok &&
      withdrawn.hasResume === false,
    "Withdrawing the resume did not revoke member access",
  );
  check(
    (await api(null, activeLink)).status === 404 &&
      (await api(null, `${activeLink}/pdf`)).status === 404,
    "Withdrawing the resume did not revoke the URL",
  );
  check(
    (await (await api(owner, "/profile")).json()).detailsShared === true &&
      withdrawn.currentCompany === "PNC",
    "Withdrawing the resume also hid the profile details",
  );
  check(
    (await api(owner, reviewPath)).ok &&
      (await api(owner, `${reviewPath}/pdf/${newAsset}`)).ok,
    "Owner lost access to a withdrawn resume",
  );
  check(
    (await api(other, chatPath)).status === 403 &&
      (await sendChat(other, { body: "Late question" })).status === 403 &&
      (await api(owner, chatPath)).ok,
    "Withdrawing the resume did not close the chat to other members",
  );
  check(
    (await shareReview(currentReview.id)).status === 403,
    "Created a link for a withdrawn resume",
  );
  check(
    (await shareResume(true)).ok &&
      (await api(other, reviewPath)).ok &&
      (await (await api(other, `/members/${owner.id}`)).json()).hasResume ===
        true &&
      (await api(null, activeLink)).status === 404,
    "Sharing the resume again did not restore member access only",
  );
  check(
    (await api(other, `${chatPath}/${firstMessage.id}`, "DELETE")).status ===
      204 && (await (await api(other, chatPath)).json()).messages.length === 1,
    "An author could not delete their own chat message",
  );
  const relinked = await shareReview(currentReview.id);
  check(relinked.ok, "Could not share the review again");
  activeLink = `/resume-reviews/shared/${(await relinked.json()).shareToken}`;
  check(
    (await share(false)).ok && (await api(other, reviewPath)).status === 403,
    "Turning sharing off did not revoke member access",
  );
  check(
    (await api(null, activeLink)).status === 404,
    "Turning sharing off did not revoke the URL",
  );
  const unavailable = await (
    await api(other, "/resume-reviews/mine/unavailable")
  ).json();
  check(
    unavailable.some(({ id }) => id === currentReview.id) &&
      (await deleteReview(other, currentReview.id)).status === 204,
    "Reviewer lost deletion rights when sharing stopped",
  );
  check(
    (await share(true)).ok && (await api(null, activeLink)).status === 404,
    "Re-enabling sharing reactivated a revoked URL",
  );
  const completionSettings = await shareReview(peerReview.id);
  check(completionSettings.status === 409, "Created a link for an earlier PDF");
  const ownCurrent = await saveReview(
    owner,
    reviewInput("Feedback before profile completion changes", {
      resumeAssetId: newAsset,
    }),
  );
  check(ownCurrent.ok, "Could not prepare the profile completion fixture");
  const ownCurrentID = (await ownCurrent.json()).id;
  const completionShare = await shareReview(ownCurrentID);
  check(
    completionShare.ok,
    "Could not create a link before making the profile incomplete",
  );
  const completionLink = `/resume-reviews/shared/${(await completionShare.json()).shareToken}`;
  check(
    (await put(owner, { ...career, majors: [] })).ok &&
      (await api(null, completionLink)).status === 404 &&
      (await put(owner, career)).ok &&
      (await share(true)).ok &&
      (await api(null, completionLink)).status === 404,
    "A profile completion change left a link that could be reactivated",
  );
  check(
    (await api(owner, "/profile/resume", "DELETE")).status === 204 &&
      (await state(owner)).reviews.some(({ id }) => id === peerReview.id),
    "Removing the current resume hid prior reviews",
  );
  check(
    (await deleteReview(owner, peerReview.id)).status === 204 &&
      (await deleteReview(owner, built.id)).status === 204 &&
      (await deleteReview(owner, ownCurrentID)).status === 204 &&
      (
        await api(
          owner,
          "/profile/resume",
          "PUT",
          replacementPDF,
          "application/pdf",
        )
      ).status === 204,
    "Could not restore the upload fixture",
  );

  stage = "resume sharing invitation";
  const invited = async (who) =>
    (await (await api(who, "/profile")).json()).resumeSharePrompt;
  const answerInvite = (who, action) =>
    api(who, "/profile/resume-share-prompt", "PUT", JSON.stringify({ action }));
  const inviteState = (id) =>
    sql(
      `select resume_share_prompt from csc.profiles where auth_user_id = '${id}'`,
    );
  check(
    (await invited(other)) === false && inviteState(other.id) === "none",
    "An account created after the migration was invited",
  );
  sql(
    `update csc.profiles set resume_share_prompt = 'pending' where auth_user_id in ('${owner.id}', '${other.id}')`,
  );
  check(
    (await invited(owner)) === false,
    "A member whose resume is already shared was invited",
  );
  check((await invited(other)) === true, "An existing member was not invited");
  for (const body of [
    JSON.stringify({ action: "share", userId: owner.id }),
    JSON.stringify({ action: true }),
    "{}",
  ]) {
    check(
      (await api(other, "/profile/resume-share-prompt", "PUT", body)).status ===
        400,
      "Invalid invitation answer was accepted",
    );
  }
  check(
    (await answerInvite(other, "share")).status === 409 &&
      (await invited(other)) === true,
    "A member with no resume was marked as sharing",
  );
  const dismissals = await Promise.all(
    Array.from({ length: 6 }, () => answerInvite(other, "dismiss")),
  );
  check(
    dismissals.every((response) => response.status === 200) &&
      inviteState(other.id) === "dismissed" &&
      (await invited(other)) === false,
    "Concurrent dismissals failed",
  );
  check(
    (await (await api(other, "/profile")).json()).detailsShared === false,
    "Dismissing the invitation changed sharing",
  );
  sql(
    `update csc.profiles set resume_share_prompt = 'pending' where auth_user_id = '${other.id}'`,
  );
  check(
    (await api(other, "/profile/resume", "PUT", pdf, "application/pdf"))
      .status === 204,
    "Resume upload for the invitation failed",
  );
  const accepted = await Promise.all(
    Array.from({ length: 6 }, () => answerInvite(other, "share")),
  );
  const sharedProfile = await (await api(other, "/profile")).json();
  check(
    accepted.every((response) => response.status === 200) &&
      sharedProfile.detailsShared === true &&
      sharedProfile.resumeSharePrompt === false &&
      inviteState(other.id) === "shared",
    "Concurrent share answers failed",
  );
  check(
    (await answerInvite(other, "dismiss")).status === 200 &&
      inviteState(other.id) === "shared",
    "A late dismissal replaced the shared answer",
  );
  // Leave the second member as the later stages expect: unshared, no resume.
  check(
    (
      await api(
        other,
        "/profile/sharing",
        "PUT",
        JSON.stringify({ shared: false }),
      )
    ).status === 200 &&
      (await api(other, "/profile/resume", "DELETE")).status === 204,
    "Could not restore the second member",
  );
  stage = "avatar uploads and rejected-file preservation";
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  check(
    (await api(owner, "/profile/avatar", "PUT", png, "image/png")).status ===
      204,
    "Avatar upload failed",
  );
  check(
    (await api(other, `/members/${owner.id}/avatar`)).status === 200,
    "Shared avatar was not available to members",
  );
  check((await share(false)).status === 200, "Unsharing photo failed");
  check(
    (await api(other, `/members/${owner.id}/avatar`)).status === 404 &&
      !(await (await api(other, `/members/${owner.id}`)).json()).hasAvatar &&
      (await api(owner, "/profile/avatar")).status === 200,
    "Unshared avatar remained visible or owner lost access",
  );
  check((await share(true)).status === 200, "Re-sharing photo failed");
  const image = await api(owner, "/profile/avatar");
  check(
    image.status === 200 && image.headers.get("content-type") === "image/png",
    "Avatar download failed",
  );
  check(
    (await api(other, "/profile/avatar")).status === 404,
    "Another member received the avatar",
  );
  const sharedAvatar = await api(other, `/members/${owner.id}/avatar`);
  check(
    sharedAvatar.status === 200 &&
      sharedAvatar.headers.get("content-type") === "image/png",
    "Member avatar unavailable",
  );
  for (const [path, data, media, status] of [
    ["avatar", "<svg/>", "image/svg+xml", 415],
    ["avatar", "not an image", "image/png", 400],
    ["resume", "not a PDF", "application/pdf", 400],
    ["avatar", Buffer.alloc(5 * 1024 * 1024 + 1), "image/png", 413],
    ["resume", Buffer.alloc(10 * 1024 * 1024 + 1), "application/pdf", 413],
  ])
    check(
      (await api(owner, `/profile/${path}`, "PUT", data, media)).status ===
        status,
      "Invalid file accepted",
    );
  check(
    (await api(owner, "/profile/avatar")).status === 200 &&
      count("profile_assets", owner.id) === 2,
    "Rejected upload damaged saved files",
  );
  stage = "current database account status";
  sql(
    `update csc.profiles set account_status = 'suspended' where auth_user_id = '${owner.id}'::uuid;`,
  );
  try {
    check(
      (await api(other, `/members/${owner.id}`)).status === 404,
      "Suspended member remained public",
    );
    for (const [path, method] of [
      ["/auth/session", "GET"],
      ["/profile", "GET"],
      ["/profile", "PUT"],
      ["/profile/resume", "GET"],
      ["/profile/avatar", "PUT"],
      ["/profile/resume", "DELETE"],
    ]) {
      check(
        (await api(owner, path, method, method === "PUT" ? "{}" : undefined))
          .status === 403,
        "Suspended profile remained accessible",
      );
    }
  } finally {
    sql(
      `update csc.profiles set account_status = 'active' where auth_user_id = '${owner.id}'::uuid;`,
    );
  }
  check(
    !(await (await api(owner, "/profile")).json()).detailsShared &&
      (await (await api(other, `/members/${owner.id}`)).json()).contactEmail ===
        null,
    "Reinstatement restored sharing without consent",
  );
  check(
    (await share(true)).status === 200,
    "Sharing after reinstatement failed",
  );
  stage = "idempotent file removal";
  for (const kind of ["avatar", "resume"]) {
    for (let i = 0; i < 2; i++)
      check(
        (await api(owner, `/profile/${kind}`, "DELETE")).status === 204,
        "File removal failed",
      );
    check(
      (await api(owner, `/profile/${kind}`)).status === 404,
      "Removed file still downloadable",
    );
  }
  const removed = await (await api(owner, "/profile")).json();
  check(
    !removed.hasAvatar &&
      !removed.hasResume &&
      count("profile_assets", owner.id) === 0,
    "File references or bytes remained",
  );
  stage = "completion revocation";
  const incompleteAgain = await (
    await put(owner, { ...complete, majors: [] })
  ).json();
  check(
    !incompleteAgain.complete && !incompleteAgain.detailsShared,
    "Clearing a required field kept membership complete",
  );
  check(
    (await api(owner, "/points/categories")).status === 403,
    "Incomplete account retained points access",
  );
  check(
    (await api(other, `/members/${owner.id}`)).status === 404,
    "Incomplete account remained public",
  );
  check(
    (await put(owner, complete)).status === 200,
    "Completion recovery failed",
  );
  check(
    !(await (await api(owner, "/profile")).json()).detailsShared,
    "Completion restored sharing without consent",
  );
  check((await share(true)).status === 200, "Sharing after completion failed");
  const race = await Promise.all([
    share(true),
    put(owner, { ...complete, majors: [] }),
  ]);
  check(
    race.every(
      (response) => response.status === 200 || response.status === 403,
    ),
    "Concurrent sharing/profile write failed unexpectedly",
  );
  check(
    !(await (await api(owner, "/profile")).json()).detailsShared,
    "Concurrent write left an incomplete profile shared",
  );
  check(
    (await put(owner, complete)).status === 200,
    "Recovery after concurrent write failed",
  );
  stage = "immediate logout rejection";
  check(
    !(await owner.client.auth.signOut({ scope: "local" })).error,
    "Logout failed",
  );
  check(
    (await api(owner, "/profile")).status === 401,
    "Revoked session could read profile",
  );
  stage = "disabled generated Data API";
  const rest = await fetch(`${authURL}/rest/v1/profiles?select=id`, {
    headers: { apikey: key },
  });
  check(
    [404, 503].includes(rest.status),
    "Generated Data API remains available",
  );
  console.log(
    "PASS: provisioning, completion gate, sharing consent and revocation, alumni claim/removal and year, contact email, company catalog and interview discovery, hidden search/photo fields, files, resume reviews and history, suspension, revocation, and Data API isolation",
  );
}

try {
  await main();
} catch (err) {
  const detail =
    err instanceof FixtureAssertion
      ? err.message
      : "Inspect the local implementation and rerun.";
  console.error(`FAIL: ${stage}. ${detail}`);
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
