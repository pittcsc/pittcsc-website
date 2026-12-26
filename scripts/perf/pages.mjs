// Measure built pages in headless Chrome over an emulated network, using only
// Node built-ins. Serves public/ compressed, as Netlify does.
//   node scripts/perf/pages.mjs [--dir public] [--runs 3] [--json out.json]
//     [--only /about/] [--mobile] [--fonts] [--trace dir]
// --fonts answers the render-blocking Google Fonts stylesheet after the four round
// trips a new HTTPS host costs; without it, first paint is optimistic. Profiling
// slows scripts, so ignore the timings of --trace runs.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdtempSync, statSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { brotliCompressSync, constants } from "node:zlib";

const { values: options } = parseArgs({
  options: {
    dir: { type: "string", default: "public" },
    runs: { type: "string", default: "3" },
    json: { type: "string" },
    only: { type: "string" },
    mobile: { type: "boolean", default: false },
    fonts: { type: "boolean", default: false },
    trace: { type: "string" },
  },
});
const root = resolve(options.dir);
const pages = [
  "/",
  "/about/",
  "/initiatives/",
  "/initiatives/foundry/",
  "/sponsors/",
  "/join/",
  "/projects/",
  "/meet/",
  "/login/",
].filter((page) => !options.only || page === options.only);
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff2": "font/woff2",
};
const compressed = new Map();
const server = createServer(async (request, response) => {
  let file = join(
    root,
    decodeURIComponent(new URL(request.url, "http://x").pathname),
  );
  if (file !== root && !file.startsWith(root + sep))
    return response.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory())
    file = join(file, "index.html");
  if (!existsSync(file)) return response.writeHead(404).end();
  const type = types[extname(file).toLowerCase()] || "application/octet-stream";
  response.setHeader("Content-Type", type);
  if (!/text|json|svg/.test(type))
    return createReadStream(file).pipe(response.writeHead(200));
  if (!compressed.has(file))
    compressed.set(
      file,
      brotliCompressSync(await readFile(file), {
        params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
      }),
    );
  response
    .writeHead(200, { "Content-Encoding": "br" })
    .end(compressed.get(file));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), "perf-pages-"));
const chrome = spawn(
  process.env.CHROME_PATH ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--disable-extensions",
    "--disable-background-networking",
    // Third parties (analytics, fonts) vary by the minute; block them so runs compare.
    `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1`,
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const endpoint = await new Promise((done, fail) => {
  let log = "";
  chrome.stderr.on("data", (chunk) => {
    log += chunk;
    const match = log.match(/ws:\/\/\S+/);
    if (match) done(match[0]);
  });
  chrome.once("exit", () => fail(new Error(`Chrome exited: ${log}`)));
});
const socket = new WebSocket(endpoint);
await new Promise((done) => (socket.onopen = done));
let nextID = 0;
const waiting = new Map();
const listeners = new Set();
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) {
    const { done, fail } = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) fail(new Error(message.error.message));
    else done(message.result);
  } else for (const listener of listeners) listener(message);
};
const send = (method, params = {}, sessionId) =>
  new Promise((done, fail) => {
    waiting.set(++nextID, { done, fail });
    socket.send(JSON.stringify({ id: nextID, method, params, sessionId }));
  });

const vitals = `
  window.__lcp = 0; window.__cls = 0; window.__long = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long += Math.max(0, e.duration - 50); }).observe({ type: "longtask", buffered: true });`;

async function visit(path) {
  const { browserContextId } = await send("Target.createBrowserContext");
  const { targetId } = await send("Target.createTarget", {
    url: "about:blank",
    browserContextId,
  });
  const { sessionId } = await send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const call = (method, params) => send(method, params, sessionId);
  const requests = new Map();
  let active = 0;
  let quietSince = Date.now();
  const latency = options.mobile ? 150 : 40;
  const listener = ({ method, params, sessionId: from }) => {
    if (from !== sessionId) return;
    if (method === "Fetch.requestPaused")
      setTimeout(() => {
        call("Fetch.fulfillRequest", {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: [{ name: "Content-Type", value: "text/css" }],
        }).catch(() => {}); // The page may be gone.
      }, 4 * latency);
    if (method === "Network.requestWillBeSent") {
      if (!requests.has(params.requestId)) active++;
      requests.set(params.requestId, {
        type: params.type,
        url: params.request.url,
        bytes: 0,
      });
    } else if (
      method === "Network.loadingFinished" ||
      method === "Network.loadingFailed"
    ) {
      const entry = requests.get(params.requestId);
      if (!entry || entry.done) return;
      entry.done = true;
      entry.bytes = params.encodedDataLength || 0;
      active--;
      quietSince = Date.now();
    }
  };
  listeners.add(listener);
  await call("Network.enable");
  await call("Page.enable");
  if (options.fonts)
    await call("Fetch.enable", {
      patterns: [{ urlPattern: "https://fonts.googleapis.com/*" }],
    });
  await call("Page.addScriptToEvaluateOnNewDocument", { source: vitals });
  await call("Emulation.setDeviceMetricsOverride", {
    width: options.mobile ? 390 : 1350,
    height: options.mobile ? 844 : 940,
    deviceScaleFactor: options.mobile ? 3 : 1,
    mobile: options.mobile,
  });
  if (options.mobile) await call("Emulation.setCPUThrottlingRate", { rate: 4 });
  // Lighthouse presets: slow 4G for mobile, 10 Mbps broadband for desktop.
  await call("Network.emulateNetworkConditions", {
    offline: false,
    latency,
    downloadThroughput: ((options.mobile ? 1.6 : 10) * 1e6) / 8,
    uploadThroughput: ((options.mobile ? 0.75 : 10) * 1e6) / 8,
  });
  if (options.trace) await call("Profiler.enable");
  if (options.trace) await call("Profiler.start");
  await call("Page.navigate", { url: origin + path });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 100));
    if (requests.size && active <= 0 && Date.now() - quietSince > 1000) break;
  }
  const { result } = await call("Runtime.evaluate", {
    returnByValue: true,
    expression: `(() => { const n = performance.getEntriesByType("navigation")[0];
      const p = performance.getEntriesByName("first-contentful-paint")[0];
      return { fcp: p?.startTime || 0, lcp: window.__lcp, cls: window.__cls, blocking: window.__long, load: n.loadEventEnd }; })()`,
  });
  if (options.trace) {
    const { profile: cpu } = await call("Profiler.stop");
    await mkdir(options.trace, { recursive: true });
    await writeFile(
      join(
        options.trace,
        `${path.replaceAll("/", "_").replace(/^_|_$/g, "") || "home"}.cpuprofile`,
      ),
      JSON.stringify(cpu),
    );
  }
  listeners.delete(listener);
  await send("Target.disposeBrowserContext", { browserContextId });
  const local = [...requests.values()].filter((r) => r.url.startsWith(origin));
  const sum = (...kinds) =>
    local
      .filter((r) => !kinds.length || kinds.includes(r.type))
      .reduce((total, r) => total + r.bytes, 0);
  return {
    ...result.value,
    requests: local.length,
    total: sum(),
    html: sum("Document"),
    js: sum("Script"),
    css: sum("Stylesheet"),
    image: sum("Image"),
    largest: local
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 6)
      .map((r) => [r.url.slice(origin.length), r.bytes]),
  };
}

const output = [];
try {
  // Chrome's first navigation is slower than every later one; discard it. Each
  // page also gets one discarded visit so no run pays for our own compression.
  for (const page of pages.slice(0, 1).concat(pages)) await visit(page);
  for (const page of pages) {
    const runs = [];
    for (let i = 0; i < Number(options.runs); i++) runs.push(await visit(page));
    const median = (key) =>
      runs.map((run) => run[key]).sort((a, b) => a - b)[runs.length >> 1];
    const row = { page, largest: runs[0].largest };
    for (const key of Object.keys(runs[0]))
      if (key !== "largest") row[key] = Math.round(median(key) * 1000) / 1000;
    output.push(row);
    const kb = (key) => String(Math.round(row[key] / 1024)).padStart(6);
    console.log(
      `${page.padEnd(24)} fcp ${row.fcp.toFixed(0).padStart(5)} lcp ${row.lcp.toFixed(0).padStart(6)} load ${row.load.toFixed(0).padStart(6)} tbt ${row.blocking.toFixed(0).padStart(5)} | KB total ${kb("total")} html ${kb("html")} js ${kb("js")} css ${kb("css")} img ${kb("image")} | ${row.requests} req`,
    );
  }
  if (options.json)
    await writeFile(options.json, JSON.stringify(output, null, 2));
} finally {
  // Wait for exit, not close: Chrome's helpers can keep its stderr pipe open.
  const exited = new Promise((done) => chrome.once("exit", done));
  socket.close();
  chrome.kill();
  await exited;
  server.closeAllConnections();
  server.close();
  await rm(profile, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
}
process.exit();
