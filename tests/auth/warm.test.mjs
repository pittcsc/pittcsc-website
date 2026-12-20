import assert from "node:assert/strict";
import test from "node:test";
import { createApiWarmer } from "../../src/lib/auth/warm.mjs";

test("intent and navigation share one anonymous wake-up and can retry after idle", async (t) => {
  let now = 0;
  const requests = t.mock.method(globalThis, "fetch", async () => ({}));
  const warm = createApiWarmer("https://api.example.org/", () => now);
  warm();
  warm();
  assert.equal(requests.mock.callCount(), 1);
  assert.deepEqual(requests.mock.calls[0].arguments, [
    "https://api.example.org/health",
    { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" },
  ]);
  now += 60000;
  warm();
  assert.equal(requests.mock.callCount(), 2);
});

test("a failed warm-up does not prevent a retry", async (t) => {
  const requests = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("offline");
  });
  const warm = createApiWarmer("https://api.example.org");
  warm();
  await Promise.resolve();
  warm();
  assert.equal(requests.mock.callCount(), 2);
});
