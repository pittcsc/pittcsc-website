import assert from "node:assert/strict";
import test from "node:test";

import {
  isSecurePointURL,
  validatePointSummary,
} from "../../src/lib/points/validation.mjs";

test("point summaries are optional and may be short", () => {
  assert.deepEqual(validatePointSummary(" \tOne useful takeaway.\u0085"), {
    trimmed: "One useful takeaway.",
    length: 20,
    valid: true,
  });
  for (const value of ["", " \t\n\u0085\u00a0"]) {
    assert.deepEqual(validatePointSummary(value), {
      trimmed: "",
      length: 0,
      valid: true,
    });
  }
  assert.equal(validatePointSummary("text\0").valid, false);
});

test("point summary limit counts Unicode code points after trimming", () => {
  const note = "🌱".repeat(10000);
  assert.deepEqual(validatePointSummary(` ${note}\n`), {
    trimmed: note,
    length: 10000,
    valid: true,
  });
  assert.equal(validatePointSummary(`${note}🌱`).valid, false);
});

test("point links require a plain HTTPS URL", () => {
  for (const value of [
    "javascript:alert(document.domain)",
    "data:text/html,hello",
    "http://example.org/paper",
    "https://user:password@example.org/paper",
    "https://example.org:444/paper",
    "https://example.org./paper",
    "https://127.0.0.1/paper",
    "https://[::1]/paper",
    "https://example.org/a b",
    "not a URL",
    "",
  ]) {
    assert.equal(isSecurePointURL(value), false, value);
  }

  assert.equal(
    isSecurePointURL(" https://example.org/paper?draft=1#notes "),
    true,
  );
  assert.equal(
    isSecurePointURL("https://github.com/pittcsc/site/pull/1"),
    true,
  );
});
