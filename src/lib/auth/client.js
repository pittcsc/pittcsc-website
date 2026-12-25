import { earlyRequests } from "../early-requests.mjs";

let clientPromise;

// The SDK's own default key, set explicitly so the storage check cannot drift.
const storageKey = (url) =>
  `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;

// Signed-out visitors can skip downloading the SDK. Any doubt means true, so
// the SDK stays the only judge of a session.
export function hasStoredSession() {
  try {
    return (
      window.localStorage.getItem(
        storageKey(process.env.GATSBY_SUPABASE_URL),
      ) !== null
    );
  } catch {
    return true;
  }
}

// Only for requests that Go authorizes. The SDK decides who is signed in.
export function readStoredSession() {
  try {
    return JSON.parse(
      window.localStorage.getItem(storageKey(process.env.GATSBY_SUPABASE_URL)),
    );
  } catch {
    return null;
  }
}

// Without the SDK, this tab misses its cross-tab sign-in broadcast and its
// recheck on return to the tab.
export function watchStoredSession(onSession) {
  const check = () => {
    if (hasStoredSession()) onSession();
  };
  window.addEventListener("storage", check);
  document.addEventListener("visibilitychange", check);
  return () => {
    window.removeEventListener("storage", check);
    document.removeEventListener("visibilitychange", check);
  };
}

export function getAuthClient() {
  if (typeof window === "undefined") throw new Error("Auth is browser-only");
  if (!clientPromise) {
    const url = process.env.GATSBY_SUPABASE_URL;
    const key = process.env.GATSBY_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) throw new Error("Missing public auth configuration");
    clientPromise = import("@supabase/supabase-js")
      .then(({ createClient }) =>
        createClient(url, key, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: false,
            storageKey: storageKey(url),
          },
        }),
      )
      .catch((error) => {
        clientPromise = null;
        throw error;
      });
  }
  return clientPromise;
}

export async function fetchIdentity(token, signal) {
  const api = process.env.GATSBY_API_URL;
  if (!api) throw new Error("Missing public API configuration");
  const response =
    (await earlyRequests.take("/auth/session", token, signal)) ||
    (await fetch(`${api.replace(/\/$/, "")}/auth/session`, {
      headers: { Authorization: `Bearer ${token}` },
      // See createAccountClient: a cache option would force a new preflight.
      credentials: "omit",
      signal,
    }));
  if (!response.ok) {
    const error = new Error("Session verification failed");
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export async function requestDevTokenHash(email) {
  const api = process.env.GATSBY_API_URL;
  if (!api) throw new Error("Missing public API configuration");
  const response = await fetch(`${api.replace(/\/$/, "")}/dev/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
    cache: "no-store",
    credentials: "omit",
  });
  if (response.status === 404) {
    const error = new Error(
      "Local dev login is only available when started with `mise run dev` or `mise run demo`.",
    );
    error.status = 404;
    throw error;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const error = new Error(
      body?.error || "Could not start local dev sign-in.",
    );
    error.status = response.status;
    throw error;
  }
  return response.json();
}
