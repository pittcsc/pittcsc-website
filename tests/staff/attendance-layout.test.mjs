import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { promisify } from "node:util";
import { compile } from "sass";

const chrome = process.env.ATTENDANCE_TEST_CHROME;
const run = promisify(execFile);

test(
  "attendance headers stay spaced and columns stay in place while sorting",
  {
    skip: !chrome && "Set ATTENDANCE_TEST_CHROME to a Chrome executable",
  },
  async () => {
    const css = ["auth.scss", "staff/attendance.scss"]
      .map(
        (path) =>
          compile(
            fileURLToPath(new URL(`../../src/styles/${path}`, import.meta.url)),
            {
              quietDeps: true,
              silenceDeprecations: ["import"],
            },
          ).css,
      )
      .join("\n");
    const dir = await mkdtemp(join(tmpdir(), "csc-attendance-layout-"));
    try {
      const fixture = join(dir, "attendance.html");
      await writeFile(
        fixture,
        `<!doctype html>
      <meta charset="utf-8">
      <style>
        *, ::before, ::after { box-sizing: border-box; }
        body { font: 16px Arial, sans-serif; }
        ${css}
      </style>
      <main class="csc-auth">
        <section class="csc-staff-attendance" style="width: 760px; margin: auto">
          <div class="csc-attendance-table">
            <table><thead><tr>
              <th>Member</th>
              <th aria-sort="descending"><button class="csc-auth-secondary">Events attended <span>↓</span></button></th>
              <th>Last event attended</th>
            </tr></thead><tbody></tbody></table>
          </div>
        </section>
      </main>
      <script>
        const section = document.querySelector("section");
        const rows = document.querySelector("tbody");
        const header = document.querySelectorAll("thead th");
        const sortButton = header[1].querySelector("button");
        const checkHeaderSpacing = () => {
          const button = sortButton.getBoundingClientRect();
          const cell = header[1].getBoundingClientRect();
          if (button.left < cell.left + 8 || button.right > cell.right - 8) {
            document.body.dataset.layout = "sort button out of bounds";
            throw Error("Sort button needs space on both sides of its header cell");
          }
        };
        const columns = () => Array.from(header, (cell) => {
          const { left, width } = cell.getBoundingClientRect();
          return [left, width];
        }).toString();
        for (const width of [760, 320]) {
          section.style.width = width + "px";
          for (const [before, after, sort] of [["↓", "↑", "ascending"], ["↑", "↓", "descending"]]) {
            rows.innerHTML = "<tr><th>Avery Morgan</th><td>11</td><td>Long Technical Workshop and Project Showcase</td></tr>".repeat(24);
            header[1].querySelector("span").textContent = before;
            checkHeaderSpacing();
            const initial = columns();
            header[1].setAttribute("aria-sort", sort);
            header[1].querySelector("span").textContent = after;
            rows.replaceChildren();
            checkHeaderSpacing();
            if (columns() !== initial) throw Error("Columns moved during loading");
            rows.innerHTML = "<tr><th>Alexandra Thompson</th><td>0</td><td>—</td></tr>";
            if (columns() !== initial) throw Error("Columns moved after loading");
          }
        }
        document.body.dataset.layout = "stable";
      </script>`,
      );
      const { stdout } = await run(
        chrome,
        [
          "--headless",
          "--no-first-run",
          "--disable-background-networking",
          `--user-data-dir=${dir}/profile`,
          "--dump-dom",
          pathToFileURL(fixture).href,
        ],
        { timeout: 15_000 },
      );
      assert.equal(stdout.match(/<body data-layout="([^"]+)">/)?.[1], "stable");
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  },
);
