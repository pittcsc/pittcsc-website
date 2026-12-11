import { getStroke } from "perfect-freehand";
import { clamp01 } from "./anchoring.mjs";

export const VIRTUAL_PAGE_WIDTH = 1000;

export function getVirtualViewBox(pageWidth = 612, pageHeight = 792) {
  const safeW = pageWidth > 0 ? pageWidth : 612;
  const safeH = pageHeight > 0 ? pageHeight : 792;
  const width = VIRTUAL_PAGE_WIDTH;
  const height = Number(((VIRTUAL_PAGE_WIDTH * safeH) / safeW).toFixed(2));
  return {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
  };
}

export function toNormalizedPoint(
  clientX,
  clientY,
  containerRect,
  pressure = 0.5,
) {
  if (!containerRect || containerRect.width <= 0 || containerRect.height <= 0) {
    return [0, 0, pressure];
  }
  const x = clamp01((clientX - containerRect.left) / containerRect.width);
  const y = clamp01((clientY - containerRect.top) / containerRect.height);
  const p = Number.isFinite(pressure)
    ? Math.max(0.1, Math.min(1, pressure))
    : 0.5;
  return [x, y, p];
}

export function simplifyStrokePoints(points, minDist = 0.004) {
  if (!Array.isArray(points) || points.length <= 2) return points || [];
  const minSq = minDist * minDist;
  const out = [points[0]];
  let last = points[0];
  for (let i = 1; i < points.length - 1; i += 1) {
    const pt = points[i];
    const dx = pt[0] - last[0];
    const dy = pt[1] - last[1];
    if (dx * dx + dy * dy >= minSq) {
      out.push(pt);
      last = pt;
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

export function getSvgPathFromStroke(points) {
  if (!Array.isArray(points) || points.length === 0) return "";
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M ${x.toFixed(2)} ${y.toFixed(2)} Z`;
  }

  const d = points.reduce(
    (acc, [x, y], i, arr) => {
      const [x2, y2] = arr[(i + 1) % arr.length];
      acc.push(
        x.toFixed(2),
        y.toFixed(2),
        ((x + x2) / 2).toFixed(2),
        ((y + y2) / 2).toFixed(2),
      );
      return acc;
    },
    ["M", points[0][0].toFixed(2), points[0][1].toFixed(2), "Q"],
  );
  d.push("Z");
  return d.join(" ");
}

export function renderFreehandSvgPath(
  normalizedPoints,
  {
    pageW = 1000,
    pageH = 1294,
    strokeWidth = 3,
    tool = "pen",
    options = {},
  } = {},
) {
  if (!Array.isArray(normalizedPoints) || normalizedPoints.length === 0) {
    return "";
  }
  const scaledPoints = normalizedPoints.map(([nx, ny, pressure = 0.5]) => [
    nx * pageW,
    ny * pageH,
    pressure,
  ]);

  const baseSize = (strokeWidth / VIRTUAL_PAGE_WIDTH) * pageW;
  const isHighlighter = tool === "highlighter";
  const strokeOptions = {
    size: isHighlighter ? baseSize * 4.5 : baseSize,
    thinning: isHighlighter ? 0 : 0.5,
    smoothing: 0.5,
    streamline: 0.5,
    simulatePressure: !normalizedPoints.some(
      (p) => p[2] !== undefined && p[2] !== 0.5,
    ),
    ...options,
  };

  const outlinePoints = getStroke(scaledPoints, strokeOptions);
  return getSvgPathFromStroke(outlinePoints);
}

export function getArrowGeometry(start, end, pageW = 1000, pageH = 1294) {
  const x1 = (start?.x ?? 0) * pageW;
  const y1 = (start?.y ?? 0) * pageH;
  const x2 = (end?.x ?? 0) * pageW;
  const y2 = (end?.y ?? 0) * pageH;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx);
  const headLen = Math.min(
    Math.max(10, pageW * 0.018),
    Math.max(8, len * 0.35),
  );

  const barb1 = [
    x2 - headLen * Math.cos(angle - Math.PI / 6),
    y2 - headLen * Math.sin(angle - Math.PI / 6),
  ];
  const barb2 = [
    x2 - headLen * Math.cos(angle + Math.PI / 6),
    y2 - headLen * Math.sin(angle + Math.PI / 6),
  ];

  const d = [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `L ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `M ${barb1[0].toFixed(2)} ${barb1[1].toFixed(2)}`,
    `L ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${barb2[0].toFixed(2)} ${barb2[1].toFixed(2)}`,
  ].join(" ");

  return {
    x1,
    y1,
    x2,
    y2,
    headPoints: [barb1, [x2, y2], barb2],
    d,
  };
}

export function getCrossoutGeometry(start, end, pageW = 1000, pageH = 1294) {
  const x1 = (start?.x ?? 0) * pageW;
  const y1 = (start?.y ?? 0) * pageH;
  const x2 = (end?.x ?? 0) * pageW;
  const y2 = (end?.y ?? 0) * pageH;

  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const boxHeight = maxY - minY;
  const boxWidth = maxX - minX;

  // If dragged vertically enough to form a box, render an X; otherwise a horizontal strike line
  if (boxHeight > pageH * 0.015 && boxWidth > pageW * 0.015) {
    const d = `M ${minX.toFixed(2)} ${minY.toFixed(2)} L ${maxX.toFixed(2)} ${maxY.toFixed(2)} M ${minX.toFixed(2)} ${maxY.toFixed(2)} L ${maxX.toFixed(2)} ${minY.toFixed(2)}`;
    return {
      variant: "x",
      lines: [
        { x1: minX, y1: minY, x2: maxX, y2: maxY },
        { x1: minX, y1: maxY, x2: maxX, y2: minY },
      ],
      d,
    };
  }

  const midY = (y1 + y2) / 2;
  const d = `M ${minX.toFixed(2)} ${midY.toFixed(2)} L ${maxX.toFixed(2)} ${midY.toFixed(2)}`;
  return {
    variant: "strike",
    lines: [{ x1: minX, y1: midY, x2: maxX, y2: midY }],
    d,
  };
}

export function getShapeSvgGeometry(markup, pageW = 1000, pageH = 1294) {
  if (!markup) return null;
  const tool = markup.tool || "pen";
  const color = markup.color || "#ef4444";
  const strokeWidth = ((markup.strokeWidth || 3) / VIRTUAL_PAGE_WIDTH) * pageW;
  const opacity =
    markup.opacity !== undefined
      ? markup.opacity
      : tool === "highlighter"
        ? 0.35
        : 1;

  if (tool === "pen" || tool === "highlighter") {
    const d = renderFreehandSvgPath(markup.points || [], {
      pageW,
      pageH,
      strokeWidth: markup.strokeWidth || 3,
      tool,
    });
    return {
      type: "path",
      tool,
      d,
      fill: color,
      opacity,
      strokeWidth,
    };
  }

  const start = markup.start || { x: 0, y: 0 };
  const end = markup.end || { x: 0, y: 0 };

  if (tool === "rect") {
    const x = Math.min(start.x, end.x) * pageW;
    const y = Math.min(start.y, end.y) * pageH;
    const width = Math.abs(end.x - start.x) * pageW;
    const height = Math.abs(end.y - start.y) * pageH;
    return {
      type: "rect",
      tool,
      x,
      y,
      width,
      height,
      stroke: color,
      strokeWidth,
      opacity,
    };
  }

  if (tool === "ellipse") {
    const minX = Math.min(start.x, end.x) * pageW;
    const maxX = Math.max(start.x, end.x) * pageW;
    const minY = Math.min(start.y, end.y) * pageH;
    const maxY = Math.max(start.y, end.y) * pageH;
    const rx = (maxX - minX) / 2;
    const ry = (maxY - minY) / 2;
    return {
      type: "ellipse",
      tool,
      cx: minX + rx,
      cy: minY + ry,
      rx,
      ry,
      stroke: color,
      strokeWidth,
      opacity,
    };
  }

  if (tool === "arrow") {
    const geom = getArrowGeometry(start, end, pageW, pageH);
    return {
      type: "arrow",
      tool,
      ...geom,
      stroke: color,
      strokeWidth,
      opacity,
    };
  }

  if (tool === "crossout") {
    const geom = getCrossoutGeometry(start, end, pageW, pageH);
    return {
      type: "crossout",
      tool,
      ...geom,
      stroke: color,
      strokeWidth,
      opacity,
    };
  }

  return null;
}
