import React, { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faCheck,
  faCopy,
  faDownload,
  faFileLines,
  faFilePdf,
  faLink,
  faShareNodes,
} from "@fortawesome/free-solid-svg-icons";
import {
  exportActionChecklistMarkdown,
  exportAnnotatedPdf,
  exportCleanRewriteDiff,
} from "../../lib/resume-review/export-review.mjs";

function triggerDownload(blob, filename) {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeSlug(name) {
  return (
    String(name || "candidate")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "candidate"
  );
}

export default function ShareAndExportBar({
  pdfBytes,
  reviewState,
  candidateName,
  canManageShare,
  sharePermission,
  shareToken,
  onUpdateShare,
  initialOpenShare = false,
  visible,
}) {
  const [openMenu, setOpenMenu] = useState(
    initialOpenShare && canManageShare ? "share" : null,
  );
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (initialOpenShare && canManageShare && !autoOpenedRef.current) {
      autoOpenedRef.current = true;
      setOpenMenu("share");
    }
  }, [initialOpenShare, canManageShare]);
  const [exporting, setExporting] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedDiff, setCopiedDiff] = useState(false);
  const [diffText, setDiffText] = useState("");
  const [error, setError] = useState("");
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!visible || !openMenu) return undefined;
    const onPointerDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpenMenu(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [visible, openMenu]);

  const shareUrl =
    typeof window !== "undefined" && shareToken
      ? `${window.location.origin}/dashboard/resume-review/${shareToken}`
      : "";

  const handleAnnotatedPdf = async () => {
    if (!pdfBytes || exporting) return;
    setExporting(true);
    setError("");
    try {
      const bytes = await exportAnnotatedPdf(pdfBytes, reviewState, {
        candidateName,
      });
      triggerDownload(
        new Blob([bytes], { type: "application/pdf" }),
        `${safeSlug(candidateName)}-annotated-resume.pdf`,
      );
      setOpenMenu(null);
    } catch (err) {
      setError(err?.message || "Could not export annotated PDF.");
    } finally {
      setExporting(false);
    }
  };

  const handleMarkdownExport = () => {
    const md = exportActionChecklistMarkdown(reviewState, candidateName);
    triggerDownload(
      new Blob([md], { type: "text/markdown;charset=utf-8" }),
      `${safeSlug(candidateName)}-review-checklist.md`,
    );
    setOpenMenu(null);
  };

  const handleOpenDiff = () => {
    setDiffText(exportCleanRewriteDiff(reviewState));
    setOpenMenu("diff");
  };

  const handleCopy = async (text, setFlag) => {
    if (!text || typeof navigator === "undefined") return;
    await navigator.clipboard?.writeText(text);
    setFlag(true);
    setTimeout(() => setFlag(false), 1800);
  };

  const handleShareChange = async (permission) => {
    if (!onUpdateShare || shareBusy) return;
    setShareBusy(true);
    setError("");
    try {
      await onUpdateShare(permission);
    } catch (err) {
      setError(err?.message || "Could not update share link.");
    } finally {
      setShareBusy(false);
    }
  };

  return (
    <div ref={wrapRef} className="flex items-center gap-2">
      <div className="csc-rr-popover-wrap">
        <button
          type="button"
          className={`csc-rr-btn ${openMenu === "export" || openMenu === "diff" ? "is-active" : ""}`}
          onClick={() =>
            setOpenMenu((cur) => (cur === "export" ? null : "export"))
          }
        >
          <FontAwesomeIcon icon={faDownload} />
          Export
        </button>

        {openMenu === "export" && (
          <div className="csc-rr-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              className="csc-rr-menu-item"
              onClick={handleAnnotatedPdf}
              disabled={!pdfBytes || exporting}
            >
              <span className="flex items-center gap-2.5">
                <FontAwesomeIcon
                  icon={faFilePdf}
                  style={{ color: "var(--rr-muted)" }}
                />
                {exporting ? "Building PDF…" : "Annotated PDF"}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="csc-rr-menu-item"
              onClick={handleMarkdownExport}
            >
              <span className="flex items-center gap-2.5">
                <FontAwesomeIcon
                  icon={faFileLines}
                  style={{ color: "var(--rr-muted)" }}
                />
                Action checklist
              </span>
            </button>
            <div className="csc-rr-menu-sep" role="separator" />
            <button
              type="button"
              role="menuitem"
              className="csc-rr-menu-item"
              onClick={handleOpenDiff}
            >
              <span className="flex items-center gap-2.5">
                <FontAwesomeIcon
                  icon={faCopy}
                  style={{ color: "var(--rr-muted)" }}
                />
                Copy suggested rewrites
              </span>
            </button>
            {error && (
              <p
                className="m-0 px-2 py-1 text-xs"
                style={{ color: "var(--rr-danger)" }}
              >
                {error}
              </p>
            )}
          </div>
        )}

        {openMenu === "diff" && (
          <div className="csc-rr-popover" style={{ width: 340 }}>
            <div className="csc-rr-section-head">
              <span>Clean Rewrite Diff</span>
              <button
                type="button"
                className="csc-rr-btn"
                style={{ height: 24, fontSize: "0.72rem" }}
                onClick={() => handleCopy(diffText, setCopiedDiff)}
              >
                <FontAwesomeIcon icon={copiedDiff ? faCheck : faCopy} />
                {copiedDiff ? "Copied" : "Copy"}
              </button>
            </div>
            <pre
              className="m-0 max-h-60 overflow-auto whitespace-pre-wrap rounded p-2 text-xs"
              style={{
                background: "var(--rr-bg)",
                border: "1px solid var(--rr-border)",
              }}
            >
              {diffText}
            </pre>
            <button
              type="button"
              className="csc-rr-btn is-subtle"
              onClick={() => setOpenMenu(null)}
            >
              Close
            </button>
          </div>
        )}
      </div>

      {canManageShare && (
        <div className="csc-rr-popover-wrap">
          <button
            type="button"
            className={`csc-rr-btn ${openMenu === "share" ? "is-active" : ""}`}
            onClick={() =>
              setOpenMenu((cur) => (cur === "share" ? null : "share"))
            }
          >
            <FontAwesomeIcon icon={faShareNodes} />
            Share
          </button>

          {openMenu === "share" && (
            <div className="csc-rr-menu" style={{ minWidth: 250 }}>
              <div
                className="px-2 py-1 text-xs"
                style={{ color: "var(--rr-muted)" }}
              >
                Share Link Access
              </div>
              {[
                { id: "none", label: "None (Private)" },
                { id: "view", label: "View-Only" },
                { id: "comment", label: "Comment & Markup" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={shareBusy}
                  className={`csc-rr-menu-item ${sharePermission === opt.id ? "is-active" : ""}`}
                  onClick={() => handleShareChange(opt.id)}
                >
                  <span>{opt.label}</span>
                  {sharePermission === opt.id && (
                    <FontAwesomeIcon icon={faCheck} />
                  )}
                </button>
              ))}
              {sharePermission !== "none" && shareUrl && (
                <>
                  <div className="csc-rr-menu-sep" role="separator" />
                  <div className="flex items-center gap-1.5 p-1">
                    <input
                      type="text"
                      readOnly
                      value={shareUrl}
                      className="csc-rr-select flex-1 text-xs"
                      aria-label="Shareable review URL"
                    />
                    <button
                      type="button"
                      className="csc-rr-btn is-primary"
                      style={{ height: 28 }}
                      onClick={() => handleCopy(shareUrl, setCopiedLink)}
                    >
                      <FontAwesomeIcon icon={copiedLink ? faCheck : faLink} />
                      {copiedLink ? "Copied" : "Copy"}
                    </button>
                  </div>
                </>
              )}
              {error && (
                <p
                  className="m-0 text-xs"
                  style={{ color: "var(--rr-danger)" }}
                >
                  {error}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
