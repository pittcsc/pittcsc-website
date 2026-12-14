import React, { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowLeft,
  faArrowRight,
  faCheck,
  faClockRotateLeft,
  faPlus,
  faTrashCan,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import {
  RUBRIC_TAGS,
  RUBRIC_TAG_META,
  getRewriteStatus,
} from "../../lib/resume-review/review-state.mjs";
import AtsXrayPanel from "./AtsXrayPanel";
import MemberAvatar from "../member/MemberAvatar";
import VoiceNoteRecorder, { VoiceNotePlayer } from "./VoiceNoteRecorder";

function authorInitials(name) {
  const clean = String(name || "Reviewer")
    .replace(/\([^)]*\)/g, "")
    .trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "R";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function ReviewSidebar({
  activeTab,
  onTabChange,
  reviewState,
  activeCommentId,
  onSelectComment,
  canEdit,
  canComment = canEdit,
  canRespond = canEdit,
  onAddGeneralComment,
  onUpdateComment,
  onDeleteComment,
  onToggleResolved,
  onAcceptRewrite,
  onRejectRewrite,
  onResetRewrite,
  xrayMode,
  onToggleXrayMode,
  xrayAnalysis,
  xrayView,
  xrayFocus,
  onFocusXrayLines,
  onPreviewXrayLines,
  onDismissSuggestion,
  onRestoreDismissed,
  onCollapse,
  revisions,
  reviews = [],
  onSelectReview,
  onRestoreRevision,
  restoringRevisionId,
  archives = [],
  comparingArchive = null,
  onCompareArchive,
  onClearCompareArchive,
  onViewArchivePdf,
  viewingArchiveId = "",
  loadingArchiveId = "",
  currentRawText = "",
  candidateUserId,
  reviewId = "",
  resumeAssetId,
  sourceReviewId,
  getDraftId,
  onOmitQuote,
  reviewers,
  viewer,
  reviewAuthorId,
  reviewAuthorName,
  shareToken = "",
  audioNotes,
  onAudioUploaded,
  request,
  userID,
  isSharedMode,
  sidebarSide = "right",
  onToggleSidebarSide,
}) {
  const [draftBody, setDraftBody] = useState("");
  const [showResolved, setShowResolved] = useState(true);
  const [editingTagsId, setEditingTagsId] = useState(null);
  const cardRefs = useRef(new Map());

  useEffect(() => {
    if (!activeCommentId || activeTab !== "comments") return;
    const el = cardRefs.current.get(activeCommentId);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [activeCommentId, activeTab]);

  const visibleComments = (reviewState?.comments || []).filter(
    (c) => showResolved || !c.resolved,
  );
  const standaloneAudio = (audioNotes || []).filter(
    (note) =>
      !reviewState?.comments?.some((comment) => comment.id === note.commentId),
  );
  const normalizedCurrentText = String(currentRawText || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  const submitGeneralNote = () => {
    if (!draftBody.trim() || !canComment) return;
    onAddGeneralComment({
      pageNumber: 1,
      body: draftBody.trim(),
      tags: [],
      isActionItem: true,
    });
    setDraftBody("");
  };

  const handleAddGeneral = (e) => {
    e.preventDefault();
    submitGeneralNote();
  };

  return (
    <aside className="csc-rr-sidebar" aria-label="Review inspector">
      <div className="csc-rr-tabs" role="tablist">
        {[
          {
            id: "comments",
            label: "Comments",
            count: reviewState?.comments?.length || 0,
          },
          { id: "xray", label: "Resume Analysis" },
          {
            id: "history",
            label: "History",
            count: revisions?.length || 0,
          },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`csc-rr-tab ${activeTab === tab.id ? "is-active" : ""}`}
            onClick={() => onTabChange(tab.id)}
          >
            <span>{tab.label}</span>
            {typeof tab.count === "number" && (
              <span className="csc-rr-tab-count">{tab.count}</span>
            )}
          </button>
        ))}
        {onToggleSidebarSide && (
          <button
            type="button"
            className="csc-rr-btn is-icon"
            style={{
              width: 26,
              height: 26,
              flexShrink: 0,
              marginLeft: "0.2rem",
            }}
            onClick={onToggleSidebarSide}
            title={
              sidebarSide === "right"
                ? "Move panel to left"
                : "Move panel to right"
            }
            aria-label={
              sidebarSide === "right"
                ? "Move panel to left"
                : "Move panel to right"
            }
          >
            <FontAwesomeIcon
              icon={sidebarSide === "right" ? faArrowLeft : faArrowRight}
            />
          </button>
        )}
        {onCollapse && (
          <button
            type="button"
            className="csc-rr-btn is-icon"
            style={{
              width: 26,
              height: 26,
              flexShrink: 0,
              marginLeft: "0.2rem",
            }}
            onClick={onCollapse}
            title="Hide panel"
            aria-label="Hide panel"
          >
            <FontAwesomeIcon icon={faXmark} />
          </button>
        )}
      </div>

      <div className="csc-rr-sidebar-scroll">
        {activeTab === "comments" && (
          <>
            {comparingArchive && (
              <div
                className="csc-rr-section"
                style={{ background: "var(--rr-surface-elevated)" }}
                aria-label="Previous version comments"
              >
                <div className="csc-rr-section-head">
                  <span>
                    Previous version comments (v{comparingArchive.version})
                  </span>
                  <button
                    type="button"
                    className="csc-rr-btn"
                    style={{ height: 24, fontSize: "0.72rem" }}
                    onClick={onClearCompareArchive}
                  >
                    Close
                  </button>
                </div>
                {!(comparingArchive.annotations?.comments || []).length ? (
                  <p
                    className="m-0 text-xs"
                    style={{ color: "var(--rr-muted)" }}
                  >
                    No comments were recorded on that version.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {comparingArchive.annotations.comments.map(
                      (oldComment, idx) => {
                        const quote = oldComment.anchor?.quote?.exact || "";
                        const normQuote = quote
                          .replace(/\s+/g, " ")
                          .trim()
                          .toLowerCase();
                        const matchState =
                          normQuote && normalizedCurrentText
                            ? normalizedCurrentText.includes(normQuote)
                              ? "unchanged"
                              : "changed"
                            : null;
                        return (
                          <div
                            key={oldComment.id || idx}
                            className="flex flex-col gap-1 pt-2 text-xs"
                            style={{ borderTop: "1px solid var(--rr-border)" }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                style={{
                                  color: "var(--rr-text)",
                                  fontWeight: 500,
                                }}
                              >
                                {oldComment.authorName || "Reviewer"} · p.
                                {oldComment.pageNumber || 1}
                              </span>
                              {matchState && (
                                <span
                                  style={{
                                    color:
                                      matchState === "changed"
                                        ? "var(--rr-success)"
                                        : "var(--rr-warning)",
                                  }}
                                >
                                  {matchState === "changed"
                                    ? "Changed or removed"
                                    : "Unchanged in current PDF"}
                                </span>
                              )}
                            </div>
                            {quote && (
                              <blockquote className="csc-rr-selection-quote">
                                {quote}
                              </blockquote>
                            )}
                            {oldComment.body && (
                              <p
                                className="m-0 leading-snug"
                                style={{ color: "var(--rr-text)" }}
                              >
                                {oldComment.body}
                              </p>
                            )}
                            {oldComment.rewrite?.suggested && (
                              <div className="csc-rr-diff">
                                <div className="csc-rr-diff-new">
                                  {oldComment.rewrite.suggested}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      },
                    )}
                  </div>
                )}
              </div>
            )}

            {canComment && (
              <form
                onSubmit={handleAddGeneral}
                className="csc-rr-section"
                aria-label="Add general review note"
              >
                <textarea
                  className="csc-rr-textarea"
                  placeholder="Add an overall note or select text on the PDF to anchor… (Cmd/Ctrl+Enter)"
                  value={draftBody}
                  onChange={(e) => setDraftBody(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      submitGeneralNote();
                    }
                  }}
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="csc-rr-btn is-primary"
                    disabled={!draftBody.trim()}
                  >
                    <FontAwesomeIcon icon={faPlus} />
                    Add note
                  </button>
                </div>
              </form>
            )}

            <div
              className="flex items-center justify-between px-4 py-2 text-xs"
              style={{
                borderBottom: "1px solid var(--rr-border)",
                color: "var(--rr-muted)",
              }}
            >
              <span>{visibleComments.length} shown</span>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showResolved}
                  onChange={(e) => setShowResolved(e.target.checked)}
                />
                Show resolved
              </label>
            </div>

            {(standaloneAudio.length > 0 || (canEdit && !isSharedMode)) && (
              <div className="csc-rr-section">
                {standaloneAudio.map((note) => (
                  <div key={note.id} className="flex items-center gap-2">
                    <VoiceNotePlayer audioNote={note} shareToken={shareToken} />
                    {canEdit && note.quoted && (
                      <button
                        type="button"
                        className="csc-rr-btn is-subtle"
                        onClick={() => onOmitQuote(note.id)}
                      >
                        Omit quoted note
                      </button>
                    )}
                  </div>
                ))}
                {canEdit && !isSharedMode && (
                  <VoiceNoteRecorder
                    candidateUserId={candidateUserId}
                    reviewId={reviewId}
                    resumeAssetId={resumeAssetId}
                    sourceReviewId={sourceReviewId}
                    getDraftId={getDraftId}
                    commentId="general"
                    request={request}
                    userID={userID}
                    onUploaded={onAudioUploaded}
                  />
                )}
              </div>
            )}
            {visibleComments.length === 0 ? (
              <div className="csc-rr-empty">
                Select text on the resume to add a highlight, rubric tag, or
                inline rewrite suggestion.
              </div>
            ) : (
              visibleComments.map((comment, idx) => {
                const rewriteStatus = getRewriteStatus(reviewState, comment.id);
                const commentAudio = (audioNotes || []).filter(
                  (a) => a.commentId === comment.id,
                );
                const authorId =
                  comment.authorId && comment.authorId !== "reviewer"
                    ? comment.authorId
                    : reviewAuthorId;
                const ownAvatar = Boolean(viewer?.id && authorId === viewer.id);
                const profile = ownAvatar ? viewer : reviewers?.[authorId];
                const author =
                  profile?.name ||
                  (comment.authorName && comment.authorName !== "Reviewer"
                    ? comment.authorName
                    : "") ||
                  reviewAuthorName ||
                  "Reviewer";
                const editComment = canEdit && !comment.quoted;
                const respondToComment =
                  !comment.quoted && (canEdit || canRespond);
                return (
                  <article
                    key={comment.id}
                    ref={(node) => {
                      if (node) cardRefs.current.set(comment.id, node);
                      else cardRefs.current.delete(comment.id);
                    }}
                    className={`csc-rr-comment ${activeCommentId === comment.id ? "is-active" : ""} ${comment.resolved ? "is-resolved" : ""}`}
                    onClick={() => onSelectComment(comment.id)}
                  >
                    <div className="csc-rr-comment-head">
                      <div className="csc-rr-comment-author">
                        {userID && profile?.hasAvatar ? (
                          <MemberAvatar
                            member={profile}
                            request={request}
                            userID={userID}
                            own={ownAvatar}
                          />
                        ) : (
                          <span className="csc-rr-avatar" aria-hidden="true">
                            {authorInitials(author)}
                          </span>
                        )}
                        <div className="csc-rr-author-meta">
                          <strong>{author}</strong>
                          <span>
                            {comment.quoted
                              ? "Quoted feedback"
                              : `Comment ${idx + 1}`}{" "}
                            · Page {comment.pageNumber || 1}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5">
                        {respondToComment && (
                          <button
                            type="button"
                            className="csc-rr-btn is-icon"
                            style={{ width: 26, height: 26 }}
                            title={comment.resolved ? "Reopen" : "Resolve"}
                            aria-label={
                              comment.resolved
                                ? "Reopen comment"
                                : "Resolve comment"
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleResolved(comment.id);
                            }}
                          >
                            <FontAwesomeIcon icon={faCheck} />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            className="csc-rr-btn is-icon is-danger"
                            style={{ width: 26, height: 26 }}
                            title={
                              comment.quoted
                                ? "Omit quoted comment"
                                : "Delete comment"
                            }
                            aria-label={
                              comment.quoted
                                ? "Omit quoted comment"
                                : "Delete comment"
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              if (comment.quoted) onOmitQuote(comment.id);
                              else onDeleteComment(comment.id);
                            }}
                          >
                            <FontAwesomeIcon icon={faTrashCan} />
                          </button>
                        )}
                      </div>
                    </div>

                    {comment.anchor?.quote?.exact && (
                      <blockquote className="csc-rr-selection-quote">
                        {comment.anchor.quote.exact}
                      </blockquote>
                    )}

                    {comment.body && (
                      <p
                        className="m-0 text-sm leading-snug"
                        style={{ color: "var(--rr-text)" }}
                      >
                        {comment.body}
                      </p>
                    )}

                    {comment.rewrite && (
                      <div className="csc-rr-diff">
                        <div className="csc-rr-diff-old">
                          {comment.rewrite.original}
                        </div>
                        <div className="csc-rr-diff-new">
                          {comment.rewrite.suggested}
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span
                            className="text-xs"
                            style={{
                              color:
                                rewriteStatus === "accepted"
                                  ? "var(--rr-success)"
                                  : rewriteStatus === "rejected"
                                    ? "var(--rr-danger)"
                                    : "var(--rr-muted)",
                            }}
                          >
                            {rewriteStatus.charAt(0).toUpperCase() +
                              rewriteStatus.slice(1)}
                          </span>
                          {respondToComment && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                className={`csc-rr-btn ${rewriteStatus === "accepted" ? "is-active" : ""}`}
                                style={{
                                  height: 24,
                                  fontSize: "0.72rem",
                                  padding: "0 0.45rem",
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (rewriteStatus === "accepted") {
                                    onResetRewrite(comment.id);
                                  } else {
                                    onAcceptRewrite(comment.id);
                                  }
                                }}
                              >
                                <FontAwesomeIcon icon={faCheck} />
                                Accept
                              </button>
                              <button
                                type="button"
                                className={`csc-rr-btn is-danger ${rewriteStatus === "rejected" ? "is-active" : ""}`}
                                style={{
                                  height: 24,
                                  fontSize: "0.72rem",
                                  padding: "0 0.45rem",
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (rewriteStatus === "rejected") {
                                    onResetRewrite(comment.id);
                                  } else {
                                    onRejectRewrite(comment.id);
                                  }
                                }}
                              >
                                <FontAwesomeIcon icon={faXmark} />
                                Reject
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {(comment.tags?.length > 0 || editComment) && (
                      <div className="csc-rr-tags">
                        {(editingTagsId === comment.id
                          ? RUBRIC_TAGS
                          : comment.tags || []
                        ).map((tag) => {
                          const selected = (comment.tags || []).includes(tag);
                          const meta = RUBRIC_TAG_META[tag];
                          return (
                            <button
                              key={tag}
                              type="button"
                              disabled={!editComment}
                              className={`csc-rr-tag ${selected ? "is-selected" : ""}`}
                              style={
                                selected && meta?.color
                                  ? { borderColor: meta.color }
                                  : undefined
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!editComment) return;
                                const current = comment.tags || [];
                                const next = current.includes(tag)
                                  ? current.filter((t) => t !== tag)
                                  : [...current, tag];
                                onUpdateComment(comment.id, { tags: next });
                              }}
                            >
                              {tag}
                            </button>
                          );
                        })}
                        {editComment && (
                          <button
                            type="button"
                            className="csc-rr-tag"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingTagsId((cur) =>
                                cur === comment.id ? null : comment.id,
                              );
                            }}
                          >
                            {editingTagsId === comment.id ? "Done" : "+ Tag"}
                          </button>
                        )}
                      </div>
                    )}

                    {editComment && (
                      <label
                        className="flex cursor-pointer items-center gap-1.5 text-xs"
                        style={{ color: "var(--rr-muted)" }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(comment.isActionItem)}
                          onChange={(e) =>
                            onUpdateComment(comment.id, {
                              isActionItem: e.target.checked,
                            })
                          }
                        />
                        Include in action checklist
                      </label>
                    )}

                    {commentAudio.map((note) => (
                      <div key={note.id} onClick={(e) => e.stopPropagation()}>
                        <VoiceNotePlayer
                          audioNote={note}
                          shareToken={shareToken}
                        />
                      </div>
                    ))}

                    {editComment && !isSharedMode && candidateUserId && (
                      <div onClick={(e) => e.stopPropagation()}>
                        <VoiceNoteRecorder
                          candidateUserId={candidateUserId}
                          reviewId={reviewId}
                          resumeAssetId={resumeAssetId}
                          sourceReviewId={sourceReviewId}
                          getDraftId={getDraftId}
                          commentId={comment.id}
                          request={request}
                          userID={userID}
                          disabled={!canEdit}
                          onUploaded={onAudioUploaded}
                        />
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </>
        )}

        {activeTab === "xray" && (
          <AtsXrayPanel
            xrayMode={xrayMode}
            onToggleXrayMode={onToggleXrayMode}
            analysis={xrayAnalysis}
            view={xrayView}
            focus={xrayFocus}
            onFocusLines={onFocusXrayLines}
            onPreviewLines={onPreviewXrayLines}
            onDismiss={onDismissSuggestion}
            onRestoreDismissed={onRestoreDismissed}
          />
        )}

        {activeTab === "history" && (
          <div className="flex flex-col">
            {reviews.map((review) => (
              <div key={review.id} className="csc-rr-section">
                <button
                  type="button"
                  className="csc-rr-btn is-subtle"
                  onClick={() => onSelectReview(review.id)}
                >
                  {review.title || review.createdByName || "Review"} ·{" "}
                  {new Date(review.updatedAt).toLocaleDateString()}
                </button>
              </div>
            ))}
            {archives.length > 0 && (
              <>
                <div
                  className="px-4 py-2 text-xs"
                  style={{
                    color: "var(--rr-muted)",
                    borderBottom: "1px solid var(--rr-border)",
                  }}
                >
                  Previous Resume Versions
                </div>
                {archives.map((arch) => {
                  const busy = loadingArchiveId === arch.id;
                  const isComparing = comparingArchive?.id === arch.id;
                  const isViewing = viewingArchiveId === arch.id;
                  return (
                    <div key={arch.id} className="csc-rr-section">
                      <div className="csc-rr-section-head">
                        <span>
                          Archived v{arch.version} · {arch.commentCount}{" "}
                          comments
                        </span>
                        <span
                          className="text-xs"
                          style={{ color: "var(--rr-muted)", fontWeight: 400 }}
                        >
                          {arch.archivedAt
                            ? new Date(arch.archivedAt).toLocaleDateString()
                            : ""}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          className={`csc-rr-btn is-subtle ${isComparing ? "is-active" : ""}`}
                          style={{ height: 26, fontSize: "0.75rem" }}
                          disabled={busy}
                          onClick={() => onCompareArchive?.(arch.id)}
                        >
                          {isComparing ? "Hide comparison" : "Compare comments"}
                        </button>
                        <button
                          type="button"
                          className={`csc-rr-btn is-subtle ${isViewing ? "is-active" : ""}`}
                          style={{ height: 26, fontSize: "0.75rem" }}
                          disabled={busy}
                          onClick={() => onViewArchivePdf?.(arch.id)}
                        >
                          {isViewing ? "Viewing PDF" : "View PDF"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </>
            )}

            <div
              className="px-4 py-2 text-xs"
              style={{
                color: "var(--rr-muted)",
                borderBottom: "1px solid var(--rr-border)",
              }}
            >
              Review Snapshots
            </div>
            {!revisions || revisions.length === 0 ? (
              <div className="csc-rr-empty">
                No saved snapshots yet. Edits save automatically.
              </div>
            ) : (
              revisions.map((rev) => (
                <div key={rev.id} className="csc-rr-section">
                  <div className="csc-rr-section-head">
                    <span>
                      v{rev.version} · {rev.editorName || "Reviewer"}
                    </span>
                    <span
                      className="text-xs"
                      style={{ color: "var(--rr-muted)", fontWeight: 400 }}
                    >
                      {rev.createdAt
                        ? new Date(rev.createdAt).toLocaleString()
                        : ""}
                    </span>
                  </div>
                  {rev.summary && (
                    <p
                      className="m-0 text-xs"
                      style={{ color: "var(--rr-muted)" }}
                    >
                      {rev.summary}
                    </p>
                  )}
                  {canEdit && !isSharedMode && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        className="csc-rr-btn is-subtle"
                        style={{ height: 26, fontSize: "0.75rem" }}
                        disabled={restoringRevisionId === rev.id}
                        onClick={() => onRestoreRevision(rev.id)}
                      >
                        <FontAwesomeIcon icon={faClockRotateLeft} />
                        {restoringRevisionId === rev.id
                          ? "Restoring…"
                          : "Restore snapshot"}
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
