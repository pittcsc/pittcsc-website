import React, { useCallback, useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowLeft,
  faArrowUpRightFromSquare,
  faLink,
  faPaperPlane,
  faTrashCan,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import MemberAvatar from "../member/MemberAvatar";
import {
  CHAT_POLL_INTERVAL_MS,
  MAX_CHAT_MESSAGE_LENGTH,
  buildCommentExcerpt,
  canDeleteChatMessage,
  formatChatTimestamp,
} from "../../lib/resume-review/chat.mjs";

function authorInitials(name) {
  const clean = String(name || "Member")
    .replace(/\([^)]*\)/g, "")
    .trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "M";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function createClientMessageId() {
  if (typeof window !== "undefined" && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return undefined;
}

export default function ReviewChatPanel({
  candidateUserId,
  candidateName,
  identity,
  request,
  comments = [],
  reviewId = "",
  linkedComment = null,
  onSelectLinkedComment,
  onClearLinkedComment,
  onJumpToComment,
  onCollapse,
  onMessagesCountChange,
  isSmallScreen = false,
}) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);

  const pendingClientIdRef = useRef("");
  const pendingBodyRef = useRef("");
  const listRef = useRef(null);
  const textareaRef = useRef(null);
  const prevCountRef = useRef(0);
  const lastMarkedRef = useRef("");

  const markRead = useCallback(async () => {
    if (!candidateUserId || !identity?.id) return;
    try {
      await request(`/members/${candidateUserId}/resume-review/chat/read`, {
        userID: identity.id,
        method: "POST",
      });
    } catch {
      // Non-blocking: read tracking retries on next load.
    }
  }, [candidateUserId, identity?.id, request]);

  const fetchMessages = useCallback(
    async ({ silent = false, signal } = {}) => {
      if (!candidateUserId || !identity?.id) return;
      if (!silent) {
        setLoading(true);
        setLoadError("");
      }
      try {
        const data = await request(
          `/members/${candidateUserId}/resume-review/chat`,
          {
            userID: identity.id,
            signal,
          },
        );
        if (signal?.aborted) return;
        const next = Array.isArray(data?.messages) ? data.messages : [];
        setMessages(next);
        onMessagesCountChange?.(next.length);
        setLoadError("");
        const newestId = next.length ? next[next.length - 1].id : "";
        if (newestId && newestId !== lastMarkedRef.current) {
          lastMarkedRef.current = newestId;
          void markRead();
        }
      } catch (err) {
        if (signal?.aborted) return;
        // A background refresh ignores a network error, but lost access must
        // not leave the earlier messages on screen.
        const denied = err?.status === 403 || err?.status === 404;
        if (denied) {
          setMessages([]);
          onMessagesCountChange?.(0);
        }
        if (!silent || denied) {
          setLoadError(err?.message || "Could not load chat messages.");
        }
      } finally {
        if (!signal?.aborted && !silent) setLoading(false);
      }
    },
    [candidateUserId, identity?.id, request, onMessagesCountChange, markRead],
  );

  // Initial load + short polling while open and tab is visible.
  useEffect(() => {
    if (!candidateUserId || !identity?.id) return undefined;
    const controller = new AbortController();
    void fetchMessages({ silent: false, signal: controller.signal });

    const interval = setInterval(() => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }
      void fetchMessages({ silent: true, signal: controller.signal });
    }, CHAT_POLL_INTERVAL_MS);

    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [candidateUserId, identity?.id, fetchMessages]);

  // Auto-scroll to newest message when messages grow.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (messages.length > prevCountRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    prevCountRef.current = messages.length;
  }, [messages.length]);

  // Focus composer when user attaches a comment to ask about.
  useEffect(() => {
    if (linkedComment && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [linkedComment]);

  const handleSend = async (e) => {
    e?.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending || !candidateUserId || !identity?.id) return;
    if (trimmed.length > MAX_CHAT_MESSAGE_LENGTH) {
      setSendError(
        `Messages must be ${MAX_CHAT_MESSAGE_LENGTH.toLocaleString()} characters or fewer.`,
      );
      return;
    }
    // A retry reuses the id only for the same text. The server returns the
    // first stored message for a repeated id, so edited text needs a new one.
    if (!pendingClientIdRef.current || pendingBodyRef.current !== trimmed) {
      pendingClientIdRef.current = createClientMessageId() || "";
      pendingBodyRef.current = trimmed;
    }
    setSending(true);
    setSendError("");
    try {
      const payload = {
        body: trimmed,
        ...(pendingClientIdRef.current
          ? { clientMessageId: pendingClientIdRef.current }
          : {}),
        ...(linkedComment?.id
          ? {
              commentId: linkedComment.id,
              commentReviewId: linkedComment.reviewId || reviewId || undefined,
              commentExcerpt: linkedComment.excerpt || "",
            }
          : {}),
      };
      const created = await request(
        `/members/${candidateUserId}/resume-review/chat`,
        {
          userID: identity.id,
          method: "POST",
          contentType: "application/json",
          body: JSON.stringify(payload),
        },
      );
      pendingClientIdRef.current = "";
      pendingBodyRef.current = "";
      setDraft("");
      onClearLinkedComment?.();
      setPickerOpen(false);
      setMessages((prev) => {
        if (prev.some((m) => m.id === created.id)) return prev;
        const next = [...prev, created];
        onMessagesCountChange?.(next.length);
        return next;
      });
      lastMarkedRef.current = created?.id || lastMarkedRef.current;
    } catch (err) {
      setSendError(err?.message || "Could not send message. Try again.");
    } finally {
      setSending(false);
    }
  };

  const handleDelete = async (messageId) => {
    if (!messageId || deletingId || !candidateUserId || !identity?.id) return;
    setDeletingId(messageId);
    setSendError("");
    try {
      await request(
        `/members/${candidateUserId}/resume-review/chat/${messageId}`,
        {
          userID: identity.id,
          method: "DELETE",
        },
      );
      setMessages((prev) => {
        const next = prev.filter((m) => m.id !== messageId);
        onMessagesCountChange?.(next.length);
        return next;
      });
    } catch (err) {
      setSendError(err?.message || "Could not delete message.");
    } finally {
      setDeletingId("");
    }
  };

  const remaining = MAX_CHAT_MESSAGE_LENGTH - draft.length;
  const showCharCounter = draft.length >= MAX_CHAT_MESSAGE_LENGTH - 200;

  return (
    <aside
      className={`csc-rr-chat-panel ${isSmallScreen ? "is-mobile-view" : ""}`}
      aria-label="Resume review chat"
    >
      <div className="csc-rr-chat-head">
        <div className="csc-rr-chat-head-title">
          {isSmallScreen && onCollapse && (
            <button
              type="button"
              className="csc-rr-btn is-icon"
              style={{ width: 26, height: 26 }}
              onClick={onCollapse}
              aria-label="Back to resume"
              title="Back to resume"
            >
              <FontAwesomeIcon icon={faArrowLeft} />
            </button>
          )}
          <h2>Questions &amp; Chat</h2>
          {messages.length > 0 && (
            <span className="csc-rr-tab-count">{messages.length}</span>
          )}
        </div>
        {!isSmallScreen && onCollapse && (
          <button
            type="button"
            className="csc-rr-btn is-icon"
            style={{ width: 26, height: 26 }}
            onClick={onCollapse}
            title="Collapse chat"
            aria-label="Collapse chat"
          >
            <FontAwesomeIcon icon={faXmark} />
          </button>
        )}
      </div>

      <div className="csc-rr-chat-list" ref={listRef}>
        {loading ? (
          <div className="csc-rr-empty" role="status">
            Loading chat…
          </div>
        ) : loadError ? (
          <div className="csc-rr-empty" role="alert">
            {loadError}
          </div>
        ) : messages.length === 0 ? (
          <div className="csc-rr-empty">
            Ask a general question about{" "}
            {candidateName ? `${candidateName}’s` : "this"} resume or follow up
            on a review comment.
          </div>
        ) : (
          messages.map((msg) => {
            const isOwn = Boolean(identity?.id && msg.authorId === identity.id);
            const canDelete = canDeleteChatMessage(msg, identity);
            const authorName = msg.authorName || "Member";
            const linked =
              msg.commentId &&
              comments.find((comment) => comment.id === msg.commentId);
            const chipLabel =
              msg.commentExcerpt ||
              (linked ? buildCommentExcerpt(linked) : "Linked review comment");

            return (
              <article
                key={msg.id}
                className={`csc-rr-chat-msg ${isOwn ? "is-own" : ""}`}
              >
                <div className="csc-rr-chat-msg-head">
                  <div className="csc-rr-comment-author">
                    {identity?.id && msg.authorHasAvatar ? (
                      <MemberAvatar
                        member={{
                          id: msg.authorId,
                          name: authorName,
                          hasAvatar: true,
                        }}
                        request={request}
                        userID={identity.id}
                        own={isOwn}
                      />
                    ) : (
                      <span className="csc-rr-avatar" aria-hidden="true">
                        {authorInitials(authorName)}
                      </span>
                    )}
                    <div className="csc-rr-author-meta">
                      <strong>{authorName}</strong>
                      <span>{formatChatTimestamp(msg.createdAt)}</span>
                    </div>
                  </div>
                  {canDelete && (
                    <button
                      type="button"
                      className="csc-rr-btn is-icon is-danger csc-rr-chat-delete"
                      style={{ width: 24, height: 24 }}
                      disabled={deletingId === msg.id}
                      onClick={() => void handleDelete(msg.id)}
                      title="Delete message"
                      aria-label="Delete message"
                    >
                      <FontAwesomeIcon icon={faTrashCan} />
                    </button>
                  )}
                </div>

                {msg.commentId && (
                  <button
                    type="button"
                    className="csc-rr-chat-comment-chip"
                    onClick={() =>
                      onJumpToComment?.(msg.commentId, msg.commentReviewId)
                    }
                    title="Jump to linked review comment"
                  >
                    <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
                    <span>{chipLabel}</span>
                  </button>
                )}

                <p className="csc-rr-chat-msg-body">{msg.body}</p>
              </article>
            );
          })
        )}
      </div>

      <form
        className="csc-rr-chat-composer"
        onSubmit={(e) => void handleSend(e)}
        aria-label="Send a chat message"
      >
        {linkedComment && (
          <div className="csc-rr-chat-draft-link">
            <span className="csc-rr-chat-draft-link-text">
              <FontAwesomeIcon icon={faLink} />
              <span>Re: {linkedComment.excerpt}</span>
            </span>
            <button
              type="button"
              className="csc-rr-btn is-icon"
              style={{ width: 22, height: 22 }}
              onClick={() => onClearLinkedComment?.()}
              aria-label="Remove linked comment"
              title="Remove linked comment"
            >
              <FontAwesomeIcon icon={faXmark} />
            </button>
          </div>
        )}

        {pickerOpen && comments.length > 0 && (
          <div
            className="csc-rr-chat-picker"
            role="listbox"
            aria-label="Link a review comment"
          >
            {comments.map((comment, idx) => {
              const excerpt = buildCommentExcerpt(comment);
              return (
                <button
                  key={comment.id}
                  type="button"
                  role="option"
                  aria-selected={linkedComment?.id === comment.id}
                  className="csc-rr-chat-picker-item"
                  onClick={() => {
                    onSelectLinkedComment?.({
                      id: comment.id,
                      reviewId,
                      excerpt,
                    });
                    setPickerOpen(false);
                  }}
                >
                  <span className="csc-rr-chat-picker-meta">
                    Comment {idx + 1} · p.{comment.pageNumber || 1}
                  </span>
                  <span className="csc-rr-chat-picker-excerpt">{excerpt}</span>
                </button>
              );
            })}
          </div>
        )}

        {sendError && (
          <div className="csc-rr-chat-error" role="alert">
            {sendError}
          </div>
        )}

        <textarea
          ref={textareaRef}
          className="csc-rr-textarea csc-rr-chat-input"
          placeholder="Ask a question… (Enter to send)"
          value={draft}
          maxLength={MAX_CHAT_MESSAGE_LENGTH + 50}
          onChange={(e) => {
            setDraft(e.target.value);
            if (!e.target.value.trim()) {
              pendingClientIdRef.current = "";
              pendingBodyRef.current = "";
            }
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void handleSend();
            }
          }}
          rows={2}
        />

        <div className="csc-rr-chat-composer-bar">
          <div className="flex items-center gap-1.5">
            {comments.length > 0 && (
              <button
                type="button"
                className={`csc-rr-btn is-icon ${pickerOpen || linkedComment ? "is-active" : ""}`}
                style={{ width: 26, height: 26 }}
                onClick={() => setPickerOpen((open) => !open)}
                title="Link a review comment"
                aria-label="Link a review comment"
              >
                <FontAwesomeIcon icon={faLink} />
              </button>
            )}
            {showCharCounter && (
              <span
                className={`csc-rr-chat-counter ${remaining < 0 ? "is-over" : ""}`}
              >
                {remaining}
              </span>
            )}
          </div>
          <button
            type="submit"
            className="csc-rr-btn is-primary"
            style={{ height: 28, fontSize: "0.78rem" }}
            disabled={sending || !draft.trim() || remaining < 0}
          >
            <FontAwesomeIcon icon={faPaperPlane} />
            {sending ? "Sending…" : "Send"}
          </button>
        </div>
      </form>
    </aside>
  );
}
