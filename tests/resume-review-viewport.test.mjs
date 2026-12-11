import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { act, create } from "react-test-renderer";
import { useResumeReviewViewport } from "../src/lib/resume-review/viewport.mjs";

function ViewportState() {
  const { fits, hasFit } = useResumeReviewViewport();
  return React.createElement("div", {
    "data-fits": fits,
    "data-has-fit": hasFit,
  });
}

test("the server renders without a browser or a mounted review", () => {
  assert.equal(
    renderToString(React.createElement(ViewportState)),
    '<div data-has-fit="false"></div>',
  );
});

test("a cramped viewport delays the workspace and later resizes preserve it", (t) => {
  const media = Object.assign(new EventTarget(), { matches: false });
  const removeListener = t.mock.method(media, "removeEventListener");
  globalThis.window = {
    matchMedia(query) {
      assert.equal(query, "(min-width: 768px) and (min-height: 600px)");
      return media;
    },
  };
  t.after(() => delete globalThis.window);

  let view;
  act(() => {
    view = create(React.createElement(ViewportState));
  });
  function expectViewport(fits, hasFit) {
    assert.deepEqual(view.toJSON().props, {
      "data-fits": fits,
      "data-has-fit": hasFit,
    });
  }

  function resize(matches) {
    act(() => {
      media.matches = matches;
      media.dispatchEvent(new Event("change"));
    });
  }

  expectViewport(false, false);
  resize(true);
  expectViewport(true, true);
  resize(false);
  expectViewport(false, true);
  resize(true);
  expectViewport(true, true);
  act(() => view.unmount());
  assert.equal(removeListener.mock.callCount(), 1);
});
