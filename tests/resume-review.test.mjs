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
  hasFeedback,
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
  applyDismissals,
  groupSuggestions,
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

  const normalized = normalizeReviewState({
    comments: [{ id: "c1", body: "Hi" }],
  });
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
function pdfItem(
  str,
  x,
  y,
  { width = str.length * 5, height = 10, fontName = "f1" } = {},
) {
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
      pdfItem(
        "jordan@pitt.edu | github.com/jordanlee | linkedin.com/in/jordanlee",
        50,
        722,
      ),
      pdfItem("Education", 50, 700, { height: 12, fontName: "fBold" }),
      pdfItem(
        "University of Pittsburgh - B.S. Computer Science | GPA 3.85",
        50,
        682,
      ),
      pdfItem("Experience", 50, 640, { height: 12, fontName: "fBold" }),
      pdfItem("Software Engineering Intern", 50, 622, { fontName: "fBold" }),
      pdfItem(
        "- Reduced API p95 latency by 34% across 120k daily requests using Redis caching.",
        50,
        606,
      ),
      pdfItem(
        "- Built automated CI test suite covering 45+ endpoints.",
        50,
        590,
      ),
      pdfItem("Projects", 50, 560, { height: 12, fontName: "fBold" }),
      pdfItem(
        "- Engineered distributed log compactor handling 18k writes/sec.",
        50,
        544,
      ),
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

test("ats-xray: line-level guide inspector tags each line with status, reason, and fix", () => {
  const styles = {
    f1: { fontFamily: "Helvetica" },
    fBold: { fontFamily: "Helvetica-Bold" },
  };
  const page = analyzeAtsPage({
    pageWidth: 612,
    pageHeight: 792,
    styles,
    items: [
      pdfItem("Education", 50, 740, { height: 12, fontName: "fBold" }),
      pdfItem("University of Pittsburgh, GPA: 3.20", 50, 722),
      pdfItem("Coursework: CS 0445, Calculus I", 50, 706),
      pdfItem("Central High School, Portland, ME", 50, 690),
      pdfItem("Experience", 50, 660, { height: 12, fontName: "fBold" }),
      pdfItem("- Reduced API p95 latency by 34% using Redis caching.", 50, 642),
      pdfItem("- Helped the team with backend tasks", 50, 626),
      pdfItem("- Built a dashboard for the operations team that", 50, 610),
      pdfItem("serves 1,200 weekly users.", 58, 598),
      pdfItem("- Built my own compiler; I wrote the parser.", 50, 582),
      pdfItem("Built a VS Code extension", 50, 566),
      pdfItem("Skills", 50, 540, { height: 12, fontName: "fBold" }),
      pdfItem("C/C++, Python, IntelliJ, Team player", 50, 522),
      pdfItem("\uE001 hidden keywords", 50, 500, { height: 5 }),
      pdfItem("Left column", 50, 480),
      pdfItem("Right column", 400, 480),
      pdfItem("Software Engineer", 50, 460),
      pdfItem("May 2026", 500, 460),
    ],
  });

  const byText = (needle) => page.lines.find((l) => l.text.includes(needle));
  const codes = (needle) => byText(needle).issues.map((i) => i.code);

  assert.equal(byText("Education").status, "clean");
  assert.deepEqual(codes("GPA: 3.20"), ["LOW_GPA"]);
  // "Calculus I" is a course name, not a first-person pronoun.
  assert.deepEqual(codes("CS 0445"), ["COURSE_CODE"]);
  // "ME" is a state abbreviation, not a first-person pronoun.
  assert.deepEqual(codes("High School"), ["HIGH_SCHOOL"]);

  const strong = byText("Reduced API");
  assert.equal(strong.status, "clean");
  assert.match(strong.note, /Strong quantified bullet/);

  assert.deepEqual(codes("Helped the team"), [
    "UNQUANTIFIED_BULLET",
    "PASSIVE_OPENER",
  ]);
  assert.equal(byText("Helped the team").status, "tip");

  // The metric is on the wrapped line, so the whole bullet is quantified.
  assert.equal(byText("Built a dashboard").status, "clean");
  assert.equal(byText("serves 1,200").status, "clean");
  assert.match(byText("serves 1,200").note, /Strong quantified bullet/);

  assert.deepEqual(codes("my own compiler"), [
    "FIRST_PERSON",
    "UNQUANTIFIED_BULLET",
  ]);
  // An editor named outside the Skills section is project content, not filler.
  assert.equal(byText("VS Code extension").status, "clean");
  assert.deepEqual(codes("C/C++"), ["C_CPP_COMBINED", "SKILLS_FILLER"]);

  const hidden = byText("hidden keywords");
  assert.equal(hidden.status, "risk");
  assert.deepEqual(
    hidden.issues.map((i) => i.code),
    ["UNMAPPED_GLYPH", "TINY_TEXT"],
  );
  assert.deepEqual(codes("Left column"), ["COLUMN_GAP"]);
  assert.equal(byText("Left column").status, "risk");
  // A right-aligned date is a normal resume header, not a second column.
  assert.equal(byText("Software Engineer").status, "clean");
  // Abbreviated months with a period ("Sep. 2025") are dates too.
  const abbreviated = analyzeAtsPage({
    pageWidth: 612,
    pageHeight: 792,
    items: [
      pdfItem("Acme Corp", 50, 700),
      pdfItem("Sep. 2025 – Jan. 2026", 470, 700),
    ],
  });
  assert.equal(abbreviated.lines[0].status, "clean");

  for (const line of page.lines) {
    for (const issue of line.issues) {
      assert.ok(
        issue.message && issue.fix,
        `${issue.code} needs a reason and a fix`,
      );
      assert.ok(["risk", "tip"].includes(issue.severity));
    }
  }
});

test("ats-xray: diagnostics reference the offending lines", () => {
  const styles = { f1: { fontFamily: "Helvetica" } };
  const doc = analyzeAtsDocument([
    {
      pageWidth: 612,
      pageHeight: 792,
      styles,
      items: [
        pdfItem("Experience", 50, 700),
        pdfItem("- Helped team with backend tasks", 50, 682),
        pdfItem("- Reduced latency by 30%", 50, 666),
      ],
    },
    {
      pageWidth: 612,
      pageHeight: 792,
      styles,
      items: [
        pdfItem("Skills", 50, 700),
        pdfItem("C/C++, Go", 50, 682),
        pdfItem("\uE001 icon", 50, 660),
      ],
    },
  ]);
  const refs = (code) => doc.warnings.find((w) => w.code === code)?.lines;

  assert.deepEqual(refs("PASSIVE_BULLET_OPENERS"), [
    { pageNumber: 1, index: 2 },
  ]);
  assert.deepEqual(refs("C_CPP_COMBINED"), [{ pageNumber: 2, index: 2 }]);
  assert.deepEqual(refs("PUA_ICON_GLYPHS"), [{ pageNumber: 2, index: 3 }]);
  // Document-level findings have no single offending line.
  assert.equal(refs("MULTI_PAGE_RESUME"), undefined);
  assert.equal(doc.pages[1].lines[1].status, "tip");
});

test("ats-xray: suggestions are per issue, located, grouped, and dismissible", () => {
  const styles = { f1: { fontFamily: "Helvetica" } };
  const doc = analyzeAtsDocument([
    {
      pageWidth: 612,
      pageHeight: 792,
      styles,
      items: [
        pdfItem(
          "jordan@pitt.edu | github.com/jordan | linkedin.com/in/jordan",
          50,
          740,
        ),
        pdfItem("Education", 50, 720),
        pdfItem("GPA: 3.20", 50, 704),
        pdfItem("Experience", 50, 680),
        pdfItem("- Reduced latency by 30%", 50, 664),
        pdfItem("- Helped the team with backend tasks and", 50, 648),
        pdfItem("code reviews.", 58, 636),
        pdfItem("Skills", 50, 610),
        pdfItem("Languages: C/C++, Go", 50, 594),
      ],
    },
  ]);
  const find = (code) => doc.suggestions.filter((s) => s.code === code);

  const [passive] = find("PASSIVE_OPENER");
  assert.equal(passive.title, "Use stronger action verbs");
  assert.equal(passive.category, "content");
  assert.equal(passive.location, "Experience · Bullet 2");
  assert.equal(
    passive.original,
    "Helped the team with backend tasks and code reviews.",
  );
  assert.match(passive.detail, /Replace "Helped"/);
  // A wrapped bullet is one suggestion that covers both of its lines.
  assert.deepEqual(passive.lines, [
    { pageNumber: 1, index: 6 },
    { pageNumber: 1, index: 7 },
  ]);
  assert.equal(find("UNQUANTIFIED_BULLET").length, 1);

  const [cpp] = find("C_CPP_COMBINED");
  assert.equal(cpp.location, "Skills · Languages");
  assert.equal(cpp.suggestedText, "Languages: C, C++, Go");
  assert.equal(find("LOW_GPA")[0].location, "Education · GPA");

  // Aggregate warnings that map to lines are replaced by the per-line suggestions.
  assert.equal(find("PASSIVE_BULLET_OPENERS").length, 0);
  const categories = doc.suggestions.map((s) => s.category);
  assert.deepEqual(
    categories,
    [...categories].sort(
      (a, b) =>
        ["parsing", "structure", "content", "practices"].indexOf(a) -
        ["parsing", "structure", "content", "practices"].indexOf(b),
    ),
  );

  const view = applyDismissals(doc, [passive.id]);
  assert.equal(view.dismissedCount, 1);
  assert.equal(
    view.suggestions.some((s) => s.id === passive.id),
    false,
  );
  // The bullet keeps its other open suggestion, so it stays amber.
  assert.deepEqual(
    view.pages[0].lines[5].issues.map((i) => i.code),
    ["UNQUANTIFIED_BULLET"],
  );
  const allClear = applyDismissals(
    doc,
    doc.suggestions.map((s) => s.id),
  );
  assert.ok(allClear.pages[0].lines.every((l) => l.status === "clean"));
  assert.equal(
    doc.pages[0].lines[5].issues.length,
    2,
    "dismissal must not mutate the analysis",
  );
});

test("ats-xray: findings with no single line become document-level suggestions", () => {
  const doc = analyzeAtsDocument([
    {
      pageWidth: 612,
      pageHeight: 792,
      items: [pdfItem("Experience", 50, 700)],
    },
    { pageWidth: 612, pageHeight: 792, items: [pdfItem("More", 50, 700)] },
  ]);
  const multiPage = doc.suggestions.find((s) => s.code === "MULTI_PAGE_RESUME");
  assert.equal(multiPage.title, "Keep the resume to one page");
  assert.deepEqual(multiPage.lines, []);
  assert.equal(multiPage.location, "Page 2");
});

test("ats-xray: ATS compatibility is scored apart from resume advice", () => {
  const styles = {
    f1: { fontFamily: "Helvetica" },
    fBold: { fontFamily: "Helvetica-Bold" },
  };
  const doc = analyzeAtsDocument([
    {
      pageWidth: 612,
      pageHeight: 792,
      styles,
      items: [
        pdfItem("Jordan Lee", 50, 740, { height: 16, fontName: "fBold" }),
        pdfItem(
          "jordan@pitt.edu | github.com/jordan | linkedin.com/in/jordan",
          50,
          722,
        ),
        pdfItem("Education", 50, 700, { height: 12, fontName: "fBold" }),
        pdfItem("University of Pittsburgh, GPA: 3.10", 50, 684),
        pdfItem("Experience", 50, 660, { height: 12, fontName: "fBold" }),
        pdfItem("- Helped with tasks", 50, 644),
        pdfItem("- Worked on features", 50, 628),
        pdfItem("- Assisted the team", 50, 612),
        pdfItem("Skills", 50, 590, { height: 12, fontName: "fBold" }),
        pdfItem("C/C++, VS Code", 50, 574),
      ],
    },
  ]);
  // Weak content and filler skills do not make a resume hard to parse.
  assert.equal(doc.atsScore, 100);
  assert.ok(doc.qualityScore < 60, `quality ${doc.qualityScore}`);
  assert.ok(doc.suggestions.every((s) => s.kind === "advice"));

  const groups = groupSuggestions(doc.suggestions);
  const quantify = groups.find((g) => g.title === "Quantify your impact");
  assert.equal(quantify.occurrences.length, 3);
  assert.equal(quantify.summary, "Experience · 3 occurrences");
  const cpp = groups.find((g) => g.title === "Separate C and C++");
  assert.equal(cpp.summary, "Skills");
  assert.equal(
    groups.reduce((n, g) => n + g.occurrences.length, 0),
    doc.suggestions.length,
  );
  assert.ok(!JSON.stringify(doc).includes("Google"));
});

test("ats-xray: lines under an unlisted heading are not attributed to the section before it", () => {
  const styles = {
    f1: { fontFamily: "Helvetica" },
    fBold: { fontFamily: "Helvetica-Bold" },
  };
  const page = analyzeAtsPage({
    pageWidth: 612,
    pageHeight: 792,
    styles,
    items: [
      pdfItem("Jordan Lee", 50, 740, { height: 16, fontName: "fBold" }),
      pdfItem("Skills", 50, 700, { height: 12, fontName: "fBold" }),
      pdfItem("Languages: Go", 50, 684),
      pdfItem("Software Engineer", 50, 668, { fontName: "fBold" }),
      pdfItem("TEACHING", 50, 650, { fontName: "fBold" }),
      pdfItem("- Helped students in office hours", 50, 634),
      pdfItem("Interests", 50, 610),
      pdfItem("Open source, hackathons", 330, 610),
      pdfItem("tiny footer text", 50, 590, { height: 5 }),
    ],
  });
  const section = (needle) =>
    page.lines.find((l) => l.text.includes(needle)).section;
  // The name, a labelled line, and a bold job title are not headings.
  assert.deepEqual(
    page.sections.map((s) => s.name),
    ["Skills", "Teaching", "Interests"],
  );
  assert.equal(section("Languages: Go"), "Skills");
  assert.equal(section("Software Engineer"), "Skills");
  assert.equal(section("Helped students"), "Teaching");
  assert.equal(section("tiny footer"), "Interests");
});

test("ats-xray: list bullets, participle verbs, and spelled-out numbers are not flagged", () => {
  const styles = {
    f1: { fontFamily: "Helvetica" },
    fBold: { fontFamily: "Helvetica-Bold" },
  };
  const page = analyzeAtsPage({
    pageWidth: 612,
    pageHeight: 792,
    styles,
    items: [
      pdfItem("Jordan Lee", 50, 740, { height: 16, fontName: "fBold" }),
      pdfItem("Education", 50, 700, { height: 12, fontName: "fBold" }),
      pdfItem(
        "- Courses: Data Structures, Discrete Math, Linear Algebra",
        50,
        684,
      ),
      pdfItem("- Dean's list every semester", 50, 668),
      pdfItem("Experience", 50, 640, { height: 12, fontName: "fBold" }),
      pdfItem("- Activities: Robotics Club, Chess Club", 50, 624),
      pdfItem("- Leading weekly lab sessions across four courses", 50, 608),
      pdfItem("- Designing an abstraction layer for player input", 50, 592),
    ],
  });
  const line = (needle) => page.lines.find((l) => l.text.includes(needle));
  assert.equal(line("Courses:").status, "clean");
  assert.equal(line("Dean's list").status, "clean");
  assert.equal(line("Activities:").status, "clean");
  // "four courses" is scale, and "Leading" is the participle of a strong verb.
  assert.equal(line("Leading weekly").status, "clean");
  assert.match(line("Leading weekly").note, /Strong quantified bullet/);
  assert.deepEqual(
    line("Designing an").issues.map((i) => i.code),
    ["UNQUANTIFIED_BULLET"],
  );
  // Only the two accomplishment bullets feed the bullet score.
  assert.equal(page.bullets.length, 2);
  assert.equal(line("Designing an").bullet.number, 2);
});

test("ats-xray: only assumed tools count as filler, and the suggestion names them", () => {
  const skills = (text) =>
    analyzeAtsDocument([
      {
        pageWidth: 612,
        pageHeight: 792,
        items: [pdfItem("Skills", 50, 700), pdfItem(text, 50, 684)],
      },
    ]).suggestions.find((s) => s.code === "SKILLS_FILLER");

  // Specialised IDEs, debuggers, and build tools are real experience.
  assert.equal(
    skills("Tools: Git/GitHub, CLion, GDB, CMake, NeoVim, IntelliJ, Jira"),
    undefined,
  );
  assert.equal(skills("Tools: Visual Studio, PyCharm, Eclipse"), undefined);

  const mixed = skills("Tools: Git/GitHub, VSCode, CLion, GDB, MS Office.");
  assert.match(mixed.detail, /^Remove "VSCode" and "MS Office"\./);
  assert.equal(mixed.suggestedText, "Tools: Git/GitHub, CLion, GDB");
  assert.equal(
    mixed.original,
    "Tools: Git/GitHub, VSCode, CLion, GDB, MS Office.",
  );

  const only = skills("Visual Studio Code");
  assert.match(only.detail, /^Remove "Visual Studio Code"\./);
  assert.equal(only.suggestedText, null);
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
  page.drawText("Jordan Lee - Software Engineer", {
    x: 50,
    y: 740,
    size: 14,
    font,
  });
  const srcBytes = await srcDoc.save();

  let state = createEmptyReviewState();
  state = addComment(state, {
    id: "c1",
    pageNumber: 1,
    anchor: {
      pageNumber: 1,
      boundingRect: { x: 0.08, y: 0.06, w: 0.4, h: 0.03 },
      rects: [{ x: 0.08, y: 0.06, w: 0.4, h: 0.03 }],
      quote: {
        type: "TextQuoteSelector",
        exact: "Software Engineer",
        prefix: "",
        suffix: "",
      },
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
  assert.ok(
    diff.includes("Architected 12 REST API endpoints serving 50k req/day"),
  );
});

test("ats-xray: a missing contact link points at the header contact line", () => {
  const styles = {
    f1: { fontFamily: "Helvetica" },
    fBold: { fontFamily: "Helvetica-Bold" },
  };
  const analyze = (contact, { tagline = false, bold = false } = {}) =>
    analyzeAtsDocument([
      {
        pageWidth: 612,
        pageHeight: 792,
        styles,
        items: [
          pdfItem("Jordan Lee", 50, 740, { height: 16, fontName: "fBold" }),
          ...(tagline
            ? [pdfItem("SOFTWARE ENGINEER", 50, 731, { fontName: "fBold" })]
            : []),
          ...(contact
            ? [pdfItem(contact, 50, 722, { fontName: bold ? "fBold" : "f1" })]
            : []),
          pdfItem("Education", 50, 700, { height: 12, fontName: "fBold" }),
          pdfItem("University of Pittsburgh", 50, 684),
        ],
      },
    ]);
  const find = (doc) =>
    doc.suggestions.find((s) => s.code === "MISSING_SPELLED_OUT_LINKS");

  // "in/jordan-lee" is not a spelled-out LinkedIn link.
  const doc = analyze(
    "724-555-0100 | jordan@pitt.edu | in/jordan-lee | github.com/jordanlee",
  );
  const suggestion = find(doc);
  const contact = doc.pages[0].lines.find((l) =>
    l.text.includes("in/jordan-lee"),
  );
  assert.deepEqual(suggestion.lines, [{ pageNumber: 1, index: contact.index }]);
  assert.equal(suggestion.location, "Header · Contact line");
  assert.match(suggestion.original, /in\/jordan-lee/);
  assert.match(suggestion.detail, /linkedin\.com\/in\/username/);

  // A bold tagline above the contact line reads as a custom heading, and a
  // bold contact line is still a contact line. Neither hides the line.
  for (const options of [
    { tagline: true },
    { bold: true },
    { tagline: true, bold: true },
  ]) {
    const styled = analyze(
      "jordan@pitt.edu | in/jordan-lee | github.com/jordanlee",
      options,
    );
    const line = styled.pages[0].lines.find((l) =>
      l.text.includes("in/jordan-lee"),
    );
    assert.deepEqual(find(styled).lines, [
      { pageNumber: 1, index: line.index },
    ]);
  }

  const lines = (items) =>
    find(
      analyzeAtsDocument([{ pageWidth: 612, pageHeight: 792, styles, items }]),
    ).lines.map((l) => l.index);
  const name = pdfItem("Jordan Lee", 50, 740, {
    height: 16,
    fontName: "fBold",
  });
  const education = [
    pdfItem("Education", 50, 640, { height: 12, fontName: "fBold" }),
    pdfItem("University of Pittsburgh", 50, 624),
  ];

  // The header ends at a custom body section: a bullet that names GitHub
  // under "SELECTED WORK" is not contact info.
  assert.deepEqual(
    lines([
      name,
      pdfItem("jordan@pitt.edu | in/jordan-lee", 50, 722),
      pdfItem("SELECTED WORK", 50, 700, { fontName: "fBold" }),
      pdfItem("- Built a CI pipeline with GitHub Actions", 50, 684),
      ...education,
    ]),
    [2],
  );
  // The same bullet with no contact line above it is still not contact info.
  assert.deepEqual(
    lines([
      name,
      pdfItem("SELECTED WORK", 50, 700, { fontName: "fBold" }),
      pdfItem("Built a CI pipeline with GitHub Actions", 50, 684),
      ...education,
    ]),
    [],
  );
  // A standalone bold label reads as a heading and is still a contact line.
  assert.deepEqual(
    lines([
      name,
      pdfItem("jordan@pitt.edu", 50, 722),
      pdfItem("LINKEDIN", 50, 706, { fontName: "fBold" }),
      ...education,
    ]),
    [2, 3],
  );
  // "@" in a job title is not an email. An international number is a phone.
  assert.deepEqual(
    lines([
      name,
      pdfItem("Software Engineer @ Acme", 50, 722),
      pdfItem("+44 20 7946 0958", 50, 706),
      ...education,
    ]),
    [3],
  );
  // A year range is not a phone number.
  assert.deepEqual(
    lines([name, pdfItem("2025 - 2026", 50, 722), ...education]),
    [],
  );

  // With no contact line there is nothing to point at.
  const bare = find(analyze(null));
  assert.deepEqual(bare.lines, []);
  assert.equal(bare.location, "Whole resume");
});

test("hasFeedback matches the rule the API uses to refuse an empty review", () => {
  assert.equal(hasFeedback(null), false);
  assert.equal(hasFeedback({ comments: [], strokes: [] }), false);
  assert.equal(hasFeedback({ comments: [{ id: "c1", body: "  " }] }), false);
  assert.equal(hasFeedback({ comments: [{ body: "No id" }] }), false);
  assert.equal(hasFeedback({ comments: [{ id: "c1", body: "Fix" }] }), true);
  assert.equal(
    hasFeedback({ comments: [{ id: "c1", rewrite: { suggested: "New" } }] }),
    true,
  );
  assert.equal(
    hasFeedback({ strokes: [{ id: "s1", points: [[0, 0]] }] }),
    false,
  );
  assert.equal(
    hasFeedback({
      strokes: [
        {
          id: "s1",
          points: [
            [0, 0],
            [1, 1],
          ],
        },
      ],
    }),
    true,
  );
  assert.equal(
    hasFeedback({ strokes: [{ id: "s1", start: { x: 0 }, end: { x: 1 } }] }),
    true,
  );
});
