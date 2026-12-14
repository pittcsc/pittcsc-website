import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { compile } from "sass";

const chrome = process.env.FOUNDRY_TEST_CHROME;
const run = promisify(execFile);

test(
  "Foundry uses a dark navbar without shifting the shared controls",
  { skip: !chrome && "Set FOUNDRY_TEST_CHROME to a Chrome executable" },
  async () => {
    const css = ["auth", "foundry"]
      .map(
        (name) =>
          compile(
            fileURLToPath(
              new URL(`../../src/styles/${name}.scss`, import.meta.url),
            ),
            { silenceDeprecations: ["import"] },
          ).css,
      )
      .join("\n");
    const dir = await mkdtemp(join(tmpdir(), "csc-foundry-layout-"));
    try {
      const fixture = join(dir, "foundry.html");
      await writeFile(
        fixture,
        `<!doctype html>
        <meta charset="utf-8">
        <style>
          * { box-sizing: border-box; }
          body { margin: 0; font: 16px Arial, sans-serif; }
          ${css}
        </style>
        <div class="csc-auth-layout">
          <header class="csc-auth-header csc-auth-header--menu">
            <a class="csc-auth-logo" href="/"><img alt="CSC at Pitt" width="64" height="49"></a>
            <button class="csc-auth-menu-toggle" type="button">Menu</button>
            <nav><a class="csc-auth-account" href="/dashboard/account">My Account</a></nav>
          </header>
          <main class="csc-auth">
            <div class="csc-auth-cardwrap">
              <div class="csc-auth-card"><h1>Upcoming Events</h1></div>
            </div>
          </main>
        </div>
        <script>
          const style = (selector, property) =>
            getComputedStyle(document.querySelector(selector))[property];
          const bounds = (selector) => {
            const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
            return [x, y, width, height];
          };
          const snapshot = () => JSON.stringify([
            bounds(".csc-auth-header"),
            bounds(".csc-auth-logo img"),
            bounds(".csc-auth-header nav"),
            bounds(".csc-auth-menu-toggle"),
            bounds(".csc-auth-account"),
          ]);
          const dashboard = snapshot();
          if (style(".csc-auth-header", "backgroundColor") !== "rgb(255, 255, 255)") {
            throw Error("Upcoming Events should keep the light navbar");
          }
          document.querySelector(".csc-auth-card").innerHTML =
            '<section class="csc-foundry"><h1>Foundry</h1></section>';
          if (snapshot() !== dashboard) throw Error("Foundry changed the shared navbar");
          const headerBackground = style(".csc-auth-header", "backgroundColor");
          if (headerBackground !== "rgb(13, 19, 38)" || headerBackground !== style(".csc-auth", "backgroundColor")) {
            throw Error("The Foundry navbar should match the dark page background");
          }
          if (style(".csc-auth-header", "color") !== "rgb(243, 244, 250)") {
            throw Error("The dark navbar needs light navigation text");
          }
          const tile = getComputedStyle(document.querySelector(".csc-auth-logo"), "::after");
          if (tile.position !== "absolute" || tile.width !== tile.height || tile.width !== "48px") {
            throw Error("The dark navbar logo needs a square tile outside the layout flow");
          }
          document.body.dataset.layout = "consistent";
        </script>`,
      );
      for (const width of [1200, 500]) {
        const { stdout } = await run(
          chrome,
          [
            "--headless",
            "--no-first-run",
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
          /<body data-layout="consistent">/,
          `width ${width}`,
        );
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
