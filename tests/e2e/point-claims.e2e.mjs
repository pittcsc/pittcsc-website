import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { chromium } from "playwright";
import esbuild from "esbuild";
import { compile } from "sass";

const root = new URL("../../", import.meta.url);
const shots = new URL("../../.e2e-shots/", import.meta.url);

const css = ["auth.scss", "staff/dashboard.scss", "staff/points.scss"]
  .map(
    (file) =>
      compile(fileURLToPath(new URL(`../../src/styles/${file}`, import.meta.url)), {
        quietDeps: true,
        silenceDeprecations: ["import"],
      }).css,
  )
  .join("\n");

async function pageBundle() {
  const dir = await mkdtemp(join(tmpdir(), "csc-point-claims-"));
  const script = join(dir, "harness.js");
  await esbuild.build({
    absWorkingDir: fileURLToPath(new URL("../../", import.meta.url)),
    entryPoints: ["tests/e2e/point-claims-harness.js"],
    bundle: true,
    outfile: script,
    format: "iife",
    platform: "browser",
    jsx: "automatic",
    alias: { gatsby: "./tests/e2e/gatsby-stub.js" },
    plugins: [
      {
        name: "scss",
        setup(build) {
          build.onLoad({ filter: /\.scss$/ }, () => ({
            contents: "export default {}",
            loader: "js",
          }));
        },
      },
    ],
    loader: { ".js": "jsx" },
  });
  const html = join(dir, "index.html");
  await writeFile(
    html,
    `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body { margin: 0; font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    ${css}
  </style>
</head>
<body>
  <div class="csc-auth-layout">
    <div class="csc-auth">
      <div class="csc-auth-cardwrap">
        <div class="csc-auth-card"><div id="root"></div></div>
      </div>
    </div>
  </div>
  <script src="./harness.js"></script>
</body>
</html>`,
  );
  return html;
}

function boxes(page, selector) {
  return page.locator(selector).evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect();
      return { top: box.top, left: box.left, right: box.right, bottom: box.bottom, width: box.width };
    }),
  );
}

test("point claim charts stay in the staff card on desktop and mobile", async (t) => {
  const chrome = spawnSync("google-chrome", ["--version"], { encoding: "utf8" });
  if (chrome.status !== 0) {
    t.skip("Chrome is not available");
    return;
  }
  const html = await pageBundle();
  await mkdir(shots, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const pageURL = new URL(pathToFileURL(html).href);
  pageURL.searchParams.set("list", "1");
  await page.goto(pageURL.href);
  await page.getByRole("button", { name: "Visualize" }).click();
  try {
    await page.getByRole("heading", { name: "By activity" }).waitFor({ timeout: 5000 });
  } catch (error) {
    const text = await page.locator("body").innerText();
    throw new Error(`${error.message}\n${text}\n${pageErrors.join("\n")}`);
  }
  await page.getByRole("heading", { name: "By member" }).waitFor();

  assert.equal(await page.getByText("Zero Points").count(), 0);
  assert.equal(
    await page.getByRole("link", { name: "Preston Probst" }).first().getAttribute("href"),
    "/dashboard/members/member-1",
  );
  assert.equal(
    await page.getByRole("combobox", { name: "Chart type for activity" }).inputValue(),
    "pie",
  );
  assert.equal(
    await page.getByRole("combobox", { name: "Chart type for members" }).inputValue(),
    "bar",
  );

  await page.waitForTimeout(450);
  const desktop = await boxes(page, ".csc-staff-points-chart");
  assert.equal(desktop.length, 2);
  assert.ok(Math.abs(desktop[0].top - desktop[1].top) < 4, "charts share a row");
  assert.ok(desktop[0].right <= desktop[1].left + 1, "activity chart stays on the left");
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
  );
  assert.equal(wide, true);
  await page.screenshot({
    path: fileURLToPath(new URL("desktop.png", shots)),
    fullPage: true,
    animations: "disabled",
  });

  await page.getByRole("combobox", { name: "Chart type for activity" }).selectOption("sankey");
  await page.getByRole("combobox", { name: "Chart type for members" }).selectOption("scatter");
  await page.getByText("Claims by current status").waitFor();
  await page.getByText("Awarded claims and points").waitFor();
  assert.equal(await page.getByText("Zero Points").count(), 0);
  await page.getByRole("link", { name: /Preston Probst, 8 claims, 80 points/ }).waitFor();
  await page.waitForTimeout(450);
  await page.screenshot({
    path: fileURLToPath(new URL("desktop-alt.png", shots)),
    fullPage: true,
    animations: "disabled",
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("combobox", { name: "Chart type for activity" }).selectOption("pie");
  await page.getByRole("combobox", { name: "Chart type for members" }).selectOption("bar");
  await page.waitForTimeout(450);
  const mobile = await boxes(page, ".csc-staff-points-chart");
  assert.ok(mobile[1].top >= mobile[0].bottom - 1, "charts stack on a phone");
  assert.ok(mobile[0].width < 390, "chart fits the phone width");
  const narrow = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
  );
  assert.equal(narrow, true);
  await page.screenshot({
    path: fileURLToPath(new URL("mobile.png", shots)),
    fullPage: true,
    animations: "disabled",
  });

  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("link", { name: /leetcode.com/ }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "By activity" }).count(), 0);
});
