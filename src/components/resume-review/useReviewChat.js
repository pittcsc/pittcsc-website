import { useCallback, useEffect, useRef, useState } from "react";
import { CHAT_POLL_INTERVAL_MS } from "../../lib/resume-review/chat.mjs";

// Loads one resume owner's conversation and keeps it current. Feedback
// threads and the Discussion tab both read from this one list.
export default function useReviewChat({
  candidateUserId,
  identity,
  request,
  enabled,
  live = true,
}) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  // One pending send per composer, keyed by its comment or "general".
  const pending = useRef(new Map());
  const userID = identity?.id;
  const active = Boolean(enabled && candidateUserId && userID);
  const path = `/members/${candidateUserId}/resume-review/chat`;

  // The newest load wins, so an old answer cannot replace a newer list.
  const loadSeq = useRef(0);
  // Loads that have no answer yet. A refresh waits for them, so a slow API
  // does not get a new request each 5 seconds on top of the open ones.
  const inFlight = useRef(0);
  const load = useCallback(
    async (silent, signal) => {
      const seq = ++loadSeq.current;
      inFlight.current += 1;
      const stale = () => signal.aborted || seq !== loadSeq.current;
      if (!silent) setLoading(true);
      try {
        const data = await request(path, { userID, signal });
        if (stale()) return;
        setMessages(Array.isArray(data?.messages) ? data.messages : []);
        setLoadError("");
      } catch (err) {
        if (stale()) return;
        // A background refresh ignores a network error, but lost access must
        // not leave the earlier messages on screen.
        const denied = err?.status === 403 || err?.status === 404;
        if (denied) setMessages([]);
        if (!silent || denied) {
          setLoadError(err?.message || "Could not load the discussion.");
        }
      } finally {
        inFlight.current -= 1;
        if (!signal.aborted && !silent) setLoading(false);
      }
    },
    [path, userID, request],
  );

  // One load when the review opens, so the tab counts are correct even if
  // the member never looks at the messages.
  const paused = useRef(false);
  useEffect(() => {
    setMessages([]);
    setLoadError("");
    // This load is current, so the refresh effect below must not repeat it.
    paused.current = false;
    if (!active) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    void load(false, controller.signal);
    return () => controller.abort();
  }, [active, load]);

  // Refresh only while the messages are on screen.
  useEffect(() => {
    if (!active || !live) return undefined;
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState === "visible" && inFlight.current === 0) {
        void load(true, controller.signal);
      }
    };
    // After a pause the list can be old, so refresh at once.
    if (paused.current) refresh();
    const interval = setInterval(refresh, CHAT_POLL_INTERVAL_MS);
    return () => {
      controller.abort();
      clearInterval(interval);
      paused.current = true;
    };
  }, [active, live, load]);

  // `comment` is { id, reviewId, excerpt } for a reply, or omitted.
  const send = useCallback(
    async ({ body, comment }) => {
      const key = comment?.id || "general";
      // A retry reuses the id only for the same text. The server returns the
      // first stored message for a repeated id, so edited text needs a new one.
      let attempt = pending.current.get(key);
      if (!attempt || attempt.body !== body) {
        attempt = { body, id: window.crypto?.randomUUID?.() };
        pending.current.set(key, attempt);
      }
      const created = await request(path, {
        userID,
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({
          body,
          ...(attempt.id ? { clientMessageId: attempt.id } : {}),
          ...(comment?.id
            ? {
                commentId: comment.id,
                commentReviewId: comment.reviewId || undefined,
                commentExcerpt: comment.excerpt || "",
              }
            : {}),
        }),
      });
      pending.current.delete(key);
      setMessages((current) =>
        current.some((message) => message.id === created.id)
          ? current
          : [...current, created],
      );
      return created;
    },
    [path, userID, request],
  );

  const remove = useCallback(
    async (messageId) => {
      await request(`${path}/${messageId}`, {
        userID,
        method: "DELETE",
        // The API answers a delete with no body.
        responseType: "empty",
      });
      setMessages((current) =>
        current.filter((message) => message.id !== messageId),
      );
    },
    [path, userID, request],
  );

  const markRead = useCallback(() => {
    if (!active) return;
    // Read tracking only cancels a reminder email; the next load retries it.
    request(`${path}/read`, {
      userID,
      method: "POST",
      responseType: "empty",
    }).catch(() => {});
  }, [active, path, userID, request]);

  return { messages, loading, loadError, send, remove, markRead };
}
