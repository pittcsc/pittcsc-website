import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";
import { loadComponent } from "./load-component.mjs";

test("a session refresh does not restart staff access, but navigation and revocation still apply", async (t) => {
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
  let calls = 0;
  let allow;
  const Dashboard = loadComponent("StaffDashboard.js", {
    gatsby: { Link: "a" },
    "../../lib/auth/client": {},
    "../../lib/account/client.mjs": {
      createAccountClient:
        () =>
        async (path, { signal }) => {
          assert.equal(path, "/staff/access");
          calls++;
          await new Promise((resolve) => {
            allow = resolve;
          });
          assert.equal(signal.aborted, false);
        },
    },
    "./StaffHome": () => "Staff home",
    "./tools": {
      toolViews: { "user-management": { Component: () => "Users" } },
    },
    "../../styles/staff/dashboard.scss": {},
  });
  const page = (pathname, roles = ["staff"]) =>
    React.createElement(Dashboard, {
      identity: { id: "staff", roles },
      pathname,
    });
  let view;
  t.after(() => {
    act(() => view.unmount());
    delete globalThis.window;
    delete globalThis.document;
  });
  const home = "/dashboard/staff";
  await act(async () => {
    view = create(page(home));
  });
  await act(async () => view.update(page(home)));
  assert.equal(calls, 1);
  await act(async () => allow());
  assert.equal(view.toJSON(), "Staff home");
  await act(async () => view.update(page(home + "/user-management")));
  assert.equal(calls, 2);
  await act(async () => allow());
  assert.match(JSON.stringify(view.toJSON()), /Users/);
  await act(async () => view.update(page(home, ["member"])));
  assert.match(JSON.stringify(view.toJSON()), /Access restricted/);
  assert.equal(calls, 2);
});
