import {
  normalizePittEmail,
  authErrorMessage,
  VERIFY_TIMEOUT_MS,
} from "./policy.mjs";

// Framework-independent session lifecycle, with dependency injection for tests.
// Tokens stay inside the SDK and this closure; consumers get only verified data.
export function createAuthStore({
  getClient,
  fetchIdentity,
  verifyTimeoutMs = VERIFY_TIMEOUT_MS,
  requestDevToken,
  hasStoredSession = () => true,
  watchStoredSession = () => () => {},
}) {
  const initial = Object.freeze({
    status: "loading",
    identity: null,
    error: null,
  });
  let state = initial;
  let client, subscription, session, pending, pendingTimer, startPromise;
  let unwatch;
  let generation = 0;
  let stopped = false;
  let loggingOut = false;
  let logoutRequested = false;
  let refreshing = false;
  let checking = null;
  let lifecycle = 0;
  const listeners = new Set();

  const publish = (status, identity = null, error = null) => {
    state = { status, identity, error };
    for (const listener of listeners) listener();
  };
  const invalidate = () => {
    generation++;
    checking = null;
    clearTimeout(pendingTimer);
    pending?.abort();
  };

  async function acceptSession(
    next,
    allowRefresh = true,
    preserveIdentity = false,
  ) {
    if (stopped || logoutRequested) return;
    invalidate();
    const attempt = generation;
    session = next;
    if (!session) {
      publish("signedOut");
      return;
    }
    const controller = new AbortController();
    pending = controller;
    if (!preserveIdentity) publish("loading");
    // A sleeping API host can hold the request open with no response. Without
    // a limit the page would show the loading state with no way to retry.
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, verifyTimeoutMs);
    pendingTimer = timer;
    checking = session.access_token;
    try {
      const identity = await fetchIdentity(
        session.access_token,
        controller.signal,
      );
      if (attempt === generation && !stopped)
        publish("authenticated", identity);
    } catch (error) {
      if (attempt !== generation || stopped) return;
      if (timedOut) {
        publish(
          "error",
          null,
          "The server did not respond in time. It may be starting up. Retry in a moment.",
        );
      } else if (error.status === 401) {
        // A token may have expired during a request. Refresh once, never loop.
        if (allowRefresh) {
          let refreshed;
          refreshing = true;
          try {
            refreshed = await client.auth.refreshSession();
          } catch {
            refreshed = { error: { status: 0 } };
          } finally {
            refreshing = false;
          }
          if (attempt !== generation || stopped || loggingOut) return;
          if (
            refreshed.error &&
            (!refreshed.error.status || refreshed.error.status >= 500)
          ) {
            publish(
              "error",
              null,
              "We couldn't refresh your session. Check your connection and retry.",
            );
            return;
          }
          if (!refreshed.error && refreshed.data.session) {
            await acceptSession(refreshed.data.session, false);
            return;
          }
        }
        session = null;
        publish("signedOut", null, "Your session ended. Please sign in again.");
        // Best effort cleanup; an invalid session is already denied by Go.
        try {
          await client.auth.signOut({ scope: "local" });
        } catch {
          /* Already denied by Go. */
        }
      } else if (error.status === 403) {
        publish(
          "error",
          null,
          "Your account is suspended. Contact PittCSC staff.",
        );
      } else {
        publish(
          "error",
          null,
          "We couldn't verify your session. Check your connection and retry.",
        );
      }
    } finally {
      if (attempt === generation) checking = null;
      clearTimeout(timer);
    }
  }

  async function start() {
    if (startPromise || unwatch) return startPromise;
    stopped = false;
    lifecycle++;
    if (hasStoredSession()) return connect();
    unwatch = watchStoredSession(() => void connect());
    publish("signedOut");
  }

  // Load the SDK and follow its session. Signed-out visitors reach this only
  // when they start to sign in or another tab signs in.
  async function connect() {
    if (startPromise) return startPromise;
    const life = lifecycle;
    unwatch?.();
    unwatch = undefined;
    startPromise = (async () => {
      try {
        client = await getClient();
        if (stopped || life !== lifecycle) return;
        const result = client.auth.onAuthStateChange((event, next) => {
          if (
            stopped ||
            life !== lifecycle ||
            (event === "TOKEN_REFRESHED" && refreshing)
          )
            return;
          // The subscription announces "no session" once. Announcing it again
          // would replace the sign-in form with a loading message.
          if (
            event === "INITIAL_SESSION" &&
            !next &&
            state.status === "signedOut"
          )
            return;
          // Clear private state synchronously. Defer SDK work until its callback
          // has returned, avoiding Supabase's internal auth-lock deadlock.
          if (event === "SIGNED_OUT") {
            invalidate();
            session = null;
            publish("signedOut");
          } else if (!logoutRequested) {
            // Refresh and tab-focus recovery can both announce an existing
            // session. Keep drafts mounted for the same verified user while
            // rechecking identity; verification failures still clear the view.
            const preserveIdentity =
              (event === "TOKEN_REFRESHED" || event === "SIGNED_IN") &&
              state.status === "authenticated" &&
              next?.user?.id === state.identity?.id;
            // The SDK announces the same session again when a tab returns.
            if (preserveIdentity && next.access_token === checking) return;
            invalidate();
            if (!preserveIdentity) publish("loading");
            const scheduled = generation;
            setTimeout(() => {
              if (scheduled === generation && !stopped)
                void acceptSession(next, true, preserveIdentity);
            }, 0);
          }
        });
        subscription = result.data.subscription;
        const before = generation;
        const restored = await client.auth.getSession();
        if (before !== generation || stopped || life !== lifecycle) return;
        if (restored.error) throw restored.error;
        await acceptSession(restored.data.session);
      } catch {
        if (!stopped && life === lifecycle)
          publish(
            "error",
            null,
            "Sign-in is unavailable. Check your connection and configuration, then retry.",
          );
      }
    })();
    return startPromise;
  }

  async function retry() {
    if (logoutRequested) return;
    if (!client) {
      startPromise = null;
      return start();
    }
    const attempt = generation;
    try {
      const result = await client.auth.getSession();
      if (attempt !== generation || stopped) return;
      if (result.error) throw result.error;
      await acceptSession(result.data.session);
    } catch {
      if (attempt !== generation || stopped) return;
      publish("error", null, "We couldn't restore your session. Please retry.");
    }
  }

  async function signOut() {
    if (loggingOut) return false;
    loggingOut = true;
    logoutRequested = true;
    invalidate();
    publish("signingOut");
    try {
      client = client || (await getClient());
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      session = null;
      logoutRequested = false;
      publish("signedOut");
      return true;
    } catch {
      // Do not claim remote revocation succeeded while offline. Keep private
      // data hidden and let the user retry the same browser-session logout.
      publish(
        "logoutError",
        null,
        "Sign-out couldn't finish. Check your connection and retry sign-out.",
      );
      return false;
    } finally {
      loggingOut = false;
    }
  }

  // Sign-in is announced through the subscription, so it must exist first.
  const connectBeforeSignIn = () =>
    state.status === "signedOut" && !client ? connect() : undefined;

  async function requestCode(value) {
    const email = normalizePittEmail(value);
    if (!email) return { error: "Use your @pitt.edu email address." };
    try {
      await connectBeforeSignIn();
      const sdk = await getClient();
      const { error } = await sdk.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true },
      });
      if (error)
        return {
          error: authErrorMessage(error, "send"),
          rateLimited: error.status === 429,
        };
      return { email };
    } catch {
      return { error: authErrorMessage(null, "send") };
    }
  }

  async function verifyCode(value, code) {
    const email = normalizePittEmail(value);
    if (!email || !/^\d{6}$/.test(code))
      return { error: "Enter the six-digit code from your email." };
    try {
      await connectBeforeSignIn();
      const sdk = await getClient();
      const { error } = await sdk.auth.verifyOtp({
        email,
        token: code,
        type: "email",
      });
      return error
        ? {
            error: authErrorMessage(error, "verify"),
            rateLimited: error.status === 429,
          }
        : {};
    } catch {
      return { error: authErrorMessage(null, "verify") };
    }
  }

  async function devSignIn(value) {
    const email = normalizePittEmail(value);
    if (!email) return { error: "Use a @pitt.edu email address." };
    if (typeof requestDevToken !== "function") {
      return { error: "Local dev sign-in is not configured." };
    }
    try {
      const { tokenHash, verificationType } = await requestDevToken(email);
      if (!tokenHash) return { error: "Local dev sign-in returned no token." };
      await connectBeforeSignIn();
      const sdk = await getClient();
      const { error } = await sdk.auth.verifyOtp({
        token_hash: tokenHash,
        type: verificationType || "magiclink",
      });
      return error ? { error: authErrorMessage(error, "verify") } : {};
    } catch (error) {
      return {
        error: error?.message || "Could not sign in with local dev login.",
      };
    }
  }

  return {
    getSnapshot: () => state,
    getServerSnapshot: () => initial,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    connect,
    retry,
    // Recheck current roles/status without destroying unsaved account drafts.
    // Failures still clear all private state; generation guards reject stale work.
    revalidate: () => session && acceptSession(session, true, true),
    signOut,
    requestCode,
    verifyCode,
    devSignIn,
    stop() {
      stopped = true;
      lifecycle++;
      invalidate();
      subscription?.unsubscribe();
      unwatch?.();
      unwatch = undefined;
      startPromise = null;
    },
  };
}
