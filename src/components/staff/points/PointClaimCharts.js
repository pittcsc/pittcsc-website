/* global globalThis */

import React, { useEffect, useState } from "react";
import MemberLink from "../../member/MemberLink";
import {
  ACTIVITY_CHARTS,
  MEMBER_CHARTS,
  MEMBER_PIE_LIMIT,
  STATUS_COLORS,
  STATUS_LABELS,
  activityColor,
  barWidths,
  chartChoice,
  memberSliceColor,
  pieModel,
  piePath,
  pieReveal,
  rankedActivities,
  rankedMembers,
  sankeyLayout,
  sankeyPath,
  scatterLayout,
} from "../../../lib/staff/point-claims.mjs";

const CHART_LABELS = {
  pie: "Pie",
  bar: "Bar",
  sankey: "Sankey",
  scatter: "Scatter",
};

function ChartSelect({ label, value, options, onChange }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {CHART_LABELS[option]}
        </option>
      ))}
    </select>
  );
}

function Legend({ slices, colors, linked }) {
  return (
    <ul className="csc-staff-points-legend">
      {slices.map((slice, index) => {
        const name = slice.name || slice.label;
        const text = `${name} ${slice.points}`;
        return (
          <li key={slice.id || slice.code || name}>
            <span
              className="csc-staff-points-swatch"
              style={{ background: colors[index] }}
            />
            {linked && slice.id && !slice.other ? (
              <MemberLink id={slice.id}>{text}</MemberLink>
            ) : (
              <span>{text}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const PIE_REVEAL_MS = 1300;

function Pie({ slices, colors, label }) {
  const total = slices.reduce(
    (sum, slice) => sum + (slice.end - slice.start),
    0,
  );
  const signature = slices
    .map((slice) => `${slice.start}:${slice.end}`)
    .join("|");
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frameFn = globalThis.requestAnimationFrame;
    if (reduce || total <= 0 || !frameFn) {
      setProgress(total);
      return undefined;
    }
    let frame = 0;
    const started = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - started) / PIE_REVEAL_MS);
      const eased = 1 - (1 - t) ** 2;
      setProgress(total * eased);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    setProgress(0);
    frame = frameFn(tick);
    return () => cancelAnimationFrame(frame);
  }, [signature, total]);

  return (
    <div className="csc-staff-points-pie">
      <svg
        className="csc-pie-slice"
        viewBox="0 0 200 200"
        role="img"
        aria-label={label}
      >
        {pieReveal(slices, progress).map((slice) => (
          <path
            key={slice.id || slice.code || slice.name}
            d={piePath(slice.start, slice.end)}
            fill={colors[slice.index]}
            stroke="#ffffff"
            strokeWidth="1.5"
          >
            <title>
              {slice.name || slice.label}: {slice.points} points
            </title>
          </path>
        ))}
      </svg>
    </div>
  );
}

function Bars({ rows, linked, memberBars }) {
  const widths = barWidths(rows.map((row) => row.points));
  return (
    <ol className={`csc-staff-points-bars${memberBars ? " is-members" : ""}`}>
      {rows.map((row, index) => (
        <li key={row.id || row.code} className="csc-staff-points-bar">
          {linked && row.id ? (
            <MemberLink id={row.id}>{row.label}</MemberLink>
          ) : (
            <span className="csc-staff-points-bar-name">{row.label}</span>
          )}
          <span className="csc-staff-points-track">
            <span
              className="csc-staff-points-bar-fill"
              style={{
                width: `${widths[index]}%`,
                background: row.color,
              }}
            />
          </span>
          <span className="csc-staff-points-bar-value">{row.points}</span>
        </li>
      ))}
    </ol>
  );
}

function SankeyNode({ node, layout }) {
  const color = node.code
    ? activityColor(node.code)
    : STATUS_COLORS[node.status];
  const labelX = node.code ? node.x - 8 : node.x + layout.nodeWidth + 8;
  return (
    <g>
      <rect
        x={node.x}
        y={node.y}
        width={layout.nodeWidth}
        height={node.h}
        rx="4"
        fill={color}
      />
      {node.showLabel && (
        <text
          className="csc-staff-points-sankey-label"
          x={labelX}
          y={node.y + node.h / 2}
          textAnchor={node.code ? "end" : "start"}
          dominantBaseline="middle"
        >
          {node.label}
        </text>
      )}
      <title>
        {node.label}: {node.total} claims
      </title>
    </g>
  );
}

function Sankey({ activities }) {
  const layout = sankeyLayout(activities);
  if (!layout.links.length) return <p>No claims yet.</p>;
  return (
    <div className="csc-staff-points-sankey-wrap">
      <svg
        className="csc-staff-points-sankey"
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="img"
        aria-labelledby="points-sankey-title"
      >
        <title id="points-sankey-title">
          Claims flowing from activity to current status
        </title>
        <g className="csc-sankey-source">
          {layout.left.map((node) => (
            <SankeyNode key={node.code} node={node} layout={layout} />
          ))}
        </g>
        <g className="csc-sankey-flow">
          {layout.links.map((link) => {
            const activity = layout.left.find(
              (node) => node.code === link.code,
            );
            return (
              <path
                key={`${link.code}-${link.status}`}
                d={sankeyPath(link)}
                fill={link.color}
                fillOpacity="0.38"
              >
                <title>
                  {activity?.label} to {STATUS_LABELS[link.status]}:{" "}
                  {link.value} claims
                </title>
              </path>
            );
          })}
        </g>
        <g className="csc-sankey-target">
          {layout.right.map((node) => (
            <SankeyNode key={node.status} node={node} layout={layout} />
          ))}
        </g>
      </svg>
      <ul className="csc-staff-points-sankey-summary">
        {layout.links.map((link) => {
          const activity = layout.left.find((node) => node.code === link.code);
          return (
            <li key={`${link.code}-${link.status}`}>
              {activity?.label} to {STATUS_LABELS[link.status]}: {link.value}{" "}
              claims
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Scatter({ members }) {
  const layout = scatterLayout(members);
  if (!members.length) return <p>No awarded points yet.</p>;
  return (
    <div className="csc-staff-points-scatter">
      <div className="csc-staff-points-plot">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          aria-hidden="true"
        >
          <line
            className="csc-staff-points-axis"
            x1={layout.pad.left}
            y1={layout.height - layout.pad.bottom}
            x2={layout.width - layout.pad.right}
            y2={layout.height - layout.pad.bottom}
          />
          <line
            className="csc-staff-points-axis"
            x1={layout.pad.left}
            y1={layout.pad.top}
            x2={layout.pad.left}
            y2={layout.height - layout.pad.bottom}
          />
          <text
            x={layout.width / 2}
            y={layout.height - 6}
            textAnchor="middle"
            className="csc-staff-points-axis-label"
          >
            Claims
          </text>
          <text
            x={layout.pad.left}
            y={layout.height - 16}
            textAnchor="middle"
            className="csc-staff-points-axis-label"
          >
            0
          </text>
          <text
            x={layout.width - layout.pad.right}
            y={layout.height - 16}
            textAnchor="end"
            className="csc-staff-points-axis-label"
          >
            {layout.maxClaims}
          </text>
          <text
            x="14"
            y={layout.height / 2}
            textAnchor="middle"
            className="csc-staff-points-axis-label"
            transform={`rotate(-90 14 ${layout.height / 2})`}
          >
            Points
          </text>
          <text
            x={layout.pad.left - 6}
            y={layout.pad.top + 4}
            textAnchor="end"
            className="csc-staff-points-axis-label"
          >
            {layout.maxPoints}
          </text>
        </svg>
        {layout.groups.map((group, index) => {
          const sample = group.members[0];
          const names = group.members.map((member) => member.name).join(", ");
          const label = `${names}, ${sample.claims} claims, ${sample.points} points`;
          const style = {
            left: `${group.left}%`,
            top: `${group.top}%`,
            "--dot-i": index,
          };
          const only = group.members.length === 1 ? sample : null;
          const tip = (
            <span className="csc-staff-points-dot-tip">
              {only
                ? only.name
                : group.members.map((member) => (
                    <MemberLink key={member.id} id={member.id}>
                      {member.name}
                    </MemberLink>
                  ))}
              <span>
                {sample.claims} claims · {sample.points} points
              </span>
            </span>
          );
          return only ? (
            <MemberLink
              key={only.id}
              id={only.id}
              className="csc-staff-points-dot"
              style={style}
              aria-label={label}
            >
              <span className="csc-staff-points-dot-mark" />
              {tip}
            </MemberLink>
          ) : (
            <div
              key={group.members.map((member) => member.id).join("-")}
              className="csc-staff-points-dot is-group"
              style={style}
              tabIndex={0}
              role="group"
              aria-label={label}
            >
              <span className="csc-staff-points-dot-mark" />
              {tip}
            </div>
          );
        })}
      </div>
      <ul className="csc-staff-points-scatter-names">
        {layout.groups.map((group) => {
          const sample = group.members[0];
          return (
            <li key={group.members.map((member) => member.id).join("-")}>
              <span>
                {sample.claims} claims · {sample.points} points
              </span>
              {group.members.map((member) => (
                <MemberLink key={member.id} id={member.id}>
                  {member.name}
                </MemberLink>
              ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ActivityChart({ activities, type }) {
  if (type === "sankey") return <Sankey activities={activities} />;
  if (!activities.some((activity) => activity.points > 0)) {
    return <p>No awarded points yet.</p>;
  }
  if (type === "bar") {
    return (
      <Bars
        rows={activities.map((activity) => ({
          code: activity.code,
          label: activity.label,
          points: activity.points,
          color: activityColor(activity.code),
        }))}
      />
    );
  }
  const model = pieModel(
    activities.map((activity) => ({
      code: activity.code,
      label: activity.label,
      name: activity.label,
      points: activity.points,
    })),
  );
  const colors = model.slices.map((slice) => activityColor(slice.code));
  return (
    <>
      <Pie
        slices={model.slices}
        colors={colors}
        label="Awarded points by activity"
      />
      <Legend slices={model.slices} colors={colors} />
    </>
  );
}

function MemberChart({ members, type }) {
  if (!members.length) return <p>No awarded points yet.</p>;
  if (type === "scatter") return <Scatter members={members} />;
  if (type === "bar") {
    return (
      <Bars
        memberBars
        linked
        rows={members.map((member) => ({
          id: member.id,
          label: member.name,
          points: member.points,
        }))}
      />
    );
  }
  if (!members.some((member) => member.points > 0)) {
    return <p>No awarded points yet.</p>;
  }
  const model = pieModel(
    members.map((member) => ({
      id: member.id,
      name: member.name,
      points: member.points,
    })),
    MEMBER_PIE_LIMIT,
  );
  const colors = model.slices.map((slice, index) =>
    memberSliceColor(index, slice.other),
  );
  return (
    <>
      <Pie
        slices={model.slices}
        colors={colors}
        label="Awarded points by member"
      />
      <Legend slices={model.slices} colors={colors} linked />
    </>
  );
}

export default function PointClaimCharts({ summary }) {
  const [activityType, setActivityType] = useState("pie");
  const [memberType, setMemberType] = useState("bar");
  const activities = rankedActivities(summary?.activities);
  const members = rankedMembers(summary?.members);
  const activity = chartChoice(activityType, ACTIVITY_CHARTS, "pie");
  const member = chartChoice(memberType, MEMBER_CHARTS, "bar");

  return (
    <div className="csc-staff-points-charts">
      <article
        className="csc-staff-points-chart"
        aria-labelledby="points-by-activity"
      >
        <div className="csc-staff-points-chart-head">
          <div>
            <h2 id="points-by-activity">By activity</h2>
            <p>
              {activity === "sankey"
                ? "Claims by current status"
                : "Awarded points"}
            </p>
          </div>
          <ChartSelect
            label="Chart type for activity"
            value={activity}
            options={ACTIVITY_CHARTS}
            onChange={setActivityType}
          />
        </div>
        <div key={activity} className="csc-staff-points-chart-body">
          <ActivityChart activities={activities} type={activity} />
        </div>
      </article>
      <article
        className="csc-staff-points-chart"
        aria-labelledby="points-by-member"
      >
        <div className="csc-staff-points-chart-head">
          <div>
            <h2 id="points-by-member">By member</h2>
            <p>
              {member === "scatter"
                ? "Awarded claims and points"
                : "Awarded points"}
            </p>
          </div>
          <ChartSelect
            label="Chart type for members"
            value={member}
            options={MEMBER_CHARTS}
            onChange={setMemberType}
          />
        </div>
        <div key={member} className="csc-staff-points-chart-body">
          <MemberChart members={members} type={member} />
        </div>
      </article>
    </div>
  );
}
