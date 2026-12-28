// Must stay at least as long as the session check may take. See policy.mjs.
const KEEP_MS = 30000;
// The SDK replaces a token that expires within 90 seconds.
const MIN_TOKEN_LIFE_S = 120;

// A page load otherwise waits in line: load the SDK, check the session, then
// ask for data. This sends the same requests at once with the stored token.
// Answers stay unread in memory, and only a caller that already holds that same
// token can take one, once. So nothing shows before the session check, and an
// answer can never reach another user. Go authorizes each request as usual.
export function createEarlyRequests({
  apiURL,
  fetchImpl = (...args) => fetch(...args),
  now = Date.now,
}) {
  let token = null;
  let expiry;
  let expiresAt = 0;
  const entries = new Map();

  function drop() {
    clearTimeout(expiry);
    for (const { controller } of entries.values()) controller.abort();
    entries.clear();
    token = null;
  }

  function start(session, paths) {
    drop();
    if (
      !apiURL ||
      typeof session?.access_token !== "string" ||
      !(session.expires_at - now() / 1000 > MIN_TOKEN_LIFE_S)
    )
      return;
    token = session.access_token;
    for (const path of paths) {
      const controller = new AbortController();
      const response = fetchImpl(`${apiURL.replace(/\/$/, "")}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: "omit",
        signal: controller.signal,
      });
      // The caller that takes it handles a failure; nobody may take it.
      response.catch(() => {});
      entries.set(path, { controller, response });
    }
    expiresAt = now() + KEEP_MS;
    expiry = setTimeout(drop, KEEP_MS);
  }

  // The response for this path, or null when the caller must send the request.
  async function take(path, accessToken, signal) {
    // A suspended tab runs the timer late.
    if (now() >= expiresAt) drop();
    const entry = accessToken === token && entries.get(path);
    if (!entry) return null;
    entries.delete(path);
    const abort = () => entry.controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
    try {
      return await entry.response;
    } catch {
      return null;
    }
  }

  return { start, take, drop };
}

export const earlyRequests = createEarlyRequests({
  apiURL: process.env.GATSBY_API_URL,
});
