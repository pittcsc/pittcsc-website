import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  getShapeSvgGeometry,
  getVirtualViewBox,
  simplifyStrokePoints,
  toNormalizedPoint,
} from "../../lib/resume-review/canvas-markup.mjs";
import { rangeToNormalizedAnchor } from "../../lib/resume-review/anchoring.mjs";

let pdfLoaderPromise = null;

async function loadPdfJs() {
  if (!pdfLoaderPromise) {
    pdfLoaderPromise = Promise.all([
      import("pdfjs-dist/legacy/build/pdf.mjs"),
      import("pdfjs-dist/legacy/build/pdf.worker.min.mjs"),
    ]).then(([pdfjs, worker]) => {
      if (typeof window !== "undefined" && worker?.default) {
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      }
      return pdfjs;
    });
  }
  return pdfLoaderPromise;
}

function renderSvgShape(geom, key, onSelectStroke) {
  if (!geom) return null;
  const commonProps = onSelectStroke
    ? {
        onClick: (e) => {
          e.stopPropagation();
          onSelectStroke();
        },
        style: { cursor: "pointer" },
      }
    : {};

  if (geom.type === "path") {
    return (
      <path
        key={key}
        d={geom.d}
        fill={geom.fill}
        opacity={geom.opacity}
        style={
          geom.tool === "highlighter"
            ? { mixBlendMode: "multiply", ...commonProps.style }
            : commonProps.style
        }
        onClick={commonProps.onClick}
      />
    );
  }
  if (geom.type === "rect") {
    return (
      <rect
        key={key}
        x={geom.x}
        y={geom.y}
        width={geom.width}
        height={geom.height}
        fill="none"
        stroke={geom.stroke}
        strokeWidth={geom.strokeWidth}
        opacity={geom.opacity}
        {...commonProps}
      />
    );
  }
  if (geom.type === "ellipse") {
    return (
      <ellipse
        key={key}
        cx={geom.cx}
        cy={geom.cy}
        rx={geom.rx}
        ry={geom.ry}
        fill="none"
        stroke={geom.stroke}
        strokeWidth={geom.strokeWidth}
        opacity={geom.opacity}
        {...commonProps}
      />
    );
  }
  if (geom.type === "arrow" || geom.type === "crossout") {
    return (
      <path
        key={key}
        d={geom.d}
        fill="none"
        stroke={geom.stroke}
        strokeWidth={geom.strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={geom.opacity}
        {...commonProps}
      />
    );
  }
  return null;
}

const PdfPage = React.memo(function PdfPage({
  pdfDoc,
  pageNumber,
  scale,
  tool,
  color,
  strokeWidth,
  canEdit,
  canSelectText,
  comments,
  strokes,
  xrayMode,
  xrayLines,
  activeCommentId,
  onSelectComment,
  onTextSelected,
  onCommitStroke,
  onDeleteStroke,
  onPageMeasured,
  onPageItemsExtracted,
}) {
  const canvasRef = useRef(null);
  const textLayerRef = useRef(null);
  const svgRef = useRef(null);
  const [pageSize, setPageSize] = useState({ width: 612, height: 792 });
  const [draftStroke, setDraftStroke] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask = null;
    let textLayerTask = null;

    async function render() {
      const pdfjs = await loadPdfJs();
      if (cancelled) return;
      const page = await pdfDoc.getPage(pageNumber);
      if (cancelled) return;

      const baseViewport = page.getViewport({ scale: 1 });
      onPageMeasured?.(pageNumber, {
        width: baseViewport.width,
        height: baseViewport.height,
      });
      setPageSize({ width: baseViewport.width, height: baseViewport.height });

      const viewport = page.getViewport({ scale });
      const outputScale =
        typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;

      const canvas = canvasRef.current;
      const textLayerEl = textLayerRef.current;
      if (!canvas || !textLayerEl) return;

      canvas.width = Math.floor(viewport.width * outputScale);
      canvas.height = Math.floor(viewport.height * outputScale);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext("2d");
      const transform =
        outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

      renderTask = page.render({ canvasContext: ctx, viewport, transform });
      try {
        await renderTask.promise;
      } catch (err) {
        if (err?.name === "RenderingCancelledException") return;
        throw err;
      }
      if (cancelled) return;

      textLayerEl.innerHTML = "";
      textLayerEl.style.width = `${viewport.width}px`;
      textLayerEl.style.height = `${viewport.height}px`;
      textLayerEl.style.setProperty("--scale-factor", String(viewport.scale));
      textLayerEl.style.setProperty("--total-scale-factor", String(viewport.scale));

      const textContent = await page.getTextContent();
      if (cancelled) return;

      onPageItemsExtracted?.(pageNumber, textContent.items || [], {
        width: baseViewport.width,
        height: baseViewport.height,
        styles: textContent.styles || {},
      });

      const TextLayerCtor = pdfjs.TextLayer;
      if (TextLayerCtor) {
        textLayerTask = new TextLayerCtor({
          textContentSource: textContent,
          container: textLayerEl,
          viewport,
        });
        await textLayerTask.render();
      }
    }

    render().catch(() => {});

    return () => {
      cancelled = true;
      renderTask?.cancel?.();
      textLayerTask?.cancel?.();
    };
  }, [pdfDoc, pageNumber, scale, onPageMeasured, onPageItemsExtracted]);

  const vb = useMemo(
    () => getVirtualViewBox(pageSize.width, pageSize.height),
    [pageSize.width, pageSize.height],
  );

  const pageComments = useMemo(
    () => comments.filter((c) => (c.pageNumber || 1) === pageNumber),
    [comments, pageNumber],
  );
  const pageStrokes = useMemo(
    () => strokes.filter((s) => (s.pageNumber || 1) === pageNumber),
    [strokes, pageNumber],
  );
  const pageStrokeGeometries = useMemo(
    () =>
      pageStrokes.map((s) => ({
        id: s.id,
        geom: getShapeSvgGeometry(s, vb.width, vb.height),
      })),
    [pageStrokes, vb.width, vb.height],
  );

  const handleTextMouseUp = () => {
    if (tool !== "select" || !(canSelectText ?? canEdit)) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const textLayerEl = textLayerRef.current;
    if (!textLayerEl || !textLayerEl.contains(range.commonAncestorContainer)) {
      return;
    }
    const anchor = rangeToNormalizedAnchor(pageNumber, textLayerEl, range);
    if (!anchor || !anchor.quote?.exact?.trim()) return;
    onTextSelected?.(anchor);
  };

  const handlePointerDown = (e) => {
    if (!canEdit || tool === "select") return;
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const [nx, ny, pressure] = toNormalizedPoint(
      e.clientX,
      e.clientY,
      rect,
      e.pointerType === "pen" ? e.pressure || 0.5 : 0.5,
    );

    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);

    if (tool === "pen" || tool === "highlighter") {
      setDraftStroke({
        pageNumber,
        tool,
        color,
        strokeWidth,
        opacity: tool === "highlighter" ? 0.35 : 1,
        points: [[nx, ny, pressure]],
      });
    } else {
      setDraftStroke({
        pageNumber,
        tool,
        color,
        strokeWidth,
        opacity: 1,
        start: { x: nx, y: ny },
        end: { x: nx, y: ny },
      });
    }
  };

  const handlePointerMove = (e) => {
    if (!draftStroke || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const [nx, ny, pressure] = toNormalizedPoint(
      e.clientX,
      e.clientY,
      rect,
      e.pointerType === "pen" ? e.pressure || 0.5 : 0.5,
    );
    setDraftStroke((prev) => {
      if (!prev) return null;
      if (prev.tool === "pen" || prev.tool === "highlighter") {
        const last = prev.points[prev.points.length - 1];
        if (last) {
          const dx = nx - last[0];
          const dy = ny - last[1];
          if (dx * dx + dy * dy < 0.000004) return prev;
        }
        return { ...prev, points: [...prev.points, [nx, ny, pressure]] };
      }
      return { ...prev, end: { x: nx, y: ny } };
    });
  };

  const finishStroke = () => {
    if (!draftStroke) return;
    const current = draftStroke;
    setDraftStroke(null);
    if (current.points && current.points.length < 2) return;
    if (
      current.start &&
      current.end &&
      Math.hypot(current.end.x - current.start.x, current.end.y - current.start.y) <
        0.005
    ) {
      return;
    }
    const optimized = current.points
      ? { ...current, points: simplifyStrokePoints(current.points) }
      : current;
    onCommitStroke?.(optimized);
  };

  const interactiveOverlay = canEdit && tool !== "select";

  return (
    <div
      className="csc-rr-page-wrap"
      style={{
        width: `${pageSize.width * scale}px`,
        height: `${pageSize.height * scale}px`,
      }}
      data-page-number={pageNumber}
    >
      <canvas ref={canvasRef} />

      <div className="csc-rr-highlights-layer" aria-hidden="true">
        {pageComments.map((c) =>
          (c.anchor?.rects || []).map((r, rIdx) => (
            <div
              key={`${c.id}-${rIdx}`}
              className={`csc-rr-highlight-rect ${activeCommentId === c.id ? "is-active" : ""}`}
              style={{
                left: `${r.x * 100}%`,
                top: `${r.y * 100}%`,
                width: `${r.w * 100}%`,
                height: `${r.h * 100}%`,
              }}
              onClick={() => onSelectComment?.(c.id)}
            />
          )),
        )}
      </div>

      <div
        ref={textLayerRef}
        className="textLayer"
        onMouseUp={handleTextMouseUp}
      />

      <svg
        ref={svgRef}
        className="csc-rr-svg-overlay"
        viewBox={vb.viewBox}
        preserveAspectRatio="none"
        style={{
          pointerEvents: interactiveOverlay ? "auto" : "none",
          touchAction: interactiveOverlay ? "none" : "auto",
          cursor: interactiveOverlay ? "crosshair" : "default",
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
      >
        {pageStrokeGeometries.map(({ id, geom }) =>
          renderSvgShape(
            geom,
            id,
            canEdit && tool === "select" ? () => onDeleteStroke?.(id) : null,
          ),
        )}
        {draftStroke &&
          renderSvgShape(
            getShapeSvgGeometry(draftStroke, vb.width, vb.height),
            "draft-stroke",
          )}
      </svg>

      <div className="csc-rr-pins-layer">
        {pageComments.map((c, idx) => {
          const pt = c.point ||
            (c.anchor?.boundingRect
              ? {
                  x: c.anchor.boundingRect.x,
                  y: c.anchor.boundingRect.y,
                }
              : null);
          if (!pt) return null;
          return (
            <button
              key={c.id}
              type="button"
              className={`csc-rr-comment-pin ${activeCommentId === c.id ? "is-active" : ""}`}
              style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
              onClick={() => onSelectComment?.(c.id)}
              title={`Comment #${idx + 1}`}
            >
              {idx + 1}
            </button>
          );
        })}

        {xrayMode &&
          (xrayLines || []).map((line, idx) => (
            <div
              key={`xray-${pageNumber}-${idx}`}
              className={`csc-rr-xray-box ${line.hasColumnGap ? "is-column-gap" : ""}`}
              style={{
                left: `${(line.rect?.x ?? 0) * 100}%`,
                top: `${(line.rect?.y ?? 0) * 100}%`,
                width: `${(line.rect?.w ?? 0) * 100}%`,
                height: `${(line.rect?.h ?? 0) * 100}%`,
              }}
            >
              <span className="csc-rr-xray-order">{idx + 1}</span>
            </div>
          ))}
      </div>
    </div>
  );
});

export default function PdfCanvasViewer({
  pdfBytes,
  zoomMode,
  tool,
  color,
  strokeWidth,
  canEdit,
  canSelectText,
  comments,
  strokes,
  xrayMode,
  xrayPages,
  activeCommentId,
  onSelectComment,
  onTextSelected,
  onCommitStroke,
  onDeleteStroke,
  onEffectiveScaleChange,
  onPageItemsExtracted,
  children,
}) {
  const stageRef = useRef(null);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [numPages, setNumPages] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [stageSize, setStageSize] = useState({ width: 760, height: 720 });
  const [baseSize, setBaseSize] = useState({ width: 612, height: 792 });

  useEffect(() => {
    if (!pdfBytes) return undefined;
    let cancelled = false;
    let docTask = null;
    let loadedDoc = null;

    setLoadError("");
    setPdfDoc(null);

    loadPdfJs()
      .then((pdfjs) => {
        if (cancelled) return null;
        docTask = pdfjs.getDocument({
          data: new Uint8Array(pdfBytes),
          isEvalSupported: false,
        });
        return docTask.promise;
      })
      .then((doc) => {
        if (cancelled || !doc) return;
        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err?.message || "Could not render this PDF.");
        }
      });

    return () => {
      cancelled = true;
      docTask?.destroy?.();
      loadedDoc?.destroy?.();
    };
  }, [pdfBytes]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    let timer = null;
    let hasMeasured = false;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextWidth = entry.contentRect.width;
        const nextHeight = entry.contentRect.height;
        if (nextWidth <= 0) continue;
        if (!hasMeasured) {
          hasMeasured = true;
          setStageSize({ width: nextWidth, height: nextHeight || 720 });
          continue;
        }
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          setStageSize({ width: nextWidth, height: nextHeight || 720 });
        }, 100);
      }
    });
    observer.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  const effectiveScale = useMemo(() => {
    const availW = Math.max(320, stageSize.width - 48);
    const availH = Math.max(320, stageSize.height - 48);
    if (zoomMode === "fit-page") {
      const scaleW = availW / (baseSize.width || 612);
      const scaleH = availH / (baseSize.height || 792);
      return Math.max(0.5, Math.min(2, Math.min(scaleW, scaleH)));
    }
    if (zoomMode === "fit" || zoomMode === "fit-width") {
      return Math.max(0.5, Math.min(2, availW / (baseSize.width || 612)));
    }
    const parsed = Number(zoomMode);
    return Number.isFinite(parsed) ? Math.max(0.5, Math.min(2, parsed)) : 1;
  }, [zoomMode, stageSize, baseSize]);

  useEffect(() => {
    onEffectiveScaleChange?.(effectiveScale);
  }, [effectiveScale, onEffectiveScaleChange]);

  const handlePageMeasured = React.useCallback((pageNumber, size) => {
    if (pageNumber === 1 && size?.width) {
      setBaseSize({
        width: size.width,
        height: size.height || 792,
      });
    }
  }, []);

  return (
    <div ref={stageRef} className="csc-rr-stage">
      {loadError ? (
        <div className="csc-rr-empty" role="alert">
          {loadError}
        </div>
      ) : !pdfDoc ? (
        <div className="csc-rr-empty" role="status">
          Rendering PDF…
        </div>
      ) : (
        Array.from({ length: numPages }, (_, i) => i + 1).map((pageNumber) => (
          <PdfPage
            key={pageNumber}
            pdfDoc={pdfDoc}
            pageNumber={pageNumber}
            scale={effectiveScale}
            tool={tool}
            color={color}
            strokeWidth={strokeWidth}
            canEdit={canEdit}
            canSelectText={canSelectText}
            comments={comments}
            strokes={strokes}
            xrayMode={xrayMode}
            xrayLines={xrayPages?.[pageNumber]?.lines || []}
            activeCommentId={activeCommentId}
            onSelectComment={onSelectComment}
            onTextSelected={onTextSelected}
            onCommitStroke={onCommitStroke}
            onDeleteStroke={onDeleteStroke}
            onPageMeasured={handlePageMeasured}
            onPageItemsExtracted={onPageItemsExtracted}
          />
        ))
      )}
      {children}
    </div>
  );
}
