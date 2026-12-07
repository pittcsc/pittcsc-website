import React, { useEffect, useState } from "react";
import {
  LOCAL_DEV_PERSONAS,
  isLocalDevLoginEnabled,
} from "../../lib/auth/policy.mjs";
import { useAuth } from "./AuthProvider";

export default function DevPersonaSwitcher() {
  const auth = useAuth();
  const [enabled, setEnabled] = useState(false);
  const [busyEmail, setBusyEmail] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    setEnabled(
      isLocalDevLoginEnabled({
        nodeEnv: process.env.NODE_ENV,
        apiUrl: process.env.GATSBY_API_URL,
        supabaseUrl: process.env.GATSBY_SUPABASE_URL,
        hostname: window.location.hostname,
      }) && window.location.pathname.startsWith("/dashboard"),
    );
  }, [auth.status]);

  if (
    process.env.NODE_ENV !== "development" ||
    !enabled ||
    auth.status !== "authenticated"
  ) {
    return null;
  }

  const currentEmail = auth.identity?.email?.toLowerCase();

  async function switchTo(email) {
    if (busyEmail || email === currentEmail) return;
    setBusyEmail(email);
    setError(null);
    try {
      const result = await auth.devSignIn(email);
      if (result?.error) setError(result.error);
    } finally {
      setBusyEmail(null);
    }
  }

  return (
    <aside
      aria-label="Local dev persona switcher"
      style={{
        position: "fixed",
        right: "1rem",
        bottom: "1rem",
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        gap: "0.35rem",
        padding: "0.5rem 0.65rem",
        borderRadius: "10px",
        border: "1px solid rgba(33, 63, 157, 0.25)",
        background: "rgba(255, 255, 255, 0.96)",
        boxShadow: "0 6px 20px rgba(15, 23, 42, 0.14)",
        fontSize: "0.75rem",
        color: "#0f172a",
        backdropFilter: "blur(6px)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
        <span
          style={{
            padding: "0.1rem 0.4rem",
            borderRadius: "999px",
            background: "rgba(33, 63, 157, 0.12)",
            color: "#213f9d",
            fontWeight: 700,
          }}
        >
          Dev
        </span>
        <label htmlFor="csc-dev-persona-select" style={{ fontWeight: 600 }}>
          Persona
        </label>
        <select
          id="csc-dev-persona-select"
          aria-label="Switch local dev persona"
          value={
            LOCAL_DEV_PERSONAS.some((p) => p.email === currentEmail)
              ? currentEmail
              : ""
          }
          disabled={Boolean(busyEmail)}
          onChange={(event) => void switchTo(event.target.value)}
          style={{
            padding: "0.2rem 0.4rem",
            borderRadius: "6px",
            border: "1px solid rgba(15, 23, 42, 0.2)",
            background: "#f8fafc",
            fontSize: "0.75rem",
            fontWeight: 600,
            color: "#0f172a",
            cursor: "pointer",
          }}
        >
          {!LOCAL_DEV_PERSONAS.some((p) => p.email === currentEmail) && (
            <option value="" disabled>
              {currentEmail || "Custom"}
            </option>
          )}
          {LOCAL_DEV_PERSONAS.map((persona) => (
            <option key={persona.id} value={persona.email}>
              {persona.label} ({persona.summary})
            </option>
          ))}
        </select>
      </div>
      {error && (
        <div role="alert" style={{ color: "#b91c1c", fontWeight: 500 }}>
          {error}
        </div>
      )}
    </aside>
  );
}
