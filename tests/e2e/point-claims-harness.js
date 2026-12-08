import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import PointClaims from "../../src/components/staff/points/PointClaims.js";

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
      points: 40,
      awarded: 4,
      revoked: 0,
      withdrawn: 1,
    },
  ],
  members: [
    { id: "member-1", name: "Preston Probst", points: 80, claims: 8 },
    { id: "member-zero", name: "Zero Points", points: 0, claims: 0 },
    { id: "member-2", name: "Maya Chen", points: 60, claims: 6 },
    { id: "member-3", name: "Jordan Ellis", points: 40, claims: 4 },
    { id: "member-4", name: "Sam Patel", points: 30, claims: 3 },
  ],
};

function request(path) {
  if (path.startsWith("/staff/points/summary")) return Promise.resolve(summary);
  if (path.startsWith("/points/categories")) {
    return Promise.resolve({
      categories: [
        { code: "leetcode", label: "LeetCode submission" },
        { code: "paper", label: "Research paper read" },
        { code: "project", label: "Project PR or commit" },
      ],
    });
  }
  return Promise.resolve({
    claims: [
      {
        id: "claim-1",
        memberID: "member-1",
        memberName: "Preston Probst",
        category: "leetcode",
        url: "https://leetcode.com/problems/two-sum/submissions/2211844194",
        points: 10,
        status: "awarded",
        awardedAt: "2026-12-07T15:00:00Z",
        summary: "Sliding window over the indices.",
      },
    ],
    hasMore: false,
  });
}

function MemberPreview({ path, onBack }) {
  const id = path.split("/").filter(Boolean).at(-1);
  const member = summary.members.find((item) => item.id === id);
  return React.createElement(
    "section",
    { className: "csc-staff csc-staff-points" },
    React.createElement(
      "button",
      {
        type: "button",
        className: "csc-staff-points-switch",
        onClick: onBack,
      },
      "Back",
    ),
    React.createElement("h1", null, member?.name || "Member"),
    React.createElement(
      "p",
      null,
      "On the real site this opens their page in Members. This preview only has the point claims screen.",
    ),
  );
}

function App() {
  const [search, setSearch] = useState(() =>
    new URLSearchParams(window.location.search).get("list") === "1"
      ? ""
      : "?view=visualize",
  );
  const [memberPath, setMemberPath] = useState(null);
  const [play, setPlay] = useState(0);
  window.__pointClaimsNavigate = (to) => {
    const url = new URL(to, "http://localhost");
    setMemberPath(null);
    setSearch(url.search);
  };
  window.__pointClaimsMember = setMemberPath;
  const replay = React.createElement(
    "p",
    { className: "preview-note" },
    "Sample names. ",
    React.createElement(
      "button",
      { type: "button", onClick: () => setPlay((value) => value + 1) },
      "Play the pie again",
    ),
  );
  if (memberPath) {
    return React.createElement(
      React.Fragment,
      null,
      replay,
      React.createElement(MemberPreview, {
        path: memberPath,
        onBack: () => setMemberPath(null),
      }),
    );
  }
  return React.createElement(
    React.Fragment,
    null,
    replay,
    React.createElement(PointClaims, {
      key: play,
      identity: { id: "staff" },
      request,
      search,
    }),
  );
}

createRoot(document.getElementById("root")).render(React.createElement(App));
