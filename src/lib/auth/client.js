let clientPromise;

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
  const response = await fetch(`${api.replace(/\/$/, "")}/auth/session`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    credentials: "omit",
    signal,
  });
  if (!response.ok) {
    const error = new Error("Session verification failed");
    error.status = response.status;
    throw error;
  }
  return response.json();
}

// The API host sleeps when idle. A request sent while the visitor types an
// email and waits for a code lets the host start before sign-in needs it.
export function warmApi() {
  const api = process.env.GATSBY_API_URL;
  if (!api) return;
  fetch(`${api.replace(/\/$/, "")}/health`, {
    cache: "no-store",
    credentials: "omit",
  }).catch(() => {});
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
