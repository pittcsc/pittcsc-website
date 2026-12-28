import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthStore } from "../../src/lib/auth/store.mjs";

const identity = { id: "test-user", email: "student@pitt.edu" };
const session = { access_token: "test-token" };
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function fixture(overrides = {}) {
  let callback;
  const calls = [];
  const auth = {
    onAuthStateChange(fn) {
      callback = fn;
      return { data: { subscription: { unsubscribe() {} } } };
    },
    async getSession() {
      return { data: { session } };
    },
    async refreshSession() {
      return { error: { status: 401 } };
    },
    async signOut(options) {
      calls.push(options);
      callback("SIGNED_OUT", null);
      return {};
    },
    async signInWithOtp(options) {
      calls.push(options);
      return {};
    },
    async verifyOtp(options) {
      calls.push(options);
      return {};
    },
    ...overrides,
  };
  return { auth, calls, emit: (event, next) => callback(event, next) };
}

test("restores sessions using the server-verified identity; tokens never enter view state", async () => {
  const f = fixture();
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async (token) => {
      assert.equal(token, session.access_token);
      return identity;
    },
  });
  assert.equal(store.getServerSnapshot().identity, null);
  await store.start();
  assert.deepEqual(store.getSnapshot(), {
    status: "authenticated",
    identity,
    error: null,
  });
  assert.ok(!JSON.stringify(store.getSnapshot()).includes("test-token"));
  f.emit("SIGNED_OUT", null);
  assert.equal(store.getSnapshot().identity, null);
  assert.equal(store.getSnapshot().status, "signedOut");
  store.stop();
});

test("logout is local; failed revocation hides private data and allows retry", async () => {
  let fail = true;
  const f = fixture({
    async signOut(options) {
      f.calls.push(options);
      return fail ? { error: new Error("offline") } : {};
    },
  });
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async () => identity,
  });
  await store.start();
  assert.equal(await store.signOut(), false);
  assert.equal(store.getSnapshot().status, "logoutError");
  assert.equal(store.getSnapshot().identity, null);
  f.emit("SIGNED_IN", session);
  f.emit("TOKEN_REFRESHED", session);
  await tick();
  assert.equal(store.getSnapshot().status, "logoutError");
  assert.equal(store.getSnapshot().identity, null);
  fail = false;
  assert.equal(await store.signOut(), true);
  assert.equal(store.getSnapshot().status, "signedOut");
  assert.deepEqual(f.calls, [{ scope: "local" }, { scope: "local" }]);
  store.stop();
});

test("late private responses cannot restore state after logout", async () => {
  let resolve;
  const f = fixture();
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: () =>
      new Promise((r) => {
        resolve = r;
      }),
  });
  const startup = store.start();
  await tick();
  await store.signOut();
  resolve(identity);
  await startup;
  assert.equal(store.getSnapshot().status, "signedOut");
  assert.equal(store.getSnapshot().identity, null);
  store.stop();
});

test("expired tokens refresh once and recover even when the SDK emits a refresh event", async () => {
  const f = fixture({
    async refreshSession() {
      f.emit("TOKEN_REFRESHED", { access_token: "fresh" });
      return { data: { session: { access_token: "fresh" } } };
    },
  });
  let calls = 0;
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async (token) => {
      calls++;
      if (token !== "fresh") throw Object.assign(new Error(), { status: 401 });
      return identity;
    },
  });
  await store.start();
  assert.equal(store.getSnapshot().status, "authenticated");
  assert.equal(calls, 2);
  store.stop();
});

test("a revoked session cannot create an infinite refresh loop", async () => {
  let refreshes = 0;
  const f = fixture({
    async refreshSession() {
      refreshes++;
      f.emit("TOKEN_REFRESHED", session);
      return { data: { session } };
    },
  });
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async () => {
      throw Object.assign(new Error(), { status: 401 });
    },
  });
  await store.start();
  await tick();
  assert.equal(refreshes, 1);
  assert.equal(store.getSnapshot().status, "signedOut");
  store.stop();
});

test("dependency outages are retryable and do not discard the SDK session", async () => {
  let offline = true;
  const f = fixture();
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async () => {
      if (offline) throw Object.assign(new Error(), { status: 503 });
      return identity;
    },
  });
  await store.start();
  assert.equal(store.getSnapshot().status, "error");
  assert.equal(store.getSnapshot().identity, null);
  assert.equal(f.calls.length, 0);
  offline = false;
  await store.retry();
  assert.equal(store.getSnapshot().status, "authenticated");
  store.stop();
});

test("code flow uses only Supabase OTP APIs and presents validation/retry errors", async () => {
  const f = fixture();
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async () => identity,
  });
  assert.ok((await store.requestCode("student@example.com")).error);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(await store.requestCode("Student@PITT.EDU"), {
    email: "student@pitt.edu",
  });
  assert.deepEqual(f.calls[0], {
    email: "student@pitt.edu",
    options: { shouldCreateUser: true },
  });
  assert.ok((await store.verifyCode("student@pitt.edu", "bad")).error);
  await store.verifyCode("student@pitt.edu", "123456");
  assert.deepEqual(f.calls[1], {
    email: "student@pitt.edu",
    token: "123456",
    type: "email",
  });
  f.auth.verifyOtp = async () => ({
    error: { code: "otp_expired", status: 403 },
  });
  assert.match(
    (await store.verifyCode("student@pitt.edu", "123456")).error,
    /incorrect or expired/,
  );
  f.auth.signInWithOtp = async () => ({ error: { status: 429 } });
  assert.equal((await store.requestCode("student@pitt.edu")).rateLimited, true);
  store.stop();
});

test("token refresh and same-user tab recovery preserve drafts, but a denied identity clears them", async () => {
  const f = fixture();
  let rejected = false;
  const states = [];
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async () => {
      if (rejected) throw Object.assign(new Error(), { status: 403 });
      return identity;
    },
  });
  await store.start();
  store.subscribe(() => states.push(store.getSnapshot().status));
  for (const event of ["TOKEN_REFRESHED", "SIGNED_IN"]) {
    f.emit(event, { access_token: "fresh", user: { id: identity.id } });
    await tick();
  }
  assert.ok(states.every((state) => state === "authenticated"));
  assert.equal(store.getSnapshot().identity.id, identity.id);
  rejected = true;
  f.emit("TOKEN_REFRESHED", {
    access_token: "fresh",
    user: { id: identity.id },
  });
  await tick();
  assert.equal(store.getSnapshot().identity, null);
  assert.match(store.getSnapshot().error, /suspended/);
  store.stop();
});

test("signing in as a different account immediately hides the previous account", async () => {
  const f = fixture();
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async () => identity,
  });
  await store.start();
  f.emit("SIGNED_IN", { access_token: "other", user: { id: "other-user" } });
  assert.equal(store.getSnapshot().identity, null);
  assert.equal(store.getSnapshot().status, "loading");
  store.stop();
});

test("explicit revalidation replaces revoked roles without unmounting account drafts", async () => {
  const f = fixture();
  let roles = ["member", "staff"];
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async () => ({ ...identity, roles }),
  });
  await store.start();
  const states = [];
  store.subscribe(() => states.push(store.getSnapshot()));
  roles = ["member"];
  await store.revalidate();
  assert.deepEqual(store.getSnapshot().identity.roles, ["member"]);
  assert.ok(states.every((state) => state.status === "authenticated"));
  store.stop();
});

test("revalidation clears stale staff on failure and ignores late replies after logout", async () => {
  const f = fixture();
  let failure = false;
  let release;
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async () => {
      if (failure) throw Object.assign(new Error(), { status: 503 });
      if (release === null)
        return new Promise((resolve) => {
          release = resolve;
        });
      return { ...identity, roles: ["staff"] };
    },
  });
  await store.start();
  failure = true;
  await store.revalidate();
  assert.equal(store.getSnapshot().identity, null);
  assert.equal(store.getSnapshot().status, "error");
  failure = false;
  await store.retry();
  release = null;
  const pending = store.revalidate();
  await tick();
  await store.signOut();
  release({ ...identity, roles: ["staff"] });
  await pending;
  assert.equal(store.getSnapshot().status, "signedOut");
  assert.equal(store.getSnapshot().identity, null);
  store.stop();
});

test("a session check with no response times out, aborts the request, and allows retry", async () => {
  const f = fixture();
  let hang = true;
  let aborted = false;
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    verifyTimeoutMs: 10,
    fetchIdentity: (token, signal) =>
      hang
        ? new Promise((resolve, reject) => {
            signal.addEventListener("abort", () => {
              aborted = true;
              reject(new DOMException("Aborted", "AbortError"));
            });
          })
        : Promise.resolve(identity),
  });
  await store.start();
  assert.equal(aborted, true);
  assert.equal(store.getSnapshot().status, "error");
  assert.equal(store.getSnapshot().identity, null);
  assert.match(store.getSnapshot().error, /did not respond in time/);
  hang = false;
  await store.retry();
  assert.equal(store.getSnapshot().status, "authenticated");
  store.stop();
});

test("a response before the time limit is not replaced by a later timeout", async () => {
  const f = fixture();
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    verifyTimeoutMs: 10,
    fetchIdentity: async () => identity,
  });
  await store.start();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(store.getSnapshot().status, "authenticated");
  store.stop();
});

test("a timeout from a replaced session check does not publish an error", async () => {
  const f = fixture();
  let checks = 0;
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    verifyTimeoutMs: 20,
    fetchIdentity: (token, signal) =>
      ++checks === 1
        ? new Promise((resolve, reject) => {
            signal.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            );
          })
        : Promise.resolve(identity),
  });
  const startup = store.start();
  await tick();
  f.emit("SIGNED_IN", session);
  await startup;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(store.getSnapshot().status, "authenticated");
  store.stop();
});

test("an SDK event for the session being checked does not repeat the check", async () => {
  const f = fixture();
  const tokens = [];
  let release;
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: (token) => {
      tokens.push(token);
      return tokens.length === 2
        ? new Promise((resolve) => {
            release = resolve;
          })
        : Promise.resolve(identity);
    },
  });
  await store.start();
  const current = { ...session, user: { id: identity.id } };

  const returning = store.revalidate();
  f.emit("SIGNED_IN", current);
  await tick();
  assert.equal(tokens.length, 2);
  release(identity);
  await returning;
  assert.equal(store.getSnapshot().status, "authenticated");

  // Once it settles, or for a new token, an event is checked again.
  f.emit("SIGNED_IN", current);
  await tick();
  f.emit("TOKEN_REFRESHED", { ...current, access_token: "fresh" });
  await tick();
  assert.deepEqual(tokens.slice(2), [session.access_token, "fresh"]);
  store.stop();
});

test("an explicit revalidation replaces a check already in flight", async () => {
  const f = fixture();
  let calls = 0;
  const store = createAuthStore({
    getClient: async () => ({ auth: f.auth }),
    fetchIdentity: async () => ({ ...identity, complete: ++calls > 2 }),
  });
  await store.start();
  await Promise.all([store.revalidate(), store.revalidate()]);
  assert.equal(calls, 3);
  assert.equal(store.getSnapshot().identity.complete, true);
  store.stop();
});

function deferredFixture() {
  const f = fixture({
    async getSession() {
      return { data: { session: stored ? session : null } };
    },
  });
  let stored = false;
  let loads = 0;
  let onSession;
  let watching = false;
  const store = createAuthStore({
    getClient: async () => {
      loads++;
      return { auth: f.auth };
    },
    fetchIdentity: async () => identity,
    hasStoredSession: () => stored,
    watchStoredSession(callback) {
      onSession = callback;
      watching = true;
      return () => {
        watching = false;
      };
    },
  });
  return {
    ...f,
    store,
    loads: () => loads,
    watching: () => watching,
    signInElsewhere() {
      stored = true;
      onSession();
    },
  };
}

test("signed-out visitors do not load the SDK until they sign in", async () => {
  const f = deferredFixture();
  await f.store.start();
  assert.equal(f.store.getSnapshot().status, "signedOut");
  assert.equal(f.loads(), 0);

  const seen = [];
  f.store.subscribe(() => seen.push(f.store.getSnapshot().status));
  await f.store.connect();
  f.emit("INITIAL_SESSION", null);
  await tick();
  assert.ok(!seen.includes("loading"), "the sign-in form stays mounted");
  assert.equal(f.watching(), false);

  assert.deepEqual(await f.store.verifyCode("student@pitt.edu", "123456"), {});
  f.emit("SIGNED_IN", session);
  await tick();
  assert.deepEqual(f.store.getSnapshot().identity, identity);
  f.store.stop();
});

test("sign-in subscribes first when the SDK was never loaded", async () => {
  const f = deferredFixture();
  await f.store.start();
  await f.store.verifyCode("student@pitt.edu", "123456");
  f.emit("SIGNED_IN", session);
  await tick();
  assert.equal(f.store.getSnapshot().status, "authenticated");
  f.store.stop();
});

test("a deferred tab follows a sign-in from another tab", async () => {
  const f = deferredFixture();
  await f.store.start();
  f.signInElsewhere();
  await tick();
  assert.equal(f.store.getSnapshot().status, "authenticated");
  f.store.stop();
});

test("stopping a deferred store removes its watcher and allows a restart", async () => {
  const f = deferredFixture();
  await f.store.start();
  f.store.stop();
  assert.equal(f.watching(), false);
  await f.store.start();
  assert.equal(f.watching(), true);
  f.store.stop();
});
