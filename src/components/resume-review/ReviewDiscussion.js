import React, { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faLink,
  faPaperPlane,
  faReply,
  faTrashCan,
} from "@fortawesome/free-solid-svg-icons";
import MemberAvatar from "../member/MemberAvatar";
import {
  MAX_CHAT_MESSAGE_LENGTH,
  buildCommentExcerpt,
  canDeleteChatMessage,
  formatChatTimestamp,
} from "../../lib/resume-review/chat.mjs";

function authorInitials(name) {
  const parts = String(name || "Member")
    .replace(/\([^)]*\)/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "M";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function ChatMessage({ message, identity, request, onDelete }) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const own = Boolean(identity?.id && message.authorId === identity.id);
  const authorName = message.authorName || "Member";

  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    setError("");
    try {
      await onDelete(message.id);
    } catch (err) {
      setError(err?.message || "Could not delete the message.");
      setDeleting(false);
    }
  };

  return (
    <article className={`csc-rr-chat-msg ${own ? "is-own" : ""}`}>
      <div className="csc-rr-chat-msg-head">
        <div className="csc-rr-comment-author">
          {identity?.id && message.authorHasAvatar ? (
            <MemberAvatar
              member={{
                id: message.authorId,
                name: authorName,
                hasAvatar: true,
              }}
              request={request}
              userID={identity.id}
              own={own}
            />
          ) : (
            <span className="csc-rr-avatar" aria-hidden="true">
              {authorInitials(authorName)}
            </span>
          )}
          <div className="csc-rr-author-meta">
            <strong>{authorName}</strong>
            <span>{formatChatTimestamp(message.createdAt)}</span>
          </div>
        </div>
        {canDeleteChatMessage(message, identity) && (
          <button
            type="button"
            className="csc-rr-btn is-icon is-danger csc-rr-chat-delete"
            style={{ width: 24, height: 24 }}
            disabled={deleting}
            onClick={() => void remove()}
            title="Delete message"
            aria-label="Delete message"
          >
            <FontAwesomeIcon icon={faTrashCan} />
          </button>
        )}
      </div>
      {message.orphan && (
        <div
          className="csc-rr-chat-comment-chip"
          title="The feedback for this reply was removed"
        >
          <FontAwesomeIcon icon={faLink} />
          <span>
            Re: {message.commentExcerpt || "feedback that was removed"}
          </span>
        </div>
      )}
      <p className="csc-rr-chat-msg-body">{message.body}</p>
      {error && (
        <div className="csc-rr-chat-error" role="alert">
          {error}
        </div>
      )}
    </article>
  );
}

function ChatComposer({ label, placeholder, onSend, onCancel, autoFocus }) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const field = useRef(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    if (autoFocus) field.current?.focus();
    return () => {
      mounted.current = false;
    };
  }, [autoFocus]);

  const remaining = MAX_CHAT_MESSAGE_LENGTH - draft.length;
  const submit = async (event) => {
    event?.preventDefault();
    const body = draft.trim();
    if (!body || sending || remaining < 0) return;
    setSending(true);
    setError("");
    try {
      await onSend(body);
      if (mounted.current) setDraft("");
    } catch (err) {
      if (mounted.current) {
        setError(err?.message || "Could not send the message. Try again.");
      }
    } finally {
      if (mounted.current) setSending(false);
    }
  };

  return (
    <form
      className="csc-rr-chat-composer"
      onSubmit={(event) => void submit(event)}
      aria-label={label}
    >
      {error && (
        <div className="csc-rr-chat-error" role="alert">
          {error}
        </div>
      )}
      <textarea
        ref={field}
        className="csc-rr-textarea csc-rr-chat-input"
        aria-label={label}
        placeholder={placeholder}
        value={draft}
        maxLength={MAX_CHAT_MESSAGE_LENGTH + 50}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            void submit();
          } else if (event.key === "Escape" && onCancel && !draft.trim()) {
            onCancel();
          }
        }}
        rows={2}
      />
      <div className="csc-rr-chat-composer-bar">
        <span
          className={`csc-rr-chat-counter ${remaining < 0 ? "is-over" : ""}`}
        >
          {remaining <= 200 ? remaining : ""}
        </span>
        <div className="flex items-center gap-1.5">
          {onCancel && (
            <button
              type="button"
              className="csc-rr-btn is-subtle"
              style={{ height: 28, fontSize: "0.78rem" }}
              onClick={onCancel}
            >
              Cancel
            </button>
          )}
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
      </div>
    </form>
  );
}

// Replies to one feedback comment, shown under it with an inline composer.
export function CommentThread({
  comment,
  replies = [],
  reviewId,
  identity,
  request,
  onSend,
  onDelete,
}) {
  const [replying, setReplying] = useState(false);
  return (
    <div
      className="csc-rr-thread"
      // A click in the thread must not select or deselect the comment card.
      onClick={(event) => event.stopPropagation()}
    >
      {replies.map((message) => (
        <ChatMessage
          key={message.id}
          message={message}
          identity={identity}
          request={request}
          onDelete={onDelete}
        />
      ))}
      {replying ? (
        <ChatComposer
          label="Reply to this feedback"
          placeholder="Reply… (Enter to send)"
          autoFocus
          onCancel={() => setReplying(false)}
          onSend={async (body) => {
            await onSend({
              body,
              comment: {
                id: comment.id,
                reviewId,
                excerpt: buildCommentExcerpt(comment),
              },
            });
            setReplying(false);
          }}
        />
      ) : (
        <button
          type="button"
          className="csc-rr-btn is-subtle csc-rr-thread-reply"
          onClick={() => setReplying(true)}
        >
          <FontAwesomeIcon icon={faReply} />
          Reply
        </button>
      )}
    </div>
  );
}

// General questions about the resume that belong to no single comment.
export default function ReviewDiscussion({
  messages,
  loading,
  loadError,
  candidateName,
  identity,
  request,
  onSend,
  onDelete,
}) {
  const list = useRef(null);
  const count = useRef(0);
  useEffect(() => {
    if (list.current && messages.length > count.current) {
      list.current.scrollTop = list.current.scrollHeight;
    }
    count.current = messages.length;
  }, [messages.length]);

  return (
    <div className="csc-rr-discussion">
      <div className="csc-rr-chat-list" ref={list}>
        {loading ? (
          <div className="csc-rr-empty" role="status">
            Loading discussion…
          </div>
        ) : loadError ? (
          <div className="csc-rr-empty" role="alert">
            {loadError}
          </div>
        ) : messages.length === 0 ? (
          <div className="csc-rr-empty">
            Ask a general question about{" "}
            {candidateName ? `${candidateName}’s` : "this"} resume. To answer a
            specific comment, use Reply in Feedback.
          </div>
        ) : (
          messages.map((message) => (
            <ChatMessage
              key={message.id}
              message={message}
              identity={identity}
              request={request}
              onDelete={onDelete}
            />
          ))
        )}
      </div>
      {!loadError && (
        <ChatComposer
          label="Send a message to the discussion"
          placeholder="Ask a question… (Enter to send)"
          onSend={(body) => onSend({ body })}
        />
      )}
    </div>
  );
}
