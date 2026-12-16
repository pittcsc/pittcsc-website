import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import React from "react";
import { act, create } from "react-test-renderer";

const require = createRequire(import.meta.url);
const gatsbyRequire = createRequire(require.resolve("gatsby/package.json"));
const { transformFileSync } = gatsbyRequire("@babel/core");
const path = require.resolve("../../src/components/company/CompanyPicker.js");
const { code } = transformFileSync(path, {
  babelrc: false,
  configFile: false,
  presets: [gatsbyRequire.resolve("@babel/preset-react")],
  plugins: [gatsbyRequire.resolve("@babel/plugin-transform-modules-commonjs")],
});
const module = { exports: {} };
new Function("require", "module", "exports", code)(
  (name) => (name.startsWith(".") ? name : require(name)),
  module,
  module.exports,
);
const CompanyPicker = module.exports.default;

test("the company row is the checkbox and a failed choice preserves the query", async (t) => {
  const document = globalThis.document;
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
  };
  t.after(() => {
    globalThis.document = document;
  });
  const company = { id: "imc", name: "IMC Trading", logo: null };
  const selections = [];
  const input = { value: "IMC", focus() {} };
  let view;
  await act(async () => {
    view = create(
      React.createElement(CompanyPicker, {
        label: "Add a company",
        request: async () => ({ companies: [company], exactMatch: true }),
        onSelect: (...args) => selections.push(args) > 1,
      }),
      {
        createNodeMock: (node) => (node.props.type === "search" ? input : null),
      },
    );
  });
  const search = () => view.root.findByProps({ type: "search" });
  const choice = () => view.root.findByProps({ role: "checkbox" });
  await act(async () => {
    search().props.onChange({ target: input });
    await delay(225);
  });
  await act(async () => {
    view.root.findByProps({ className: "csc-company-picker" }).props.onBlur({
      relatedTarget: null,
      currentTarget: { contains: () => false },
    });
  });
  assert.equal(choice().type, "button");
  assert.equal(choice().props["aria-checked"], false);
  await act(async () => {
    await choice().props.onClick();
  });
  assert.equal(search().props.value, "IMC");
  await act(async () => {
    await choice().props.onClick();
  });
  assert.equal(search().props.value, "");
  assert.deepEqual(selections, [
    [company, true],
    [company, true],
  ]);
  assert.equal(view.root.findAllByProps({ role: "checkbox" }).length, 0);
  await act(async () => view.unmount());
});
