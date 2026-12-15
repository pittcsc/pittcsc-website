export const REVIEW_STATE_VERSION = 1;

export const RUBRIC_TAGS = Object.freeze([
  "Quantify Impact",
  "Too Wordy",
  "Strong Action Verb",
  "Missing Metric",
  "Formatting",
  "ATS Risk",
  "Great",
]);

export const RUBRIC_TAG_META = Object.freeze({
  "Quantify Impact": {
    label: "Quantify Impact",
    tone: "warning",
    color: "#d97706",
    priority: 1,
  },
  "Missing Metric": {
    label: "Missing Metric",
    tone: "warning",
    color: "#ea580c",
    priority: 2,
  },
  "ATS Risk": {
    label: "ATS Risk",
    tone: "danger",
    color: "#dc2626",
    priority: 3,
  },
  "Too Wordy": {
    label: "Too Wordy",
    tone: "info",
    color: "#2563eb",
    priority: 4,
  },
  Formatting: {
    label: "Formatting",
    tone: "neutral",
    color: "#64748b",
    priority: 5,
  },
  "Strong Action Verb": {
    label: "Strong Action Verb",
    tone: "accent",
    color: "#7c3aed",
    priority: 6,
  },
  Great: {
    label: "Great",
    tone: "success",
    color: "#16a34a",
    priority: 7,
  },
});

function generateId(prefix = "id") {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso() {
  return new Date().toISOString();
}

export function createEmptyReviewState() {
  return {
    version: REVIEW_STATE_VERSION,
    comments: [],
    strokes: [],
    scanPins: [],
    scanFlags: [],
    acceptedRewrites: {},
  };
}

export function normalizeReviewState(raw) {
  if (!raw || typeof raw !== "object") {
    return createEmptyReviewState();
  }
  return {
    version: REVIEW_STATE_VERSION,
    comments: Array.isArray(raw.comments)
      ? raw.comments.map((c) => ({ ...c }))
      : [],
    strokes: Array.isArray(raw.strokes)
      ? raw.strokes.map((s) => ({ ...s }))
      : [],
    scanPins: Array.isArray(raw.scanPins)
      ? raw.scanPins.map((p) => ({ ...p }))
      : [],
    scanFlags: Array.isArray(raw.scanFlags)
      ? raw.scanFlags.map((f) => ({ ...f }))
      : [],
    acceptedRewrites:
      raw.acceptedRewrites && typeof raw.acceptedRewrites === "object"
        ? { ...raw.acceptedRewrites }
        : {},
  };
}

export function displayQuotedFeedback(state, quotes = [], omittedIds = []) {
  const displayed = normalizeReviewState(state);
  const omitted = new Set(omittedIds);
  for (const quote of quotes || []) {
    const feedback = normalizeReviewState(quote.annotationsJson);
    for (const key of ["comments", "strokes", "scanPins", "scanFlags"]) {
      const existing = new Set(displayed[key].map(({ id }) => id));
      for (const item of feedback[key]) {
        if (omitted.has(item.id) || existing.has(item.id)) continue;
        displayed[key].push({
          ...item,
          quoted: true,
          authorId:
            item.authorId && item.authorId !== "reviewer"
              ? item.authorId
              : quote.authorId,
          authorName:
            item.authorName && item.authorName !== "Reviewer"
              ? item.authorName
              : quote.authorName,
        });
        existing.add(item.id);
      }
    }
  }
  return displayed;
}

export function addComment(state, commentInput) {
  const base = normalizeReviewState(state);
  const id = commentInput.id || generateId("cmt");
  const tags = Array.isArray(commentInput.tags)
    ? commentInput.tags.filter((t) => RUBRIC_TAGS.includes(t))
    : [];

  const comment = {
    id,
    pageNumber: Number(commentInput.pageNumber) || 1,
    anchor: commentInput.anchor || null,
    point: commentInput.point || null,
    body: String(commentInput.body || ""),
    tags,
    rewrite: commentInput.rewrite
      ? {
          original: String(commentInput.rewrite.original || ""),
          suggested: String(commentInput.rewrite.suggested || ""),
        }
      : null,
    isActionItem: Boolean(commentInput.isActionItem ?? true),
    resolved: Boolean(commentInput.resolved ?? false),
    voiceNote: commentInput.voiceNote || null,
    authorId: commentInput.authorId || "reviewer",
    authorName: commentInput.authorName || "Reviewer",
    createdAt: commentInput.createdAt || nowIso(),
  };

  return {
    ...base,
    comments: [...base.comments, comment],
  };
}

export function updateComment(state, commentId, patch) {
  const base = normalizeReviewState(state);
  return {
    ...base,
    comments: base.comments.map((c) => {
      if (c.id !== commentId) return c;
      const nextTags = Array.isArray(patch.tags)
        ? patch.tags.filter((t) => RUBRIC_TAGS.includes(t))
        : c.tags;
      return {
        ...c,
        ...patch,
        id: c.id,
        tags: nextTags,
        updatedAt: patch.updatedAt || nowIso(),
      };
    }),
  };
}

// True when the state holds feedback the API accepts in a saved review.
// Keep in step with HasFeedback in backend/internal/resumereview/types.go:
// the API refuses to save a review for which this is false.
export function hasFeedback(state) {
  return Boolean(
    (state?.comments || []).some(
      (comment) =>
        comment.id &&
        (comment.body?.trim() || comment.rewrite?.suggested?.trim()),
    ) ||
    (state?.strokes || []).some(
      (stroke) =>
        stroke.id &&
        (stroke.points?.length > 1 || (stroke.start && stroke.end)),
    ),
  );
}

export function deleteComment(state, commentId) {
  const base = normalizeReviewState(state);
  const nextRewrites = { ...base.acceptedRewrites };
  delete nextRewrites[commentId];
  return {
    ...base,
    comments: base.comments.filter((c) => c.id !== commentId),
    acceptedRewrites: nextRewrites,
  };
}

export function toggleCommentResolved(state, commentId) {
  const base = normalizeReviewState(state);
  return {
    ...base,
    comments: base.comments.map((c) =>
      c.id === commentId
        ? { ...c, resolved: !c.resolved, updatedAt: nowIso() }
        : c,
    ),
  };
}

export function acceptRewrite(state, commentId) {
  const base = normalizeReviewState(state);
  const comment = base.comments.find((c) => c.id === commentId);
  if (!comment || !comment.rewrite) return base;
  return {
    ...base,
    acceptedRewrites: {
      ...base.acceptedRewrites,
      [commentId]: {
        status: "accepted",
        original: comment.rewrite.original,
        suggested: comment.rewrite.suggested,
        updatedAt: nowIso(),
      },
    },
  };
}

export function rejectRewrite(state, commentId) {
  const base = normalizeReviewState(state);
  const comment = base.comments.find((c) => c.id === commentId);
  if (!comment || !comment.rewrite) return base;
  return {
    ...base,
    acceptedRewrites: {
      ...base.acceptedRewrites,
      [commentId]: {
        status: "rejected",
        original: comment.rewrite.original,
        suggested: comment.rewrite.suggested,
        updatedAt: nowIso(),
      },
    },
  };
}

export function resetRewrite(state, commentId) {
  const base = normalizeReviewState(state);
  if (!(commentId in base.acceptedRewrites)) return base;
  const nextRewrites = { ...base.acceptedRewrites };
  delete nextRewrites[commentId];
  return {
    ...base,
    acceptedRewrites: nextRewrites,
  };
}

export function getRewriteStatus(state, commentId) {
  const entry = state?.acceptedRewrites?.[commentId];
  if (!entry) return "pending";
  return typeof entry === "string" ? entry : entry.status || "pending";
}

export function createStrokeHistory(initialStrokes = []) {
  return {
    past: [],
    present: Array.isArray(initialStrokes) ? [...initialStrokes] : [],
    future: [],
  };
}

export function commitStroke(history, strokeInput) {
  const stroke = {
    id: strokeInput.id || generateId("strk"),
    pageNumber: Number(strokeInput.pageNumber) || 1,
    tool: strokeInput.tool || "pen",
    color: strokeInput.color || "#ef4444",
    strokeWidth: Number(strokeInput.strokeWidth) || 3,
    opacity:
      strokeInput.opacity !== undefined
        ? Number(strokeInput.opacity)
        : strokeInput.tool === "highlighter"
          ? 0.35
          : 1,
    points: Array.isArray(strokeInput.points) ? strokeInput.points : undefined,
    start: strokeInput.start || undefined,
    end: strokeInput.end || undefined,
    authorId: strokeInput.authorId || "reviewer",
    createdAt: strokeInput.createdAt || nowIso(),
  };

  return {
    past: [...history.past, history.present],
    present: [...history.present, stroke],
    future: [],
  };
}

export function undoStroke(history) {
  if (!history.past.length) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoStroke(history) {
  if (!history.future.length) return history;
  const next = history.future[0];
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}

export function addStroke(state, strokeInput) {
  const base = normalizeReviewState(state);
  const nextHistory = commitStroke(
    createStrokeHistory(base.strokes),
    strokeInput,
  );
  return {
    ...base,
    strokes: nextHistory.present,
  };
}

export function deleteStroke(state, strokeId) {
  const base = normalizeReviewState(state);
  return {
    ...base,
    strokes: base.strokes.filter((s) => s.id !== strokeId),
  };
}

export function clearStrokes(state, pageNumber = null) {
  const base = normalizeReviewState(state);
  return {
    ...base,
    strokes:
      pageNumber == null
        ? []
        : base.strokes.filter((s) => s.pageNumber !== pageNumber),
  };
}

export function addScanPin(state, pinInput) {
  const base = normalizeReviewState(state);
  const pin = {
    id: pinInput.id || generateId("pin"),
    pageNumber: Number(pinInput.pageNumber) || 1,
    x: Number(pinInput.x) || 0,
    y: Number(pinInput.y) || 0,
    order: Number(pinInput.order) || base.scanPins.length + 1,
    label: pinInput.label ? String(pinInput.label) : "",
    createdAt: pinInput.createdAt || nowIso(),
  };
  return {
    ...base,
    scanPins: [...base.scanPins, pin],
  };
}

export function removeScanPin(state, pinId) {
  const base = normalizeReviewState(state);
  const remaining = base.scanPins
    .filter((p) => p.id !== pinId)
    .map((p, idx) => ({ ...p, order: idx + 1 }));
  return {
    ...base,
    scanPins: remaining,
  };
}

export function clearScanPins(state) {
  const base = normalizeReviewState(state);
  return {
    ...base,
    scanPins: [],
  };
}

export function addScanFlag(state, flagInput) {
  const base = normalizeReviewState(state);
  const flag = {
    id: flagInput.id || generateId("flag"),
    pageNumber: Number(flagInput.pageNumber) || 1,
    section: String(flagInput.section || "Section"),
    reason: String(flagInput.reason || "Failed 6-second scan"),
    y: flagInput.y !== undefined ? Number(flagInput.y) : null,
    rect: flagInput.rect || null,
    createdAt: flagInput.createdAt || nowIso(),
  };
  return {
    ...base,
    scanFlags: [...base.scanFlags, flag],
  };
}

export function removeScanFlag(state, flagId) {
  const base = normalizeReviewState(state);
  return {
    ...base,
    scanFlags: base.scanFlags.filter((f) => f.id !== flagId),
  };
}

export function clearScanFlags(state) {
  const base = normalizeReviewState(state);
  return {
    ...base,
    scanFlags: [],
  };
}
