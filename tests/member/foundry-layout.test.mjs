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
  "Foundry keeps the dashboard layout while the content uses its dark theme",
  { skip: !chrome && "Set FOUNDRY_TEST_CHROME to a Chrome executable" },
  async () => {
    const css = ["auth", "member", "foundry"]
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
              <div class="csc-auth-card">
                <div class="csc-member-home">
                  <h1>Upcoming Events</h1>
                  <button type="button">Retry</button>
                </div>
              </div>
            </div>
          </main>
        </div>
        <script>
          const style = (selector, property) =>
            getComputedStyle(document.querySelector(selector))[property];
          const bounds = (selector) => document.querySelector(selector).getBoundingClientRect();
          const snapshot = () => JSON.stringify([
            style(".csc-auth-header", "backgroundColor"),
            style(".csc-auth-account", "backgroundColor"),
            style(".csc-auth-logo img", "display"),
            bounds(".csc-auth-header").height,
            bounds(".csc-auth-menu-toggle").x,
            bounds(".csc-auth-account").x,
            bounds("h1").x,
            bounds("h1").y,
            style("h1", "fontSize"),
          ]);
          const dashboard = snapshot();
          const dashboardBackground = style(".csc-auth", "backgroundColor");
          const primary = style(".csc-auth-card button", "backgroundColor");
          document.querySelector(".csc-auth-card").innerHTML =
            '<div class="csc-foundry"><section><h1>Foundry</h1>' +
            '<p>Foundry rules</p><a href="/dashboard/points" class="csc-foundry-cta">Earn points</a>' +
            '</section><div class="csc-foundry-status"><figure class="csc-foundry-card">Status</figure></div></div>';
          if (snapshot() !== dashboard) throw Error("Foundry changed the shared header or title");
          const foundryBackground = style(".csc-auth", "backgroundColor");
          if (foundryBackground === dashboardBackground || foundryBackground !== "rgb(13, 19, 38)") {
            throw Error("The Foundry main should use its own dark theme");
          }
          if (style("h1", "color") !== "rgb(243, 244, 250)") {
            throw Error("The Foundry heading needs the light text color");
          }
          if (style(".csc-foundry-cta", "backgroundColor") !== primary) {
            throw Error("Earn points needs the shared primary action style");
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
