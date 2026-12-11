import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint-modern";

const linter = new ESLint({
  cwd: fileURLToPath(new URL("../../", import.meta.url)),
});

async function lint(code, filePath) {
  const [result] = await linter.lintText(code, { filePath });
  return result.messages.map(({ ruleId }) => ruleId);
}

test("ESLint recognizes JSX references and rejects undefined components", async () => {
  const filePath = "src/components/LintExample.js";
  assert.deepEqual(
    await lint(
      "const Card = () => null; export const page = <Card />;",
      filePath,
    ),
    [],
  );
  assert.deepEqual(await lint("export const page = <Missing />;", filePath), [
    "no-undef",
  ]);
});

test("ESLint keeps browser and Node globals separate", async () => {
  const browser = "src/components/LintExample.js";
  const server = "src/lib/meet/store.js";
  assert.deepEqual(await lint("window.location.href;", browser), []);
  assert.deepEqual(await lint("Buffer.from('');", server), []);
  assert.deepEqual(await lint("Buffer.from('');", browser), ["no-undef"]);
  assert.deepEqual(await lint("window.location.href;", server), ["no-undef"]);
});

test("ESLint rejects conditional Hooks in Gatsby components", async () => {
  const code = `
    import { useState } from "react";
    export function Card({ enabled }) {
      if (enabled) useState(0);
      return null;
    }
  `;
  assert.deepEqual(await lint(code, "src/components/LintExample.js"), [
    "react-hooks/rules-of-hooks",
  ]);
});
