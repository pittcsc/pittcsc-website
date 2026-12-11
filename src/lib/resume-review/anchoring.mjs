export function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function domRectsToNormalizedRects(
  clientRects,
  containerRect,
  minSize = 0.5,
) {
  if (!containerRect || containerRect.width <= 0 || containerRect.height <= 0) {
    return [];
  }
  const rects = [];
  for (const r of Array.from(clientRects || [])) {
    if (r.width <= minSize || r.height <= minSize) continue;
    const x = clamp01((r.left - containerRect.left) / containerRect.width);
    const y = clamp01((r.top - containerRect.top) / containerRect.height);
    const right = clamp01(
      (r.right ?? r.left + r.width) - containerRect.left === 0
        ? 0
        : ((r.right ?? r.left + r.width) - containerRect.left) /
            containerRect.width,
    );
    const bottom = clamp01(
      ((r.bottom ?? r.top + r.height) - containerRect.top) /
        containerRect.height,
    );
    const w = Math.max(0, right - x);
    const h = Math.max(0, bottom - y);
    if (w > 0 && h > 0) {
      rects.push({ x, y, w, h });
    }
  }
  return rects;
}

export function mergeLineRects(rects, yTolerance = 0.005) {
  if (!Array.isArray(rects) || rects.length === 0) return [];
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged = [];

  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) <= yTolerance &&
      Math.abs(prev.h - r.h) <= yTolerance
    ) {
      const right = Math.max(prev.x + prev.w, r.x + r.w);
      const bottom = Math.max(prev.y + prev.h, r.y + r.h);
      prev.x = Math.min(prev.x, r.x);
      prev.y = Math.min(prev.y, r.y);
      prev.w = right - prev.x;
      prev.h = bottom - prev.y;
    } else {
      merged.push({ x: r.x, y: r.y, w: r.w, h: r.h });
    }
  }

  return merged;
}

export function computeBoundingRect(rects) {
  if (!Array.isArray(rects) || rects.length === 0) {
    return { x: 0, y: 0, w: 0, h: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  return {
    x: minX,
    y: minY,
    w: Math.max(0, maxX - minX),
    h: Math.max(0, maxY - minY),
  };
}

export function createTextQuoteSelector(
  pageText,
  start,
  end,
  contextLength = 32,
) {
  const text = String(pageText || "");
  const safeStart = Math.max(0, Math.min(text.length, start));
  const safeEnd = Math.max(safeStart, Math.min(text.length, end));
  return {
    type: "TextQuoteSelector",
    exact: text.slice(safeStart, safeEnd),
    prefix: text.slice(Math.max(0, safeStart - contextLength), safeStart),
    suffix: text.slice(safeEnd, Math.min(text.length, safeEnd + contextLength)),
  };
}

export function createTextPositionSelector(start, end) {
  const safeStart = Math.max(0, Number(start) || 0);
  const safeEnd = Math.max(safeStart, Number(end) || safeStart);
  return {
    type: "TextPositionSelector",
    start: safeStart,
    end: safeEnd,
  };
}

function commonSuffixLength(a, b) {
  let count = 0;
  const max = Math.min(a.length, b.length);
  while (count < max && a[a.length - 1 - count] === b[b.length - 1 - count]) {
    count++;
  }
  return count;
}

function commonPrefixLength(a, b) {
  let count = 0;
  const max = Math.min(a.length, b.length);
  while (count < max && a[count] === b[count]) {
    count++;
  }
  return count;
}

export function resolveTextQuoteAnchor(
  pageText,
  quoteSelector,
  positionSelector = null,
) {
  const text = String(pageText || "");
  if (!text) return null;

  const exact = quoteSelector?.exact;
  if (exact && typeof exact === "string") {
    const matches = [];
    let searchFrom = 0;
    while (searchFrom <= text.length) {
      const idx = text.indexOf(exact, searchFrom);
      if (idx === -1) break;
      matches.push(idx);
      searchFrom = idx + 1;
    }

    if (matches.length === 1) {
      const start = matches[0];
      return {
        start,
        end: start + exact.length,
        exact,
        confidence: 1,
      };
    }

    if (matches.length > 1) {
      const prefix = quoteSelector.prefix || "";
      const suffix = quoteSelector.suffix || "";
      let best = null;

      for (const start of matches) {
        const end = start + exact.length;
        const actualPrefix = text.slice(
          Math.max(0, start - prefix.length),
          start,
        );
        const actualSuffix = text.slice(
          end,
          Math.min(text.length, end + suffix.length),
        );
        const prefixScore = prefix
          ? commonSuffixLength(actualPrefix, prefix) / prefix.length
          : 0;
        const suffixScore = suffix
          ? commonPrefixLength(actualSuffix, suffix) / suffix.length
          : 0;
        const posDistance =
          positionSelector && Number.isFinite(positionSelector.start)
            ? Math.abs(start - positionSelector.start) /
              Math.max(1, text.length)
            : 0;
        const score = prefixScore + suffixScore - posDistance * 0.1;

        if (!best || score > best.score) {
          best = {
            start,
            end,
            exact,
            score,
            confidence: Math.min(
              1,
              Math.max(0.5, (prefixScore + suffixScore) / 2),
            ),
          };
        }
      }

      if (best) {
        return {
          start: best.start,
          end: best.end,
          exact: best.exact,
          confidence: best.confidence,
        };
      }
    }

    // Whitespace-collapsed fallback when PDF TextLayer spacing shifts slightly
    const normalizedExact = exact.replace(/\s+/g, " ").trim();
    if (normalizedExact) {
      const escaped = normalizedExact.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pattern = new RegExp(escaped.replace(/ /g, "\\s+"));
      const m = pattern.exec(text);
      if (m) {
        return {
          start: m.index,
          end: m.index + m[0].length,
          exact: m[0],
          confidence: 0.75,
        };
      }
    }
  }

  // Fallback to TextPositionSelector if exact quote failed
  if (
    positionSelector &&
    Number.isFinite(positionSelector.start) &&
    Number.isFinite(positionSelector.end)
  ) {
    const start = Math.max(0, Math.min(text.length, positionSelector.start));
    const end = Math.max(start, Math.min(text.length, positionSelector.end));
    if (end > start) {
      return {
        start,
        end,
        exact: text.slice(start, end),
        confidence: 0.4,
      };
    }
  }

  return null;
}

function collectTextNodes(rootEl) {
  const nodes = [];
  if (!rootEl) return nodes;
  const doc =
    rootEl.ownerDocument || (typeof document !== "undefined" ? document : null);
  if (!doc || typeof doc.createTreeWalker !== "function") return nodes;

  const NodeFilterRef =
    typeof NodeFilter !== "undefined" ? NodeFilter : { SHOW_TEXT: 4 };
  const walker = doc.createTreeWalker(rootEl, NodeFilterRef.SHOW_TEXT, null);
  let offset = 0;
  let node = walker.nextNode();
  while (node) {
    const len = node.nodeValue ? node.nodeValue.length : 0;
    nodes.push({ node, start: offset, end: offset + len });
    offset += len;
    node = walker.nextNode();
  }
  return nodes;
}

function getRangeTextOffsets(containerEl, range) {
  const nodes = collectTextNodes(containerEl);
  let startOffset = null;
  let endOffset = null;

  for (const entry of nodes) {
    if (entry.node === range.startContainer) {
      startOffset = entry.start + range.startOffset;
    }
    if (entry.node === range.endContainer) {
      endOffset = entry.start + range.endOffset;
    }
  }

  if (startOffset === null || endOffset === null) {
    const fullText = nodes.map((n) => n.node.nodeValue || "").join("");
    const selected = range.toString();
    const idx = selected ? fullText.indexOf(selected) : -1;
    if (idx === -1) return null;
    return { fullText, start: idx, end: idx + selected.length };
  }

  const fullText = nodes.map((n) => n.node.nodeValue || "").join("");
  return {
    fullText,
    start: Math.min(startOffset, endOffset),
    end: Math.max(startOffset, endOffset),
  };
}

export function rangeToNormalizedAnchor(pageNumber, containerEl, range) {
  if (!containerEl || !range) return null;
  const containerRect = containerEl.getBoundingClientRect();
  const rawRects = domRectsToNormalizedRects(
    range.getClientRects(),
    containerRect,
  );
  if (rawRects.length === 0) return null;

  const rects = mergeLineRects(rawRects);
  const boundingRect = computeBoundingRect(rects);
  const offsets = getRangeTextOffsets(containerEl, range);

  const quote = offsets
    ? createTextQuoteSelector(offsets.fullText, offsets.start, offsets.end)
    : createTextQuoteSelector(range.toString(), 0, range.toString().length);
  const position = offsets
    ? createTextPositionSelector(offsets.start, offsets.end)
    : null;

  return {
    pageNumber: Number(pageNumber) || 1,
    boundingRect,
    rects,
    quote,
    position,
  };
}

export function resolveAnchorToDomRange(
  containerEl,
  quoteSelector,
  positionSelector = null,
) {
  if (!containerEl) return null;
  const doc =
    containerEl.ownerDocument ||
    (typeof document !== "undefined" ? document : null);
  if (!doc) return null;

  const nodes = collectTextNodes(containerEl);
  if (nodes.length === 0) return null;

  const fullText = nodes.map((n) => n.node.nodeValue || "").join("");
  const resolved = resolveTextQuoteAnchor(
    fullText,
    quoteSelector,
    positionSelector,
  );
  if (!resolved) return null;

  let startNode = null;
  let startLocal = 0;
  let endNode = null;
  let endLocal = 0;

  for (const entry of nodes) {
    if (
      !startNode &&
      resolved.start >= entry.start &&
      resolved.start <= entry.end
    ) {
      startNode = entry.node;
      startLocal = resolved.start - entry.start;
    }
    if (!endNode && resolved.end >= entry.start && resolved.end <= entry.end) {
      endNode = entry.node;
      endLocal = resolved.end - entry.start;
    }
  }

  if (!startNode || !endNode) return null;
  const range = doc.createRange();
  range.setStart(startNode, startLocal);
  range.setEnd(endNode, endLocal);
  return range;
}
