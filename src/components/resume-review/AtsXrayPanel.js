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
    <div className="flex flex-col gap-3">
      <div className="csc-rr-card">
        <div className="csc-rr-card-head">
          <strong style={{ color: "var(--rr-text)" }}>
            ATS &amp; Parsing X-Ray
          </strong>
          {analysis && (
            <span
              className={`csc-rr-badge ${
                analysis.score >= 80
                  ? "is-saved"
                  : analysis.score >= 55
                    ? "is-saving"
                    : "is-error"
              }`}
            >
              Score {analysis.score}/100
            </span>
          )}
        </div>
        <p className="m-0 text-xs" style={{ color: "var(--rr-muted)" }}>
          Inspects PDF.js reading order, detected resume sections, multi-column
          interleaving, and unmapped icon glyphs.
        </p>
        <button
          type="button"
          className={`csc-rr-btn ${xrayMode ? "is-active" : ""}`}
          onClick={() => onToggleXrayMode(!xrayMode)}
        >
          <FontAwesomeIcon icon={faMicroscope} />
          {xrayMode ? "Hide Page X-Ray Boxes" : "Show Page X-Ray Boxes"}
        </button>
      </div>

      {analysis ? (
        <>
          <div className="csc-rr-card">
            <div className="csc-rr-card-head">
              <strong style={{ color: "var(--rr-text)" }}>
                Diagnostics ({analysis.warnings?.length || 0})
              </strong>
            </div>
            {analysis.warnings?.length ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-xs">
                {analysis.warnings.map((w, idx) => (
                  <li
                    key={`${w.code || w.type}-${idx}`}
                    className="flex items-start gap-2 rounded-md p-2"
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
              <p className="m-0 text-xs" style={{ color: "var(--rr-success)" }}>
                No major ATS parsing hazards detected.
              </p>
            )}
          </div>

          <div className="csc-rr-card">
            <div className="csc-rr-card-head">
              <strong style={{ color: "var(--rr-text)" }}>
                Detected Sections
              </strong>
              <span>{analysis.sections?.length || 0}</span>
            </div>
            <div className="csc-rr-tags">
              {(analysis.sections || []).map((sec, idx) => (
                <span key={`${sec.name}-${idx}`} className="csc-rr-tag">
                  {sec.name}
                </span>
              ))}
            </div>
          </div>

          <div className="csc-rr-card">
            <div className="csc-rr-card-head">
              <strong style={{ color: "var(--rr-text)" }}>
                What the ATS Sees
              </strong>
              <button
                type="button"
                className="csc-rr-btn"
                style={{ height: 26, fontSize: "0.72rem" }}
                onClick={copyRawText}
              >
                <FontAwesomeIcon icon={copied ? faCheck : faCopy} />
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <pre
              className="m-0 max-h-64 overflow-auto whitespace-pre-wrap rounded-md p-2 text-xs"
              style={{
                background: "var(--rr-bg)",
                border: "1px solid var(--rr-border)",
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
