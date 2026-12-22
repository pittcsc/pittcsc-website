// Idempotent local fixture seeder for manual localhost testing.
// Creates/updates five demo personas (member, foundry, staff, alumni,
// incomplete) through local Supabase Auth and the Go API. Refuses nonlocal
// services and never writes or prints privileged keys.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { localServiceRoleKey } from "./local-dev.mjs";
import {
  eventForm,
  eventSaveFields,
  localEventTime,
} from "../src/lib/staff/events.mjs";
import { semesterWeeks } from "../src/lib/staff/semesters.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OPERATOR = "local-seed";

// The sample resume has one line for each ATS X-Ray line check (clean, guide
// tip, and ATS risk), so the seeded review shows every overlay state.
// Each row is [text, x, y, size, bold].
const SAMPLE_RESUME_LINES = [
  ["Jordan Lee", 50, 740, 18, true],
  [
    "jordan@pitt.edu | github.com/jordanlee | linkedin.com/in/jordanlee",
    50,
    722,
    10,
  ],
  ["Education", 50, 696, 12, true],
  ["University of Pittsburgh, B.S. Computer Science", 50, 680, 10, true],
  ["Expected May 2027", 470, 680, 10],
  ["GPA: 3.20/4.00", 50, 666, 10],
  ["Coursework: CS 0445, MATH0240, Operating Systems", 50, 652, 10],
  ["Central High School, National Honor Society", 50, 638, 10],
  ["Experience", 50, 612, 12, true],
  ["Software Engineering Intern, Example Corp", 50, 596, 10, true],
  ["May 2026 - Aug 2026", 462, 596, 10],
  [
    "- Reduced API p95 latency by 34% across 120k daily requests using Redis caching.",
    50,
    582,
    10,
  ],
  [
    "- Built a dashboard for the operations team that tracks deploy health and",
    50,
    568,
    10,
  ],
  ["serves 1,200 weekly users.", 58, 556, 10],
  ["- Helped the team with backend tasks and code reviews.", 50, 542, 10],
  ["- Implemented a new onboarding flow for the mobile app.", 50, 528, 10],
  ["Projects", 50, 502, 12, true],
  ["Log Compactor", 50, 486, 10, true],
  [
    "- Engineered a distributed log compactor handling 18k writes/sec.",
    50,
    472,
    10,
  ],
  ["- Wrote my own parser because we needed custom syntax.", 50, 458, 10],
  ["Skills", 50, 432, 12, true],
  ["Languages: C/C++, Python, Go, TypeScript", 50, 416, 10],
  ["Tools: VS Code, IntelliJ, Microsoft Word, Team player", 50, 402, 10],
  ["Frameworks: React, PostgreSQL, Docker", 50, 388, 10],
  ["Interests", 50, 362, 10],
  ["Open source, hackathons", 330, 362, 10],
  ["python java kubernetes aws react keyword stuffing", 50, 340, 5],
];

function buildSamplePdf(rows) {
  const content = rows
    .map(([text, x, y, size, bold]) => {
      const escaped = text.replace(/[\\()]/g, "\\$&");
      return `BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${escaped}) Tj ET`;
    })
    .join("\n");
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Count 1/Kids[3 0 R]>>",
    "<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Resources<</Font<</F1 4 0 R/F2 5 0 R>>>>/Contents 6 0 R>>",
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold>>",
    `<</Length ${content.length}>>stream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, idx) => {
    const offset = pdf.length;
    pdf += `${idx + 1} 0 obj${body}endobj\n`;
    return offset;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

const SAMPLE_PDF = buildSamplePdf(SAMPLE_RESUME_LINES);

export const SEED_PERSONAS = [
  {
    view: "Staff view",
    email: "csc-demo-staff@pitt.edu",
    staff: true,
    resume: false,
    sharePrompt: true,
    profile: {
      firstName: "Taylor",
      lastName: "Morgan",
      graduationYear: 2026,
      majors: ["Computer Science"],
      jobTitle: "CSC Officer",
      bio: "Local demo staff account for testing user management and events.",
    },
  },
  {
    view: "Member view",
    email: "csc-demo-member@pitt.edu",
    resume: true,
    sharePrompt: true,
    profile: {
      firstName: "Alex",
      lastName: "Rivera",
      graduationYear: 2027,
      majors: ["Computer Science"],
      githubUsername: "alexrivera",
      linkedinUsername: "alex-rivera-pitt",
      bio: "CS sophomore interested in backend systems and distributed databases.",
    },
  },
  {
    view: "Foundry view",
    email: "csc-demo-foundry@pitt.edu",
    foundry: true,
    interviews: ["SIG", "Google"],
    resume: true,
    shared: true,
    profile: {
      firstName: "Jordan",
      lastName: "Chen",
      graduationYear: 2026,
      majors: ["Computer Science", "Mathematics"],
      currentCompany: "PittCSC Foundry",
      createCompany: true,
      linkedinUsername: "jordan-chen-pitt-demo",
      jobTitle: "Foundry Lead",
      offersResumeReview: true,
      offersMentorship: true,
      bio: "Reviewing resumes and helping members prep for SWE internships.",
    },
  },
  {
    view: "Alumni view",
    email: "csc-demo-alumni@pitt.edu",
    alumni: true,
    interviews: ["SIG", "PNC"],
    shared: true,
    resume: false,
    profile: {
      firstName: "Sam",
      lastName: "Patel",
      graduationYear: 2024,
      majors: ["Computer Science"],
      currentCompany: "Datadog (Platform Engineering)",
      contactEmail: "csc-demo-alumni@example.org",
      jobTitle: "Software Engineer",
      location: "New York, NY",
      offersCoffee: true,
      offersReferrals: true,
      offersResumeReview: true,
      bio: "Pitt CS '24 alum working on observability pipelines.",
    },
  },
  {
    view: "Incomplete view",
    email: "csc-demo-incomplete@pitt.edu",
    incomplete: true,
    resume: false,
  },
];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function localOrigin(value) {
  const url = new URL(value);
  check(
    url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname),
    `Refusing to seed a nonlocal service (${url.protocol}//${url.hostname}). Seeding is for local development only.`,
  );
  return url.origin;
}

export function readLocalSeedConfig() {
  const envPath = resolve(root, ".env.development");
  check(
    existsSync(envPath),
    ".env.development is missing; run `mise run setup` first.",
  );
  const config = parse(readFileSync(envPath, "utf8"));
  const key = config.GATSBY_SUPABASE_PUBLISHABLE_KEY;
  check(
    Boolean(key),
    "GATSBY_SUPABASE_PUBLISHABLE_KEY is missing from .env.development; run `mise run setup`.",
  );
  return {
    authURL: localOrigin(config.GATSBY_SUPABASE_URL),
    apiURL: localOrigin(config.GATSBY_API_URL),
    key,
  };
}

async function mintAccessToken(email, { authURL, key }, serviceRoleKey) {
  const linkResponse = await fetch(`${authURL}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
    },
    body: JSON.stringify({ type: "magiclink", email }),
  });
  check(
    linkResponse.ok,
    `Local Supabase Auth could not generate a seed link for ${email}.`,
  );
  const linkBody = await linkResponse.json();
  const tokenHash =
    linkBody.hashed_token || linkBody.properties?.hashed_token || "";
  const verificationType =
    linkBody.verification_type ||
    linkBody.properties?.verification_type ||
    "magiclink";
  check(Boolean(tokenHash), `No token hash returned for ${email}.`);

  const client = createClient(authURL, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `seed-${email}`,
    },
  });
  try {
    const verified = await client.auth.verifyOtp({
      token_hash: tokenHash,
      type: verificationType,
    });
    check(
      !verified.error && verified.data.session?.access_token,
      `Could not verify local seed token for ${email}.`,
    );
    return verified.data.session.access_token;
  } finally {
    client.auth.stopAutoRefresh();
  }
}

async function apiRequest(apiURL, path, token, options = {}) {
  const response = await fetch(`${apiURL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  return response;
}

// Accounts made after the resume review migration are never asked to share a
// resume. This puts a seeded account in the state of one that existed before
// it, so the invitation can be seen locally. It does not reopen an answer.
function askToShareResume(email) {
  if (!/^[a-z0-9-]+@pitt\.edu$/.test(email))
    throw new Error("Unexpected seed email.");
  const result = spawnSync(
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
      "-q",
    ],
    {
      input: `update csc.profiles set resume_share_prompt = 'pending'
        where resume_share_prompt = 'none'
        and auth_user_id = (select id from auth.users where email = '${email}');`,
      encoding: "utf8",
    },
  );
  check(
    !result.error && result.status === 0,
    `Could not open the resume sharing invitation for ${email}.`,
  );
}

function grantStaff(email) {
  const result = spawnSync(
    "go",
    ["run", "./cmd/grant-staff", "--email", email, "--operator", OPERATOR],
    { cwd: resolve(root, "backend"), stdio: "inherit" },
  );
  check(
    !result.error && result.status === 0,
    `Granting staff to ${email} failed.`,
  );
}

async function seedResumeReviews(
  apiURL,
  candidate,
  reviewer,
  memberToken,
  foundryToken,
) {
  const path = `/members/${candidate.id}/resume-review`;
  const response = await apiRequest(apiURL, path, memberToken);
  check(response.ok, "Could not load demo resume reviews.");
  let history = await response.json();
  if (!history.currentResumeAssetId) return false;

  async function saveFeedback(token, body, sourceReviewId) {
    const saved = await apiRequest(apiURL, path, token, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resumeAssetId: history.currentResumeAssetId,
        draftId: randomUUID(),
        sourceReviewId,
        annotationsJson: {
          comments: [{ id: `cmt_${randomUUID()}`, pageNumber: 1, body }],
        },
      }),
    });
    check(saved.ok, `Could not save sample resume feedback (${saved.status}).`);
    history = await saved.json();
    return history.id;
  }

  const hasEarlierReview =
    history.archives.length > 0 ||
    history.reviews.some(
      ({ resumeAssetId }) =>
        resumeAssetId && resumeAssetId !== history.currentResumeAssetId,
    );
  const currentFile = await apiRequest(apiURL, "/profile/resume", memberToken);
  check(currentFile.ok, "Could not read the demo PDF.");
  const isOriginalSample = Buffer.from(await currentFile.arrayBuffer()).equals(
    SAMPLE_PDF,
  );
  if (!hasEarlierReview && isOriginalSample) {
    if (
      !history.reviews.some(
        ({ resumeAssetId }) => resumeAssetId === history.currentResumeAssetId,
      )
    ) {
      await saveFeedback(
        foundryToken,
        "This earlier PDF could use a clearer project description.",
      );
    }
    const revised = buildSamplePdf([
      ...SAMPLE_RESUME_LINES,
      ["Contributor, Pitt Computer Science Club", 50, 310, 10],
    ]);
    const upload = await apiRequest(apiURL, "/profile/resume", memberToken, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: revised,
    });
    check(upload.ok, "Could not upload the revised demo PDF.");
    const current = await apiRequest(apiURL, path, memberToken);
    check(current.ok, "Could not reload the revised demo PDF.");
    history = await current.json();
  }

  let source = history.reviews.find(
    (item) =>
      item.createdBy === reviewer.id &&
      item.resumeAssetId === history.currentResumeAssetId,
  );
  if (!source) {
    source = {
      id: await saveFeedback(
        foundryToken,
        "Add the outcome to the first project bullet.",
      ),
    };
  }
  const hasOwnerReview = history.reviews.some(
    (item) =>
      item.createdBy === candidate.id &&
      item.resumeAssetId === history.currentResumeAssetId,
  );
  if (!hasOwnerReview) {
    await saveFeedback(
      memberToken,
      "I’ll add what changed for users after launch.",
      source.id,
    );
  }

  const chatPath = `/members/${candidate.id}/resume-review/chat`;
  const existingChat = await apiRequest(apiURL, chatPath, memberToken);
  check(
    existingChat.ok,
    `Could not load demo resume chat (${existingChat.status}).`,
  );
  const chatThread = await existingChat.json();
  if (!chatThread.messages?.length) {
    const firstComment = history.annotationsJson?.comments?.[0];
    const sampleMessages = [
      {
        token: memberToken,
        body: "Is one page still the right target for a sophomore applying to backend internships?",
        clientMessageId: "00000000-0000-4000-8000-271000000001",
      },
      {
        token: foundryToken,
        body: "Yes, keep it to one page. Your distributed log compactor project is great for backend roles.",
        clientMessageId: "00000000-0000-4000-8000-271000000002",
      },
      {
        token: memberToken,
        body: "Thanks! For the first project bullet, should I focus on throughput or latency?",
        clientMessageId: "00000000-0000-4000-8000-271000000003",
        ...(firstComment?.id
          ? {
              commentId: firstComment.id,
              commentReviewId: source.id,
              commentExcerpt:
                firstComment.body ||
                "Add the outcome to the first project bullet.",
            }
          : {}),
      },
    ];
    for (const { token, ...payload } of sampleMessages) {
      const sent = await apiRequest(apiURL, chatPath, token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      check(
        sent.ok,
        `Could not seed sample resume chat message (${sent.status}).`,
      );
    }
  }
  return true;
}

async function seedSemesterDrafts(apiURL, staffToken) {
  const response = await apiRequest(
    apiURL,
    "/staff/events/semester",
    staffToken,
  );
  check(response.ok, "Could not load the staff semester planner for seeding.");
  const { semester } = await response.json();
  const weeks = semesterWeeks(semester);
  const drafts = [
    {
      title: "[Demo] Alumni panel",
      speakers: "Two alumni to invite",
      placement: { semester },
    },
    {
      title: "[Demo] Interview prep",
      food: "Pizza (tentative)",
      placement: { semester, week: weeks[4].start },
    },
    {
      title: "[Demo] Git workshop",
      location: "Sennott 5317 (tentative)",
      placement: { date: weeks[8].start },
    },
    eventSaveFields({
      ...eventForm(),
      title: "[Demo] Weekly club meeting",
      date: weeks[10].start,
    }),
  ];
  for (const [index, draft] of drafts.entries()) {
    const id = `00000000-0000-4000-8000-${semester.replaceAll("-", "")}${String(index + 1).padStart(4, "0")}`;
    const path = `/staff/events/${id}`;
    const existing = await apiRequest(apiURL, path, staffToken);
    if (existing.ok) continue;
    check(
      existing.status === 404,
      "Could not check for an existing demo event.",
    );
    const saved = await apiRequest(apiURL, path, staffToken, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...draft, draft: true, version: 0 }),
    });
    check(
      saved.ok,
      `Could not save a staff semester planner fixture (${saved.status}).`,
    );
  }
}

async function seedUpcomingEvents(apiURL, staffToken) {
  const calendar = await apiRequest(apiURL, "/staff/events", staffToken);
  check(calendar.ok, "Could not check whether demo events can be published.");
  // Even a local API can be configured with an external calendar.
  if ((await calendar.json()).calendarEnabled !== false) return;

  const samples = [
    {
      title: "[Demo] Git workshop",
      location: "Sennott Square 5317",
      description:
        "Practice branches, pull requests, and resolving a merge conflict in a small group.",
      offset: 0,
    },
    {
      title: "[Demo] Foundry project night",
      location: "Sennott Square 5505",
      description:
        "Bring a project or pair up with someone working on their next idea.",
      offset: 2,
      foundryEvent: true,
    },
    {
      title: "[Demo] Alumni tech talk",
      location: "Sennott Square 5317",
      description:
        "Meet Pitt alumni and hear what their first year in industry was like.",
      offset: 4,
    },
  ];
  // Each week's fixtures get their own IDs so earlier check-ins stay with
  // the event they were recorded for. Base the dates on Pitt's calendar day.
  const today = localEventTime(new Date()).slice(0, 10);
  const monday = new Date(`${today}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() + 1 + ((7 - monday.getUTCDay()) % 7));
  for (const { offset, ...sample } of samples) {
    const day = new Date(monday);
    day.setUTCDate(day.getUTCDate() + offset);
    const date = day.toISOString().slice(0, 10);
    const id = `00000000-0000-4000-8000-c5c1${date.replaceAll("-", "")}`;
    const path = `/staff/events/${id}`;
    const existing = await apiRequest(apiURL, path, staffToken);
    if (!existing.ok) {
      check(existing.status === 404, "Could not check a demo event.");
      const fields = eventSaveFields({ ...eventForm(), ...sample, date });
      const saved = await apiRequest(apiURL, path, staffToken, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fields),
      });
      check(
        saved.ok || saved.status === 409,
        `Could not save an upcoming demo event (${saved.status}).`,
      );
    }
    if (offset === 0) {
      const guestURL = `${apiURL}/attendance/${id}/guest`;
      const availability = await fetch(guestURL);
      check(
        availability.ok,
        "Could not read guest check-in for the demo event.",
      );
      const event = await availability.json();
      if (event.status !== "active" || event.foundryEvent) continue;
      const checkIn = await fetch(guestURL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: "Demo",
          lastName: "Guest",
          graduationYear: 2029,
          email: "csc-demo-event-guest@pitt.edu",
        }),
      });
      check(checkIn.status === 204, "Could not seed the demo guest check-in.");
    }
  }
}

export async function seedLocalAccounts(config = readLocalSeedConfig()) {
  localOrigin(config.authURL);
  localOrigin(config.apiURL);
  const serviceRoleKey = localServiceRoleKey();
  check(
    Boolean(serviceRoleKey),
    "Local Supabase is not running or SERVICE_ROLE_KEY is unavailable. Run `mise run db:start` first.",
  );
  const health = await fetch(`${config.apiURL}/health`).catch(() => null);
  check(
    Boolean(health?.ok),
    `Go API is not reachable at ${config.apiURL}/health. Start it with \`mise run dev\` or \`mise run demo\` first.`,
  );

  const tokens = new Map();
  const sessions = new Map();
  let staffToken = null;

  for (const persona of SEED_PERSONAS) {
    const token = await mintAccessToken(persona.email, config, serviceRoleKey);
    tokens.set(persona.email, token);

    const sessionResp = await apiRequest(config.apiURL, "/auth/session", token);
    check(
      sessionResp.ok,
      `API could not provision ${persona.email} (${sessionResp.status}).`,
    );
    let session = await sessionResp.json();

    if (persona.staff && !session.roles?.includes("staff")) {
      grantStaff(persona.email);
    }

    if (!persona.incomplete && persona.profile) {
      const putResp = await apiRequest(config.apiURL, "/profile", token, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(persona.profile),
      });
      check(
        putResp.ok,
        `Could not update profile for ${persona.email} (${putResp.status}).`,
      );
    }

    for (const companyName of persona.interviews || []) {
      const response = await apiRequest(
        config.apiURL,
        "/profile/interviews",
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ companyName }),
        },
      );
      check(
        response.ok,
        `Could not seed an interview for ${persona.email} (${response.status}).`,
      );
    }

    if (persona.resume) {
      const resumeResp = await apiRequest(
        config.apiURL,
        "/profile/resume",
        token,
        {
          method: "PUT",
          headers: { "Content-Type": "application/pdf" },
          body: SAMPLE_PDF,
        },
      );
      check(
        resumeResp.ok,
        `Could not upload sample resume for ${persona.email} (${resumeResp.status}).`,
      );
    }

    if (persona.alumni && !session.roles?.includes("alumni")) {
      const alumniResp = await apiRequest(
        config.apiURL,
        "/profile/alumni",
        token,
        { method: "PUT" },
      );
      check(
        alumniResp.ok,
        `Could not mark ${persona.email} as alumni (${alumniResp.status}).`,
      );
    }

    if (persona.shared) {
      const shareResp = await apiRequest(
        config.apiURL,
        "/profile/sharing",
        token,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ shared: true }),
        },
      );
      check(
        shareResp.ok,
        `Could not enable profile sharing for ${persona.email} (${shareResp.status}).`,
      );
    }

    if (persona.foundry && !session.roles?.includes("foundry") && staffToken) {
      const grantResp = await apiRequest(
        config.apiURL,
        `/staff/users/${session.id}/foundry-grant`,
        staffToken,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requestId: randomUUID() }),
        },
      );
      check(
        grantResp.ok,
        `Could not grant foundry role to ${persona.email} (${grantResp.status}).`,
      );
    }

    if (persona.sharePrompt) askToShareResume(persona.email);

    const finalResp = await apiRequest(config.apiURL, "/auth/session", token);
    session = await finalResp.json();
    sessions.set(persona.email, session);
    if (persona.staff) staffToken = token;
  }

  for (const [slug, summary] of [
    ["without-summary", ""],
    ["with-summary", "Used a hash map to find the complement in one pass."],
  ]) {
    const response = await apiRequest(
      config.apiURL,
      "/points/claims",
      tokens.get("csc-demo-member@pitt.edu"),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "paper",
          url: `https://example.org/csc-demo/points/${slug}`,
          summary,
          affirmed: true,
        }),
      },
    );
    check(
      response.status === 201 || response.status === 409,
      `Could not seed a demo point claim (${response.status}).`,
    );
  }

  await seedSemesterDrafts(config.apiURL, staffToken);
  await seedUpcomingEvents(config.apiURL, staffToken);
  const seededReviews = await seedResumeReviews(
    config.apiURL,
    sessions.get("csc-demo-foundry@pitt.edu"),
    sessions.get("csc-demo-member@pitt.edu"),
    tokens.get("csc-demo-foundry@pitt.edu"),
    tokens.get("csc-demo-member@pitt.edu"),
  );

  return SEED_PERSONAS.map((persona) => {
    const session = sessions.get(persona.email);
    return {
      view: persona.view,
      email: persona.email,
      roles: (session?.roles || []).join(", ") || "none",
      complete: Boolean(session?.complete),
      seededReviews,
    };
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  seedLocalAccounts()
    .then((accounts) => {
      console.log("\nLocal demo accounts seeded:\n");
      const labelWidth = Math.max(...accounts.map((a) => a.view.length));
      const emailWidth = Math.max(...accounts.map((a) => a.email.length));
      for (const account of accounts) {
        console.log(
          `  ${account.view.padEnd(labelWidth)}  ${account.email.padEnd(emailWidth)}  roles: ${account.roles}  complete: ${account.complete}`,
        );
      }
      if (accounts[0]?.seededReviews) {
        console.log(
          "\n  Seeded sample resume reviews at /dashboard/resume-reviews.",
        );
      }
    })
    .catch((error) => {
      console.error(`Local seed failed: ${error.message}`);
      process.exitCode = 1;
    });
}
