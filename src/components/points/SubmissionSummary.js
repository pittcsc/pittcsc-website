import React, { memo, useEffect, useState } from "react";
import { codeTokens, submissionCode } from "../../lib/points/submission.mjs";
import "../../styles/submission-summary.scss";

export default function SubmissionSummary({ summary }) {
  if (!summary) return null;
  const code = submissionCode(summary);
  if (code === null)
    return <p className="csc-points-submission-summary">{summary}</p>;
  return <CodeBlock key={code} code={code} />;
}

function CodeBlock({ code }) {
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 3000);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setStatus("Copied!");
    } catch {
      setStatus("Select the code and copy it manually.");
    }
  }

  return (
    <section className="csc-solution" aria-label="Solution">
      <div className="csc-solution-toolbar">
        <span role="status">{status}</span>
        <button type="button" onClick={copy}>
          Copy code
        </button>
      </div>
      <HighlightedCode code={code} />
    </section>
  );
}

// Copy feedback should not redraw thousands of tokens.
const HighlightedCode = memo(function HighlightedCode({ code }) {
  return (
    <pre
      className="csc-submission-code"
      tabIndex={0}
      aria-label="Submitted code"
    >
      <code>
        {codeTokens(code).map(({ type, text }, index) =>
          type ? (
            <span key={index} className={type}>
              {text}
            </span>
          ) : (
            text
          ),
        )}
      </code>
    </pre>
  );
});
