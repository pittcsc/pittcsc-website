import assert from "node:assert/strict";
import { test } from "node:test";
import { onTabReturn } from "../../src/lib/tab-return.mjs";

test("a returning tab refreshes once, and later returns refresh again", () => {
  const win = new EventTarget();
  const doc = new EventTarget();
  let time = 0;
  let refreshes = 0;
  const stop = onTabReturn(() => refreshes++, { win, doc, now: () => time });
  const focus = () => win.dispatchEvent(new Event("focus"));
  const visibility = (state) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  };

  visibility("visible");
  time += 5;
  focus();
  assert.equal(refreshes, 1);

  time += 1000;
  visibility("hidden");
  assert.equal(refreshes, 1);
  focus();
  assert.equal(refreshes, 2);

  stop();
  time += 1000;
  focus();
  visibility("visible");
  assert.equal(refreshes, 2);
});
