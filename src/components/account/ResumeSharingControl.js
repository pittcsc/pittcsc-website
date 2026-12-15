import React, { useEffect, useRef, useState } from "react";
import { resumeSharingState } from "../../lib/account/resume-sharing.mjs";

// Lets a member take the resume off review, or put it back, without changing
// profile sharing. Renders nothing when there is no resume-only choice to make.
export default function ResumeSharingControl({
  profile,
  userID,
  request,
  onProfile,
  buttonClassName,
  className,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lifetime = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  const state = resumeSharingState(profile);
  if (state !== "open" && state !== "off") return null;
  const open = state === "open";

  async function change() {
    if (busy) return;
    // Review links do not come back when sharing is turned on again.
    if (
      open &&
      !window.confirm(
        "Stop sharing your resume? Members will no longer see it, and its review links will stop working.",
      )
    )
      return;
    const signal = lifetime.current.signal;
    setBusy(true);
    setError("");
    try {
      const value = await request("/profile/resume-sharing", {
        userID,
        signal,
        method: "PUT",
        contentType: "application/json",
        body: JSON.stringify({ shared: !open }),
      });
      if (!signal.aborted) onProfile(value);
    } catch (failure) {
      if (!signal.aborted) setError(failure.message);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <div className={className}>
      <button
        type="button"
        className={buttonClassName}
        disabled={busy}
        onClick={change}
      >
        {busy
          ? "Saving…"
          : open
            ? "Stop sharing my resume"
            : "Share my resume for review"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
