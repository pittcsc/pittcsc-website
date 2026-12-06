export const STANDARD_SECTIONS = Object.freeze([
  "Summary",
  "Education",
  "Experience",
  "Projects",
  "Skills",
  "Leadership",
  "Certifications",
]);

const SECTION_PATTERNS = [
  {
    name: "Summary",
    regex: /^(summary|professional summary|profile|about|objective)\b/i,
  },
  {
    name: "Education",
    regex: /^(education|academic background|academics|coursework)\b/i,
  },
  {
    name: "Experience",
    regex:
      /^(experience|work experience|professional experience|employment|internship|internships|career history)\b/i,
  },
  {
    name: "Projects",
    regex: /^(projects|technical projects|personal projects|selected projects)\b/i,
  },
  {
    name: "Skills",
    regex:
      /^(skills|technical skills|technologies|core competencies|languages & tools|tools & technologies)\b/i,
  },
  {
    name: "Leadership",
    regex:
      /^(leadership|activities|extracurriculars|involvement|organizations|volunteering)\b/i,
  },
  {
    name: "Certifications",
    regex: /^(certifications|certificates|awards|honors|publications)\b/i,
  },
];

const PUA_REGEX = /[\uE000-\uF8FF]/g;
const REPLACEMENT_CHAR_REGEX = /\uFFFD/g;

function resolveFontInfo(item, styles = {}) {
  const rawName = item.fontName || "";
  const styleObj = styles && rawName ? styles[rawName] : null;
  const resolvedName =
    styleObj?.fontFamily || styleObj?.name || rawName || "unknown";
  const isBold =
    /bold|black|heavy|semibold|demi|700|800|900/i.test(resolvedName) ||
    /bold|black|heavy|semibold|demi/i.test(rawName);
  return {
    fontName: resolvedName,
    isBold,
  };
}

export function extractNormalizedItems(
  items = [],
  styles = {},
  pageWidth = 612,
  pageHeight = 792,
  pageNumber = 1,
) {
  const safeW = pageWidth > 0 ? pageWidth : 612;
  const safeH = pageHeight > 0 ? pageHeight : 792;
  const extracted = [];

  for (const item of items) {
    const str = typeof item?.str === "string" ? item.str : "";
    if (!str || str.trim().length === 0) continue;

    const transform = Array.isArray(item.transform)
      ? item.transform
      : [1, 0, 0, 1, 0, 0];
    const x = Number(transform[4]) || 0;
    const y = Number(transform[5]) || 0;
    const height =
      Math.hypot(Number(transform[2]) || 0, Number(transform[3]) || 0) ||
      Number(item.height) ||
      10;
    const width = Number(item.width) || str.length * (height * 0.5);
    const { fontName, isBold } = resolveFontInfo(item, styles);

    extracted.push({
      text: str,
      x,
      y,
      width,
      height,
      fontName,
      isBold,
      pageNumber,
      hasPua: PUA_REGEX.test(str),
      hasReplacement: REPLACEMENT_CHAR_REGEX.test(str),
      isTiny: height < 2,
      rect: {
        x: Math.max(0, Math.min(1, x / safeW)),
        y: Math.max(0, Math.min(1, 1 - (y + height) / safeH)),
        w: Math.max(0, Math.min(1, width / safeW)),
        h: Math.max(0, Math.min(1, height / safeH)),
      },
    });
    PUA_REGEX.lastIndex = 0;
    REPLACEMENT_CHAR_REGEX.lastIndex = 0;
  }

  return extracted;
}

export function groupItemsIntoReadingLines(
  extractedItems,
  pageWidth = 612,
  pageHeight = 792,
) {
  if (!Array.isArray(extractedItems) || extractedItems.length === 0) return [];
  const safeW = pageWidth > 0 ? pageWidth : 612;
  const safeH = pageHeight > 0 ? pageHeight : 792;

  const sorted = [...extractedItems].sort(
    (a, b) => b.y - a.y || a.x - b.x,
  );

  const rawRows = [];
  for (const item of sorted) {
    const tolerance = Math.max(3, item.height * 0.45);
    let row = rawRows.find((r) => Math.abs(r.y - item.y) <= tolerance);
    if (!row) {
      row = { y: item.y, items: [] };
      rawRows.push(row);
    }
    row.items.push(item);
  }

  const multiColumnGapThreshold = safeW * 0.18;

  return rawRows.map((row, idx) => {
    const rowItems = [...row.items].sort((a, b) => a.x - b.x);
    let text = "";
    let prevRight = -Infinity;
    let maxGap = 0;
    let hasColumnGap = false;
    let minX = Infinity;
    let maxX = -Infinity;
    let maxH = 0;
    let boldChars = 0;
    let totalChars = 0;

    for (const item of rowItems) {
      const gap = item.x - prevRight;
      if (text && gap > maxGap) maxGap = gap;

      if (text && gap > multiColumnGapThreshold) {
        hasColumnGap = true;
        text += " | ";
      } else if (text) {
        const avgCharW = Math.max(2, item.height * 0.35);
        if (gap > avgCharW * 0.5 && !text.endsWith(" ")) {
          text += " ";
        }
      }

      text += item.text;
      prevRight = item.x + item.width;
      minX = Math.min(minX, item.x);
      maxX = Math.max(maxX, item.x + item.width);
      maxH = Math.max(maxH, item.height);

      const cleanLen = item.text.trim().length;
      totalChars += cleanLen;
      if (item.isBold) boldChars += cleanLen;
    }

    const cleanText = text.replace(/\s+/g, " ").trim();
    const isBold = totalChars > 0 && boldChars / totalChars >= 0.6;

    return {
      index: idx + 1,
      pageNumber: rowItems[0]?.pageNumber || 1,
      text: cleanText,
      y: row.y,
      x: minX,
      width: Math.max(0, maxX - minX),
      height: maxH,
      isBold,
      hasColumnGap,
      maxGap,
      items: rowItems,
      rect: {
        x: Math.max(0, Math.min(1, minX / safeW)),
        y: Math.max(0, Math.min(1, 1 - (row.y + maxH) / safeH)),
        w: Math.max(0, Math.min(1, (maxX - minX) / safeW)),
        h: Math.max(0, Math.min(1, maxH / safeH)),
      },
    };
  });
}

function detectSectionName(lineText, isBold, height, medianHeight) {
  const cleaned = lineText.replace(/[:\-–—|]+$/, "").trim();
  if (!cleaned || cleaned.length > 48) return null;

  for (const pattern of SECTION_PATTERNS) {
    if (pattern.regex.test(cleaned)) {
      const isAllCaps = cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned);
      const isLarger = height >= medianHeight * 1.08;
      if (isBold || isAllCaps || isLarger || cleaned.split(/\s+/).length <= 3) {
        return pattern.name;
      }
    }
  }
  return null;
}

export function analyzeAtsPage({
  items = [],
  styles = {},
  pageWidth = 612,
  pageHeight = 792,
  pageNumber = 1,
} = {}) {
  const extracted = extractNormalizedItems(
    items,
    styles,
    pageWidth,
    pageHeight,
    pageNumber,
  );
  const lines = groupItemsIntoReadingLines(extracted, pageWidth, pageHeight);

  const heights = lines.map((l) => l.height).filter((h) => h > 0).sort((a, b) => a - b);
  const medianHeight = heights.length ? heights[Math.floor(heights.length / 2)] : 10;

  const sections = [];
  let currentSection = null;

  for (const line of lines) {
    const detected = detectSectionName(
      line.text,
      line.isBold,
      line.height,
      medianHeight,
    );
    if (detected) {
      currentSection = {
        name: detected,
        pageNumber,
        headingText: line.text,
        lineIndex: line.index,
        lines: [],
      };
      sections.push(currentSection);
    } else if (currentSection) {
      currentSection.lines.push(line.text);
    }
  }

  const puaCount = extracted.filter((i) => i.hasPua).length;
  const replacementCount = extracted.filter((i) => i.hasReplacement).length;
  const tinyCount = extracted.filter((i) => i.isTiny).length;
  const columnGapLines = lines.filter((l) => l.hasColumnGap);

  return {
    pageNumber,
    lines,
    sections,
    rawText: lines.map((l) => l.text).join("\n"),
    diagnostics: {
      puaCount,
      replacementCount,
      tinyCount,
      columnGapLineCount: columnGapLines.length,
      columnGapLines: columnGapLines.map((l) => l.index),
    },
  };
}

export function analyzeAtsDocument(pages = []) {
  const pageList = Array.isArray(pages) ? pages : [pages];
  const analyzedPages = pageList.map((p, idx) =>
    analyzeAtsPage({ ...p, pageNumber: p?.pageNumber || idx + 1 }),
  );

  const allLines = [];
  const allSections = [];
  const warnings = [];
  let globalLineIndex = 1;

  for (const page of analyzedPages) {
    for (const line of page.lines) {
      allLines.push({ ...line, globalIndex: globalLineIndex++ });
    }
    allSections.push(...page.sections);

    if (page.lines.length === 0) {
      warnings.push({
        code: "EMPTY_OR_SCANNED_PAGE",
        severity: "high",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} has no extractable text. Scanned image PDFs cannot be read by most ATS parsers.`,
      });
    }

    if (page.diagnostics.columnGapLineCount >= 3) {
      warnings.push({
        code: "MULTI_COLUMN_RISK",
        severity: "high",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} has ${page.diagnostics.columnGapLineCount} lines with wide horizontal column gaps, which can cause ATS parsers to interleave columns out of order.`,
      });
    }

    if (page.diagnostics.puaCount > 0) {
      warnings.push({
        code: "PUA_ICON_GLYPHS",
        severity: "medium",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} contains ${page.diagnostics.puaCount} Private Use Area / icon font glyph(s) that ATS systems often render as garbage characters.`,
      });
    }

    if (page.diagnostics.replacementCount > 0) {
      warnings.push({
        code: "UNMAPPED_GLYPHS",
        severity: "high",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} contains ${page.diagnostics.replacementCount} unmapped replacement character(s) (\\uFFFD).`,
      });
    }

    if (page.diagnostics.tinyCount > 0) {
      warnings.push({
        code: "TINY_OR_HIDDEN_TEXT",
        severity: "low",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} contains ${page.diagnostics.tinyCount} sub-2pt text item(s).`,
      });
    }
  }

  const detectedSectionNames = new Set(allSections.map((s) => s.name));
  const coreSections = ["Experience", "Education", "Skills"];
  const missingCore = coreSections.filter((s) => !detectedSectionNames.has(s));

  if (allLines.length > 0 && missingCore.length > 0) {
    warnings.push({
      code: "MISSING_STANDARD_SECTIONS",
      severity: missingCore.length >= 2 ? "high" : "medium",
      pageNumber: 1,
      message: `Missing standard ATS section header(s): ${missingCore.join(", ")}.`,
    });
  }

  let score = 100;
  for (const w of warnings) {
    if (w.severity === "high") score -= 20;
    else if (w.severity === "medium") score -= 10;
    else score -= 5;
  }
  score = Math.max(0, Math.min(100, score));

  return {
    rawText: analyzedPages.map((p) => p.rawText).filter(Boolean).join("\n\n"),
    lines: allLines,
    sections: allSections,
    warnings,
    score,
  };
}
