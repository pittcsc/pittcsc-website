import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizePittEmail,
  safeReturnTo,
  loginURL,
  isLoopbackOrigin,
  isLocalDevLoginEnabled,
  resolveDevPersona,
} from "../../src/lib/auth/policy.mjs";

test("Pitt email UX validation accepts only the exact domain", () => {
  assert.equal(normalizePittEmail(" Student@PITT.EDU "), "student@pitt.edu");
  for (const value of [
    null,
    "a@example.com",
    "a@cs.pitt.edu",
    "a@pitt.edu.evil.test",
    "a@@pitt.edu",
    "a b@pitt.edu",
  ]) {
    assert.equal(normalizePittEmail(value), null);
  }
});

test("return destinations cannot escape internal auth destinations", () => {
  for (const value of [
    undefined,
    "https://evil.test",
    "//evil.test",
    "/\\evil.test",
    "/%2f%2fevil.test",
    "/dashboard/%2e%2e/blog",
    "/dashboard/../blog",
    "/dashboard/%252f%252fevil.test",
    "/dashboard\n",
    "/login?returnTo=/login",
    "/zoom",
    "/blog",
    "javascript:alert(1)",
    "/dashboard.evil",
  ]) {
    assert.equal(safeReturnTo(value), "/dashboard", String(value));
  }
  const destination = "/attendance/event-123?source=qr#confirm";
  assert.equal(safeReturnTo(destination), destination);
  assert.equal(safeReturnTo("/dashboard/events/123"), "/dashboard/events/123");
  assert.equal(
    new URL(loginURL(destination), "https://csc.invalid").searchParams.get(
      "returnTo",
    ),
    destination,
  );
});

test("local dev quick login only activates in development on loopback", () => {
  assert.equal(isLoopbackOrigin("http://localhost:8080"), true);
  assert.equal(isLoopbackOrigin("http://127.0.0.1:54321"), true);
  assert.equal(isLoopbackOrigin("https://localhost:8080"), false);
  assert.equal(isLoopbackOrigin("https://pittcsc.org"), false);

  assert.equal(
    isLocalDevLoginEnabled({
      nodeEnv: "development",
      apiUrl: "http://localhost:8080",
      supabaseUrl: "http://127.0.0.1:54321",
      hostname: "localhost",
    }),
    true,
  );
  assert.equal(
    isLocalDevLoginEnabled({
      nodeEnv: "production",
      apiUrl: "http://localhost:8080",
      supabaseUrl: "http://127.0.0.1:54321",
      hostname: "localhost",
    }),
    false,
  );
  assert.equal(
    isLocalDevLoginEnabled({
      nodeEnv: "development",
      apiUrl: "https://api.pittcsc.org",
      supabaseUrl: "http://127.0.0.1:54321",
      hostname: "localhost",
    }),
    false,
  );
  assert.equal(
    resolveDevPersona("foundry")?.email,
    "csc-demo-foundry@pitt.edu",
  );
  assert.equal(resolveDevPersona("  STAFF ")?.id, "staff");
  assert.equal(resolveDevPersona("unknown"), null);
});
