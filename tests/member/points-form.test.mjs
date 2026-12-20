import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";
import * as validation from "../../src/lib/points/validation.mjs";

const require = createRequire(import.meta.url);
const gatsbyRequire = createRequire(require.resolve("gatsby/package.json"));
const { transformFileSync } = gatsbyRequire("@babel/core");
const path = require.resolve("../../src/components/points/PointsProfile.js");
const { code } = transformFileSync(path, {
  babelrc: false,
  configFile: false,
  presets: [gatsbyRequire.resolve("@babel/preset-react")],
  plugins: [gatsbyRequire.resolve("@babel/plugin-transform-modules-commonjs")],
});

test("activity form submits without a summary and keeps the note limit", async () => {
  const submitted = [];
  const categories = ["leetcode", "paper", "project"].map((code) => ({
    code,
    label: code,
    points: 10,
  }));
  const request = async (path, options) => {
    if (path === "/points/categories") return { categories };
    if (path === "/points/me") return { allTime: 0, last30Days: 0, claims: [] };
    if (path === "/points/claims") {
      submitted.push(JSON.parse(options.body));
      return { points: 10 };
    }
    throw new Error(`Unexpected request: ${path}`);
  };
  const overrides = {
    gatsby: {
      Link: ({ children }) => React.createElement("a", null, children),
    },
    "../../lib/auth/client": { getAuthClient: () => null },
    "../../lib/account/client.mjs": { createAccountClient: () => request },
    "../../lib/points/validation.mjs": validation,
    "./SubmissionList": { default: () => null },
    "../../styles/points.scss": {},
  };
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(
    (name) =>
      Object.hasOwn(overrides, name) ? overrides[name] : require(name),
    module,
    module.exports,
  );
  const PointsProfile = module.exports.default;
  let renderer;
  try {
    await act(async () => {
      renderer = create(
        React.createElement(PointsProfile, {
          identity: { id: "fixture" },
          variant: "points",
        }),
      );
    });
    const field = (id) => renderer.root.findByProps({ id });
    const submit = () => renderer.root.findByProps({ type: "submit" });
    assert.equal(field("point-summary").props.required, undefined);
    assert.match(
      renderer.root.findByProps({ htmlFor: "point-summary" }).children.join(""),
      /optional/,
    );
    for (const category of categories) {
      await act(async () => {
        field("point-category").props.onChange({
          target: { value: category.code },
        });
        field("point-url").props.onChange({
          target: { value: "https://example.org/work" },
        });
      });
      await act(async () => {
        renderer.root
          .findByProps({ type: "checkbox" })
          .props.onChange({ target: { checked: true } });
      });
      assert.equal(submit().props.disabled, false);
      await act(async () => {
        field("point-summary").props.onChange({
          target: { value: "x\n".repeat(8).padEnd(10000, "x") },
        });
      });
      assert.equal(field("point-summary").props.rows, 9);
      assert.equal(submit().props.disabled, false);
      await act(async () => {
        field("point-summary").props.onChange({
          target: { value: "🌱".repeat(10001) },
        });
      });
      assert.equal(submit().props.disabled, true);
      await act(async () => {
        field("point-summary").props.onChange({
          target: { value: " \t\u0085\u00a0" },
        });
      });
      assert.equal(submit().props.disabled, false);
      await act(async () => {
        await renderer.root
          .findByType("form")
          .props.onSubmit({ preventDefault() {} });
      });
      assert.equal(submitted.at(-1).summary, "");
      assert.equal(field("point-summary").props.rows, 2);
      assert.equal(
        renderer.root.findAllByProps({ id: "point-summary-count" }).length,
        0,
      );
      assert.equal(submitted.at(-1).category, category.code);
      assert.equal(field("point-summary").props.value, "");
    }
    assert.equal(submitted.length, 3);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
  }
});
