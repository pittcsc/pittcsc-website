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
    regex:
      /^(projects|technical projects|personal projects|selected projects)\b/i,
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
  { name: "Interests", regex: /^(interests|hobbies)\b/i },
  { name: "Research", regex: /^(research|research experience)\b/i },
  { name: "References", regex: /^references\b/i },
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

  const sorted = [...extractedItems].sort((a, b) => b.y - a.y || a.x - b.x);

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

function detectSectionName(
  lineText,
  isBold,
  height,
  medianHeight,
  allowCustom,
) {
  const cleaned = lineText.replace(/[:\-–—|]+$/, "").trim();
  if (!cleaned || cleaned.length > 48) return null;
  // "Skills: Go" is a labelled line inside a section, not a heading.
  if (/:\s*\S/.test(cleaned)) return null;
  const wordCount = cleaned.split(/\s+/).length;
  const allCaps = cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned);

  for (const pattern of SECTION_PATTERNS) {
    if (pattern.regex.test(cleaned)) {
      const isAllCaps =
        cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned);
      const isLarger = height >= medianHeight * 1.08;
      if (isBold || isAllCaps || isLarger || cleaned.split(/\s+/).length <= 3) {
        return pattern.name;
      }
    }
  }
  // A heading the list above does not know still starts a new section.
  // Without this, its lines are attributed to the section before it.
  if (
    allowCustom &&
    isBold &&
    (allCaps || height >= medianHeight * 1.08) &&
    wordCount <= 4 &&
    !/[\d,@|.]/.test(cleaned)
  ) {
    return allCaps
      ? cleaned.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())
      : cleaned;
  }
  return null;
}

const STRONG_VERBS = new Set([
  "authored",
  "coordinated",
  "debugged",
  "drove",
  "founded",
  "hosted",
  "lead",
  "organized",
  "owned",
  "programmed",
  "prototyped",
  "published",
  "researched",
  "resolved",
  "trained",
  "won",
  "wrote",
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
  /^(?:[•●∙·‣○■\-*▪◦–—]\s*)?(?:helped|assisted|worked\s+with|worked\s+on|collaborated|participated|responsible\s+for|tasked\s+with|aided|supported)\b/i;
const BULLET_LINE_REGEX = /^[•●∙·‣○■\-*▪◦–—]\s+(.+)/;
const METRIC_REGEX =
  /(?:\d+(?:\.\d+)?\s*(?:%|\+|x|k|m|b|ms|s|gb|mb|tb|hrs?|hours?|days?|weeks?|users?|clients?|students?|requests?)|\$\s*\d+|\b\d{2,}\b|\b(?:two|three|four|five|six|seven|eight|nine|ten|dozens?|hundreds?|thousands?|millions?)\b)/i;
const VAGUE_QUANTIFIER_REGEX =
  /\b(?:many|various|several|numerous|multiple)\b/i;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const GITHUB_URL_REGEX = /github\.com\/[A-Za-z0-9_-]+/i;
const LINKEDIN_URL_REGEX = /linkedin\.com\/in\/[A-Za-z0-9_-]+/i;
const STANDARD_SECTION_NAMES = new Set(SECTION_PATTERNS.map((p) => p.name));
const HEADER_LINE_LIMIT = 8;
const CONTACT_URL_REGEX = /(?:github|linkedin)\.com|\bin\/[\w-]+/i;
// A contact label opens the line or one of its "|" parts: "LinkedIn",
// "GitHub: jordanlee". "Built a pipeline with GitHub Actions" is not one.
const CONTACT_LABEL_REGEX =
  /^(?:linkedin|github|e-?mail|phone|mobile|portfolio|website)\b/i;
const PHONE_CANDIDATE_REGEX = /\+?\d[\d\s().-]{6,}\d/g;
const YEAR_RANGE_REGEX = /^\d{4}\s*[-.]\s*\d{4}$/;

// Covers "+44 20 7946 0958" as well as "724-555-0100". The digit count keeps
// years, GPAs, and ZIP codes out.
function hasPhoneNumber(text) {
  return (text.match(PHONE_CANDIDATE_REGEX) || []).some((candidate) => {
    const digits = candidate.replace(/\D/g, "").length;
    return (
      digits >= 7 && digits <= 15 && !YEAR_RANGE_REGEX.test(candidate.trim())
    );
  });
}

function isContactLine(line) {
  if (line.bullet) return false;
  return (
    EMAIL_REGEX.test(line.text) ||
    CONTACT_URL_REGEX.test(line.text) ||
    hasPhoneNumber(line.text) ||
    line.text
      .split(/\s*[|•·]\s*/)
      .some((part) => CONTACT_LABEL_REGEX.test(part))
  );
}

// The header runs from the top of page 1 to the first body section. A bold
// tagline under the name reads as a custom heading, so a custom heading ends
// the header only after the contact details. A bold "LINKEDIN" label also
// reads as a heading, so contact lines are recognised before headings are.
function headerContactLines(lines) {
  const found = [];
  for (const line of lines.slice(0, HEADER_LINE_LIMIT)) {
    if (isContactLine(line)) {
      found.push(line);
      continue;
    }
    if (!line.isSectionHeading) continue;
    if (STANDARD_SECTION_NAMES.has(line.section) || found.length > 0) break;
  }
  return found;
}
const C_CPP_COMBINED_REGEX = /\bC\s*\/\s*C\+\+/i;
// Only tools every applicant is assumed to have. Specialised tools (CLion,
// GDB, CMake, Jira) show real experience and are not filler.
const OBVIOUS_FILLER_REGEX =
  /\b(?:microsoft\s+(?:word|office)|ms\s+(?:word|office)|powerpoint|vs\s*code|visual\s+studio\s+code|notepad\+\+|team\s+player|hard[\s-]?working|fast\s+learner|quick\s+learner)(?![\w+])/i;
const SKILLS_LABEL_REGEX =
  /^(?:skills|tools|technologies|languages|frameworks|software|developer\s+tools)\b[^:]{0,24}:/i;
const COURSE_CODE_REGEX =
  /\b(?:CS|MATH|STAT|CMPINF|COE|ECE|INFSCI)\s*0?\d{3,4}\b/;
const HIGH_SCHOOL_REGEX = /\bhigh\s+school\b/i;
const GPA_VALUE_REGEX = /\bGPA\s*[:\-]?\s*([0-4]\.\d{1,2})\b/i;
// Lowercase/sentence-case only: "ME" and "WE" are state and course abbreviations.
const FIRST_PERSON_REGEX = /\b(?:my|me|we|our|ours|My|We|Our)\b/;
// A bare "I" also appears in "Calculus I" and "Phase I", so require a clause start.
const FIRST_PERSON_I_REGEX =
  /(?:^|[.;:•●∙·‣○■\-*▪◦–—]\s*)I(?:\s+[a-z]|['’](?:m|ve|d)\b)/m;

function hasFirstPerson(text) {
  return FIRST_PERSON_REGEX.test(text) || FIRST_PERSON_I_REGEX.test(text);
}

function startsWithStrongVerb(bulletText) {
  const firstWord = bulletText
    .split(/\s+/)[0]
    ?.toLowerCase()
    .replace(/[^a-z]/g, "");
  if (STRONG_VERBS.has(firstWord)) return true;
  // Current roles are written in the present participle ("Designing", "Leading").
  if (!firstWord?.endsWith("ing")) return false;
  const stem = firstWord.slice(0, -3);
  return (
    STRONG_VERBS.has(`${stem}ed`) ||
    STRONG_VERBS.has(`${stem}d`) ||
    STRONG_VERBS.has(stem) ||
    // "shipping" -> "shipped", "cutting" -> "cut"
    STRONG_VERBS.has(`${stem}${stem.slice(-1)}ed`) ||
    STRONG_VERBS.has(stem.slice(0, -1))
  );
}

export const LINE_STATUS_LABELS = Object.freeze({
  risk: "Parsing risk",
  tip: "Suggestion",
  clean: "Clean",
});

const LINE_ISSUES = {
  COLUMN_GAP: {
    severity: "risk",
    message:
      "Wide multi-column gap. ATS parsers can interleave the columns out of order.",
    fix: "Use a single-column layout for this line.",
  },
  UNMAPPED_GLYPH: {
    severity: "risk",
    message:
      "Unmapped or corrupted glyphs. The ATS reads garbage characters here.",
    fix: "Replace icon fonts and ligatures with plain text, then export the PDF again.",
  },
  TINY_TEXT: {
    severity: "risk",
    message: "Tiny text (below 7pt). Parsers and recruiters can skip it.",
    fix: "Use a font size of 10pt or larger.",
  },
  UNQUANTIFIED_BULLET: {
    severity: "tip",
    message: "Bullet has no numbers or scale.",
    fix: "Where a measurable outcome applies, add it with the XYZ formula: Accomplished [X] as measured by [Y] by doing [Z].",
  },
  PASSIVE_OPENER: {
    severity: "tip",
    message: "Bullet starts with a passive opener.",
    fix: "Lead with a strong action verb (Built, Engineered, Reduced).",
  },
  COURSE_CODE: {
    severity: "tip",
    message: "Raw course code.",
    fix: "Use readable course names instead of course codes.",
  },
  C_CPP_COMBINED: {
    severity: "tip",
    message: 'Combined "C/C++".',
    fix: "Separate C and C++. They are distinct languages.",
  },
  LOW_GPA: {
    severity: "tip",
    message: "GPA below 3.50.",
    fix: "Consider omitting GPAs below 3.50/4.00.",
  },
  HIGH_SCHOOL: {
    severity: "tip",
    message: "High school item.",
    fix: "Drop high school items once you have college coursework and projects.",
  },
  SKILLS_FILLER: {
    severity: "tip",
    message: "General-purpose editor, office software, or soft skill.",
    fix: "Remove it. Specialised tools such as debuggers and build systems are fine to keep.",
  },
  FIRST_PERSON: {
    severity: "tip",
    message: "First-person pronoun.",
    fix: "Remove I, me, my, we, and our. Start with the action verb.",
  },
};

function addLineIssue(line, code) {
  if (line.issues.some((i) => i.code === code)) return;
  line.issues.push({ code, ...LINE_ISSUES[code] });
}

// A wrapped bullet is one unit: its metric or verb can sit on any of its lines.
function groupBullets(lines) {
  const bullets = [];
  let current = null;
  let prev = null;
  for (const line of lines) {
    const m = BULLET_LINE_REGEX.exec(line.text.trim());
    if (m) {
      current = { text: m[1].trim(), x: line.x, lines: [line] };
      bullets.push(current);
    } else if (
      current &&
      prev &&
      !line.isSectionHeading &&
      line.x > current.x + 2 &&
      prev.y - line.y <= Math.max(prev.height, line.height) * 2
    ) {
      current.text += ` ${line.text}`;
      current.lines.push(line);
    } else {
      current = null;
    }
    prev = line;
  }
  return bullets;
}

function annotateLineIssues(lines) {
  for (const line of lines) {
    line.issues = [];
    line.note = null;
    if (line.hasColumnGap) addLineIssue(line, "COLUMN_GAP");
    if (line.items.some((i) => i.hasPua || i.hasReplacement)) {
      addLineIssue(line, "UNMAPPED_GLYPH");
    }
    if (line.height < 7 || line.items.some((i) => i.isTiny)) {
      addLineIssue(line, "TINY_TEXT");
    }
    if (line.isSectionHeading) continue;
    if (COURSE_CODE_REGEX.test(line.text)) addLineIssue(line, "COURSE_CODE");
    if (C_CPP_COMBINED_REGEX.test(line.text))
      addLineIssue(line, "C_CPP_COMBINED");
    const gpa = GPA_VALUE_REGEX.exec(line.text);
    if (gpa && Number.parseFloat(gpa[1]) < 3.5) addLineIssue(line, "LOW_GPA");
    if (HIGH_SCHOOL_REGEX.test(line.text)) addLineIssue(line, "HIGH_SCHOOL");
    if (
      (line.section === "Skills" || SKILLS_LABEL_REGEX.test(line.text)) &&
      OBVIOUS_FILLER_REGEX.test(line.text)
    ) {
      addLineIssue(line, "SKILLS_FILLER");
    }
    if (hasFirstPerson(line.text)) addLineIssue(line, "FIRST_PERSON");
  }

  // "Courses: ..." and "Activities: ..." are bulleted lists, not accomplishments,
  // so the action-verb and metric checks do not apply to them.
  const bullets = groupBullets(lines).filter(
    (bullet) =>
      !LINE_LABEL_REGEX.test(bullet.text) &&
      !["Education", "Skills"].includes(bullet.lines[0].section),
  );
  const bulletCountBySection = new Map();
  for (const bullet of bullets) {
    const section = bullet.lines[0].section;
    const number = (bulletCountBySection.get(section) || 0) + 1;
    bulletCountBySection.set(section, number);
    for (const line of bullet.lines) {
      line.bullet = {
        number,
        firstIndex: bullet.lines[0].index,
        lineIndexes: bullet.lines.map((l) => l.index),
        text: bullet.text,
      };
    }
    const quantified = METRIC_REGEX.test(bullet.text);
    const passive = WEAK_OPENER_REGEX.test(bullet.text);
    for (const line of bullet.lines) {
      if (!quantified) addLineIssue(line, "UNQUANTIFIED_BULLET");
      if (passive) addLineIssue(line, "PASSIVE_OPENER");
    }
    if (quantified && startsWithStrongVerb(bullet.text)) {
      for (const line of bullet.lines) {
        line.note = "Strong quantified bullet (action verb + metric).";
      }
    }
  }

  for (const line of lines) {
    line.status = line.issues.some((i) => i.severity === "risk")
      ? "risk"
      : line.issues.length
        ? "tip"
        : "clean";
  }
  return bullets.map((b) => b.text);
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

  const heights = lines
    .map((l) => l.height)
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  const medianHeight = heights.length
    ? heights[Math.floor(heights.length / 2)]
    : 10;

  const sections = [];
  let currentSection = null;

  for (const line of lines) {
    // A heading can share its row with right-aligned text; test the left part.
    const detected = detectSectionName(
      line.hasColumnGap ? line.text.split(" | ")[0] : line.text,
      line.isBold,
      line.height,
      medianHeight,
      // The first line of page 1 is the candidate's name.
      !(pageNumber === 1 && line.index === 1),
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
      line.isSectionHeading = true;
    } else if (currentSection) {
      currentSection.lines.push(line.text);
    }
    line.section = currentSection?.name || null;
  }

  const RIGHT_ALIGNED_META_REGEX =
    /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{4}|(?:spring|summer|fall|winter)\s+\d{4}|\d{4}\s*[-–—]|expected\s+|present$|remote$|hybrid$|[A-Za-z .'-]+,\s*[A-Z]{2}$|GPA\b)/i;
  for (const l of lines) {
    if (!l.hasColumnGap) continue;
    const parts = l.text.split(" | ");
    if (parts.length === 2 && RIGHT_ALIGNED_META_REGEX.test(parts[1].trim())) {
      l.hasColumnGap = false;
    }
  }
  const puaCount = extracted.filter((i) => i.hasPua).length;
  const replacementCount = extracted.filter((i) => i.hasReplacement).length;
  const tinyCount = extracted.filter((i) => i.isTiny).length;
  const columnGapLines = lines.filter((l) => l.hasColumnGap);
  const bullets = annotateLineIssues(lines);

  return {
    pageNumber,
    lines,
    bullets,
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

const WARNING_LINE_ISSUE = {
  MULTI_COLUMN_RISK: "COLUMN_GAP",
  PUA_ICON_GLYPHS: "UNMAPPED_GLYPH",
  UNMAPPED_GLYPHS: "UNMAPPED_GLYPH",
  TINY_OR_HIDDEN_TEXT: "TINY_TEXT",
  C_CPP_COMBINED: "C_CPP_COMBINED",
  OBVIOUS_SKILLS_FILLER: "SKILLS_FILLER",
  LOW_METRIC_DENSITY: "UNQUANTIFIED_BULLET",
  PASSIVE_BULLET_OPENERS: "PASSIVE_OPENER",
  RAW_COURSE_CODES: "COURSE_CODE",
  HIGH_SCHOOL_LISTED: "HIGH_SCHOOL",
  LOW_GPA_LISTED: "LOW_GPA",
  FIRST_PERSON_PRONOUNS: "FIRST_PERSON",
};
export const SUGGESTION_CATEGORIES = Object.freeze([
  { id: "parsing", label: "Parsing & formatting" },
  { id: "structure", label: "Structure & links" },
  { id: "content", label: "Content quality" },
  { id: "practices", label: "Best practices" },
]);

const SUGGESTION_META = {
  COLUMN_GAP: { category: "parsing", title: "Use a single-column layout" },
  UNMAPPED_GLYPH: {
    category: "parsing",
    title: "Replace unreadable characters",
  },
  TINY_TEXT: { category: "parsing", title: "Increase the font size" },
  EMPTY_OR_SCANNED_PAGE: {
    category: "parsing",
    title: "Page has no readable text",
  },
  MULTI_COLUMN_RISK: {
    category: "parsing",
    title: "Use a single-column layout",
  },
  PUA_ICON_GLYPHS: {
    category: "parsing",
    title: "Replace unreadable characters",
  },
  UNMAPPED_GLYPHS: {
    category: "parsing",
    title: "Replace unreadable characters",
  },
  TINY_OR_HIDDEN_TEXT: { category: "parsing", title: "Increase the font size" },
  MISSING_STANDARD_SECTIONS: {
    category: "structure",
    title: "Add standard section headings",
  },
  MISSING_SPELLED_OUT_LINKS: {
    category: "structure",
    title: "Spell out contact links",
  },
  UNQUANTIFIED_BULLET: { category: "content", title: "Quantify your impact" },
  LOW_METRIC_DENSITY: { category: "content", title: "Quantify your impact" },
  PASSIVE_OPENER: { category: "content", title: "Use stronger action verbs" },
  PASSIVE_BULLET_OPENERS: {
    category: "content",
    title: "Use stronger action verbs",
  },
  FIRST_PERSON: { category: "content", title: "Avoid first-person pronouns" },
  FIRST_PERSON_PRONOUNS: {
    category: "content",
    title: "Avoid first-person pronouns",
  },
  NO_ACTION_BULLETS: { category: "content", title: "Use action bullets" },
  SUMMARY_SECTION_PRESENT: {
    category: "content",
    title: "Remove the summary section",
  },
  C_CPP_COMBINED: { category: "practices", title: "Separate C and C++" },
  SKILLS_FILLER: { category: "practices", title: "Remove unnecessary tools" },
  OBVIOUS_SKILLS_FILLER: {
    category: "practices",
    title: "Remove unnecessary tools",
  },
  COURSE_CODE: { category: "practices", title: "Use full course names" },
  RAW_COURSE_CODES: { category: "practices", title: "Use full course names" },
  HIGH_SCHOOL: {
    category: "practices",
    title: "Remove high school activities",
  },
  HIGH_SCHOOL_LISTED: {
    category: "practices",
    title: "Remove high school activities",
  },
  LOW_GPA: { category: "practices", title: "Consider omitting your GPA" },
  LOW_GPA_LISTED: {
    category: "practices",
    title: "Consider omitting your GPA",
  },
  MULTI_PAGE_RESUME: {
    category: "practices",
    title: "Keep the resume to one page",
  },
};
const BULLET_SCOPED_ISSUES = new Set(["UNQUANTIFIED_BULLET", "PASSIVE_OPENER"]);
const LINE_LABEL_REGEX = /^([A-Za-z][A-Za-z &/]{1,24}):/;

function suggestionLocation(line, pageNumber, code) {
  const parts = [
    line.section || (pageNumber === 1 ? "Header" : `Page ${pageNumber}`),
  ];
  const label = LINE_LABEL_REGEX.exec(line.text)?.[1];
  if (line.bullet) parts.push(`Bullet ${line.bullet.number}`);
  else if (code === "LOW_GPA") parts.push("GPA");
  else if (label) parts.push(label);
  return parts.join(" · ");
}

// Names the exact entries to drop, so the rest of the list is not in doubt.
function fillerSuggestion(text) {
  const label = LINE_LABEL_REGEX.exec(text)?.[0] || "";
  const items = text
    .slice(label.length)
    .replace(/\.\s*$/, "")
    .split(",")
    .map((item) => item.trim());
  const filler = items.filter((item) => OBVIOUS_FILLER_REGEX.test(item));
  const kept = items.filter((item) => !OBVIOUS_FILLER_REGEX.test(item));
  const quoted = filler.map((item) => `"${item.trim()}"`);
  const names =
    quoted.length > 1
      ? `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`
      : quoted[0];
  return {
    detail: `Remove ${names}. General-purpose editors, office software, and soft skills are assumed. The other entries are fine to keep.`,
    suggestedText: kept.length
      ? `${label ? `${label} ` : ""}${kept.join(", ")}`.trim()
      : null,
  };
}

// One suggestion per offending line or bullet, so each can be located and
// dismissed on its own. Findings with no single line stay document-level.
function buildSuggestions(analyzedPages, warnings) {
  const suggestions = [];
  for (const page of analyzedPages) {
    const seen = new Map();
    for (const line of page.lines) {
      for (const issue of line.issues) {
        const perBullet = BULLET_SCOPED_ISSUES.has(issue.code) && line.bullet;
        const anchor = perBullet ? line.bullet.firstIndex : line.index;
        const id = `${issue.code}:${page.pageNumber}:${anchor}`;
        issue.suggestionId = id;
        if (seen.has(id)) continue;
        seen.set(id, true);
        const original = perBullet ? line.bullet.text : line.text;
        const opener = WEAK_OPENER_REGEX.exec(original)?.[0].replace(
          /^[^A-Za-z]+/,
          "",
        );
        suggestions.push({
          id,
          code: issue.code,
          severity: issue.severity,
          ...SUGGESTION_META[issue.code],
          location: suggestionLocation(line, page.pageNumber, issue.code),
          detail:
            issue.code === "PASSIVE_OPENER" && opener
              ? `Replace "${opener}" with a more specific action verb (Built, Engineered, Reduced).`
              : `${issue.message} ${issue.fix}`,
          original,
          suggestedText:
            issue.code === "C_CPP_COMBINED"
              ? original.replace(C_CPP_COMBINED_REGEX, "C, C++")
              : null,
          // Last, so it replaces the generic detail and suggested text.
          ...(issue.code === "SKILLS_FILLER" ? fillerSuggestion(original) : {}),
          lines: (perBullet ? line.bullet.lineIndexes : [line.index]).map(
            (index) => ({ pageNumber: page.pageNumber, index }),
          ),
        });
      }
    }
  }
  warnings.forEach((w, idx) => {
    if (w.lines?.length) return;
    suggestions.push({
      id: `${w.code}:doc:${idx}`,
      code: w.code,
      severity: w.severity === "high" ? "risk" : "tip",
      category: "practices",
      title: w.code,
      ...SUGGESTION_META[w.code],
      location: w.anchorLines?.length
        ? "Header · Contact line"
        : w.pageNumber > 1
          ? `Page ${w.pageNumber}`
          : "Whole resume",
      detail: w.message,
      original: w.anchorText || null,
      suggestedText: null,
      lines: w.anchorLines || [],
    });
  });
  const order = SUGGESTION_CATEGORIES.map((c) => c.id);
  return suggestions
    .map((s) => ({ ...s, kind: s.category === "parsing" ? "issue" : "advice" }))
    .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category));
}

// Repeated findings (for example three unquantified bullets) collapse into
// one row whose occurrences the reader steps through.
export function groupSuggestions(suggestions = []) {
  const groups = new Map();
  for (const s of suggestions) {
    const key = `${s.category}:${s.title}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        title: s.title,
        category: s.category,
        kind: s.kind,
        severity: s.severity,
        occurrences: [],
      });
    }
    groups.get(key).occurrences.push(s);
  }
  return [...groups.values()].map((group) => {
    const count = group.occurrences.length;
    const areas = [
      ...new Set(group.occurrences.map((o) => o.location.split(" · ")[0])),
    ];
    return {
      ...group,
      summary:
        count === 1
          ? group.occurrences[0].location
          : `${areas.join(", ")} · ${count} occurrences`,
    };
  });
}

// Dismissing hides a suggestion and its PDF highlight. It does not change the score.
export function applyDismissals(analysis, dismissedIds = []) {
  if (!analysis) return null;
  const dismissed = new Set(dismissedIds);
  const suggestions = (analysis.suggestions || []).filter(
    (s) => !dismissed.has(s.id),
  );
  const pages = (analysis.pages || []).map((page) => ({
    ...page,
    lines: page.lines.map((line) => {
      const issues = line.issues.filter((i) => !dismissed.has(i.suggestionId));
      return {
        ...line,
        issues,
        status: issues.some((i) => i.severity === "risk")
          ? "risk"
          : issues.length
            ? "tip"
            : "clean",
      };
    }),
  }));
  return {
    pages,
    suggestions,
    dismissedCount: (analysis.suggestions || []).length - suggestions.length,
  };
}

const PAGE_SCOPED_WARNINGS = new Set([
  "MULTI_COLUMN_RISK",
  "PUA_ICON_GLYPHS",
  "UNMAPPED_GLYPHS",
  "TINY_OR_HIDDEN_TEXT",
]);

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
  // Every line the overlay marks red costs points, so a full score never
  // sits next to an open parsing suggestion.
  const hasLineIssue = (code) =>
    analyzedPages.some((p) =>
      p.lines.some((l) => l.issues.some((i) => i.code === code)),
    );
  if (!hasMultiColumn) parseabilityScore += hasLineIssue("COLUMN_GAP") ? 7 : 10;
  if (hasLineIssue("TINY_TEXT")) hasTiny = true;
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
    if (!GITHUB_URL_REGEX.test(rawText))
      missingLinks.push("github.com/username");
    if (!LINKEDIN_URL_REGEX.test(rawText)) {
      missingLinks.push("linkedin.com/in/username");
    }
    // A missing link has no line of its own, so point at the contact line
    // where the reader has to add it.
    const contactLines = headerContactLines(analyzedPages[0]?.lines || []);
    warnings.push({
      code: "MISSING_SPELLED_OUT_LINKS",
      severity: "low",
      pageNumber: 1,
      anchorLines: contactLines.map((l) => ({
        pageNumber: analyzedPages[0].pageNumber,
        index: l.index,
      })),
      anchorText: contactLines.map((l) => l.text).join(" ") || null,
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

  // 3. Bullet Impact & XYZ formula (30 pts)
  const bulletLines = analyzedPages.flatMap((p) => p.bullets);

  let impactScore = 0;
  if (bulletLines.length === 0) {
    if (allLines.length > 0) {
      warnings.push({
        code: "NO_ACTION_BULLETS",
        severity: "medium",
        pageNumber: 1,
        message: `No bullet points detected. Use concise action bullets with the XYZ formula (Accomplished X, measured by Y, by doing Z).`,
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

    const strongCount = bulletLines.filter(startsWithStrongVerb).length;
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
  if (
    detectedSectionNames.has("Education") &&
    HIGH_SCHOOL_REGEX.test(rawText)
  ) {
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
  if (hasFirstPerson(rawText)) {
    hygieneScore -= 5;
    warnings.push({
      code: "FIRST_PERSON_PRONOUNS",
      severity: "low",
      pageNumber: 1,
      message: `Avoid first-person pronouns (me, my, we, our) in resume bullets.`,
    });
  }
  hygieneScore = Math.max(0, hygieneScore);

  for (const w of warnings) {
    const issueCode = WARNING_LINE_ISSUE[w.code];
    if (!issueCode) continue;
    const pageScoped = PAGE_SCOPED_WARNINGS.has(w.code);
    w.lines = analyzedPages
      .filter((p) => !pageScoped || p.pageNumber === w.pageNumber)
      .flatMap((p) =>
        p.lines
          .filter((l) => l.issues.some((i) => i.code === issueCode))
          .map((l) => ({ pageNumber: p.pageNumber, index: l.index })),
      );
  }

  const score = Math.max(
    0,
    Math.min(
      100,
      parseabilityScore + structureScore + impactScore + hygieneScore,
    ),
  );

  return {
    pages: analyzedPages,
    suggestions: buildSuggestions(analyzedPages, warnings),
    // Parsing is a separate question from resume advice: a low GPA or a
    // filler skill does not make a resume harder for an ATS to read.
    atsScore: Math.round((parseabilityScore / 30) * 100),
    qualityScore: Math.round(
      ((structureScore + impactScore + hygieneScore) / 70) * 100,
    ),
    rawText,
    lines: allLines,
    sections: allSections,
    warnings,
    score,
    breakdown: {
      parseability: {
        label: "Parsing & formatting",
        score: parseabilityScore,
        max: 30,
      },
      structure: { label: "Structure & links", score: structureScore, max: 25 },
      impact: { label: "Bullet effectiveness", score: impactScore, max: 30 },
      hygiene: { label: "Resume best practices", score: hygieneScore, max: 15 },
    },
  };
}
