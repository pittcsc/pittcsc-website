import assert from "node:assert/strict";
import { test } from "node:test";
import { resumeSharingState } from "../../src/lib/account/resume-sharing.mjs";

test("a resume is open only while profile and resume sharing are both on", () => {
  const shared = { hasResume: true, detailsShared: true, resumeShared: true };
  assert.equal(resumeSharingState(shared), "open");
  assert.equal(resumeSharingState({ ...shared, resumeShared: false }), "off");
  assert.equal(
    resumeSharingState({ ...shared, detailsShared: false }),
    "profile-hidden",
  );
});

test("withdrawing the resume wins over a hidden profile", () => {
  assert.equal(
    resumeSharingState({
      hasResume: true,
      detailsShared: false,
      resumeShared: false,
    }),
    "off",
  );
});

test("there is no choice to offer without a resume or a profile", () => {
  assert.equal(resumeSharingState(null), "none");
  assert.equal(
    resumeSharingState({
      hasResume: false,
      detailsShared: true,
      resumeShared: true,
    }),
    "none",
  );
});
