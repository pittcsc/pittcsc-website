import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const assets = new URL("static/company-logos/", root);
const migration = new URL(
  "supabase/migrations/20261215000002_expand_company_catalog.sql",
  root,
);

test("every seeded catalog logo has a local file and documented source", () => {
  const sql = readFileSync(migration, "utf8");
  const logoFiles = [...sql.matchAll(/'catalog\/([a-z0-9-]+\.[a-z]+)'/g)]
    .map(([, file]) => file)
    .sort();
  const manifest = readFileSync(
    new URL("docs/company-logo-sources.tsv", root),
    "utf8",
  );
  const sourcedFiles = manifest
    .trimEnd()
    .split("\n")
    .slice(1)
    .map((line) => {
      const [, file, source] = line.split("\t");
      assert.equal(new URL(source).protocol, "https:");
      return file;
    })
    .sort();
  assert.deepEqual(logoFiles, readdirSync(assets).sort());
  assert.deepEqual(logoFiles, sourcedFiles);
  for (const employer of [
    "PNC",
    "BNY",
    "Gecko Robotics",
    "Federated Hermes",
    "Aurora Innovation",
  ]) {
    assert.ok(sql.includes(`('${employer}', `), employer);
  }
});
