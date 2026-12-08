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

function App() {
  const [search, setSearch] = useState(window.location.search);
  window.__pointClaimsNavigate = (to) => {
    const url = new URL(to, "http://localhost");
    setSearch(url.search);
  };
  return React.createElement(PointClaims, {
    identity: { id: "staff" },
    request,
    search,
  });
}

createRoot(document.getElementById("root")).render(React.createElement(App));
