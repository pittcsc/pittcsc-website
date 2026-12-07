export const RESEND_SECONDS = 60;
// The API host can need about 20 seconds to start after an idle period.
// The limit must be longer than that, or a normal cold start becomes an error.
export const VERIFY_TIMEOUT_MS = 30000;
export const SLOW_NOTICE_MS = 4000;

export const LOCAL_DEV_PERSONAS = Object.freeze([
  {
    id: "member",
    label: "Member",
    email: "csc-demo-member@pitt.edu",
    summary: "Complete profile + resume",
  },
  {
    id: "foundry",
    label: "Foundry",
    email: "csc-demo-foundry@pitt.edu",
    summary: "Member + Foundry role",
  },
  {
    id: "staff",
    label: "Staff",
    email: "csc-demo-staff@pitt.edu",
    summary: "Member + Staff tools",
  },
  {
    id: "alumni",
    label: "Alumni",
    email: "csc-demo-alumni@pitt.edu",
    summary: "Shared alumni profile",
  },
  {
    id: "incomplete",
    label: "Incomplete",
    email: "csc-demo-incomplete@pitt.edu",
    summary: "Onboarding redirect",
  },
]);

export function isLoopbackOrigin(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value.trim());
    return (
      url.protocol === "http:" &&
      !url.username &&
      !url.password &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function isLocalDevLoginEnabled({
  nodeEnv,
  apiUrl,
  supabaseUrl,
  hostname,
}) {
  if (nodeEnv !== "development") return false;
  if (!isLoopbackOrigin(apiUrl) || !isLoopbackOrigin(supabaseUrl)) return false;
  const host = String(hostname || "").toLowerCase();
  return ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host);
}

export function resolveDevPersona(value) {
  const key = String(value ?? "")
    .trim()
    .toLowerCase();
  if (!key) return null;
  return (
    LOCAL_DEV_PERSONAS.find(
      (persona) => persona.id === key || persona.email === key,
    ) || null
  );
}

export function normalizePittEmail(value) {
  const email = String(value ?? "")
    .trim()
    .toLowerCase();
  return /^[^@\s]+@pitt\.edu$/.test(email) ? email : null;
}

// An allowlist also avoids public same-site routes that redirect off site
// (e.g. /zoom and /blog). Future attendance links use /attendance/<event>.
export function safeReturnTo(value) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\\\u0000-\u0020\u007f]/.test(value)
  )
    return "/dashboard";
  try {
    const url = new URL(value, "https://csc.invalid");
    if (
      url.origin !== "https://csc.invalid" ||
      url.pathname.includes("%") ||
      !/^\/(dashboard|attendance)(\/|$)/.test(url.pathname)
    )
      return "/dashboard";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/dashboard";
  }
}

export function loginURL(destination) {
  return `/login?${new URLSearchParams({ returnTo: safeReturnTo(destination) })}`;
}

export function authErrorMessage(error, operation) {
  if (
    error?.status === 429 ||
    error?.code === "over_email_send_rate_limit" ||
    error?.code === "over_request_rate_limit"
  ) {
    return "Too many attempts. Wait a minute before trying again.";
  }
  if (
    operation === "verify" &&
    ["otp_expired", "otp_disabled"].includes(error?.code)
  ) {
    return "That code is incorrect or expired. Try again or request a new code.";
  }
  if (operation === "verify" && error?.status === 403) {
    return "That code is incorrect or expired. Try again or request a new code.";
  }
  return "We couldn't connect to sign-in. Check your connection and try again.";
}
