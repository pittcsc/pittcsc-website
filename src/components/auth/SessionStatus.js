import React, { useEffect, useState } from "react";
import { SLOW_NOTICE_MS } from "../../lib/auth/policy.mjs";

export async function logoutToWebsite(signOut) {
  if (await signOut()) window.location.assign("/");
}

export default function SessionStatus({ auth }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (auth.status !== "loading") return undefined;
    const timer = setTimeout(() => setSlow(true), SLOW_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [auth.status]);

  if (auth.status === "loading" || auth.status === "signingOut") {
    return (
      <p role="status">
        {auth.status === "signingOut"
          ? "Signing out…"
          : slow
            ? "Still checking your session. The server can take up to 30 seconds to start after a quiet period."
            : "Checking your session…"}
      </p>
    );
  }
  return (
    <div className="csc-session-status">
      <p role="alert">{auth.error}</p>
      {auth.status === "error" && (
        <button onClick={() => void auth.retry()}>Retry connection</button>
      )}
      <button
        className="csc-auth-secondary"
        onClick={() => void logoutToWebsite(auth.signOut)}
      >
        {auth.status === "logoutError" ? "Retry sign-out" : "Sign out"}
      </button>
    </div>
  );
}
