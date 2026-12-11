// Pure helpers for the staff point-claims charts. The Go summary is the source
// of the numbers; this only decides how those numbers are drawn.

export const ACTIVITY_CHARTS = ["pie", "bar", "sankey"];
export const MEMBER_CHARTS = ["bar", "pie", "scatter"];
export const MEMBER_PIE_LIMIT = 10;

const ACTIVITY_COLORS = {
  leetcode: "#213f9d",
  paper: "#f5b82e",
  project: "#182f78",
};
const ACTIVITY_FALLBACK = ["#213f9d", "#f5b82e", "#182f78", "#1b2a4a"];
const MEMBER_SLICE_COLORS = Array.from({ length: 9 }, (_, step) =>
  mixHex("#213f9d", "#d5dcf0", (step / 8) * 0.72),
);

export const STATUS_ORDER = ["awarded", "revoked", "withdrawn"];
export const STATUS_LABELS = {
  awarded: "Awarded",
  revoked: "Revoked",
  withdrawn: "Withdrawn",
};
export const STATUS_COLORS = {
  awarded: "#213f9d",
  revoked: "#182f78",
  withdrawn: "#f5b82e",
};

function mixHex(from, to, amount) {
  const channel = (hex, offset) => parseInt(hex.slice(offset, offset + 2), 16);
  const mixed = [1, 3, 5].map((offset) =>
    Math.round(
      channel(from, offset) +
        (channel(to, offset) - channel(from, offset)) * amount,
    ),
  );
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export function visualizeRequested(search = "") {
  const value = search.startsWith("?") ? search.slice(1) : search;
  return new URLSearchParams(value).get("view") === "visualize";
}

export function activityColor(code, index = 0) {
  return (
    ACTIVITY_COLORS[code] || ACTIVITY_FALLBACK[index % ACTIVITY_FALLBACK.length]
  );
}

export function memberSliceColor(index, other = false) {
  if (other) return "#182f78";
  if (index === 0) return "#f5b82e";
  return MEMBER_SLICE_COLORS[
    Math.min(index - 1, MEMBER_SLICE_COLORS.length - 1)
  ];
}

export function chartChoice(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function byName(left, right) {
  return String(left.name || left.label || "").localeCompare(
    String(right.name || right.label || ""),
  );
}

export function rankedMembers(members = []) {
  return members
    .filter(
      (member) =>
        member && member.id && member.name && Number(member.points) > 0,
    )
    .map((member) => ({
      id: String(member.id),
      name: String(member.name),
      points: Number(member.points),
      claims: Math.max(0, Number(member.claims) || 0),
    }))
    .sort(
      (left, right) =>
        right.points - left.points ||
        byName(left, right) ||
        left.id.localeCompare(right.id),
    );
}

export function rankedActivities(activities = []) {
  return activities
    .filter((activity) => activity && activity.code && activity.label)
    .map((activity) => ({
      code: String(activity.code),
      label: String(activity.label),
      points: Math.max(0, Number(activity.points) || 0),
      awarded: Math.max(0, Number(activity.awarded) || 0),
      revoked: Math.max(0, Number(activity.revoked) || 0),
      withdrawn: Math.max(0, Number(activity.withdrawn) || 0),
    }))
    .sort(
      (left, right) =>
        right.points - left.points ||
        left.label.localeCompare(right.label) ||
        left.code.localeCompare(right.code),
    );
}

export function pieModel(items, limit) {
  const ranked = items.filter((item) => item.points > 0);
  const total = ranked.reduce((sum, item) => sum + item.points, 0);
  if (!total) return { total: 0, slices: [] };
  let rows = ranked;
  if (limit && ranked.length > limit) {
    const rest = ranked.slice(limit);
    rows = [
      ...ranked.slice(0, limit),
      {
        id: "",
        code: "other",
        name: "Other",
        label: "Other",
        points: rest.reduce((sum, item) => sum + item.points, 0),
        other: true,
      },
    ];
  }
  let cursor = -Math.PI / 2;
  const slices = rows.map((row) => {
    const sweep = (row.points / total) * Math.PI * 2;
    const slice = {
      ...row,
      start: cursor,
      end: cursor + sweep,
      fraction: row.points / total,
    };
    cursor += sweep;
    return slice;
  });
  return { total, slices };
}

// Drawn wedges stay inside their own final sector, so a reveal never paints
// one slice on top of another.
export function pieReveal(slices, progress) {
  let cursor = 0;
  const drawn = [];
  slices.forEach((slice, index) => {
    const sweep = slice.end - slice.start;
    const amount = Math.min(sweep, Math.max(0, progress - cursor));
    cursor += sweep;
    if (amount > 0.004) {
      drawn.push({ ...slice, index, end: slice.start + amount });
    }
  });
  return drawn;
}

export function piePath(start, end, cx = 100, cy = 100, r = 72) {
  const sweep = end - start;
  if (sweep >= Math.PI * 2 - 1e-4) {
    return `M ${cx - r} ${cy} A ${r} ${r} 0 1 1 ${cx + r} ${cy} A ${r} ${r} 0 1 1 ${cx - r} ${cy} Z`;
  }
  const x1 = cx + r * Math.cos(start);
  const y1 = cy + r * Math.sin(start);
  const x2 = cx + r * Math.cos(end);
  const y2 = cy + r * Math.sin(end);
  const large = sweep > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${round(x1)} ${round(y1)} A ${r} ${r} 0 ${large} 1 ${round(x2)} ${round(y2)} Z`;
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

export function barWidths(values) {
  const max = values.reduce((highest, value) => Math.max(highest, value), 0);
  return values.map((value) => (max > 0 ? (value / max) * 100 : 0));
}

const SANKEY_WIDTH = 640;
const SANKEY_HEIGHT = 280;
const SANKEY_NODE_WIDTH = 16;
const SANKEY_GAP = 10;
const SANKEY_LABEL = 176;

export function sankeyLayout(activities) {
  const rows = activities
    .map((activity) => ({
      ...activity,
      total: activity.awarded + activity.revoked + activity.withdrawn,
    }))
    .filter((activity) => activity.total > 0)
    .sort((left, right) => left.label.localeCompare(right.label));
  const statuses = STATUS_ORDER.map((status) => ({
    status,
    label: STATUS_LABELS[status],
    total: rows.reduce((sum, row) => sum + row[status], 0),
  })).filter((status) => status.total > 0);
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const empty = {
    width: SANKEY_WIDTH,
    height: SANKEY_HEIGHT,
    nodeWidth: SANKEY_NODE_WIDTH,
    left: [],
    right: [],
    links: [],
  };
  if (!total) return empty;

  const left = labelNodes(placeNodes(rows, SANKEY_LABEL, total));
  const right = labelNodes(
    placeNodes(
      statuses,
      SANKEY_WIDTH - SANKEY_LABEL - SANKEY_NODE_WIDTH,
      total,
    ),
  );
  const links = [];
  const sourceCursor = new Map(left.map((node) => [node.code, node.y]));
  const targetCursor = new Map(right.map((node) => [node.status, node.y]));
  for (const source of left) {
    for (const status of STATUS_ORDER) {
      const value = source[status];
      if (!value) continue;
      const target = right.find((node) => node.status === status);
      const sourceH = (value / source.total) * source.h;
      const targetH = (value / target.total) * target.h;
      const sourceY = sourceCursor.get(source.code);
      const targetY = targetCursor.get(status);
      sourceCursor.set(source.code, sourceY + sourceH);
      targetCursor.set(status, targetY + targetH);
      links.push({
        code: source.code,
        status,
        value,
        color: activityColor(source.code),
        x1: source.x + SANKEY_NODE_WIDTH,
        x2: target.x,
        sourceY,
        sourceH,
        targetY,
        targetH,
      });
    }
  }
  return {
    width: SANKEY_WIDTH,
    height: SANKEY_HEIGHT,
    nodeWidth: SANKEY_NODE_WIDTH,
    left,
    right,
    links,
  };
}

function placeNodes(items, x, total) {
  const gaps = SANKEY_GAP * Math.max(items.length - 1, 0);
  const usable = SANKEY_HEIGHT - 16 - gaps;
  let y = 8;
  return items.map((item) => {
    const h = Math.max((item.total / total) * usable, 1);
    const node = { ...item, x, y, h };
    y += h + SANKEY_GAP;
    return node;
  });
}

function labelNodes(nodes) {
  const centers = [];
  return nodes.map((node) => {
    const center = node.y + node.h / 2;
    const showLabel = !centers.some((placed) => Math.abs(placed - center) < 16);
    if (showLabel) centers.push(center);
    return { ...node, showLabel };
  });
}

export function sankeyPath(link) {
  const mid = (link.x1 + link.x2) / 2;
  const y1 = round(link.sourceY);
  const y2 = round(link.targetY);
  const y3 = round(link.sourceY + link.sourceH);
  const y4 = round(link.targetY + link.targetH);
  return `M ${link.x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${link.x2} ${y2} L ${link.x2} ${y4} C ${mid} ${y4}, ${mid} ${y3}, ${link.x1} ${y3} Z`;
}

export function scatterLayout(members, width = 320, height = 200) {
  const pad = { top: 12, right: 12, bottom: 28, left: 36 };
  const maxClaims = Math.max(1, ...members.map((member) => member.claims), 1);
  const maxPoints = Math.max(1, ...members.map((member) => member.points), 1);
  const groups = new Map();
  for (const member of members) {
    const key = `${member.claims}\u0000${member.points}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(member);
  }
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  return {
    width,
    height,
    pad,
    maxClaims,
    maxPoints,
    groups: [...groups.values()].map((group) => {
      const member = group[0];
      const x = pad.left + (plotW * member.claims) / maxClaims;
      const y = pad.top + plotH * (1 - member.points / maxPoints);
      return {
        members: group,
        x,
        y,
        left: (x / width) * 100,
        top: (y / height) * 100,
      };
    }),
  };
}
