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

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OPERATOR = "local-seed";

const SAMPLE_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>endobj\n4 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n5 0 obj<</Length 58>>stream\nBT /F1 18 Tf 72 720 Td (PittCSC Local Demo Resume) Tj ET\nendstream\nendobj\nxref\n0 6\n0000000000 65535 f \n0000000009 00000 n \n0000000056 00000 n \n0000000111 00000 n \n0000000238 00000 n \n0000000306 00000 n \ntrailer<</Size 6/Root 1 0 R>>\nstartxref\n413\n%%EOF\n",
  "utf8",
);

export const SEED_PERSONAS = [
  {
    view: "Staff view",
    email: "csc-demo-staff@pitt.edu",
    staff: true,
    resume: false,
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
    resume: true,
    shared: true,
    profile: {
      firstName: "Jordan",
      lastName: "Chen",
      graduationYear: 2026,
      majors: ["Computer Science", "Mathematics"],
      currentCompany: "PittCSC Foundry",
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
    shared: true,
    resume: false,
    profile: {
      firstName: "Sam",
      lastName: "Patel",
      graduationYear: 2024,
      majors: ["Computer Science"],
      currentCompany: "Datadog",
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

async function seedOptionalResumeReviews(apiURL, memberToken, foundryToken) {
  const listResp = await apiRequest(apiURL, "/resume-reviews", memberToken);
  if (listResp.status === 404) return false;
  if (!listResp.ok) return false;
  const data = await listResp.json();
  const existing = Array.isArray(data?.reviews) ? data.reviews : [];
  if (existing.length > 0) return true;

  for (const [token, title] of [
    [memberToken, "Fall SWE Internship Resume"],
    [foundryToken, "Foundry Sample Resume Review"],
  ]) {
    if (!token) continue;
    await apiRequest(apiURL, "/resume-reviews", token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
  }
  return true;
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

    const finalResp = await apiRequest(config.apiURL, "/auth/session", token);
    session = await finalResp.json();
    sessions.set(persona.email, session);
    if (persona.staff) staffToken = token;
  }

  const seededReviews = await seedOptionalResumeReviews(
    config.apiURL,
    tokens.get("csc-demo-member@pitt.edu"),
    tokens.get("csc-demo-foundry@pitt.edu"),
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
        console.log("\n  Seeded sample resume reviews at /dashboard/resume-reviews.");
      }
    })
    .catch((error) => {
      console.error(`Local seed failed: ${error.message}`);
      process.exitCode = 1;
    });
}
