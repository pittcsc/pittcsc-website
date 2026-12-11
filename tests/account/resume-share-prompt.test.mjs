import assert from "node:assert/strict";
import { test } from "node:test";
import {
  promptStep,
  resumeFileProblem,
  RESUME_MAX_BYTES,
} from "../../src/lib/account/resume-share-prompt.mjs";

test("the dialog offers one-press sharing only when a resume is on file", () => {
  const asked = { resumeSharePrompt: true, complete: true };
  assert.equal(promptStep({ ...asked, hasResume: true }), "share");
  assert.equal(promptStep({ ...asked, hasResume: false }), "upload");
});

test("nothing is asked without the server flag or with an incomplete profile", () => {
  assert.equal(promptStep(null), null);
  assert.equal(promptStep({ complete: true, hasResume: true }), null);
  assert.equal(
    promptStep({ resumeSharePrompt: false, complete: true, hasResume: false }),
    null,
  );
  assert.equal(
    promptStep({ resumeSharePrompt: true, complete: false, hasResume: true }),
    null,
  );
});

test("only a PDF within the upload limit is sent", () => {
  const pdf = (size, extra = {}) => ({
    name: "resume.pdf",
    type: "application/pdf",
    size,
    ...extra,
  });
  assert.equal(resumeFileProblem(pdf(1024)), "");
  assert.equal(resumeFileProblem(pdf(RESUME_MAX_BYTES)), "");
  // Some browsers leave the type empty; the extension is enough to try.
  assert.equal(resumeFileProblem(pdf(1024, { type: "" })), "");
  assert.match(resumeFileProblem(pdf(RESUME_MAX_BYTES + 1)), /10 MB/);
  assert.match(
    resumeFileProblem({
      name: "resume.docx",
      type: "application/msword",
      size: 10,
    }),
    /PDF/,
  );
  assert.match(resumeFileProblem(undefined), /Choose a PDF/);
});
