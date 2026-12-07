import React, { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faCheck,
  faCopy,
  faMicroscope,
  faTriangleExclamation,
} from "@fortawesome/free-solid-svg-icons";

export default function AtsXrayPanel({ xrayMode, onToggleXrayMode, analysis }) {
  const [copied, setCopied] = useState(false);

  const copyRawText = async () => {
    if (!analysis?.rawText || typeof navigator === "undefined") return;
    await navigator.clipboard?.writeText(analysis.rawText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="flex flex-col">
      <div className="csc-rr-section">
        <div className="csc-rr-section-head">
          <span>ATS &amp; Parsing X-Ray</span>
          {analysis && (
            <span
              className="text-xs"
              style={{
                color:
                  analysis.score >= 80
                    ? "var(--rr-success)"
                    : analysis.score >= 55
                      ? "var(--rr-warning)"
                      : "var(--rr-danger)",
              }}
            >
              Score {analysis.score}/100
            </span>
          )}
        </div>
        <p className="m-0 text-xs leading-relaxed" style={{ color: "var(--rr-muted)" }}>
          Inspects PDF reading order, detected sections, multi-column
          interleaving, and unmapped glyphs.
        </p>
        <div>
          <button
            type="button"
            className={`csc-rr-btn is-subtle ${xrayMode ? "is-active" : ""}`}
            onClick={() => onToggleXrayMode(!xrayMode)}
          >
            <FontAwesomeIcon icon={faMicroscope} />
            {xrayMode ? "Hide X-Ray boxes" : "Show X-Ray boxes"}
          </button>
        </div>
      </div>

      {analysis ? (
        <>
          {analysis.breakdown && (
            <div className="csc-rr-section">
              <div className="csc-rr-section-head">
                <span>PittCSC Rubric Breakdown</span>
              </div>
              <div className="flex flex-col gap-1.5 text-xs">
                {Object.values(analysis.breakdown).map((cat) => (
                  <div
                    key={cat.label}
                    className="flex items-center justify-between gap-2"
                  >
                    <span style={{ color: "var(--rr-muted)" }}>
                      {cat.label}
                    </span>
                    <span style={{ fontWeight: 600 }}>
                      {cat.score}/{cat.max}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="csc-rr-section">
            <div className="csc-rr-section-head">
              <span>Diagnostics</span>
              <span className="text-xs" style={{ color: "var(--rr-muted)", fontWeight: 400 }}>
                {analysis.warnings?.length || 0}
              </span>
            </div>
            {analysis.warnings?.length ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-xs">
                {analysis.warnings.map((w, idx) => (
                  <li
                    key={`${w.code || w.type}-${idx}`}
                    className="flex items-start gap-2 rounded p-2"
                    style={{
                      background:
                        w.severity === "high"
                          ? "var(--rr-danger-soft)"
                          : "var(--rr-warning-soft)",
                    }}
                  >
                    <FontAwesomeIcon
                      icon={faTriangleExclamation}
                      style={{
                        color:
                          w.severity === "high"
                            ? "var(--rr-danger)"
                            : "var(--rr-warning)",
                        marginTop: 2,
                      }}
                    />
                    <span>{w.message}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-xs" style={{ color: "var(--rr-muted)" }}>
                No major ATS parsing hazards detected.
              </p>
            )}
          </div>

          <div className="csc-rr-section">
            <div className="csc-rr-section-head">
              <span>Detected Sections</span>
              <span className="text-xs" style={{ color: "var(--rr-muted)", fontWeight: 400 }}>
                {analysis.sections?.length || 0}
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

          <div className="csc-rr-section" style={{ borderBottom: 0 }}>
            <div className="csc-rr-section-head">
              <span>What the ATS Sees</span>
              <button
                type="button"
                className="csc-rr-btn"
                style={{ height: 24, fontSize: "0.72rem" }}
                onClick={copyRawText}
              >
                <FontAwesomeIcon icon={copied ? faCheck : faCopy} />
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <pre
              className="m-0 max-h-64 overflow-auto whitespace-pre-wrap rounded p-2.5 text-xs leading-relaxed"
              style={{
                background: "var(--rr-bg)",
                border: "1px solid var(--rr-border)",
                color: "var(--rr-muted)",
              }}
            >
              {analysis.rawText || "No text extracted."}
            </pre>
          </div>
        </>
      ) : (
        <div className="csc-rr-empty">Analyzing PDF text layer…</div>
      )}
    </div>
  );
}
