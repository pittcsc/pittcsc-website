import React, { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faCheck,
  faChevronLeft,
  faChevronRight,
  faCircleCheck,
  faCircleExclamation,
  faCopy,
  faTriangleExclamation,
} from "@fortawesome/free-solid-svg-icons";
import { groupSuggestions } from "../../lib/resume-review/ats-xray.mjs";

const LEGEND = [
  { status: "clean", label: "Clean line" },
  { status: "tip", label: "Suggestion" },
  { status: "risk", label: "Parsing risk" },
];

function focusFor(suggestion) {
  return {
    id: suggestion.id,
    tone: suggestion.severity,
    keys: suggestion.lines.map((l) => `${l.pageNumber}:${l.index}`),
  };
}

const FILTERS = [
  { id: "all", label: "All" },
  { id: "issue", label: "Issues" },
  { id: "advice", label: "Advice" },
];

function SuggestionGroup({
  group,
  focus,
  onFocusLines,
  onPreviewLines,
  onDismiss,
}) {
  const { occurrences } = group;
  const focusedAt = occurrences.findIndex((o) => o.id === focus?.id);
  const selected = focusedAt >= 0;
  const current = occurrences[Math.max(0, focusedAt)];
  const isRisk = group.kind === "issue";
  const step = (delta) =>
    onFocusLines(
      focusFor(
        occurrences[
          (focusedAt + delta + occurrences.length) % occurrences.length
        ],
      ),
    );

  return (
    <li
      className={`csc-rr-sg ${selected ? "is-selected" : ""}`}
      onMouseEnter={() => onPreviewLines?.(focusFor(current))}
      onMouseLeave={() => onPreviewLines?.(null)}
    >
      <button
        type="button"
        className="csc-rr-sg-row"
        aria-expanded={selected}
        onClick={() => onFocusLines(selected ? null : focusFor(occurrences[0]))}
      >
        <FontAwesomeIcon
          className={`csc-rr-sg-icon ${isRisk ? "is-risk" : "is-tip"}`}
          icon={isRisk ? faTriangleExclamation : faCircleExclamation}
        />
        <span className="csc-rr-sg-text">
          <span className="csc-rr-sg-title">{group.title}</span>
          <span className="csc-rr-sg-meta">{group.summary}</span>
        </span>
      </button>
      {selected && (
        <div className="csc-rr-sg-detail">
          {occurrences.length > 1 && (
            <div className="csc-rr-sg-nav">
              <span className="csc-rr-sg-meta">{current.location}</span>
              <span className="csc-rr-sg-stepper">
                <button
                  type="button"
                  className="csc-rr-btn is-icon"
                  onClick={() => step(-1)}
                  aria-label="Previous occurrence"
                >
                  <FontAwesomeIcon icon={faChevronLeft} />
                </button>
                <span className="csc-rr-sg-meta" aria-live="polite">
                  {focusedAt + 1} of {occurrences.length}
                </span>
                <button
                  type="button"
                  className="csc-rr-btn is-icon"
                  onClick={() => step(1)}
                  aria-label="Next occurrence"
                >
                  <FontAwesomeIcon icon={faChevronRight} />
                </button>
              </span>
            </div>
          )}
          {current.original && <blockquote>{current.original}</blockquote>}
          <p>{current.detail}</p>
          {current.suggestedText && (
            <>
              <span className="csc-rr-sg-label">Suggested improvement</span>
              <blockquote className="is-suggested">
                {current.suggestedText}
              </blockquote>
            </>
          )}
          <div className="csc-rr-sg-actions">
            <button
              type="button"
              className="csc-rr-link-btn"
              onClick={() => onDismiss(current.id)}
            >
              Dismiss suggestion
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

export default function AtsXrayPanel({
  xrayMode,
  onToggleXrayMode,
  analysis,
  view,
  focus,
  onFocusLines,
  onPreviewLines,
  onDismiss,
  onRestoreDismissed,
}) {
  const [copied, setCopied] = useState(false);
  const [filter, setFilter] = useState("all");

  const copyRawText = async () => {
    if (!analysis?.rawText || typeof navigator === "undefined") return;
    await navigator.clipboard?.writeText(analysis.rawText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (!analysis) {
    return <div className="csc-rr-empty">Analyzing PDF text layer…</div>;
  }

  const suggestions = view?.suggestions || [];
  const counts = {
    all: suggestions.length,
    issue: suggestions.filter((s) => s.kind === "issue").length,
    advice: suggestions.filter((s) => s.kind === "advice").length,
  };
  const groups = groupSuggestions(
    suggestions.filter((s) => filter === "all" || s.kind === filter),
  );
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  return (
    <div className="csc-rr-analysis">
      <div className="csc-rr-analysis-summary">
        <div className="csc-rr-analysis-scores">
          <div>
            <h3>ATS compatibility</h3>
            <span className="csc-rr-analysis-score">{analysis.atsScore}%</span>
            <p className="csc-rr-analysis-sub">
              Based on parsing and formatting checks
            </p>
          </div>
          <div>
            <h3>Resume quality</h3>
            <span className="csc-rr-analysis-score">
              {analysis.qualityScore}/100
            </span>
            <p className="csc-rr-analysis-sub">Based on PittCSC guidelines</p>
          </div>
        </div>
        <p className="csc-rr-analysis-sub">
          {plural(counts.issue, "formatting issue")} ·{" "}
          {plural(counts.advice, "improvement suggestion")}
        </p>
      </div>

      <div className="csc-rr-analysis-section">
        <div className="csc-rr-analysis-head">
          <h3>Suggestions</h3>
          <span className="csc-rr-sg-meta">{counts.all} total</span>
        </div>
        <div
          className="csc-rr-sg-filter"
          role="group"
          aria-label="Filter suggestions"
        >
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={filter === item.id ? "is-active" : ""}
              aria-pressed={filter === item.id}
              onClick={() => setFilter(item.id)}
            >
              {item.label} ({counts[item.id]})
            </button>
          ))}
        </div>
        {groups.length > 0 && (
          <ul className="csc-rr-sg-list">
            {groups.map((group) => (
              <SuggestionGroup
                key={group.key}
                group={group}
                focus={focus}
                onFocusLines={onFocusLines}
                onPreviewLines={onPreviewLines}
                onDismiss={onDismiss}
              />
            ))}
          </ul>
        )}
        {counts.issue === 0 && filter !== "advice" && (
          <p className="csc-rr-analysis-pass">
            <FontAwesomeIcon icon={faCircleCheck} />
            All parsing and formatting checks passed
          </p>
        )}
        {view?.dismissedCount > 0 && (
          <button
            type="button"
            className="csc-rr-link-btn"
            onClick={onRestoreDismissed}
          >
            Restore {view.dismissedCount} dismissed
          </button>
        )}
      </div>

      <div className="csc-rr-analysis-section">
        <div className="csc-rr-analysis-head">
          <h3>Line overlay</h3>
          <button
            type="button"
            className={`csc-rr-btn ${xrayMode ? "is-active" : ""}`}
            aria-pressed={xrayMode}
            onClick={() => onToggleXrayMode(!xrayMode)}
          >
            {xrayMode ? "Hide" : "Show"}
          </button>
        </div>
        <p className="csc-rr-analysis-sub">
          Numbers every line in the order a parser reads it. Hover a line for
          its status.
        </p>
        {xrayMode && (
          <div className="csc-rr-analysis-legend">
            {LEGEND.map((item) => (
              <span key={item.status}>
                <span className={`csc-rr-xray-swatch is-${item.status}`} />
                {item.label}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="csc-rr-analysis-section">
        <div className="csc-rr-analysis-head">
          <h3>Resume structure</h3>
          <span className="csc-rr-sg-meta">
            {analysis.sections?.length || 0} sections
          </span>
        </div>
        <div className="csc-rr-tags">
          {(analysis.sections || []).map((sec, idx) => (
            <span key={`${sec.name}-${idx}`} className="csc-rr-tag">
              {sec.name}
            </span>
          ))}
        </div>
      </div>

      <div className="csc-rr-analysis-section">
        <div className="csc-rr-analysis-head">
          <h3>Parsed text</h3>
          <button type="button" className="csc-rr-btn" onClick={copyRawText}>
            <FontAwesomeIcon icon={copied ? faCheck : faCopy} />
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <pre className="csc-rr-analysis-raw">
          {analysis.rawText || "No text extracted."}
        </pre>
      </div>
    </div>
  );
}
