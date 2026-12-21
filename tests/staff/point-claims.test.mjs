import assert from "node:assert/strict";
import { loadComponent } from "./load-component.mjs";
import test from "node:test";
import React from "react";
import { act, create } from "react-test-renderer";
import {
  activityColor,
  barWidths,
  memberSliceColor,
  chartChoice,
  pieModel,
  piePath,
  pieReveal,
  rankedMembers,
  sankeyLayout,
  scatterLayout,
  visualizeRequested,
} from "../../src/lib/staff/point-claims.mjs";

const navigations = [];
const gatsby = {
  navigate(to) {
    navigations.push(to);
  },
  Link: ({ to, children, ...props }) =>
    React.createElement("a", { href: to, ...props }, children),
};
const memberLink = ({ id, children, ...props }) =>
  React.createElement(
    "a",
    { href: `/dashboard/members/${id}`, ...props },
    children,
  );
const PointClaimCharts = loadComponent("points/PointClaimCharts.js", {
  gatsby,
  "../../member/MemberLink": memberLink,
});
const PointClaims = loadComponent("points/PointClaims.js", {
  gatsby,
  "../../points/SubmissionSummary": loadComponent(
    "../points/SubmissionSummary.js",
    { "../../styles/submission-summary.scss": {} },
  ),
  "./PointClaimCharts": PointClaimCharts,
  "../../member/MemberLink": memberLink,
  "../StaffBreadcrumb": ({ current, children }) =>
    React.createElement("nav", null, children, current),
  "../../../styles/staff/points.scss": {},
});

const summary = {
  activities: [
    {
      code: "leetcode",
      label: "LeetCode submission",
      points: 120,
      awarded: 12,
      revoked: 1,
      withdrawn: 0,
    },
    {
      code: "paper",
      label: "Research paper read",
      points: 70,
      awarded: 7,
      revoked: 0,
      withdrawn: 2,
    },
    {
      code: "project",
      label: "Project PR or commit",
      points: 0,
      awarded: 0,
      revoked: 0,
      withdrawn: 0,
    },
  ],
  members: [
    { id: "member-1", name: "Preston Probst", points: 80, claims: 8 },
    { id: "member-zero", name: "Zero Points", points: 0, claims: 0 },
    { id: "member-2", name: "Maya Chen", points: 40, claims: 4 },
  ],
};

function request(path) {
  if (path.startsWith("/staff/points/summary")) return Promise.resolve(summary);
  if (path.startsWith("/points/categories")) {
    return Promise.resolve({
      categories: [{ code: "paper", label: "Research paper read" }],
    });
  }
  if (path.startsWith("/staff/points/claims")) {
    return Promise.resolve({
      claims: [
        {
          id: "claim-1",
          memberID: "member-1",
          memberName: "Preston Probst",
          category: "leetcode",
          summary: "if n <= 2:\n    return n",
          url: "https://leetcode.com/problems/two-sum/submissions/1",
          points: 10,
          status: "awarded",
          awardedAt: "2026-12-07T12:00:00Z",
        },
      ],
      hasMore: false,
    });
  }
  return Promise.reject(new Error(path));
}

const button = (view, label) =>
  view.root
    .findAllByType("button")
    .find((node) => node.children.includes(label));

test("visualize opens only from the staff query", () => {
  assert.equal(visualizeRequested(""), false);
  assert.equal(visualizeRequested("?page=2"), false);
  assert.equal(visualizeRequested("view=Visualize"), false);
  assert.equal(visualizeRequested("?view=visualize"), true);
  assert.equal(visualizeRequested("view=visualize&page=2"), true);
});

test("member charts omit people with no awarded points", () => {
  const members = rankedMembers(summary.members);
  assert.deepEqual(
    members.map((member) => member.name),
    ["Preston Probst", "Maya Chen"],
  );
  assert.equal(
    rankedMembers([{ id: "a", name: "Ada", points: 0, claims: 0 }]).length,
    0,
  );
});

test("activity colors stay in the signed-in palette", () => {
  assert.equal(activityColor("leetcode"), "#213f9d");
  assert.equal(activityColor("paper"), "#f5b82e");
  assert.equal(activityColor("project"), "#182f78");
  assert.equal(chartChoice("scatter", ["pie", "bar"], "pie"), "pie");
  assert.equal(chartChoice("bar", ["pie", "bar"], "pie"), "bar");
});

test("pie paths cover the circle and group members past the top ten", () => {
  const members = Array.from({ length: 12 }, (_, index) => ({
    id: `m-${index}`,
    name: `Member ${String(index).padStart(2, "0")}`,
    points: 12 - index,
  }));
  const model = pieModel(members, 10);
  assert.equal(model.slices.length, 11);
  assert.equal(model.slices.at(-1).name, "Other");
  assert.equal(model.slices.at(-1).points, 1 + 2);
  assert.equal(model.slices.at(-1).id, "");
  const sweep = model.slices.reduce(
    (sum, slice) => sum + (slice.end - slice.start),
    0,
  );
  assert.ok(Math.abs(sweep - Math.PI * 2) < 1e-9);
  assert.match(piePath(0, Math.PI * 2), /^M /);
  const partial = pieReveal(
    [
      { name: "A", start: 0, end: 2 },
      { name: "B", start: 2, end: 3 },
    ],
    2.4,
  );
  assert.deepEqual(
    partial.map((slice) => [slice.name, slice.start, slice.end]),
    [
      ["A", 0, 2],
      ["B", 2, 2.4],
    ],
  );
  assert.deepEqual(barWidths([0, 40, 80]), [0, 50, 100]);
});

test("sankey flows and scatter dots use the awarded counts", () => {
  const layout = sankeyLayout([
    {
      code: "leetcode",
      label: "LeetCode submission",
      points: 20,
      awarded: 2,
      revoked: 1,
      withdrawn: 0,
    },
    {
      code: "paper",
      label: "Research paper read",
      points: 10,
      awarded: 1,
      revoked: 0,
      withdrawn: 1,
    },
  ]);
  const flowed = layout.links.reduce((sum, link) => sum + link.value, 0);
  assert.equal(flowed, 5);
  const leetcode = layout.left.find((node) => node.code === "leetcode");
  const paper = layout.left.find((node) => node.code === "paper");
  assert.ok(leetcode.h > paper.h);
  const colors = Array.from({ length: 10 }, (_, index) =>
    memberSliceColor(index),
  );
  assert.equal(new Set(colors).size, 10);
  assert.equal(layout.left.reduce((sum, node) => sum + node.h, 0) > 0, true);
  const plot = scatterLayout([
    { id: "a", name: "Ada", points: 20, claims: 2 },
    { id: "b", name: "Grace", points: 20, claims: 2 },
    { id: "c", name: "Lin", points: 10, claims: 1 },
  ]);
  assert.equal(plot.groups.length, 2);
  assert.equal(plot.groups[0].members.length, 2);
  assert.ok(plot.groups[0].left > plot.groups[1].left);
});

test("staff can open the charts, switch them, and return to the list", async (t) => {
  navigations.length = 0;
  let view;
  await act(async () => {
    view = create(
      React.createElement(PointClaims, {
        identity: { id: "staff" },
        request,
        search: "",
      }),
    );
  });
  t.after(() => act(() => view.unmount()));
  assert.equal(
    button(view, "Visualize").props.className,
    "csc-staff-points-switch",
  );
  assert.match(JSON.stringify(view.toJSON()), /leetcode.com/);
  assert.ok(view.root.findByType("code"));
  await act(async () => button(view, "Visualize").props.onClick());
  assert.equal(
    navigations.at(-1),
    "/dashboard/staff/point-claims?view=visualize",
  );

  navigations.length = 0;
  let charts;
  await act(async () => {
    charts = create(
      React.createElement(PointClaims, {
        identity: { id: "staff" },
        request,
        search: "?view=visualize",
      }),
    );
  });
  t.after(() => act(() => charts.unmount()));
  const rendered = JSON.stringify(charts.toJSON());
  assert.match(rendered, /csc-pie-slice/);
  assert.match(rendered, /By activity/);
  assert.match(rendered, /By member/);
  assert.match(rendered, /Preston Probst/);
  assert.doesNotMatch(rendered, /Zero Points/);
  assert.doesNotMatch(rendered, /leetcode.com/);
  assert.equal(
    charts.root.findAllByType("nav")[0].children.at(-1),
    "Visualize",
  );
  const links = charts.root.findAll(
    (node) => node.props?.href === "/dashboard/members/member-1",
  );
  assert.ok(links.length > 0);

  const [activityType, memberType] = charts.root.findAllByType("select");
  assert.equal(activityType.props.value, "pie");
  assert.equal(memberType.props.value, "bar");
  await act(async () =>
    activityType.props.onChange({ target: { value: "sankey" } }),
  );
  await act(async () =>
    memberType.props.onChange({ target: { value: "scatter" } }),
  );
  const switched = JSON.stringify(charts.toJSON());
  assert.match(switched, /Claims by current status/);
  assert.match(switched, /csc-sankey-flow/);
  assert.match(switched, /Awarded claims and points/);
  assert.match(switched, /csc-staff-points-dot/);
  assert.match(switched, /Preston Probst/);
  await act(async () => button(charts, "Back").props.onClick());
  assert.equal(navigations.at(-1), "/dashboard/staff/point-claims");
});

test("copy preserves submitted code and explains clipboard failures", async (t) => {
  const Summary = loadComponent("../points/SubmissionSummary.js", {
    "../../styles/submission-summary.scss": {},
  });
  const source = "if n <= 2:\n    return n";
  let copied;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (value) => {
        copied = value;
      },
    },
  });
  t.after(() => {
    delete navigator.clipboard;
  });
  let view;
  await act(async () => {
    view = create(
      React.createElement(Summary, {
        summary: "```python\n" + source + "\n```",
      }),
    );
  });
  t.after(() => act(() => view.unmount()));
  await act(async () => button(view, "Copy code").props.onClick());
  assert.equal(copied, source);
  assert.match(JSON.stringify(view.toJSON()), /Copied!/);
  navigator.clipboard.writeText = async () => {
    throw new Error("denied");
  };
  await act(async () => button(view, "Copy code").props.onClick());
  assert.match(JSON.stringify(view.toJSON()), /copy it manually/);
});
