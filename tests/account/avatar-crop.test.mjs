import assert from "node:assert/strict";
import test from "node:test";
import {
  INITIAL_CROP,
  MAX_ZOOM,
  clampCrop,
  moveCrop,
  outputSize,
  photoSize,
  renderCrop,
  rotateCrop,
  zoomCrop,
} from "../../src/lib/account/avatar-crop.mjs";

const landscape = { width: 8000, height: 6000 };

test("a new photo fills the frame and stops at its edges", () => {
  assert.equal(photoSize(landscape, INITIAL_CROP).height, 1);
  const moved = moveCrop(landscape, INITIAL_CROP, 5, 5);
  assert.ok(Math.abs(moved.x - 1 / 6) < 1e-9);
  assert.equal(moved.y, 0);
});

test("rotation keeps the framed subject and swaps the draggable axis", () => {
  const start = moveCrop(landscape, INITIAL_CROP, 0.1, 0);
  const turned = rotateCrop(landscape, start, true);
  assert.equal(turned.rotation, 90);
  assert.ok(Math.abs(turned.x) < 1e-9);
  assert.ok(Math.abs(turned.y - 0.1) < 1e-9);
  const back = rotateCrop(landscape, turned, false);
  assert.equal(back.rotation, 0);
  assert.ok(Math.abs(back.x - 0.1) < 1e-9);
  let full = start;
  for (let i = 0; i < 4; i++) full = rotateCrop(landscape, full, true);
  assert.equal(full.rotation, 0);
  assert.ok(Math.abs(full.x - 0.1) < 1e-9);
});

test("zoom is bounded and zooming out never exposes an empty edge", () => {
  assert.equal(zoomCrop(landscape, INITIAL_CROP, 99).zoom, MAX_ZOOM);
  const corner = moveCrop(
    landscape,
    zoomCrop(landscape, INITIAL_CROP, 4),
    9,
    9,
  );
  const out = zoomCrop(landscape, corner, 1);
  assert.deepEqual(out, clampCrop(landscape, out));
  assert.equal(out.y, 0);
});

test("output is resized to fit whatever the photo's size", () => {
  assert.equal(outputSize(landscape, INITIAL_CROP), 1024);
  assert.equal(outputSize({ width: 600, height: 500 }, INITIAL_CROP), 500);
  assert.equal(outputSize({ width: 40, height: 40 }, INITIAL_CROP), 256);
});

test("rendering produces a JPEG and reports an encoding failure", async (t) => {
  const original = globalThis.document;
  t.after(() => {
    globalThis.document = original;
  });
  let encoded = {};
  const draws = [];
  const canvas = {
    getContext: () => ({
      fillRect() {},
      translate() {},
      rotate() {},
      drawImage: (...args) => draws.push(args),
    }),
    toBlob: (done, type) => {
      if (encoded) encoded.type = type;
      done(encoded);
    },
  };
  globalThis.document = { createElement: () => canvas };
  const image = {};
  assert.equal(
    (await renderCrop(image, landscape, INITIAL_CROP)).type,
    "image/jpeg",
  );
  assert.equal(canvas.width, 1024);
  assert.equal(canvas.height, 1024);
  assert.equal(draws[0][0], image);
  assert.equal(draws[0][4], 1024);
  encoded = null;
  await assert.rejects(renderCrop(image, landscape, INITIAL_CROP), /Try again/);
});
