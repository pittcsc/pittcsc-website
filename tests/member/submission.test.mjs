import assert from "node:assert/strict";
import test from "node:test";
import {
  codeTokens,
  submissionCode,
} from "../../src/lib/points/submission.mjs";

test("code highlighting preserves indentation, blank lines and literal markup", () => {
  const source =
    'n = len(nums)\nif n <= 2:\n\treturn n\n\n# <script>\nprint("ok")';
  assert.equal(submissionCode(source), source);
  const tokens = codeTokens(source);
  assert.equal(tokens.map(({ text }) => text).join(""), source);
  assert.deepEqual(
    tokens.filter(({ type }) => type).map(({ type }) => type),
    ["call", "keyword", "number", "keyword", "comment", "call", "string"],
  );
});

test("plain explanations remain prose and fenced or brace-based snippets render as code", () => {
  assert.equal(
    submissionCode("I used a sliding window.\nTime O(n), space O(1)."),
    null,
  );
  assert.equal(submissionCode("```python\nreturn n\n```"), "return n");
  assert.equal(submissionCode("const a = [1, 2];"), "const a = [1, 2];");
});
