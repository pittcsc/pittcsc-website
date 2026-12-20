import {
  RUBRIC_TAGS,
  RUBRIC_TAG_META,
  getRewriteStatus,
  normalizeReviewState,
} from "./review-state.mjs";
import { getCrossoutGeometry } from "./canvas-markup.mjs";

export function toPdfRect(rect, pageW, pageH) {
  return {
    x: rect.x * pageW,
    y: pageH - (rect.y + rect.h) * pageH,
    width: rect.w * pageW,
    height: rect.h * pageH,
  };
}

export function toPdfPoint(pt, pageW, pageH) {
  return {
    x: pt.x * pageW,
    y: pageH - pt.y * pageH,
  };
}

function hexToRgb(hex, rgb) {
  const clean = String(hex || "#ef4444").replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return rgb(0.93, 0.27, 0.27);
  }
  const n = parseInt(clean, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

// StandardFonts.Helvetica uses WinAnsi; replace common Unicode chars so drawText never throws
function sanitizeWinAnsi(text) {
  return String(text || "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2192/g, "->")
    .replace(/\u2022/g, "*")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, " ");
}

function wrapLines(text, maxChars = 88) {
  const words = sanitizeWinAnsi(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

export async function exportAnnotatedPdf(
  pdfBytes,
  rawReviewState,
  { candidateName = "Candidate" } = {},
) {
  const state = normalizeReviewState(rawReviewState);
  // Dashboard routes share this module, but only PDF downloads need pdf-lib.
  const { PDFDocument, rgb, StandardFonts } = await import("pdf-lib");
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const pages = pdfDoc.getPages();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // 1. Draw comment highlights & pin badges
  state.comments.forEach((comment, idx) => {
    const page = pages[(comment.pageNumber || 1) - 1];
    if (!page) return;
    const { width: pageW, height: pageH } = page.getSize();

    if (comment.anchor?.rects?.length) {
      for (const rect of comment.anchor.rects) {
        const box = toPdfRect(rect, pageW, pageH);
        page.drawRectangle({
          ...box,
          color: rgb(1, 0.92, 0.23),
          opacity: 0.35,
        });
      }
      const badgePt = toPdfPoint(
        {
          x: comment.anchor.boundingRect?.x ?? comment.anchor.rects[0].x,
          y: comment.anchor.boundingRect?.y ?? comment.anchor.rects[0].y,
        },
        pageW,
        pageH,
      );
      page.drawCircle({
        x: Math.max(10, badgePt.x - 6),
        y: Math.min(pageH - 10, badgePt.y + 4),
        size: 7,
        color: rgb(0.15, 0.39, 0.92),
      });
      page.drawText(String(idx + 1), {
        x: Math.max(7, badgePt.x - 9),
        y: Math.min(pageH - 13, badgePt.y + 1),
        size: 7.5,
        font: boldFont,
        color: rgb(1, 1, 1),
      });
    } else if (comment.point) {
      const pt = toPdfPoint(comment.point, pageW, pageH);
      page.drawCircle({
        x: pt.x,
        y: pt.y,
        size: 8,
        color: rgb(0.15, 0.39, 0.92),
      });
      page.drawText(String(idx + 1), {
        x: pt.x - 3,
        y: pt.y - 3,
        size: 7.5,
        font: boldFont,
        color: rgb(1, 1, 1),
      });
    }
  });

  // 2. Draw vector strokes & shapes
  for (const stroke of state.strokes) {
    const page = pages[(stroke.pageNumber || 1) - 1];
    if (!page) continue;
    const { width: pageW, height: pageH } = page.getSize();
    const color = hexToRgb(stroke.color, rgb);
    const thickness = Math.max(
      0.75,
      ((stroke.strokeWidth || 3) / 1000) * pageW,
    );
    const opacity =
      stroke.opacity !== undefined
        ? stroke.opacity
        : stroke.tool === "highlighter"
          ? 0.35
          : 1;

    if (
      (stroke.tool === "pen" || stroke.tool === "highlighter") &&
      Array.isArray(stroke.points) &&
      stroke.points.length > 1
    ) {
      const lineThickness =
        stroke.tool === "highlighter" ? thickness * 4.5 : thickness;
      for (let i = 1; i < stroke.points.length; i++) {
        const p1 = toPdfPoint(
          { x: stroke.points[i - 1][0], y: stroke.points[i - 1][1] },
          pageW,
          pageH,
        );
        const p2 = toPdfPoint(
          { x: stroke.points[i][0], y: stroke.points[i][1] },
          pageW,
          pageH,
        );
        page.drawLine({
          start: p1,
          end: p2,
          thickness: lineThickness,
          color,
          opacity,
        });
      }
    } else if (stroke.tool === "rect" && stroke.start && stroke.end) {
      const box = toPdfRect(
        {
          x: Math.min(stroke.start.x, stroke.end.x),
          y: Math.min(stroke.start.y, stroke.end.y),
          w: Math.abs(stroke.end.x - stroke.start.x),
          h: Math.abs(stroke.end.y - stroke.start.y),
        },
        pageW,
        pageH,
      );
      page.drawRectangle({
        ...box,
        borderColor: color,
        borderWidth: thickness,
        borderOpacity: opacity,
      });
    } else if (stroke.tool === "ellipse" && stroke.start && stroke.end) {
      const minX = Math.min(stroke.start.x, stroke.end.x) * pageW;
      const maxX = Math.max(stroke.start.x, stroke.end.x) * pageW;
      const minY = Math.min(stroke.start.y, stroke.end.y) * pageH;
      const maxY = Math.max(stroke.start.y, stroke.end.y) * pageH;
      const xScale = Math.max(1, (maxX - minX) / 2);
      const yScale = Math.max(1, (maxY - minY) / 2);
      const cx = minX + xScale;
      const cy = pageH - (minY + yScale);
      page.drawEllipse({
        x: cx,
        y: cy,
        xScale,
        yScale,
        borderColor: color,
        borderWidth: thickness,
        borderOpacity: opacity,
      });
    } else if (stroke.tool === "arrow" && stroke.start && stroke.end) {
      const p1 = toPdfPoint(stroke.start, pageW, pageH);
      const p2 = toPdfPoint(stroke.end, pageW, pageH);
      page.drawLine({ start: p1, end: p2, thickness, color, opacity });
      const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      const headLen = 10;
      for (const delta of [Math.PI / 6, -Math.PI / 6]) {
        page.drawLine({
          start: p2,
          end: {
            x: p2.x - headLen * Math.cos(angle + delta),
            y: p2.y - headLen * Math.sin(angle + delta),
          },
          thickness,
          color,
          opacity,
        });
      }
    } else if (stroke.tool === "crossout" && stroke.start && stroke.end) {
      const geom = getCrossoutGeometry(stroke.start, stroke.end, pageW, pageH);
      for (const line of geom.lines) {
        page.drawLine({
          start: { x: line.x1, y: pageH - line.y1 },
          end: { x: line.x2, y: pageH - line.y2 },
          thickness,
          color,
          opacity,
        });
      }
    }
  }

  // 3. Draw 6-second scan pins & flags
  for (const pin of state.scanPins) {
    const page = pages[(pin.pageNumber || 1) - 1];
    if (!page) continue;
    const { width: pageW, height: pageH } = page.getSize();
    const pt = toPdfPoint({ x: pin.x, y: pin.y }, pageW, pageH);
    page.drawCircle({
      x: pt.x,
      y: pt.y,
      size: 9,
      color: rgb(0.92, 0.35, 0.05),
      opacity: 0.9,
    });
    page.drawText(String(pin.order || 1), {
      x: pt.x - 3,
      y: pt.y - 3,
      size: 8,
      font: boldFont,
      color: rgb(1, 1, 1),
    });
  }

  for (const flag of state.scanFlags) {
    const page = pages[(flag.pageNumber || 1) - 1];
    if (!page || !flag.rect) continue;
    const { width: pageW, height: pageH } = page.getSize();
    const box = toPdfRect(flag.rect, pageW, pageH);
    page.drawRectangle({
      ...box,
      borderColor: rgb(0.86, 0.15, 0.15),
      borderWidth: 1.5,
      color: rgb(0.86, 0.15, 0.15),
      opacity: 0.12,
    });
  }

  // 4. Append Review Summary & Action-Item Checklist page
  let summaryPage = pdfDoc.addPage([612, 792]);
  let cursorY = 744;

  const ensureSpace = (needed = 40) => {
    if (cursorY < needed) {
      summaryPage = pdfDoc.addPage([612, 792]);
      cursorY = 744;
    }
  };

  summaryPage.drawText(
    sanitizeWinAnsi(`Resume Review Summary - ${candidateName}`),
    {
      x: 48,
      y: cursorY,
      size: 16,
      font: boldFont,
      color: rgb(0.09, 0.12, 0.18),
    },
  );
  cursorY -= 24;

  const actionCount = state.comments.filter((c) => c.isActionItem).length;
  const resolvedCount = state.comments.filter((c) => c.resolved).length;
  summaryPage.drawText(
    `Comments: ${state.comments.length} | Action Items: ${actionCount} (${resolvedCount} resolved) | 6s Scan Flags: ${state.scanFlags.length}`,
    { x: 48, y: cursorY, size: 9.5, font, color: rgb(0.35, 0.4, 0.48) },
  );
  cursorY -= 24;

  if (state.comments.length === 0 && state.scanFlags.length === 0) {
    summaryPage.drawText("No review comments or scan flags recorded.", {
      x: 48,
      y: cursorY,
      size: 10.5,
      font,
      color: rgb(0.35, 0.4, 0.48),
    });
  } else {
    state.comments.forEach((c, idx) => {
      ensureSpace(90);
      const tagStr = c.tags?.length ? ` [${c.tags.join(", ")}]` : "";
      const statusStr = c.resolved
        ? "[DONE] "
        : c.isActionItem
          ? "[ACTION] "
          : "";
      const header = sanitizeWinAnsi(
        `#${idx + 1} (p.${c.pageNumber}) ${statusStr}${c.authorName}${tagStr}`,
      );
      summaryPage.drawText(header, {
        x: 48,
        y: cursorY,
        size: 10,
        font: boldFont,
        color: rgb(0.1, 0.15, 0.25),
      });
      cursorY -= 14;

      if (c.anchor?.quote?.exact) {
        const quoteLines = wrapLines(`"${c.anchor.quote.exact}"`, 86).slice(
          0,
          2,
        );
        for (const qLine of quoteLines) {
          ensureSpace(40);
          summaryPage.drawText(qLine, {
            x: 58,
            y: cursorY,
            size: 9,
            font,
            color: rgb(0.4, 0.45, 0.52),
          });
          cursorY -= 12;
        }
      }

      if (c.body) {
        for (const line of wrapLines(c.body, 86)) {
          ensureSpace(40);
          summaryPage.drawText(line, {
            x: 58,
            y: cursorY,
            size: 9.5,
            font,
            color: rgb(0.15, 0.18, 0.22),
          });
          cursorY -= 13;
        }
      }

      if (c.rewrite?.suggested) {
        const rwStatus = getRewriteStatus(state, c.id).toUpperCase();
        for (const line of wrapLines(
          `Rewrite (${rwStatus}): ${c.rewrite.suggested}`,
          84,
        )) {
          ensureSpace(40);
          summaryPage.drawText(line, {
            x: 58,
            y: cursorY,
            size: 9,
            font: boldFont,
            color: rgb(0.08, 0.45, 0.28),
          });
          cursorY -= 12;
        }
      }
      cursorY -= 8;
    });

    if (state.scanFlags.length > 0) {
      ensureSpace(60);
      cursorY -= 8;
      summaryPage.drawText("6-Second Scan Flags", {
        x: 48,
        y: cursorY,
        size: 12,
        font: boldFont,
        color: rgb(0.75, 0.12, 0.12),
      });
      cursorY -= 16;

      for (const flag of state.scanFlags) {
        ensureSpace(40);
        summaryPage.drawText(
          sanitizeWinAnsi(
            `- p.${flag.pageNumber} [${flag.section}]: ${flag.reason}`,
          ),
          { x: 56, y: cursorY, size: 9.5, font, color: rgb(0.2, 0.2, 0.2) },
        );
        cursorY -= 14;
      }
    }
  }

  return pdfDoc.save();
}

export function getRewriteDiffEntries(rawReviewState) {
  const state = normalizeReviewState(rawReviewState);
  return state.comments
    .filter((c) => c.rewrite && (c.rewrite.original || c.rewrite.suggested))
    .map((c, idx) => ({
      commentId: c.id,
      index: idx + 1,
      pageNumber: c.pageNumber,
      tags: c.tags || [],
      status: getRewriteStatus(state, c.id),
      original: c.rewrite.original || "",
      suggested: c.rewrite.suggested || "",
      authorName: c.authorName || "Reviewer",
    }));
}

export function exportCleanRewriteDiff(rawReviewState) {
  const entries = getRewriteDiffEntries(rawReviewState);
  if (entries.length === 0) {
    return "# Inline Rewrite Diffs\n\nNo rewrite suggestions recorded.\n";
  }

  const accepted = entries.filter((e) => e.status === "accepted");
  const pending = entries.filter((e) => e.status === "pending");
  const rejected = entries.filter((e) => e.status === "rejected");

  const lines = [
    "# Inline Rewrite Diffs",
    "",
    `Accepted: ${accepted.length} | Pending: ${pending.length} | Rejected: ${rejected.length}`,
    "",
  ];

  const formatSection = (title, list) => {
    if (list.length === 0) return;
    lines.push(`## ${title}`);
    for (const entry of list) {
      const tagLabel = entry.tags.length ? ` (${entry.tags.join(", ")})` : "";
      lines.push(`### Page ${entry.pageNumber}${tagLabel}`);
      lines.push(`- **Before:** ${entry.original}`);
      lines.push(`+ **After:** ${entry.suggested}`);
      lines.push("");
    }
  };

  formatSection("Accepted Rewrites", accepted);
  formatSection("Pending Rewrites", pending);
  formatSection("Rejected Rewrites", rejected);

  return lines.join("\n");
}

export function exportActionChecklistMarkdown(
  rawReviewState,
  candidateName = "Candidate",
) {
  const state = normalizeReviewState(rawReviewState);
  const lines = [`# Resume Review Checklist: ${candidateName}`, ""];

  const grouped = new Map();
  for (const tag of RUBRIC_TAGS) {
    grouped.set(tag, []);
  }
  const uncategorized = [];

  for (const comment of state.comments) {
    if (Array.isArray(comment.tags) && comment.tags.length > 0) {
      const primaryTag = [...comment.tags].sort(
        (a, b) =>
          (RUBRIC_TAG_META[a]?.priority ?? 99) -
          (RUBRIC_TAG_META[b]?.priority ?? 99),
      )[0];
      if (!grouped.has(primaryTag)) grouped.set(primaryTag, []);
      grouped.get(primaryTag).push(comment);
    } else {
      uncategorized.push(comment);
    }
  }

  for (const [tag, list] of grouped.entries()) {
    if (list.length === 0) continue;
    lines.push(`## ${tag}`);
    for (const c of list) {
      const check = c.resolved ? "x" : " ";
      const quote = c.anchor?.quote?.exact
        ? ` ("${c.anchor.quote.exact}")`
        : "";
      lines.push(
        `- [${check}] **p.${c.pageNumber}**${quote}: ${c.body} — *${c.authorName}*`,
      );
    }
    lines.push("");
  }

  if (uncategorized.length > 0) {
    lines.push("## General Notes");
    for (const c of uncategorized) {
      const check = c.resolved ? "x" : " ";
      const quote = c.anchor?.quote?.exact
        ? ` ("${c.anchor.quote.exact}")`
        : "";
      lines.push(
        `- [${check}] **p.${c.pageNumber}**${quote}: ${c.body} — *${c.authorName}*`,
      );
    }
    lines.push("");
  }

  const rewrites = getRewriteDiffEntries(state);
  if (rewrites.length > 0) {
    lines.push("## Inline Rewrite Suggestions");
    for (const r of rewrites) {
      const statusBadge = r.status.toUpperCase();
      lines.push(
        `- **[${statusBadge}] p.${r.pageNumber}**: ~~${r.original}~~ -> ${r.suggested}`,
      );
    }
    lines.push("");
  }

  if (state.scanFlags.length > 0) {
    lines.push("## 6-Second Recruiter Scan Flags");
    for (const f of state.scanFlags) {
      lines.push(`- **p.${f.pageNumber} (${f.section})**: ${f.reason}`);
    }
    lines.push("");
  }

  if (
    state.comments.length === 0 &&
    rewrites.length === 0 &&
    state.scanFlags.length === 0
  ) {
    lines.push("No action items recorded yet.", "");
  }

  return lines.join("\n");
}
