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

const RIGHT_ALIGNED_META_REGEX =
  /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{4}|(?:spring|summer|fall|winter)\s+\d{4}|\d{4}\s*[-–—]|expected\s+|present$|remote$|hybrid$|[A-Za-z .'-]+,\s*[A-Z]{2}$|GPA\b)/i;
  const puaCount = extracted.filter((i) => i.hasPua).length;
  const replacementCount = extracted.filter((i) => i.hasReplacement).length;
  const tinyCount = extracted.filter((i) => i.isTiny).length;
  const columnGapLines = lines.filter((l) => {
    if (!l.hasColumnGap) return false;
    const parts = l.text.split(" | ");
    if (parts.length === 2 && RIGHT_ALIGNED_META_REGEX.test(parts[1].trim())) {
      return false;
    }
    return true;
  });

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

const STRONG_VERBS = new Set([
  "accelerated",
  "achieved",
  "aggregated",
  "analyzed",
  "architected",
  "automated",
  "built",
  "conducted",
  "created",
  "cut",
  "decreased",
  "delivered",
  "deployed",
  "designed",
  "developed",
  "engineered",
  "established",
  "expanded",
  "exploited",
  "hardened",
  "implemented",
  "improved",
  "increased",
  "integrated",
  "launched",
  "led",
  "managed",
  "mentored",
  "migrated",
  "optimized",
  "pioneered",
  "redteamed",
  "reduced",
  "refactored",
  "redesigned",
  "scaled",
  "shipped",
  "spearheaded",
  "streamlined",
  "surfaced",
  "taught",
  "tested",
]);

const WEAK_OPENER_REGEX =
  /^(?:[•\-*▪◦–—]\s*)?(?:helped|assisted|worked\s+with|worked\s+on|collaborated|participated|responsible\s+for|tasked\s+with|aided|supported)\b/i;
const BULLET_LINE_REGEX = /^[•\-*▪◦–—]\s+(.+)/;
const METRIC_REGEX =
  /(?:\d+(?:\.\d+)?\s*(?:%|\+|x|k|m|b|ms|s|gb|mb|tb|hrs?|hours?|days?|weeks?|users?|clients?|students?|requests?)|\$\s*\d+|\b\d{2,}\b)/i;
const VAGUE_QUANTIFIER_REGEX = /\b(?:many|various|several|numerous|multiple)\b/i;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const GITHUB_URL_REGEX = /github\.com\/[A-Za-z0-9_-]+/i;
const LINKEDIN_URL_REGEX = /linkedin\.com\/in\/[A-Za-z0-9_-]+/i;
const C_CPP_COMBINED_REGEX = /\bC\s*\/\s*C\+\+/i;
const OBVIOUS_FILLER_REGEX =
  /\b(?:microsoft\s+word|ms\s+word|powerpoint|vs\s*code|visual\s+studio\s+code|notepad\+\+)\b/i;
const COURSE_CODE_REGEX =
  /\b(?:CS|MATH|STAT|CMPINF|COE|ECE|INFSCI)\s*0?\d{3,4}\b/;
const HIGH_SCHOOL_REGEX = /\bhigh\s+school\b/i;
const GPA_VALUE_REGEX = /\bGPA\s*[:\-]?\s*([0-4]\.\d{1,2})\b/i;
const FIRST_PERSON_REGEX = /\b(?:my|me|we|our|ours)\b/i;

export function analyzeAtsDocument(pages = []) {
  const pageList = Array.isArray(pages) ? pages : [pages];
  const analyzedPages = pageList.map((p, idx) =>
    analyzeAtsPage({ ...p, pageNumber: p?.pageNumber || idx + 1 }),
  );

  const allLines = [];
  const allSections = [];
  const warnings = [];
  let globalLineIndex = 1;
  let hasEmptyPage = false;
  let hasMultiColumn = false;
  let hasPua = false;
  let hasUnmapped = false;
  let hasTiny = false;

  for (const page of analyzedPages) {
    for (const line of page.lines) {
      allLines.push({ ...line, globalIndex: globalLineIndex++ });
    }
    allSections.push(...page.sections);

    if (page.lines.length === 0) {
      hasEmptyPage = true;
      warnings.push({
        code: "EMPTY_OR_SCANNED_PAGE",
        severity: "high",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} has no extractable text. Scanned image PDFs cannot be read by most ATS parsers.`,
      });
    }

    if (page.diagnostics.columnGapLineCount >= 3) {
      hasMultiColumn = true;
      warnings.push({
        code: "MULTI_COLUMN_RISK",
        severity: "high",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} has ${page.diagnostics.columnGapLineCount} lines with wide horizontal column gaps, which can cause ATS parsers to interleave columns out of order.`,
      });
    }

    if (page.diagnostics.puaCount > 0) {
      hasPua = true;
      warnings.push({
        code: "PUA_ICON_GLYPHS",
        severity: "medium",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} contains ${page.diagnostics.puaCount} Private Use Area / icon font glyph(s) that ATS systems often render as garbage characters.`,
      });
    }

    if (page.diagnostics.replacementCount > 0) {
      hasUnmapped = true;
      warnings.push({
        code: "UNMAPPED_GLYPHS",
        severity: "high",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} contains ${page.diagnostics.replacementCount} unmapped replacement character(s) (\\uFFFD).`,
      });
    }

    if (page.diagnostics.tinyCount > 0) {
      hasTiny = true;
      warnings.push({
        code: "TINY_OR_HIDDEN_TEXT",
        severity: "low",
        pageNumber: page.pageNumber,
        message: `Page ${page.pageNumber} contains ${page.diagnostics.tinyCount} sub-2pt text item(s).`,
      });
    }
  }

  const rawText = analyzedPages
    .map((p) => p.rawText)
    .filter(Boolean)
    .join("\n\n");

  // 1. Parseability & Layout (30 pts)
  let parseabilityScore = 0;
  if (analyzedPages.length === 1) {
    parseabilityScore += 10;
  } else if (analyzedPages.length > 1) {
    warnings.push({
      code: "MULTI_PAGE_RESUME",
      severity: "medium",
      pageNumber: 2,
      message: `Resume spans ${analyzedPages.length} pages. Keep undergrad resumes to 1 concise page.`,
    });
  }
  if (!hasMultiColumn) parseabilityScore += 10;
  let glyphPoints = 10;
  if (hasEmptyPage) glyphPoints -= 10;
  if (hasUnmapped) glyphPoints -= 5;
  if (hasPua) glyphPoints -= 3;
  if (hasTiny) glyphPoints -= 2;
  parseabilityScore += Math.max(0, glyphPoints);

  // 2. Structure & Section Rules (25 pts)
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

  let sectionPoints = 0;
  for (const sec of ["Education", "Experience", "Projects", "Skills"]) {
    if (detectedSectionNames.has(sec)) sectionPoints += 3;
  }

  let linkPoints = 0;
  if (EMAIL_REGEX.test(rawText)) linkPoints += 3;
  if (GITHUB_URL_REGEX.test(rawText)) linkPoints += 2;
  if (LINKEDIN_URL_REGEX.test(rawText)) linkPoints += 2;
  if (allLines.length > 0 && linkPoints < 7) {
    const missingLinks = [];
    if (!EMAIL_REGEX.test(rawText)) missingLinks.push("email");
    if (!GITHUB_URL_REGEX.test(rawText)) missingLinks.push("github.com/username");
    if (!LINKEDIN_URL_REGEX.test(rawText)) {
      missingLinks.push("linkedin.com/in/username");
    }
    warnings.push({
      code: "MISSING_SPELLED_OUT_LINKS",
      severity: "low",
      pageNumber: 1,
      message: `Spell out header contact info in plain text (${missingLinks.join(", ")}) so portals and printed copies preserve links.`,
    });
  }

  let skillsPoints = detectedSectionNames.has("Skills") ? 6 : 0;
  if (C_CPP_COMBINED_REGEX.test(rawText)) {
    skillsPoints = Math.max(0, skillsPoints - 3);
    warnings.push({
      code: "C_CPP_COMBINED",
      severity: "low",
      pageNumber: 1,
      message: `Separate "C" and "C++" in Skills instead of writing "C/C++".`,
    });
  }
  if (OBVIOUS_FILLER_REGEX.test(rawText)) {
    skillsPoints = Math.max(0, skillsPoints - 3);
    warnings.push({
      code: "OBVIOUS_SKILLS_FILLER",
      severity: "low",
      pageNumber: 1,
      message: `Remove IDEs/editors or obvious tools (e.g. VS Code, Microsoft Word) from Skills.`,
    });
  }
  const structureScore = sectionPoints + linkPoints + skillsPoints;

  // 3. Bullet Impact & Google XYZ (30 pts)
  const bulletLines = allLines
    .map((l) => {
      const m = BULLET_LINE_REGEX.exec(l.text.trim());
      return m ? m[1].trim() : null;
    })
    .filter(Boolean);

  let impactScore = 0;
  if (bulletLines.length === 0) {
    if (allLines.length > 0) {
      warnings.push({
        code: "NO_ACTION_BULLETS",
        severity: "medium",
        pageNumber: 1,
        message: `No bullet points detected. Use concise action bullets with the Google XYZ formula (Accomplished X, measured by Y, by doing Z).`,
      });
    }
  } else {
    const metricCount = bulletLines.filter((b) => METRIC_REGEX.test(b)).length;
    const metricRatio = metricCount / bulletLines.length;
    const metricPoints = Math.round(15 * Math.min(1, metricRatio / 0.6));
    if (metricRatio < 0.4) {
      warnings.push({
        code: "LOW_METRIC_DENSITY",
        severity: "medium",
        pageNumber: 1,
        message: `Only ${metricCount} of ${bulletLines.length} bullets include numbers or scale. Quantify impact (%, users, latency, dataset size).`,
      });
    }

    const strongCount = bulletLines.filter((b) => {
      const firstWord = b.split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, "");
      return STRONG_VERBS.has(firstWord);
    }).length;
    const weakCount = bulletLines.filter((b) =>
      WEAK_OPENER_REGEX.test(b),
    ).length;
    const verbPoints = Math.max(
      0,
      Math.round(10 * (strongCount / bulletLines.length)) - weakCount * 2,
    );
    if (weakCount > 0) {
      warnings.push({
        code: "PASSIVE_BULLET_OPENERS",
        severity: "low",
        pageNumber: 1,
        message: `Found ${weakCount} passive bullet opener(s) (e.g. "Helped", "Worked with"). Lead with strong action verbs like Built, Implemented, or Reduced.`,
      });
    }

    let disciplinePoints = 5;
    if (bulletLines.some((b) => VAGUE_QUANTIFIER_REGEX.test(b))) {
      disciplinePoints -= 2;
    }
    if (detectedSectionNames.has("Summary")) {
      disciplinePoints -= 3;
      warnings.push({
        code: "SUMMARY_SECTION_PRESENT",
        severity: "low",
        pageNumber: 1,
        message: `Skip Summary/Objective paragraphs on student resumes unless pivoting fields; use that space for Projects or Experience.`,
      });
    }
    impactScore = metricPoints + verbPoints + Math.max(0, disciplinePoints);
  }

  // 4. PittCSC Hygiene (15 pts)
  let hygieneScore = allLines.length > 0 ? 15 : 0;
  if (COURSE_CODE_REGEX.test(rawText)) {
    hygieneScore -= 5;
    warnings.push({
      code: "RAW_COURSE_CODES",
      severity: "low",
      pageNumber: 1,
      message: `Use readable course names (e.g. "Data Structures & Algorithms") instead of raw course codes.`,
    });
  }
  if (detectedSectionNames.has("Education") && HIGH_SCHOOL_REGEX.test(rawText)) {
    hygieneScore -= 3;
    warnings.push({
      code: "HIGH_SCHOOL_LISTED",
      severity: "low",
      pageNumber: 1,
      message: `Drop high school activities once you have college coursework and projects.`,
    });
  }
  const gpaMatch = GPA_VALUE_REGEX.exec(rawText);
  if (gpaMatch && Number.parseFloat(gpaMatch[1]) < 3.5) {
    hygieneScore -= 2;
    warnings.push({
      code: "LOW_GPA_LISTED",
      severity: "low",
      pageNumber: 1,
      message: `Consider omitting GPAs below 3.50/4.00 and focusing on technical projects and experience.`,
    });
  }
  if (FIRST_PERSON_REGEX.test(rawText)) {
    hygieneScore -= 5;
    warnings.push({
      code: "FIRST_PERSON_PRONOUNS",
      severity: "low",
      pageNumber: 1,
      message: `Avoid first-person pronouns (me, my, we, our) in resume bullets.`,
    });
  }
  hygieneScore = Math.max(0, hygieneScore);

  const score = Math.max(
    0,
    Math.min(100, parseabilityScore + structureScore + impactScore + hygieneScore),
  );

  return {
    rawText,
    lines: allLines,
    sections: allSections,
    warnings,
    score,
    breakdown: {
      parseability: { label: "Parseability & layout", score: parseabilityScore, max: 30 },
      structure: { label: "Structure & links", score: structureScore, max: 25 },
      impact: { label: "Bullet impact (XYZ)", score: impactScore, max: 30 },
      hygiene: { label: "PittCSC hygiene", score: hygieneScore, max: 15 },
    },
  };
}
