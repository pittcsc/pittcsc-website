import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument, StandardFonts } from "pdf-lib";

import {
  REVIEW_STATE_VERSION,
  RUBRIC_TAGS,
  createEmptyReviewState,
  normalizeReviewState,
  addComment,
  updateComment,
  deleteComment,
  toggleCommentResolved,
  acceptRewrite,
  rejectRewrite,
  resetRewrite,
  getRewriteStatus,
  createStrokeHistory,
  commitStroke,
  undoStroke,
  redoStroke,
  addScanPin,
  removeScanPin,
  clearScanPins,
  addScanFlag,
  clearScanFlags,
} from "../src/lib/resume-review/review-state.mjs";

import {
  domRectsToNormalizedRects,
  mergeLineRects,
  computeBoundingRect,
  createTextQuoteSelector,
  createTextPositionSelector,
  resolveTextQuoteAnchor,
} from "../src/lib/resume-review/anchoring.mjs";

import {
  getVirtualViewBox,
  toNormalizedPoint,
  renderFreehandSvgPath,
  getShapeSvgGeometry,
} from "../src/lib/resume-review/canvas-markup.mjs";

import {
  analyzeAtsPage,
  analyzeAtsDocument,
} from "../src/lib/resume-review/ats-xray.mjs";

import {
  toPdfRect,
  toPdfPoint,
  exportAnnotatedPdf,
  exportActionChecklistMarkdown,
  exportCleanRewriteDiff,
} from "../src/lib/resume-review/export-review.mjs";

// ---------------------------------------------------------------------------
// 1. review-state.mjs
// ---------------------------------------------------------------------------
test("review-state: schema, comment CRUD, and inline rewrite diffs", () => {
  const empty = createEmptyReviewState();
  assert.equal(empty.version, REVIEW_STATE_VERSION);
  assert.deepEqual(empty.comments, []);
  assert.deepEqual(empty.strokes, []);
  assert.deepEqual(empty.scanPins, []);
  assert.deepEqual(empty.scanFlags, []);
  assert.deepEqual(empty.acceptedRewrites, {});
  assert.ok(RUBRIC_TAGS.includes("Quantify Impact"));
  assert.ok(RUBRIC_TAGS.includes("ATS Risk"));

  const normalized = normalizeReviewState({ comments: [{ id: "c1", body: "Hi" }] });
  assert.equal(normalized.version, 1);
  assert.equal(normalized.comments.length, 1);
  assert.deepEqual(normalized.strokes, []);

  let state = addComment(empty, {
    id: "c1",
    pageNumber: 1,
    body: "Add latency metric",
    tags: ["Quantify Impact", "NotARealTag"],
    rewrite: {
      original: "Built caching layer",
      suggested: "Built Redis caching layer, cutting p95 latency by 42%",
    },
    authorName: "Liam",
  });
  assert.equal(state.comments.length, 1);
  assert.deepEqual(state.comments[0].tags, ["Quantify Impact"]);
  assert.equal(getRewriteStatus(state, "c1"), "pending");

  state = acceptRewrite(state, "c1");
  assert.equal(getRewriteStatus(state, "c1"), "accepted");

  state = rejectRewrite(state, "c1");
  assert.equal(getRewriteStatus(state, "c1"), "rejected");

  state = resetRewrite(state, "c1");
  assert.equal(getRewriteStatus(state, "c1"), "pending");

  state = toggleCommentResolved(state, "c1");
  assert.equal(state.comments[0].resolved, true);

  state = updateComment(state, "c1", { body: "Updated body" });
  assert.equal(state.comments[0].body, "Updated body");

  state = deleteComment(state, "c1");
  assert.equal(state.comments.length, 0);
});

test("review-state: stroke undo/redo and 6-second scan pins/flags", () => {
  let history = createStrokeHistory();
  history = commitStroke(history, {
    id: "s1",
    tool: "pen",
    points: [
      [0.1, 0.1, 0.5],
      [0.2, 0.2, 0.5],
    ],
  });
  history = commitStroke(history, {
    id: "s2",
    tool: "arrow",
    start: { x: 0.2, y: 0.2 },
    end: { x: 0.5, y: 0.5 },
  });
  assert.equal(history.present.length, 2);

  history = undoStroke(history);
  assert.equal(history.present.length, 1);
  assert.equal(history.future.length, 1);

  history = redoStroke(history);
  assert.equal(history.present.length, 2);

  let state = createEmptyReviewState();
  state = addScanPin(state, { id: "p1", pageNumber: 1, x: 0.2, y: 0.15 });
  state = addScanPin(state, { id: "p2", pageNumber: 1, x: 0.2, y: 0.45 });
  assert.equal(state.scanPins[0].order, 1);
  assert.equal(state.scanPins[1].order, 2);

  state = removeScanPin(state, "p1");
  assert.equal(state.scanPins.length, 1);
  assert.equal(state.scanPins[0].order, 1);

  state = addScanFlag(state, {
    pageNumber: 1,
    section: "Experience",
    reason: "Wall of text",
  });
  assert.equal(state.scanFlags.length, 1);

  state = clearScanPins(clearScanFlags(state));
  assert.equal(state.scanPins.length, 0);
  assert.equal(state.scanFlags.length, 0);
});

// ---------------------------------------------------------------------------
// 2. anchoring.mjs
// ---------------------------------------------------------------------------
test("anchoring: DOMRect normalization, line rect merging, and bounding box", () => {
  const container = { left: 100, top: 200, width: 500, height: 1000 };
  const raw = domRectsToNormalizedRects(
    [
      { left: 150, top: 300, right: 250, bottom: 320, width: 100, height: 20 },
      { left: 252, top: 301, right: 350, bottom: 321, width: 98, height: 20 },
      { left: 150, top: 340, right: 300, bottom: 360, width: 150, height: 20 },
    ],
    container,
  );
  assert.equal(raw.length, 3);

  const merged = mergeLineRects(raw, 0.005);
  assert.equal(merged.length, 2);
  assert.ok(Math.abs(merged[0].x - 0.1) < 1e-6);
  assert.ok(Math.abs(merged[0].w - 0.4) < 1e-6);

  const bbox = computeBoundingRect(merged);
  assert.ok(Math.abs(bbox.x - 0.1) < 1e-6);
  assert.ok(Math.abs(bbox.y - 0.1) < 1e-6);
  assert.ok(Math.abs(bbox.w - 0.4) < 1e-6);
  assert.ok(Math.abs(bbox.h - 0.06) < 1e-6);
});

test("anchoring: TextQuoteSelector creation and disambiguated re-anchoring", () => {
  const pageText =
    "Experience: Built API for payments. Later: Built API for analytics dashboards.";
  const secondIdx = pageText.lastIndexOf("Built API");
  const quote = createTextQuoteSelector(
    pageText,
    secondIdx,
    secondIdx + "Built API".length,
    12,
  );
  const pos = createTextPositionSelector(
    secondIdx,
    secondIdx + "Built API".length,
  );

  const resolved = resolveTextQuoteAnchor(pageText, quote, pos);
  assert.ok(resolved);
  assert.equal(resolved.start, secondIdx);
  assert.equal(resolved.exact, "Built API");
  assert.ok(resolved.confidence > 0.8);

  // Shifted text (e.g. header edited) still resolves via quote
  const shiftedText = `HEADER ${pageText}`;
  const shiftedResolved = resolveTextQuoteAnchor(shiftedText, quote, pos);
  assert.ok(shiftedResolved);
  assert.equal(shiftedResolved.start, secondIdx + 7);
});

// ---------------------------------------------------------------------------
// 3. canvas-markup.mjs
// ---------------------------------------------------------------------------
test("canvas-markup: zoom scaling and SVG geometry for all tools", () => {
  const vb = getVirtualViewBox(612, 792);
  assert.equal(vb.width, 1000);
  assert.ok(vb.height > 1290 && vb.height < 1300);

  const pt = toNormalizedPoint(150, 250, {
    left: 100,
    top: 200,
    width: 200,
    height: 100,
  });
  assert.deepEqual(pt, [0.25, 0.5, 0.5]);

  const points = [
    [0.1, 0.1, 0.5],
    [0.2, 0.15, 0.7],
    [0.3, 0.2, 0.5],
  ];
  const path1x = renderFreehandSvgPath(points, { pageW: 600, pageH: 800 });
  const path2x = renderFreehandSvgPath(points, { pageW: 1200, pageH: 1600 });
  assert.ok(path1x.startsWith("M "));
  assert.ok(path1x.endsWith("Z"));
  assert.notEqual(path1x, path2x);

  const arrow = getShapeSvgGeometry(
    {
      tool: "arrow",
      color: "#ef4444",
      start: { x: 0.1, y: 0.1 },
      end: { x: 0.5, y: 0.5 },
    },
    1000,
    1000,
  );
  assert.equal(arrow.type, "arrow");
  assert.equal(arrow.headPoints.length, 3);
  assert.ok(arrow.d.includes("M 100.00 100.00"));

  const rect = getShapeSvgGeometry(
    {
      tool: "rect",
      start: { x: 0.2, y: 0.3 },
      end: { x: 0.4, y: 0.6 },
    },
    1000,
    1000,
  );
  assert.equal(rect.type, "rect");
  assert.equal(rect.width, 200);
  assert.equal(rect.height, 300);

  const ellipse = getShapeSvgGeometry(
    {
      tool: "ellipse",
      start: { x: 0.2, y: 0.2 },
      end: { x: 0.6, y: 0.4 },
    },
    1000,
    1000,
  );
  assert.equal(ellipse.type, "ellipse");
  assert.equal(ellipse.cx, 400);
  assert.equal(ellipse.cy, 300);

  const crossout = getShapeSvgGeometry(
    {
      tool: "crossout",
      start: { x: 0.1, y: 0.1 },
      end: { x: 0.4, y: 0.3 },
    },
    1000,
    1000,
  );
  assert.equal(crossout.type, "crossout");
  assert.equal(crossout.variant, "x");
  assert.equal(crossout.lines.length, 2);
});

// ---------------------------------------------------------------------------
// 4. ats-xray.mjs
// ---------------------------------------------------------------------------
function pdfItem(str, x, y, { width = str.length * 5, height = 10, fontName = "f1" } = {}) {
  return {
    str,
    transform: [height, 0, 0, height, x, y],
    width,
    height,
    fontName,
  };
}

test("ats-xray: reading order, section detection, and multi-column/PUA warnings", () => {
  const styles = {
    f1: { fontFamily: "Helvetica" },
    fBold: { fontFamily: "Helvetica-Bold" },
  };

  // Single-column clean resume following PittCSC Z2O guide
  const rawCleanPage = {
    pageWidth: 612,
    pageHeight: 792,
    styles,
    items: [
      pdfItem("Jordan Lee", 50, 740, { height: 16, fontName: "fBold" }),
      pdfItem("jordan@pitt.edu | github.com/jordanlee | linkedin.com/in/jordanlee", 50, 722),
      pdfItem("Education", 50, 700, { height: 12, fontName: "fBold" }),
      pdfItem("University of Pittsburgh - B.S. Computer Science | GPA 3.85", 50, 682),
      pdfItem("Experience", 50, 640, { height: 12, fontName: "fBold" }),
      pdfItem("Software Engineering Intern", 50, 622, { fontName: "fBold" }),
      pdfItem("- Reduced API p95 latency by 34% across 120k daily requests using Redis caching.", 50, 606),
      pdfItem("- Built automated CI test suite covering 45+ endpoints.", 50, 590),
      pdfItem("Projects", 50, 560, { height: 12, fontName: "fBold" }),
      pdfItem("- Engineered distributed log compactor handling 18k writes/sec.", 50, 544),
      pdfItem("Skills", 50, 510, { height: 12, fontName: "fBold" }),
      pdfItem("TypeScript, Go, PostgreSQL", 50, 492),
    ],
  };

  const cleanPage = analyzeAtsPage(rawCleanPage);
  assert.equal(cleanPage.sections.length, 4);
  assert.deepEqual(
    cleanPage.sections.map((s) => s.name),
    ["Education", "Experience", "Projects", "Skills"],
  );

  const cleanDoc = analyzeAtsDocument([rawCleanPage]);
  assert.equal(cleanDoc.score, 100);
  assert.equal(cleanDoc.warnings.length, 0);
  assert.equal(cleanDoc.breakdown.parseability.score, 30);
  assert.equal(cleanDoc.breakdown.structure.score, 25);
  assert.equal(cleanDoc.breakdown.impact.score, 30);
  assert.equal(cleanDoc.breakdown.hygiene.score, 15);

  // PittCSC guide rule checks (C/C++, passive opener, raw course code, 2 pages)
  const guideIssueDoc = analyzeAtsDocument([
    {
      pageWidth: 612,
      pageHeight: 792,
      styles,
      items: [
        pdfItem("Education", 50, 700, { fontName: "fBold" }),
        pdfItem("Coursework: MATH0240, CS0445", 50, 682),
        pdfItem("Experience", 50, 650, { fontName: "fBold" }),
        pdfItem("- Helped team with backend tasks", 50, 634),
        pdfItem("Skills", 50, 600, { fontName: "fBold" }),
        pdfItem("C/C++, Python, VS Code", 50, 582),
      ],
    },
    {
      pageWidth: 612,
      pageHeight: 792,
      styles,
      items: [pdfItem("Additional Projects", 50, 700)],
    },
  ]);
  const guideCodes = guideIssueDoc.warnings.map((w) => w.code);
  assert.ok(guideCodes.includes("MULTI_PAGE_RESUME"));
  assert.ok(guideCodes.includes("C_CPP_COMBINED"));
  assert.ok(guideCodes.includes("OBVIOUS_SKILLS_FILLER"));
  assert.ok(guideCodes.includes("PASSIVE_BULLET_OPENERS"));
  assert.ok(guideCodes.includes("RAW_COURSE_CODES"));
  assert.ok(guideIssueDoc.score < 70);

  // Two-column + PUA icon glyph resume
  const messyDoc = analyzeAtsDocument([
    {
      pageWidth: 612,
      pageHeight: 792,
      styles,
      items: [
        pdfItem("\uE001", 40, 740),
        pdfItem("Skills", 40, 700, { fontName: "fBold" }),
        pdfItem("Experience", 320, 700, { fontName: "fBold" }),
        pdfItem("Python, SQL", 40, 680),
        pdfItem("Built backend API", 320, 680),
        pdfItem("Docker, AWS", 40, 660),
        pdfItem("Reduced latency 30%", 320, 660),
      ],
    },
  ]);

  const codes = messyDoc.warnings.map((w) => w.code);
  assert.ok(codes.includes("MULTI_COLUMN_RISK"));
  assert.ok(codes.includes("PUA_ICON_GLYPHS"));
  assert.ok(codes.includes("MISSING_STANDARD_SECTIONS"));
  assert.ok(messyDoc.score < 70);
});

// ---------------------------------------------------------------------------
// 5. export-review.mjs
// ---------------------------------------------------------------------------
test("export-review: coordinate conversion, real PDF export, Markdown, and diff", async () => {
  const pdfRect = toPdfRect({ x: 0.1, y: 0.2, w: 0.5, h: 0.1 }, 600, 800);
  assert.deepEqual(pdfRect, { x: 60, y: 560, width: 300, height: 80 });
  const pdfPt = toPdfPoint({ x: 0.5, y: 0.25 }, 600, 800);
  assert.deepEqual(pdfPt, { x: 300, y: 600 });

  // Create a real 1-page PDF in memory
  const srcDoc = await PDFDocument.create();
  const page = srcDoc.addPage([612, 792]);
  const font = await srcDoc.embedFont(StandardFonts.Helvetica);
  page.drawText("Jordan Lee - Software Engineer", { x: 50, y: 740, size: 14, font });
  const srcBytes = await srcDoc.save();

  let state = createEmptyReviewState();
  state = addComment(state, {
    id: "c1",
    pageNumber: 1,
    anchor: {
      pageNumber: 1,
      boundingRect: { x: 0.08, y: 0.06, w: 0.4, h: 0.03 },
      rects: [{ x: 0.08, y: 0.06, w: 0.4, h: 0.03 }],
      quote: { type: "TextQuoteSelector", exact: "Software Engineer", prefix: "", suffix: "" },
    },
    body: "Great headline — add target role → Backend/Infra",
    tags: ["Quantify Impact", "Strong Action Verb"],
    rewrite: {
      original: "Built API endpoints",
      suggested: "Architected 12 REST API endpoints serving 50k req/day",
    },
    authorName: "Reviewer",
  });
  state = acceptRewrite(state, "c1");
  state = {
    ...state,
    strokes: [
      {
        id: "s1",
        pageNumber: 1,
        tool: "pen",
        color: "#ef4444",
        strokeWidth: 3,
        points: [
          [0.1, 0.2, 0.5],
          [0.2, 0.25, 0.5],
        ],
      },
      {
        id: "s2",
        pageNumber: 1,
        tool: "arrow",
        color: "#2563eb",
        strokeWidth: 3,
        start: { x: 0.2, y: 0.3 },
        end: { x: 0.4, y: 0.35 },
      },
      {
        id: "s3",
        pageNumber: 1,
        tool: "rect",
        color: "#16a34a",
        strokeWidth: 2,
        start: { x: 0.1, y: 0.4 },
        end: { x: 0.5, y: 0.5 },
      },
      {
        id: "s4",
        pageNumber: 1,
        tool: "ellipse",
        color: "#9333ea",
        strokeWidth: 2,
        start: { x: 0.55, y: 0.4 },
        end: { x: 0.8, y: 0.5 },
      },
      {
        id: "s5",
        pageNumber: 1,
        tool: "crossout",
        color: "#dc2626",
        strokeWidth: 2,
        start: { x: 0.1, y: 0.6 },
        end: { x: 0.3, y: 0.65 },
      },
    ],
  };
  state = addScanPin(state, { pageNumber: 1, x: 0.15, y: 0.1 });
  state = addScanFlag(state, {
    pageNumber: 1,
    section: "Projects",
    reason: "Bullet exceeds 3 lines",
    rect: { x: 0.08, y: 0.55, w: 0.8, h: 0.08 },
  });

  const exportedBytes = await exportAnnotatedPdf(srcBytes, state, {
    candidateName: "Jordan Lee",
  });
  assert.ok(exportedBytes instanceof Uint8Array);
  assert.ok(exportedBytes.length > srcBytes.length);

  const loaded = await PDFDocument.load(exportedBytes);
  assert.equal(loaded.getPageCount(), 2);

  const md = exportActionChecklistMarkdown(state, "Jordan Lee");
  assert.ok(md.includes("# Resume Review Checklist: Jordan Lee"));
  assert.ok(md.includes("## Quantify Impact"));
  assert.ok(md.includes("[ACCEPTED]"));
  assert.ok(md.includes("6-Second Recruiter Scan Flags"));

  const diff = exportCleanRewriteDiff(state);
  assert.ok(diff.includes("## Accepted Rewrites"));
  assert.ok(diff.includes("Built API endpoints"));
  assert.ok(diff.includes("Architected 12 REST API endpoints serving 50k req/day"));
});
