import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowLeft,
  faCheck,
  faCommentMedical,
  faLock,
  faMoon,
  faPen,
  faSun,
  faTrashCan,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import {
  RUBRIC_TAGS,
  acceptRewrite,
  addComment,
  clearStrokes,
  commitStroke,
  createEmptyReviewState,
  createStrokeHistory,
  deleteComment,
  deleteStroke,
  normalizeReviewState,
  displayQuotedFeedback,
  redoStroke,
  rejectRewrite,
  resetRewrite,
  toggleCommentResolved,
  undoStroke,
  updateComment,
} from "../../lib/resume-review/review-state.mjs";
import {
  analyzeAtsDocument,
  applyDismissals,
} from "../../lib/resume-review/ats-xray.mjs";
import {
  resumeReviewViewportMessage,
  useResumeReviewViewport,
} from "../../lib/resume-review/viewport.mjs";
import MarkupToolbar from "./MarkupToolbar";
import PdfCanvasViewer from "./PdfCanvasViewer";
import ReviewSidebar from "./ReviewSidebar";
import ShareAndExportBar from "./ShareAndExportBar";
import "../../styles/resume-review.scss";

async function fetchWithOptionalAuth(
  path,
  { responseType = "json", method = "GET", body, contentType, signal } = {},
) {
  const apiBase = (process.env.GATSBY_API_URL || "").replace(/\/$/, "");
  if (!apiBase) throw new Error("API URL is not configured.");
  const headers = {};
  if (contentType) headers["Content-Type"] = contentType;
  try {
    const sdk = await getAuthClient();
    const { data } = await sdk.auth.getSession();
    if (data?.session?.access_token) {
      headers.Authorization = `Bearer ${data.session.access_token}`;
    }
  } catch {
    // Shared links can be opened without signing in.
  }
  const res = await fetch(`${apiBase}${path}`, {
    method,
    headers,
    body,
    cache: "no-store",
    signal,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Could not load shared resume review.");
  }
  if (responseType === "arrayBuffer") return res.arrayBuffer();
  return res.json();
}

function strokeToNormalizedRect(stroke) {
  const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  const pts =
    Array.isArray(stroke?.points) && stroke.points.length
      ? stroke.points
      : [stroke?.start, stroke?.end].filter(Boolean);
  for (const pt of pts) {
    const x = clamp01(Array.isArray(pt) ? pt[0] : pt.x);
    const y = clamp01(Array.isArray(pt) ? pt[1] : pt.y);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (minX > maxX) return { x: 0.1, y: 0.1, w: 0.05, h: 0.03 };
  return {
    x: minX,
    y: minY,
    w: Math.max(0.025, maxX - minX),
    h: Math.max(0.025, maxY - minY),
  };
}

export default function ResumeReviewModal({
  open,
  onClose,
  memberId,
  memberName,
  shareToken,
  identity,
  defaultTheme = "dark",
  initialOpenShare = false,
  initialTab = "comments",
  backLabel = "",
}) {
  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <ResumeReviewDialog
      onClose={onClose}
      memberId={memberId}
      memberName={memberName}
      shareToken={shareToken}
      identity={identity}
      defaultTheme={defaultTheme}
      initialOpenShare={initialOpenShare}
      initialTab={initialTab}
      backLabel={backLabel}
    />,
    document.body,
  );
}

function ResumeReviewDialog({
  onClose,
  memberId,
  memberName,
  shareToken,
  identity,
  defaultTheme,
  initialOpenShare,
  initialTab,
  backLabel,
}) {
  const { fits, hasFit } = useResumeReviewViewport();
  const workspaceRef = useRef(null);
  const viewportDialogRef = useRef(null);
  const viewportTitleID = useId();
  const isSharedMode = Boolean(shareToken);
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );

  const [theme, setTheme] = useState(defaultTheme);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [pdfBytes, setPdfBytes] = useState(null);
  const [reviewMeta, setReviewMeta] = useState(null);
  const [reviewState, setReviewState] = useState(() =>
    createEmptyReviewState(),
  );
  const [strokeHistory, setStrokeHistory] = useState(() =>
    createStrokeHistory([]),
  );

  const [saveStatus, setSaveStatus] = useState("idle"); // idle | dirty | saving | saved | error
  const [saveError, setSaveError] = useState("");
  const [restoringRevisionId, setRestoringRevisionId] = useState("");
  const [selectedReviewId, setSelectedReviewId] = useState("");
  const draftIdRef = useRef("");
  const [omittedQuoteIds, setOmittedQuoteIds] = useState([]);
  const omittedQuotesRef = useRef([]);
  const getDraftId = useCallback(() => {
    if (!draftIdRef.current) draftIdRef.current = window.crypto.randomUUID();
    return draftIdRef.current;
  }, []);
  const [creatingReview, setCreatingReview] = useState(false);
  const [deletingReview, setDeletingReview] = useState(false);
  const [comparingArchive, setComparingArchive] = useState(null);
  const [viewingArchivePdf, setViewingArchivePdf] = useState(null);
  const [loadingArchiveId, setLoadingArchiveId] = useState("");

  const [tool, setTool] = useState("select");
  const [color, setColor] = useState("#ef4444");
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [zoomMode, setZoomMode] = useState("fit-page");

  const [activeTab, setActiveTab] = useState(initialTab);
  const [activeCommentId, setActiveCommentId] = useState(null);
  const [sidebarSide, setSidebarSide] = useState("right");
  const [sidebarWidth, setSidebarWidth] = useState(370);
  const [xrayMode, setXrayMode] = useState(false);
  const [xrayFocus, setXrayFocus] = useState(null);
  const [dismissedSuggestions, setDismissedSuggestions] = useState([]);
  const [xrayPreview, setXrayPreview] = useState(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [extractedPages, setExtractedPages] = useState({});

  const [pendingAnchor, setPendingAnchor] = useState(null);
  const [selectionBody, setSelectionBody] = useState("");
  const [selectionTags, setSelectionTags] = useState([]);
  const [showRewriteBox, setShowRewriteBox] = useState(false);
  const [rewriteSuggested, setRewriteSuggested] = useState("");

  const latestStateRef = useRef(reviewState);
  latestStateRef.current = reviewState;
  const reviewMetaIdRef = useRef(reviewMeta?.id || "");
  reviewMetaIdRef.current = reviewMeta?.id || "";
  const latestVersionRef = useRef(reviewMeta?.version);
  latestVersionRef.current = reviewMeta?.version;
  const strokeHistoryRef = useRef(strokeHistory);
  strokeHistoryRef.current = strokeHistory;
  const pendingAnchorRef = useRef(pendingAnchor);
  pendingAnchorRef.current = pendingAnchor;
  const dirtyRef = useRef(false);
  const dirtySummaryRef = useRef("Updated resume review");
  const saveTimerRef = useRef(null);
  const savingPromiseRef = useRef(null);
  const submittingSharedRef = useRef(false);
  const respondingCommentRef = useRef(false);
  const resizerCleanupRef = useRef(null);

  const isOwner = Boolean(
    identity?.id && identity.id === (reviewMeta?.candidateUserId || memberId),
  );
  const isStaff = Array.isArray(identity?.roles)
    ? identity.roles.includes("staff")
    : false;
  const isCreator = Boolean(
    identity?.id && reviewMeta?.id && identity.id === reviewMeta?.createdBy,
  );
  const isNewUnsavedReview = Boolean(
    identity?.id && !isSharedMode && !reviewMeta?.id,
  );
  const onCurrentResume = Boolean(
    reviewMeta?.resumeAssetId &&
    reviewMeta.resumeAssetId === reviewMeta.currentResumeAssetId,
  );
  const canEditFeedback =
    !loading &&
    !viewingArchivePdf &&
    onCurrentResume &&
    !isSharedMode &&
    (isCreator || isNewUnsavedReview);
  const canAddSharedComment =
    !viewingArchivePdf &&
    isSharedMode &&
    reviewMeta?.sharePermission === "comment";
  const canComment = canEditFeedback || canAddSharedComment;
  const canRespondToFeedback =
    !viewingArchivePdf &&
    onCurrentResume &&
    !isSharedMode &&
    isOwner &&
    Boolean(reviewMeta?.id);
  const canForkReview =
    !viewingArchivePdf &&
    onCurrentResume &&
    !isSharedMode &&
    Boolean(identity?.id) &&
    Boolean(reviewMeta?.id) &&
    !isCreator;
  const canDeleteReview =
    !isSharedMode &&
    (viewingArchivePdf
      ? isOwner || isStaff || viewingArchivePdf.createdBy === identity?.id
      : Boolean(reviewMeta?.id) && (isCreator || isOwner || isStaff));

  const canEdit = canEditFeedback;
  const effectiveCanEdit = canEditFeedback;

  const canManageShare = useMemo(() => {
    if (
      isSharedMode ||
      !onCurrentResume ||
      viewingArchivePdf ||
      !identity?.id ||
      !reviewMeta?.id
    )
      return false;
    return isOwner || isStaff;
  }, [
    isSharedMode,
    onCurrentResume,
    viewingArchivePdf,
    identity?.id,
    reviewMeta?.id,
    isOwner,
    isStaff,
  ]);

  const flushSave = useCallback(
    async (summaryOverride) => {
      if (!canEdit) return true;
      if (savingPromiseRef.current) {
        await savingPromiseRef.current.catch(() => false);
      }
      if (!dirtyRef.current) return true;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const rid = selectedReviewId || reviewMetaIdRef.current || "";
      const state = latestStateRef.current;
      if (
        !rid &&
        !state.strokes.length &&
        !state.comments.some(
          (comment) =>
            comment.body?.trim() || comment.rewrite?.suggested?.trim(),
        )
      ) {
        dirtyRef.current = false;
        setSaveStatus("idle");
        return true;
      }
      const payload = {
        annotationsJson: state,
        summary: summaryOverride || dirtySummaryRef.current || "Updated review",
        resumeAssetId: reviewMeta?.resumeAssetId,
        sourceReviewId: rid ? undefined : reviewMeta?.sourceReviewId,
        omittedQuoteIds: omittedQuotesRef.current,
        ...(rid && typeof latestVersionRef.current === "number"
          ? { expectedVersion: latestVersionRef.current }
          : { draftId: getDraftId() }),
      };
      dirtyRef.current = false;
      setSaveStatus("saving");
      setSaveError("");

      const run = async () => {
        try {
          let updated;
          if (isSharedMode) {
            updated = await fetchWithOptionalAuth(
              `/resume-reviews/shared/${shareToken}`,
              {
                method: "PUT",
                contentType: "application/json",
                body: JSON.stringify(payload),
              },
            );
          } else {
            const query = rid ? `?reviewId=${encodeURIComponent(rid)}` : "";
            updated = await request(
              `/members/${memberId}/resume-review${query}`,
              {
                userID: identity.id,
                method: "PUT",
                contentType: "application/json",
                body: JSON.stringify(payload),
              },
            );
          }
          latestVersionRef.current = updated?.version;
          reviewMetaIdRef.current = updated?.id || "";
          setSelectedReviewId(updated?.id || "");
          setReviewMeta(updated);
          setSaveStatus("saved");
          return true;
        } catch (err) {
          dirtyRef.current = true;
          setSaveStatus("error");
          setSaveError(err?.message || "Failed to save.");
          return false;
        }
      };

      const p = run();
      savingPromiseRef.current = p;
      try {
        return await p;
      } finally {
        if (savingPromiseRef.current === p) {
          savingPromiseRef.current = null;
        }
      }
    },
    [
      canEdit,
      isSharedMode,
      shareToken,
      request,
      memberId,
      identity?.id,
      selectedReviewId,
      reviewMeta?.resumeAssetId,
      reviewMeta?.sourceReviewId,
      getDraftId,
    ],
  );

  const scheduleSave = useCallback(
    (summary = "Updated resume review") => {
      if (!canEdit) return;
      dirtyRef.current = true;
      dirtySummaryRef.current = summary;
      setSaveStatus("dirty");
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        void flushSave(summary);
      }, 800);
    },
    [canEdit, flushSave],
  );

  const applyReviewUpdate = useCallback(
    (updater, summary) => {
      setReviewState((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        return normalizeReviewState(next);
      });
      scheduleSave(summary);
    },
    [scheduleSave],
  );

  const handleClose = useCallback(async () => {
    if (savingPromiseRef.current) {
      await savingPromiseRef.current.catch(() => false);
    }
    if (dirtyRef.current) {
      const saved = await flushSave();
      if (
        !saved &&
        !window.confirm(
          "Your latest changes could not be saved. Discard your unsaved draft and close?",
        )
      ) {
        return;
      }
    }
    onClose?.();
  }, [flushSave, onClose]);

  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;
  const effectiveCanEditRef = useRef(effectiveCanEdit);
  effectiveCanEditRef.current = effectiveCanEdit;
  const applyReviewUpdateRef = useRef(applyReviewUpdate);
  applyReviewUpdateRef.current = applyReviewUpdate;
  const flushSaveRef = useRef(flushSave);
  flushSaveRef.current = flushSave;

  // Body scroll lock, focus restoration, Escape & Undo/Redo shortcuts
  useEffect(() => {
    const previous = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e) => {
      if (!workspaceRef.current || workspaceRef.current.hidden) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (pendingAnchorRef.current) {
          setPendingAnchor(null);
          return;
        }
        void handleCloseRef.current();
        return;
      }
      if (
        effectiveCanEditRef.current &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        const tag = document.activeElement?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
          const shortcutMap = {
            v: "select",
            p: "pen",
            h: "highlighter",
            a: "arrow",
            r: "rect",
            o: "ellipse",
            x: "crossout",
          };
          const nextTool = shortcutMap[e.key.toLowerCase()];
          if (nextTool) {
            e.preventDefault();
            setTool(nextTool);
            return;
          }
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (!effectiveCanEditRef.current) return;
        const tag = document.activeElement?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        e.preventDefault();
        const hist = strokeHistoryRef.current;
        if (e.shiftKey) {
          if (!hist.future.length) return;
          const next = redoStroke(hist);
          setStrokeHistory(next);
          applyReviewUpdateRef.current(
            (prev) => ({ ...prev, strokes: next.present }),
            "Redo markup",
          );
        } else {
          if (!hist.past.length) return;
          const next = undoStroke(hist);
          setStrokeHistory(next);
          applyReviewUpdateRef.current(
            (prev) => ({ ...prev, strokes: next.present }),
            "Undo markup",
          );
        }
      }
    };

    const onWindowBlur = () => {
      if (dirtyRef.current) void flushSaveRef.current();
    };

    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onWindowBlur);
      document.body.style.overflow = prevOverflow;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      resizerCleanupRef.current?.();
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    const dialog = viewportDialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [fits]);

  const fetchResumeVersion = useCallback(
    async (assetId, signal) => {
      if (!assetId) return null;
      const blob = await request(
        `/members/${memberId}/resume-review/pdf/${assetId}`,
        {
          userID: identity.id,
          signal,
          responseType: "blob",
        },
      );
      return new Uint8Array(await blob.arrayBuffer());
    },
    [request, memberId, identity?.id],
  );

  // Load the PDF identified by the review, never a separate mutable "current" PDF.
  useEffect(() => {
    if (!hasFit) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");

    async function load() {
      try {
        let meta;
        let pdfBuffer;
        if (isSharedMode) {
          const [m, buf] = await Promise.all([
            fetchWithOptionalAuth(`/resume-reviews/shared/${shareToken}`, {
              signal: controller.signal,
            }),
            fetchWithOptionalAuth(`/resume-reviews/shared/${shareToken}/pdf`, {
              responseType: "arrayBuffer",
              signal: controller.signal,
            }),
          ]);
          meta = m;
          pdfBuffer = new Uint8Array(buf);
        } else {
          meta = await request(`/members/${memberId}/resume-review`, {
            userID: identity.id,
            signal: controller.signal,
          });
          pdfBuffer = await fetchResumeVersion(
            meta?.resumeAssetId,
            controller.signal,
          );
        }
        if (controller.signal.aborted) return;

        const normalized = normalizeReviewState(meta?.annotationsJson);
        setReviewMeta(meta);
        setSelectedReviewId(meta?.id || "");
        omittedQuotesRef.current = meta?.omittedQuoteIds || [];
        setOmittedQuoteIds(omittedQuotesRef.current);
        latestVersionRef.current = meta?.version;
        setReviewState(normalized);
        setStrokeHistory(createStrokeHistory(normalized.strokes));
        setPdfBytes(pdfBuffer);
        setSaveStatus(meta?.id ? "saved" : "idle");
      } catch (err) {
        if (!controller.signal.aborted) {
          setLoadError(
            err?.message ||
              "Could not open this member's resume. Make sure they have uploaded a PDF.",
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [
    hasFit,
    isSharedMode,
    shareToken,
    memberId,
    identity?.id,
    request,
    fetchResumeVersion,
  ]);

  const handlePageItemsExtracted = useCallback((pageNumber, items, size) => {
    setExtractedPages((prev) => ({
      ...prev,
      [pageNumber]: {
        pageNumber,
        items,
        styles: size?.styles || {},
        pageWidth: size?.width || 612,
        pageHeight: size?.height || 792,
      },
    }));
  }, []);

  const xrayAnalysis = useMemo(() => {
    const pages = Object.values(extractedPages).sort(
      (a, b) => a.pageNumber - b.pageNumber,
    );
    if (!pages.length) return null;
    return analyzeAtsDocument(pages);
  }, [extractedPages]);

  const xrayView = useMemo(
    () => applyDismissals(xrayAnalysis, dismissedSuggestions),
    [xrayAnalysis, dismissedSuggestions],
  );

  // Suggestion ids are positions in the parsed text, so they are only valid
  // for the PDF they came from.
  const xrayRawText = xrayAnalysis?.rawText;
  useEffect(() => {
    setDismissedSuggestions([]);
    setXrayFocus(null);
  }, [xrayRawText]);

  const handleDismissSuggestion = useCallback((id) => {
    setDismissedSuggestions((prev) => [...prev, id]);
    setXrayFocus(null);
    setXrayPreview(null);
  }, []);
  const handleRestoreDismissed = useCallback(
    () => setDismissedSuggestions([]),
    [],
  );

  const handleTextSelected = useCallback((anchor) => {
    setPendingAnchor(anchor);
    setSelectionBody("");
    setSelectionTags([]);
    setShowRewriteBox(false);
    setRewriteSuggested(anchor?.quote?.exact || "");
  }, []);

  const submitSharedComment = useCallback(
    async (commentPayload) => {
      if (!canAddSharedComment || !shareToken || submittingSharedRef.current) {
        return;
      }
      submittingSharedRef.current = true;
      setSaveStatus("saving");
      setSaveError("");
      try {
        const updated = await fetchWithOptionalAuth(
          `/resume-reviews/shared/${shareToken}/comments`,
          {
            method: "POST",
            contentType: "application/json",
            body: JSON.stringify({ comment: commentPayload }),
          },
        );
        const normalized = normalizeReviewState(updated?.annotationsJson);
        setReviewMeta(updated);
        setReviewState(normalized);
        setSaveStatus("saved");
      } catch (err) {
        setSaveStatus("error");
        setSaveError(err?.message || "Could not add comment.");
      } finally {
        submittingSharedRef.current = false;
      }
    },
    [canAddSharedComment, shareToken],
  );

  const handleRespondToFeedback = useCallback(
    async (commentId, patch) => {
      const rid = selectedReviewId || reviewMetaIdRef.current || "";
      if (!canRespondToFeedback || !rid || respondingCommentRef.current) {
        return;
      }
      respondingCommentRef.current = true;
      setSaveStatus("saving");
      setSaveError("");
      try {
        const updated = await request(
          `/members/${memberId}/resume-review/respond?reviewId=${encodeURIComponent(rid)}`,
          {
            userID: identity.id,
            method: "POST",
            contentType: "application/json",
            body: JSON.stringify({ commentId, ...patch }),
          },
        );
        const normalized = normalizeReviewState(updated?.annotationsJson);
        latestVersionRef.current = updated?.version;
        setReviewMeta(updated);
        setReviewState(normalized);
        setSaveStatus("saved");
      } catch (err) {
        setSaveStatus("error");
        setSaveError(err?.message || "Could not save response.");
      } finally {
        respondingCommentRef.current = false;
      }
    },
    [canRespondToFeedback, selectedReviewId, request, memberId, identity?.id],
  );

  const submitAnchoredComment = () => {
    if (!pendingAnchor || !canComment) return;
    const defaultLabel = pendingAnchor.strokeTool
      ? `${pendingAnchor.strokeTool} markup`
      : "Highlight";
    const commentInput = {
      pageNumber: pendingAnchor.pageNumber,
      anchor: pendingAnchor,
      strokeId: pendingAnchor.strokeId || undefined,
      body:
        selectionBody.trim() ||
        (showRewriteBox ? "Suggested rewrite" : defaultLabel),
      tags: selectionTags,
      rewrite:
        showRewriteBox && rewriteSuggested.trim()
          ? {
              original: pendingAnchor.quote?.exact || "",
              suggested: rewriteSuggested.trim(),
            }
          : null,
      isActionItem: true,
      authorId: identity?.id || "shared",
      authorName: reviewMeta?.viewer?.name || "Guest reviewer",
    };
    if (canAddSharedComment) {
      void submitSharedComment(commentInput);
      setActiveTab("comments");
      setPendingAnchor(null);
      window.getSelection?.()?.removeAllRanges?.();
      return;
    }
    applyReviewUpdate(
      (prev) => addComment(prev, commentInput),
      "Added comment",
    );
    setActiveCommentId(null);
    setActiveTab("comments");
    setPendingAnchor(null);
    window.getSelection?.()?.removeAllRanges?.();
  };

  const handleCommitStroke = useCallback(
    (strokeInput) => {
      if (!canEdit) return;
      const strokeWithId = {
        ...strokeInput,
        id: `stk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        authorId: identity?.id || "reviewer",
        createdAt: new Date().toISOString(),
      };
      const next = commitStroke(strokeHistoryRef.current, strokeWithId);
      setStrokeHistory(next);
      applyReviewUpdate(
        (prev) => ({ ...prev, strokes: next.present }),
        `Added ${strokeInput.tool} markup`,
      );
      setPendingAnchor({
        pageNumber: strokeInput.pageNumber || 1,
        rects: [strokeToNormalizedRect(strokeInput)],
        strokeId: strokeWithId.id,
        strokeTool: strokeInput.tool,
        quote: { exact: "" },
      });
      setSelectionBody("");
      setSelectionTags([]);
      setShowRewriteBox(false);
      setRewriteSuggested("");
    },
    [canEdit, identity?.id, applyReviewUpdate],
  );

  const handleDeleteStroke = useCallback(
    (strokeId) => {
      if (!canEdit) return;
      const hist = strokeHistoryRef.current;
      const nextStrokes = deleteStroke(
        { ...latestStateRef.current, strokes: hist.present },
        strokeId,
      ).strokes;
      setStrokeHistory({
        past: [...hist.past, hist.present],
        present: nextStrokes,
        future: [],
      });
      applyReviewUpdate(
        (prev) => ({ ...prev, strokes: nextStrokes }),
        "Removed markup",
      );
    },
    [canEdit, applyReviewUpdate],
  );

  const handleClearStrokes = useCallback(() => {
    if (!canEdit) return;
    const hist = strokeHistoryRef.current;
    setStrokeHistory({
      past: [...hist.past, hist.present],
      present: [],
      future: [],
    });
    applyReviewUpdate((prev) => clearStrokes(prev), "Cleared drawings");
  }, [canEdit, applyReviewUpdate]);

  const handleRestoreRevision = async (revId) => {
    if (!canEdit || isSharedMode || restoringRevisionId) return;
    if (dirtyRef.current) {
      const saved = await flushSave();
      if (
        !saved &&
        !window.confirm(
          "Your latest changes could not be saved. Discard your unsaved draft and restore this snapshot?",
        )
      ) {
        return;
      }
    }
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setRestoringRevisionId(revId);
    try {
      const restored = await request(
        `/members/${memberId}/resume-review/restore/${revId}`,
        { userID: identity.id, method: "POST" },
      );
      const normalized = normalizeReviewState(restored?.annotationsJson);
      dirtyRef.current = false;
      latestVersionRef.current = restored?.version;
      setReviewMeta(restored);
      setReviewState(normalized);
      setStrokeHistory(createStrokeHistory(normalized.strokes));
      setSaveStatus("saved");
    } catch (err) {
      setSaveStatus("error");
      setSaveError(err?.message || "Could not restore snapshot.");
    } finally {
      setRestoringRevisionId("");
    }
  };

  const handleUpdateShare = async (permission) => {
    const rid = selectedReviewId || reviewMeta?.id || "";
    const query = rid ? `?reviewId=${encodeURIComponent(rid)}` : "";
    const res = await request(
      `/members/${memberId}/resume-review/share${query}`,
      {
        userID: identity.id,
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({ sharePermission: permission }),
      },
    );
    setReviewMeta((prev) => (prev ? { ...prev, ...res } : prev));
  };

  const applyLoadedReview = (meta) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const normalized = normalizeReviewState(meta?.annotationsJson);
    dirtyRef.current = false;
    draftIdRef.current = "";
    reviewMetaIdRef.current = meta?.id || "";
    omittedQuotesRef.current = meta?.omittedQuoteIds || [];
    setOmittedQuoteIds(omittedQuotesRef.current);
    latestVersionRef.current = meta?.version;
    setReviewMeta(meta);
    setSelectedReviewId(meta?.id || "");
    setReviewState(normalized);
    setStrokeHistory(createStrokeHistory(normalized.strokes));
    setViewingArchivePdf(null);
    setComparingArchive(null);
    setExtractedPages({});
    setActiveCommentId(null);
    setPendingAnchor(null);
    setSaveStatus("idle");
    setSaveError("");
  };

  const handleSelectReview = async (nextReviewId) => {
    if (
      (nextReviewId &&
        nextReviewId === selectedReviewId &&
        !viewingArchivePdf) ||
      isSharedMode ||
      loading
    )
      return;
    if (dirtyRef.current) {
      const saved = await flushSave();
      if (
        !saved &&
        !window.confirm(
          "Your latest changes could not be saved. Discard your unsaved draft and switch reviews?",
        )
      ) {
        return;
      }
    }
    setLoading(true);
    try {
      const query = nextReviewId
        ? `?reviewId=${encodeURIComponent(nextReviewId)}`
        : "";
      const meta = await request(`/members/${memberId}/resume-review${query}`, {
        userID: identity.id,
      });
      const bytes = await fetchResumeVersion(meta?.resumeAssetId);
      setPdfBytes(bytes);
      applyLoadedReview(meta);
      setActiveTab("comments");
    } catch (err) {
      setSaveStatus("error");
      setSaveError(err?.message || "Could not switch review.");
    } finally {
      setLoading(false);
    }
  };

  const handleCreateNewReview = async () => {
    if (
      !identity?.id ||
      isSharedMode ||
      creatingReview ||
      loading ||
      !reviewMeta?.currentResumeAssetId
    )
      return;
    if (dirtyRef.current) {
      const saved = await flushSave();
      if (
        !saved &&
        !window.confirm(
          "Your latest changes could not be saved. Discard your unsaved draft and start a new review?",
        )
      ) {
        return;
      }
    }
    setCreatingReview(true);
    try {
      const created = await request(`/members/${memberId}/resume-review/new`, {
        userID: identity.id,
        method: "POST",
      });
      setPdfBytes(await fetchResumeVersion(created.resumeAssetId));
      applyLoadedReview(created);
    } catch (err) {
      setSaveStatus("error");
      setSaveError(err?.message || "Could not create new review.");
    } finally {
      setCreatingReview(false);
    }
  };

  const handleForkReview = async () => {
    const rid = selectedReviewId || reviewMeta?.id || "";
    if (!canForkReview || !rid || creatingReview) return;
    setCreatingReview(true);
    try {
      const forked = await request(
        `/members/${memberId}/resume-review/fork/${encodeURIComponent(rid)}`,
        {
          userID: identity.id,
          method: "POST",
        },
      );
      applyLoadedReview(forked);
    } catch (err) {
      setSaveStatus("error");
      setSaveError(err?.message || "Could not continue from this review.");
    } finally {
      setCreatingReview(false);
    }
  };

  const handleDeleteReview = async () => {
    const rid =
      viewingArchivePdf?.id || selectedReviewId || reviewMeta?.id || "";
    if (!canDeleteReview || deletingReview || !rid) return;
    if (!window.confirm("Delete this review and its feedback?")) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    dirtyRef.current = false;
    setDeletingReview(true);
    try {
      await request(
        viewingArchivePdf
          ? `/members/${memberId}/resume-review/archives/${encodeURIComponent(rid)}`
          : `/members/${memberId}/resume-review?reviewId=${encodeURIComponent(rid)}`,
        {
          userID: identity.id,
          method: "DELETE",
          responseType: "empty",
        },
      );
      const nextReview = await request(`/members/${memberId}/resume-review`, {
        userID: identity.id,
      });
      setPdfBytes(await fetchResumeVersion(nextReview?.resumeAssetId));
      applyLoadedReview(nextReview);
    } catch (err) {
      setSaveStatus("error");
      setSaveError(err?.message || "Could not delete review.");
    } finally {
      setDeletingReview(false);
    }
  };

  const handleCompareArchive = async (archiveId) => {
    if (!archiveId || isSharedMode || !memberId || !identity?.id) return;
    if (comparingArchive?.id === archiveId) {
      setComparingArchive(null);
      return;
    }
    setLoadingArchiveId(archiveId);
    try {
      const detail = await request(
        `/members/${memberId}/resume-review/archives/${archiveId}`,
        { userID: identity.id },
      );
      setComparingArchive({
        ...detail,
        annotations: normalizeReviewState(detail?.annotationsJson),
      });
      setViewingArchivePdf(null);
      setActiveTab("comments");
    } catch (err) {
      setSaveStatus("error");
      setSaveError(err?.message || "Could not load archived comments.");
    } finally {
      setLoadingArchiveId("");
    }
  };

  const handleViewArchivePdf = async (archiveId) => {
    if (!archiveId || isSharedMode || !memberId || !identity?.id) return;
    if (viewingArchivePdf?.id === archiveId) {
      setViewingArchivePdf(null);
      return;
    }
    setLoadingArchiveId(archiveId);
    try {
      const [detail, blob] = await Promise.all([
        request(`/members/${memberId}/resume-review/archives/${archiveId}`, {
          userID: identity.id,
        }),
        request(
          `/members/${memberId}/resume-review/archives/${archiveId}/pdf`,
          { userID: identity.id, responseType: "blob" },
        ),
      ]);
      const buf = await blob.arrayBuffer();
      setViewingArchivePdf({
        ...detail,
        pdfBytes: new Uint8Array(buf),
        annotations: normalizeReviewState(detail?.annotationsJson),
      });
      setActiveTab("comments");
    } catch (err) {
      setSaveStatus("error");
      setSaveError(err?.message || "Could not load archived PDF.");
    } finally {
      setLoadingArchiveId("");
    }
  };

  const displayedPdfBytes = viewingArchivePdf?.pdfBytes || pdfBytes;
  useEffect(() => {
    setExtractedPages({});
  }, [displayedPdfBytes]);
  const displayedReviewState = useMemo(
    () =>
      viewingArchivePdf?.annotations ||
      displayQuotedFeedback(reviewState, reviewMeta?.quotes, omittedQuoteIds),
    [viewingArchivePdf, reviewState, reviewMeta?.quotes, omittedQuoteIds],
  );
  const displayedAudio = viewingArchivePdf
    ? []
    : (reviewMeta?.audioNotes || []).filter(
        (note) =>
          !note.quoted ||
          !(
            omittedQuoteIds.includes(note.id) ||
            omittedQuoteIds.includes(note.commentId)
          ),
      );
  const handleOmitQuote = (id) => {
    omittedQuotesRef.current = [...omittedQuotesRef.current, id];
    setOmittedQuoteIds(omittedQuotesRef.current);
    scheduleSave("Omitted quoted feedback");
  };
  const handleAudioUploaded = async (note) => {
    const activeReview = reviewMetaIdRef.current;
    if (!activeReview && note.reviewId) {
      try {
        const meta = await request(
          `/members/${memberId}/resume-review?reviewId=${encodeURIComponent(note.reviewId)}`,
          { userID: identity.id },
        );
        if (!reviewMetaIdRef.current) {
          latestVersionRef.current = meta.version;
          reviewMetaIdRef.current = meta.id;
          setSelectedReviewId(meta.id);
          setReviewMeta(meta);
          setSaveStatus("saved");
          if (omittedQuotesRef.current.length > 0)
            scheduleSave("Omitted quoted feedback");
          return;
        }
      } catch (err) {
        setSaveError(err.message);
      }
    }
    setReviewMeta((prev) => {
      if (
        !prev ||
        prev.id !== note.reviewId ||
        prev.audioNotes?.some(({ id }) => id === note.id)
      )
        return prev;
      return { ...prev, audioNotes: [...(prev.audioNotes || []), note] };
    });
  };

  const candidateDisplayName =
    reviewMeta?.candidateName || memberName || "Candidate";

  useEffect(() => {
    if (!hasFit) return;
    const prevTitle = document.title;
    document.title = `Resume Review: ${candidateDisplayName} | PittCSC`;
    return () => {
      document.title = prevTitle;
    };
  }, [hasFit, candidateDisplayName]);

  const workspace = hasFit && (
    <div
      ref={workspaceRef}
      className="csc-resume-review-backdrop"
      hidden={!fits}
      onClick={(e) => {
        if (e.target === e.currentTarget) void handleClose();
      }}
    >
      <div
        className="csc-resume-review-modal"
        data-theme={theme}
        role="dialog"
        aria-modal="true"
        aria-label={`Resume Review: ${candidateDisplayName}`}
      >
        <header className="csc-rr-header">
          <div className="csc-rr-header-left">
            {backLabel && (
              <button
                type="button"
                className="csc-rr-btn"
                style={{ height: 30, fontSize: "0.8rem" }}
                onClick={() => void handleClose()}
              >
                <FontAwesomeIcon icon={faArrowLeft} />
                {backLabel}
              </button>
            )}
            <h2 className="csc-rr-title">
              Resume Review: {candidateDisplayName}
            </h2>
            {!isSharedMode && reviewMeta && (
              <div className="flex items-center gap-1.5">
                {Array.isArray(reviewMeta.reviews) &&
                  reviewMeta.reviews.length > 0 && (
                    <select
                      className="csc-rr-select"
                      aria-label="Select resume review thread"
                      value={selectedReviewId || reviewMeta.id || ""}
                      disabled={loading || creatingReview || deletingReview}
                      onChange={(e) => void handleSelectReview(e.target.value)}
                    >
                      <option value="">
                        {reviewMeta.currentResumeAssetId
                          ? "Current resume"
                          : "Review history"}
                      </option>
                      {reviewMeta.reviews.map((rev, idx) => (
                        <option key={rev.id} value={rev.id}>
                          {rev.title || `Review #${idx + 1}`} (
                          {rev.commentCount} comments)
                          {rev.resumeAssetId !== reviewMeta.currentResumeAssetId
                            ? " · Earlier resume"
                            : ""}
                        </option>
                      ))}
                    </select>
                  )}
                {identity?.id && reviewMeta.currentResumeAssetId && (
                  <button
                    type="button"
                    className="csc-rr-btn"
                    style={{ height: 30, fontSize: "0.75rem" }}
                    disabled={loading || creatingReview || deletingReview}
                    onClick={() => void handleCreateNewReview()}
                    title="Start a brand new review on top of a clean resume"
                  >
                    {creatingReview ? "Creating…" : "+ New Review"}
                  </button>
                )}
                {canForkReview && (
                  <button
                    type="button"
                    className="csc-rr-btn is-subtle"
                    style={{ height: 30, fontSize: "0.75rem" }}
                    disabled={creatingReview || deletingReview}
                    onClick={() => void handleForkReview()}
                    title="Create your own copy of this review with all existing comments and annotations"
                  >
                    Build on this review
                  </button>
                )}
                {canDeleteReview && (
                  <button
                    type="button"
                    className="csc-rr-btn is-icon is-danger"
                    style={{ width: 30, height: 30 }}
                    disabled={creatingReview || deletingReview}
                    onClick={() => void handleDeleteReview()}
                    title="Delete this review"
                    aria-label="Delete this review"
                  >
                    <FontAwesomeIcon icon={faTrashCan} />
                  </button>
                )}
              </div>
            )}
            {isSharedMode && (
              <span className="csc-rr-meta-status">
                {!canAddSharedComment && <FontAwesomeIcon icon={faLock} />}
                {canAddSharedComment ? "Comment only" : "View only"}
              </span>
            )}
            {saveError && (
              <span className="csc-rr-meta-status is-error" role="alert">
                {saveError}
                {dirtyRef.current && (
                  <button
                    type="button"
                    className="csc-rr-btn is-subtle"
                    onClick={() =>
                      void navigator.clipboard.writeText(
                        latestStateRef.current.comments
                          .map((comment) =>
                            [comment.body, comment.rewrite?.suggested]
                              .filter(Boolean)
                              .join("\n"),
                          )
                          .filter(Boolean)
                          .join("\n\n"),
                      )
                    }
                  >
                    Copy draft text
                  </button>
                )}
              </span>
            )}
            {!isSharedMode &&
              reviewMeta?.id &&
              (!isCreator || !onCurrentResume) && (
                <span className="csc-rr-meta-status">
                  <FontAwesomeIcon icon={faLock} />
                  Read only
                  {reviewMeta?.createdByName
                    ? ` · by ${reviewMeta.createdByName}`
                    : ""}
                </span>
              )}
            {(canEdit || canAddSharedComment || canRespondToFeedback) && (
              <span
                className={`csc-rr-meta-status ${
                  saveStatus === "saving" || saveStatus === "dirty"
                    ? "is-saving"
                    : saveStatus === "saved"
                      ? "is-saved"
                      : saveStatus === "error"
                        ? "is-error"
                        : ""
                }`}
                title={saveError || undefined}
              >
                <span className="csc-rr-status-dot" aria-hidden="true" />
                {saveStatus === "saving"
                  ? "Saving…"
                  : saveStatus === "dirty"
                    ? "Unsaved"
                    : saveStatus === "saved"
                      ? `Saved${reviewMeta?.version ? ` v${reviewMeta.version}` : ""}`
                      : saveStatus === "error"
                        ? "Save failed"
                        : "Ready"}
              </span>
            )}
          </div>

          {effectiveCanEdit && (
            <MarkupToolbar
              tool={effectiveCanEdit ? tool : "select"}
              onToolChange={setTool}
              color={color}
              onColorChange={(next) => {
                setColor(next);
                // Picking a color means the reviewer wants to draw.
                if (tool === "select") setTool("pen");
              }}
              strokeWidth={strokeWidth}
              onStrokeWidthChange={setStrokeWidth}
              canEdit={effectiveCanEdit}
              canUndo={strokeHistory.past.length > 0}
              canRedo={strokeHistory.future.length > 0}
              onUndo={() =>
                setStrokeHistory((hist) => {
                  const next = undoStroke(hist);
                  applyReviewUpdate(
                    (prev) => ({ ...prev, strokes: next.present }),
                    "Undo markup",
                  );
                  return next;
                })
              }
              onRedo={() =>
                setStrokeHistory((hist) => {
                  const next = redoStroke(hist);
                  applyReviewUpdate(
                    (prev) => ({ ...prev, strokes: next.present }),
                    "Redo markup",
                  );
                  return next;
                })
              }
              onClearStrokes={handleClearStrokes}
              hasStrokes={reviewState.strokes.length > 0}
            />
          )}

          <div className="csc-rr-header-actions">
            <ShareAndExportBar
              pdfBytes={displayedPdfBytes}
              reviewState={displayedReviewState}
              candidateName={candidateDisplayName}
              canManageShare={canManageShare}
              sharePermission={reviewMeta?.sharePermission || "none"}
              shareToken={reviewMeta?.shareToken || ""}
              onUpdateShare={handleUpdateShare}
              initialOpenShare={initialOpenShare}
              visible={fits}
            />
            {sidebarCollapsed && (
              <button
                type="button"
                className="csc-rr-btn"
                onClick={() => setSidebarCollapsed(false)}
              >
                Show panel
              </button>
            )}
            <button
              type="button"
              className="csc-rr-btn"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              title="Toggle Dark / Light theme"
            >
              <FontAwesomeIcon icon={theme === "dark" ? faSun : faMoon} />
              {theme === "dark" ? "Light" : "Dark"}
            </button>
            <button
              type="button"
              className="csc-rr-btn is-icon"
              onClick={() => void handleClose()}
              aria-label="Close resume review"
            >
              <FontAwesomeIcon icon={faXmark} />
            </button>
          </div>
        </header>

        <div
          className={`csc-rr-body ${sidebarSide === "left" ? "is-sidebar-left" : ""} ${
            sidebarCollapsed ? "is-sidebar-collapsed" : ""
          }`}
          style={{ "--rr-sidebar-width": `${sidebarWidth}px` }}
        >
          {loading ? (
            <div className="csc-rr-stage">
              <div className="csc-rr-empty" role="status">
                Loading resume and collaborative annotations…
              </div>
            </div>
          ) : loadError ? (
            <div className="csc-rr-stage">
              <div className="csc-rr-empty" role="alert">
                {loadError}
              </div>
            </div>
          ) : !displayedPdfBytes ? (
            <div className="csc-rr-stage">
              <div className="csc-rr-empty" role="status">
                {reviewMeta?.id
                  ? "The original PDF is unavailable for this review."
                  : "No current resume. You can still open previous reviews."}
              </div>
            </div>
          ) : (
            <PdfCanvasViewer
              pdfBytes={displayedPdfBytes}
              zoomMode={zoomMode}
              onZoomModeChange={setZoomMode}
              tool={effectiveCanEdit ? tool : "select"}
              color={color}
              strokeWidth={strokeWidth}
              canEdit={effectiveCanEdit}
              canSelectText={canComment}
              comments={displayedReviewState.comments}
              strokes={displayedReviewState.strokes}
              xrayMode={xrayMode}
              xrayPages={xrayView?.pages}
              xrayFocus={xrayFocus}
              xrayPreview={xrayPreview}
              activeCommentId={activeCommentId}
              onSelectComment={(id) => {
                setActiveCommentId(id);
                setActiveTab("comments");
              }}
              onTextSelected={handleTextSelected}
              onCommitStroke={handleCommitStroke}
              onDeleteStroke={(id) => {
                if (
                  displayedReviewState.strokes.some(
                    (stroke) => stroke.id === id && stroke.quoted,
                  )
                ) {
                  handleOmitQuote(id);
                } else {
                  handleDeleteStroke(id);
                }
              }}
              onPageItemsExtracted={handlePageItemsExtracted}
            >
              {viewingArchivePdf && (
                <div
                  className="csc-rr-selection-popover"
                  style={{
                    top: "0.75rem",
                    bottom: "auto",
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                  role="status"
                >
                  <span
                    className="text-xs"
                    style={{ color: "var(--rr-muted)" }}
                  >
                    Viewing archived resume (v{viewingArchivePdf.version}) ·
                    Read-only
                  </span>
                  <button
                    type="button"
                    className="csc-rr-btn is-subtle"
                    style={{ height: 26, fontSize: "0.75rem" }}
                    onClick={() => setViewingArchivePdf(null)}
                  >
                    Back to current
                  </button>
                </div>
              )}
              {pendingAnchor && canComment && (
                <div
                  className="csc-rr-selection-popover"
                  role="region"
                  aria-label="Annotate selection or markup"
                >
                  {pendingAnchor.quote?.exact ? (
                    <blockquote className="csc-rr-selection-quote">
                      “{pendingAnchor.quote.exact}”
                    </blockquote>
                  ) : pendingAnchor.strokeTool ? (
                    <div
                      className="text-xs font-semibold"
                      style={{ color: "var(--rr-muted)" }}
                    >
                      Attached to {pendingAnchor.strokeTool} (p.
                      {pendingAnchor.pageNumber})
                    </div>
                  ) : null}
                  <div className="csc-rr-tags">
                    {RUBRIC_TAGS.map((tag) => {
                      const active = selectionTags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          className={`csc-rr-tag ${active ? "is-selected" : ""}`}
                          onClick={() =>
                            setSelectionTags((cur) =>
                              cur.includes(tag)
                                ? cur.filter((t) => t !== tag)
                                : [...cur, tag],
                            )
                          }
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                  <textarea
                    className="csc-rr-textarea"
                    placeholder="Add feedback on this bullet… (Cmd/Ctrl+Enter to save)"
                    value={selectionBody}
                    onChange={(e) => setSelectionBody(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        submitAnchoredComment();
                      }
                    }}
                  />
                  {showRewriteBox && (
                    <textarea
                      className="csc-rr-textarea"
                      placeholder="Suggest a stronger rewrite…"
                      value={rewriteSuggested}
                      onChange={(e) => setRewriteSuggested(e.target.value)}
                    />
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      className={`csc-rr-btn ${showRewriteBox ? "is-active" : ""}`}
                      onClick={() => setShowRewriteBox((v) => !v)}
                    >
                      <FontAwesomeIcon icon={faPen} />
                      {showRewriteBox
                        ? "Hide edit"
                        : pendingAnchor.quote?.exact
                          ? "Autofill with highlighted"
                          : "Propose edit"}
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="csc-rr-btn"
                        onClick={() => setPendingAnchor(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="csc-rr-btn is-primary"
                        onClick={submitAnchoredComment}
                      >
                        <FontAwesomeIcon icon={faCommentMedical} />
                        Add Comment
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </PdfCanvasViewer>
          )}

          <div
            className="csc-rr-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize review panel"
            title="Drag to resize panel"
            onPointerDown={(e) => {
              e.preventDefault();
              resizerCleanupRef.current?.();
              const startX = e.clientX;
              const startWidth = sidebarWidth;
              const onMove = (ev) => {
                const delta =
                  sidebarSide === "left"
                    ? ev.clientX - startX
                    : startX - ev.clientX;
                setSidebarWidth(
                  Math.max(280, Math.min(640, startWidth + delta)),
                );
              };
              const cleanup = () => {
                window.removeEventListener("pointermove", onMove);
                window.removeEventListener("pointerup", cleanup);
                window.removeEventListener("pointercancel", cleanup);
                resizerCleanupRef.current = null;
              };
              resizerCleanupRef.current = cleanup;
              window.addEventListener("pointermove", onMove);
              window.addEventListener("pointerup", cleanup);
              window.addEventListener("pointercancel", cleanup);
            }}
          />

          <ReviewSidebar
            activeTab={activeTab}
            onTabChange={setActiveTab}
            sidebarSide={sidebarSide}
            onToggleSidebarSide={() =>
              setSidebarSide((s) => (s === "right" ? "left" : "right"))
            }
            reviewState={displayedReviewState}
            activeCommentId={activeCommentId}
            onSelectComment={setActiveCommentId}
            canEdit={effectiveCanEdit}
            canComment={canComment}
            canRespond={canRespondToFeedback}
            onAddGeneralComment={(input) => {
              const payload = {
                ...input,
                authorId: identity?.id || "shared",
                authorName: reviewMeta?.viewer?.name || "Guest reviewer",
              };
              if (canAddSharedComment) {
                void submitSharedComment(payload);
                return;
              }
              applyReviewUpdate(
                (prev) => addComment(prev, payload),
                "Added note",
              );
            }}
            onUpdateComment={(id, patch) =>
              applyReviewUpdate(
                (prev) => updateComment(prev, id, patch),
                "Updated comment",
              )
            }
            onDeleteComment={(id) =>
              applyReviewUpdate(
                (prev) => deleteComment(prev, id),
                "Deleted comment",
              )
            }
            onToggleResolved={(id) => {
              if (!effectiveCanEdit && canRespondToFeedback) {
                const target = (reviewState.comments || []).find(
                  (c) => c.id === id,
                );
                void handleRespondToFeedback(id, {
                  resolved: !Boolean(target?.resolved),
                });
                return;
              }
              applyReviewUpdate(
                (prev) => toggleCommentResolved(prev, id),
                "Toggled resolved",
              );
            }}
            onAcceptRewrite={(id) => {
              if (!effectiveCanEdit && canRespondToFeedback) {
                void handleRespondToFeedback(id, {
                  rewriteDecision: "accepted",
                });
                return;
              }
              applyReviewUpdate(
                (prev) => acceptRewrite(prev, id),
                "Accepted rewrite",
              );
            }}
            onRejectRewrite={(id) => {
              if (!effectiveCanEdit && canRespondToFeedback) {
                void handleRespondToFeedback(id, {
                  rewriteDecision: "rejected",
                });
                return;
              }
              applyReviewUpdate(
                (prev) => rejectRewrite(prev, id),
                "Rejected rewrite",
              );
            }}
            onResetRewrite={(id) => {
              if (!effectiveCanEdit && canRespondToFeedback) {
                void handleRespondToFeedback(id, {
                  rewriteDecision: "pending",
                });
                return;
              }
              applyReviewUpdate(
                (prev) => resetRewrite(prev, id),
                "Reset rewrite",
              );
            }}
            xrayMode={xrayMode}
            onToggleXrayMode={setXrayMode}
            xrayAnalysis={xrayAnalysis}
            xrayView={xrayView}
            xrayFocus={xrayFocus}
            onFocusXrayLines={setXrayFocus}
            onPreviewXrayLines={setXrayPreview}
            onDismissSuggestion={handleDismissSuggestion}
            onRestoreDismissed={handleRestoreDismissed}
            onCollapse={() => setSidebarCollapsed(true)}
            revisions={reviewMeta?.revisions || []}
            reviews={reviewMeta?.reviews || []}
            onSelectReview={handleSelectReview}
            onRestoreRevision={handleRestoreRevision}
            restoringRevisionId={restoringRevisionId}
            archives={reviewMeta?.archives || []}
            comparingArchive={comparingArchive}
            onCompareArchive={handleCompareArchive}
            onClearCompareArchive={() => setComparingArchive(null)}
            onViewArchivePdf={handleViewArchivePdf}
            viewingArchiveId={viewingArchivePdf?.id || ""}
            loadingArchiveId={loadingArchiveId}
            currentRawText={xrayAnalysis?.rawText || ""}
            candidateUserId={reviewMeta?.candidateUserId || memberId}
            reviewId={selectedReviewId || reviewMeta?.id || ""}
            shareToken={shareToken || ""}
            audioNotes={displayedAudio}
            onAudioUploaded={handleAudioUploaded}
            resumeAssetId={reviewMeta?.resumeAssetId}
            sourceReviewId={reviewMeta?.sourceReviewId}
            onOmitQuote={handleOmitQuote}
            reviewers={reviewMeta?.authors}
            viewer={reviewMeta?.viewer}
            reviewAuthorId={
              viewingArchivePdf
                ? viewingArchivePdf.createdBy
                : reviewMeta?.createdBy
            }
            reviewAuthorName={
              viewingArchivePdf
                ? viewingArchivePdf.createdByName
                : reviewMeta?.createdByName
            }
            getDraftId={getDraftId}
            request={request}
            userID={identity?.id}
            isSharedMode={isSharedMode}
          />
        </div>
      </div>
    </div>
  );

  return (
    <>
      {workspace}
      {fits === false && (
        <dialog
          ref={viewportDialogRef}
          className="csc-rr-viewport-dialog"
          aria-labelledby={viewportTitleID}
          aria-describedby={`${viewportTitleID}-message`}
          onCancel={(event) => {
            event.preventDefault();
            void handleClose();
          }}
        >
          <h2 id={viewportTitleID}>Resume Review</h2>
          <p id={`${viewportTitleID}-message`}>{resumeReviewViewportMessage}</p>
          <button type="button" onClick={() => void handleClose()}>
            Close
          </button>
        </dialog>
      )}
    </>
  );
}
