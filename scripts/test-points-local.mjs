// End-to-end local Auth/Go/Postgres points check with synthetic accounts.
// Tokens, keys, codes, and member data are never logged.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { parse } from "dotenv";
import { createClient } from "@supabase/supabase-js";

let stage = "local configuration";
const clients = [];
const userIDs = [];
function check(condition, message) {
  if (!condition) throw new Error(message);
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

async function main() {
  const frontend = parse(
    readFileSync(new URL("../.env.development", import.meta.url)),
  );
  const backend = parse(
    readFileSync(new URL("../backend/.env", import.meta.url)),
  );
  const authURL = localURL(frontend.GATSBY_SUPABASE_URL);
  const apiURL = localURL(process.env.TEST_API_URL || frontend.GATSBY_API_URL);
  const databaseURL = process.env.DATABASE_URL || backend.DATABASE_URL;
  check(
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseURL).hostname),
    "Nonlocal database refused",
  );
  const key = frontend.GATSBY_SUPABASE_PUBLISHABLE_KEY;
  check(key, "Public Auth key missing");
  const suffix = randomUUID();
  const summary = "Caching helped most on repeated queries.";
  const mailURL = "http://127.0.0.1:54324";
  async function fixture(name) {
    const email = `csc-points-test-${name}-${suffix}@pitt.edu`;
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
    check(code, "OTP mail not received");
    const verified = await client.auth.verifyOtp({
      email,
      token: code,
      type: "email",
    });
    check(!verified.error && verified.data.session, "OTP verification failed");
    const id = verified.data.user.id;
    check(/^[a-f0-9-]{36}$/.test(id), "Invalid fixture ID");
    userIDs.push(id);
    return { id, email, client, token: verified.data.session.access_token };
  }
  const api = (user, path, method = "GET", body) =>
    fetch(`${apiURL}${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: {
        ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
    });
  try {
    stage = "unauthenticated routes";
    for (const path of [
      "/points/me",
      "/points/leaderboard",
      "/points/foundry",
      "/staff/points/claims",
    ])
      check(
        (await api(null, path)).status === 401,
        "Anonymous points access accepted",
      );
    stage = "synthetic users";
    const member = await fixture("member");
    const staff = await fixture("staff");
    check(
      (await api(member, "/auth/session")).status === 200,
      "Member provisioning failed",
    );
    check(
      (await api(staff, "/auth/session")).status === 200,
      "Staff provisioning failed",
    );
    const memberProfileInput = {
      firstName: "PointsFixtureMember",
      lastName: "Fixture",
      graduationYear: 2028,
      majors: ["Computer Science"],
    };
    check(
      (await api(member, "/profile", "PUT", memberProfileInput)).status === 200,
      "Member name setup failed",
    );
    check(
      (
        await api(staff, "/profile", "PUT", {
          firstName: "PointsFixtureStaff",
          lastName: "Fixture",
          graduationYear: 2028,
          majors: ["Computer Science"],
        })
      ).status === 200,
      "Staff name setup failed",
    );
    execFileSync(
      "go",
      [
        "run",
        "./cmd/grant-staff",
        "--email",
        staff.email,
        "--operator",
        "local-points-test",
      ],
      {
        cwd: new URL("../backend/", import.meta.url),
        env: { ...process.env, DATABASE_URL: databaseURL },
        stdio: "pipe",
      },
    );
    stage = "category and link validation";
    const catalog = await (await api(member, "/points/categories")).json();
    check(catalog.categories?.length === 3, "Point categories unavailable");
    check(
      (
        await api(member, "/points/claims", "POST", {
          category: "leetcode",
          url: "https://leetcode.com/problems/two-sum",
          affirmed: true,
          summary,
        })
      ).status === 400,
      "Problem page earned points",
    );
    check(
      (
        await api(member, "/points/claims", "POST", {
          category: "paper",
          url: "https://example.org/paper",
          affirmed: false,
        })
      ).status === 400,
      "Unconfirmed activity earned points",
    );
    const link = `https://example.org/csc-points-test/${suffix}`;
    for (const invalidSummary of ["text\0", "🌱".repeat(10001)]) {
      check(
        (
          await api(member, "/points/claims", "POST", {
            category: "paper",
            url: link,
            affirmed: true,
            summary: invalidSummary,
          })
        ).status === 400,
        "Invalid or over-limit summary was accepted",
      );
    }
    const submitted = await api(member, "/points/claims", "POST", {
      category: "paper",
      url: `${link}?utm_source=first`,
      affirmed: true,
      summary: `  ${summary}\n`,
    });
    check(submitted.status === 201, "Member award failed");
    const claim = await submitted.json();
    check(
      claim.points === 10 &&
        claim.status === "awarded" &&
        claim.summary === summary,
      "Wrong award value",
    );
    check(
      (
        await api(member, "/points/claims", "POST", {
          category: "paper",
          url: `${link}#variant`,
          affirmed: true,
          summary,
        })
      ).status === 409,
      "Normalized duplicate earned points",
    );
    const maxSummary = "🌱".repeat(10000);
    const collaborator = await api(staff, "/points/claims", "POST", {
      category: "paper",
      url: link,
      affirmed: true,
      summary: maxSummary,
    });
    check(
      collaborator.status === 201,
      "Collaborator could not claim the same link with a 10000-character summary",
    );
    check(
      (await collaborator.json()).summary === maxSummary,
      "10000-character summary did not round trip",
    );
    stage = "owner and leaderboard reads";
    const own = await (await api(member, "/points/me")).json();
    check(
      own.allTime === 10 &&
        own.last30Days === 10 &&
        own.claims[0].id === claim.id,
      "Owner points incorrect",
    );
    const foundry = await (await api(member, "/points/foundry")).json();
    check(
      foundry.points === own.last30Days &&
        foundry.threshold === 50 &&
        foundry.windowDays === 30 &&
        foundry.active === false &&
        foundry.activeUntil === null,
      "Foundry status incorrect",
    );
    const historyPath = `/points/leaderboard/${member.id}/submissions`;
    check(
      (await api(null, historyPath)).status === 401,
      "Anonymous history access accepted",
    );
    const defaultProfile = await (await api(member, "/profile")).json();
    check(
      defaultProfile.pointsLeaderboardShared === true,
      "New profile is not sharing by default",
    );
    const shared = await (await api(staff, historyPath)).json();
    check(
      shared.claims[0].summary === summary &&
        shared.claims[0].url === link &&
        !("statusReason" in shared.claims[0]),
      "Shared submission content incorrect",
    );
    const board = await (
      await api(member, "/points/leaderboard?period=7d")
    ).json();
    // A tie at 10th can place the member just past the top 10, where the API
    // reports them as `own` instead; earlier local runs leave such ties behind.
    const standing = [...board.entries, board.own].find(
      (entry) => entry?.id === member.id,
    );
    check(
      standing?.isYou && standing.points === 10,
      "Leaderboard omitted award",
    );
    const memberProfile = await (
      await api(staff, `/members/${member.id}`)
    ).json();
    check(
      memberProfile.allTimePoints === own.allTime &&
        memberProfile.rank7Days === standing.rank &&
        !("claims" in memberProfile),
      "Public points or rank disagreed with leaderboard",
    );
    check(
      (await api(member, "/staff/points/claims")).status === 403,
      "Member reached staff claims",
    );
    check(
      (await api(member, `/points/claims/${randomUUID()}`, "DELETE")).status ===
        404,
      "Member could remove another claim",
    );
    stage = "staff moderation and owner visibility";
    const listed = await (await api(staff, "/staff/points/claims")).json();
    check(
      listed.claims.some((item) => item.id === claim.id),
      "Staff cannot inspect claims",
    );
    check(
      (await api(member, "/staff/points/summary")).status === 403,
      "Member reached staff point summary",
    );
    const summaryBefore = await (
      await api(staff, "/staff/points/summary")
    ).json();
    const memberBefore = summaryBefore.members.find(
      (item) => item.id === member.id,
    );
    const paperBefore = summaryBefore.activities.find(
      (item) => item.code === "paper",
    );
    check(
      memberBefore?.points >= 10 &&
        memberBefore.claims >= 1 &&
        paperBefore?.points >= 10 &&
        paperBefore.awarded >= 1,
      "Staff summary omitted the award",
    );
    check(
      (
        await api(staff, `/staff/points/claims/${claim.id}/revoke`, "POST", {
          reason: "Invalid fixture",
        })
      ).status === 200,
      "Staff revoke failed",
    );
    const revoked = await (await api(member, "/points/me")).json();
    check(
      revoked.allTime === 0 &&
        revoked.claims[0].statusReason === "Invalid fixture",
      "Revocation not visible to owner",
    );
    const summaryRevoked = await (
      await api(staff, "/staff/points/summary")
    ).json();
    const memberRevoked = summaryRevoked.members.find(
      (item) => item.id === member.id,
    );
    const paperRevoked = summaryRevoked.activities.find(
      (item) => item.code === "paper",
    );
    check(
      memberBefore.points - (memberRevoked?.points ?? 0) === 10 &&
        paperBefore.awarded - paperRevoked.awarded === 1 &&
        paperRevoked.revoked >= 1,
      "Summary kept revoked points",
    );
    check(
      (
        await api(staff, `/staff/points/claims/${claim.id}/restore`, "POST", {
          reason: "Reviewed",
        })
      ).status === 200,
      "Staff restore failed",
    );
    const summaryRestored = await (
      await api(staff, "/staff/points/summary")
    ).json();
    check(
      summaryRestored.members.find((item) => item.id === member.id)?.points ===
        memberBefore.points,
      "Summary missed the restored award",
    );
    stage = "leaderboard opt-out";
    check(
      (
        await api(member, "/profile", "PUT", {
          ...memberProfileInput,
          pointsLeaderboardShared: false,
        })
      ).ok,
      "Leaderboard opt-out failed",
    );
    check(
      (await api(staff, historyPath)).status === 404,
      "Opted-out history stayed visible",
    );
    const optedOut = await (
      await api(member, "/points/leaderboard?period=7d")
    ).json();
    check(
      ![...optedOut.entries, optedOut.own].some(
        (entry) => entry?.id === member.id,
      ),
      "Opted-out member stayed ranked",
    );
    const privateOwn = await (await api(member, "/points/me")).json();
    check(
      privateOwn.allTime === own.allTime &&
        privateOwn.claims[0].summary === summary,
      "Opt-out changed owner points or history",
    );
    check(
      (
        await api(member, "/profile", "PUT", {
          ...memberProfileInput,
          pointsLeaderboardShared: true,
        })
      ).ok,
      "Rejoining leaderboard failed",
    );
    stage = "suspended account";
    sql(
      `update csc.profiles set account_status = 'suspended' where auth_user_id = '${member.id}'::uuid;`,
    );
    try {
      check(
        (await api(member, "/points/me")).status === 403,
        "Suspended account read points",
      );
      check(
        (await api(staff, historyPath)).status === 404,
        "Suspended history stayed visible",
      );
      const suspendedBoard = await (
        await api(staff, "/points/leaderboard")
      ).json();
      check(
        !suspendedBoard.entries.some(
          (entry) => entry.name === "PointsFixtureMember",
        ),
        "Suspended member stayed on leaderboard",
      );
    } finally {
      sql(
        `update csc.profiles set account_status = 'active' where auth_user_id = '${member.id}'::uuid;`,
      );
    }
    stage = "owner withdrawal and lifetime uniqueness";
    check(
      (await api(member, `/points/claims/${claim.id}`, "DELETE")).status ===
        200,
      "Owner withdrawal failed",
    );
    check(
      (await api(member, `/points/claims/${claim.id}`, "DELETE")).status ===
        200,
      "Withdrawal retry was not safe",
    );
    check(
      (
        await api(member, "/points/claims", "POST", {
          category: "paper",
          url: link,
          affirmed: true,
          summary,
        })
      ).status === 409,
      "Withdrawn link reused",
    );
    stage = "LeetCode submission links";
    const submission =
      "https://leetcode.com/problems/matchsticks-to-square/submissions/12345/";
    check(
      (
        await api(member, "/points/claims", "POST", {
          category: "leetcode",
          url: submission,
          affirmed: true,
          summary,
        })
      ).status === 201,
      "LeetCode submission link was rejected",
    );
    check(
      (
        await api(member, "/points/claims", "POST", {
          category: "leetcode",
          url: `${submission}?utm_source=retry`,
          affirmed: true,
          summary,
        })
      ).status === 409,
      "Normalized LeetCode submission earned points twice",
    );
    stage = "optional summaries";
    for (const [index, note] of [
      {},
      { summary: "" },
      { summary: " \t\u0085\u00a0" },
    ].entries()) {
      const response = await api(member, "/points/claims", "POST", {
        category: "paper",
        url: `${link}/optional-${index}`,
        affirmed: true,
        ...note,
      });
      check(response.status === 201, "Optional summary was rejected");
      const optionalClaim = await response.json();
      check(
        optionalClaim.points === 10 && optionalClaim.summary === null,
        "Blank summary was not stored as absent",
      );
      const retry = await api(member, "/points/claims", "POST", {
        category: "paper",
        url: `${link}/optional-${index}`,
        affirmed: true,
      });
      check(retry.status === 409, "Summary-free duplicate earned points twice");
      const history = await (await api(member, "/points/me")).json();
      check(
        history.claims.some(
          (item) => item.id === optionalClaim.id && item.summary === null,
        ),
        "Summary-free claim did not round trip through history",
      );
    }
    console.log("Local points API checks passed");
  } finally {
    for (const id of userIDs) {
      sql(`delete from csc.point_claims where auth_user_id = '${id}'::uuid;`);
    }
    await Promise.all(
      clients.map((client) => client.auth.signOut().catch(() => {})),
    );
  }
}

main().catch((error) => {
  console.error(
    `Local points API check failed during ${stage}: ${error?.cause?.code || error?.name || "unknown error"}`,
  );
  process.exitCode = 1;
});
