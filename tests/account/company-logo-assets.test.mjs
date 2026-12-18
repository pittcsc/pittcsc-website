import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { compile } from "sass";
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

const chrome = process.env.COMPANY_LOGO_TEST_CHROME;

test(
  "portrait, wide and square logos stay centered inside equal tiles",
  { skip: !chrome && "Set COMPANY_LOGO_TEST_CHROME to a Chrome executable" },
  async () => {
    const { css } = compile(
      fileURLToPath(new URL("src/styles/company-picker.scss", root)),
    );
    const dir = await mkdtemp(join(tmpdir(), "csc-company-logo-"));
    try {
      const fixture = join(dir, "logos.html");
      const logos = ["netflix", "jpmorgan", "gecko-robotics"].map((name) => {
        const src = readFileSync(new URL(`${name}.svg`, assets)).toString(
          "base64",
        );
        return `<label class="csc-company-option">
          <input type="checkbox">
          <span class="csc-company-name">
            <span class="csc-company-logo"><img src="data:image/svg+xml;base64,${src}" alt=""></span>
            <span>${name}</span>
          </span>
        </label>`;
      });
      await writeFile(
        fixture,
        `<!doctype html><meta charset="utf-8"><style>
          * { box-sizing: border-box; }
          img { display: block; max-width: 100%; height: auto; }
          ${css}
        </style>
        <div class="csc-company-options">${logos.join("")}</div>
        <script>
          const tiles = [...document.querySelectorAll(".csc-company-logo")];
          const sizes = new Set();
          for (const tile of tiles) {
            const outer = tile.getBoundingClientRect();
            const image = tile.querySelector("img");
            const inner = image.getBoundingClientRect();
            sizes.add([outer.width, outer.height].join("x"));
            if (inner.left <= outer.left || inner.right >= outer.right ||
                inner.top <= outer.top || inner.bottom >= outer.bottom ||
                Math.abs(inner.left - outer.left - (outer.right - inner.right)) > 0.05 ||
                Math.abs(inner.top - outer.top - (outer.bottom - inner.bottom)) > 0.05 ||
                getComputedStyle(image).objectFit !== "contain") {
              throw Error("Company logo is outside its tile or off-center");
            }
          }
          if (sizes.size !== 1) throw Error("Company logo tiles have unequal dimensions");
          document.body.dataset.logoLayout = "consistent";
        </script>`,
      );
      const run = promisify(execFile);
      for (const width of [1200, 375]) {
        const { stdout } = await run(
          chrome,
          [
            "--headless",
            "--disable-background-networking",
            `--user-data-dir=${dir}/profile`,
            `--window-size=${width},900`,
            "--dump-dom",
            pathToFileURL(fixture).href,
          ],
          { timeout: 15_000 },
        );
        assert.match(
          stdout,
          /<body data-logo-layout="consistent">/,
          `width ${width}`,
        );
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
