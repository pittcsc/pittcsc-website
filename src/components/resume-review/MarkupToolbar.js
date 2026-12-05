import React from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowPointer,
  faArrowRight,
  faHighlighter,
  faMagnifyingGlassMinus,
  faMagnifyingGlassPlus,
  faPen,
  faRotateLeft,
  faRotateRight,
  faSlash,
  faTrashCan,
} from "@fortawesome/free-solid-svg-icons";
import { faCircle, faSquare } from "@fortawesome/free-regular-svg-icons";

export const MARKUP_TOOLS = [
  { id: "select", label: "Select text", icon: faArrowPointer },
  { id: "pen", label: "Pen", icon: faPen },
  { id: "highlighter", label: "Highlighter", icon: faHighlighter },
  { id: "arrow", label: "Arrow", icon: faArrowRight },
  { id: "rect", label: "Rectangle", icon: faSquare },
  { id: "ellipse", label: "Ellipse", icon: faCircle },
  { id: "crossout", label: "Cross-out", icon: faSlash },
];

export const MARKUP_COLORS = [
  { value: "#ef4444", label: "Red" },
  { value: "#f59e0b", label: "Amber" },
  { value: "#22c55e", label: "Green" },
  { value: "#3b82f6", label: "Blue" },
  { value: "#a855f7", label: "Purple" },
  { value: "#141e36", label: "Ink" },
];

export const ZOOM_OPTIONS = [
  { value: "fit", label: "Fit Width" },
  { value: "0.75", label: "75%" },
  { value: "1", label: "100%" },
  { value: "1.25", label: "125%" },
  { value: "1.5", label: "150%" },
  { value: "2", label: "200%" },
];

export default function MarkupToolbar({
  tool,
  onToolChange,
  color,
  onColorChange,
  strokeWidth,
  onStrokeWidthChange,
  zoomMode,
  onZoomModeChange,
  effectiveScale,
  canEdit,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClearStrokes,
  hasStrokes,
}) {
  const stepZoom = (delta) => {
    const base = Number.isFinite(effectiveScale) ? effectiveScale : 1;
    const next = Math.max(0.75, Math.min(2, Math.round((base + delta) * 4) / 4));
    onZoomModeChange(String(next));
  };

  return (
    <div className="csc-rr-toolbar" role="toolbar" aria-label="Markup and zoom controls">
      <div className="csc-rr-segmented" role="group" aria-label="Annotation tools">
        {MARKUP_TOOLS.map((item) => {
          const disabled = !canEdit && item.id !== "select";
          return (
            <button
              key={item.id}
              type="button"
              className={`csc-rr-seg-btn ${tool === item.id ? "is-active" : ""}`}
              onClick={() => onToolChange(item.id)}
              disabled={disabled}
              title={item.label}
              aria-pressed={tool === item.id}
            >
              <FontAwesomeIcon icon={item.icon} />
              <span className="hidden lg:inline">{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="csc-rr-toolgroup">
        {canEdit && (
          <>
            <div className="csc-rr-toolgroup" aria-label="Stroke color">
              {MARKUP_COLORS.map((swatch) => (
                <button
                  key={swatch.value}
                  type="button"
                  className={`csc-rr-swatch ${color === swatch.value ? "is-selected" : ""}`}
                  style={{ background: swatch.value }}
                  onClick={() => onColorChange(swatch.value)}
                  aria-label={`Color ${swatch.label}`}
                  title={swatch.label}
                />
              ))}
            </div>
            <label className="sr-only" htmlFor="csc-rr-stroke-width">
              Stroke width
            </label>
            <select
              id="csc-rr-stroke-width"
              className="csc-rr-select"
              value={String(strokeWidth)}
              onChange={(e) => onStrokeWidthChange(Number(e.target.value))}
              title="Stroke width"
            >
              <option value="2">Thin</option>
              <option value="3">Medium</option>
              <option value="5">Thick</option>
              <option value="8">Bold</option>
            </select>
            <span className="csc-rr-divider" aria-hidden="true" />
            <button
              type="button"
              className="csc-rr-btn is-icon"
              onClick={onUndo}
              disabled={!canUndo}
              title="Undo (Cmd/Ctrl+Z)"
              aria-label="Undo markup"
            >
              <FontAwesomeIcon icon={faRotateLeft} />
            </button>
            <button
              type="button"
              className="csc-rr-btn is-icon"
              onClick={onRedo}
              disabled={!canRedo}
              title="Redo (Cmd/Ctrl+Shift+Z)"
              aria-label="Redo markup"
            >
              <FontAwesomeIcon icon={faRotateRight} />
            </button>
            {hasStrokes && (
              <button
                type="button"
                className="csc-rr-btn is-icon is-danger"
                onClick={onClearStrokes}
                title="Clear all drawings"
                aria-label="Clear all drawings"
              >
                <FontAwesomeIcon icon={faTrashCan} />
              </button>
            )}
            <span className="csc-rr-divider" aria-hidden="true" />
          </>
        )}

        <button
          type="button"
          className="csc-rr-btn is-icon"
          onClick={() => stepZoom(-0.25)}
          title="Zoom out"
          aria-label="Zoom out"
        >
          <FontAwesomeIcon icon={faMagnifyingGlassMinus} />
        </button>
        <select
          className="csc-rr-select"
          aria-label="Zoom level"
          value={zoomMode}
          onChange={(e) => onZoomModeChange(e.target.value)}
        >
          {ZOOM_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.value === "fit" && Number.isFinite(effectiveScale)
                ? `Fit (${Math.round(effectiveScale * 100)}%)`
                : opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="csc-rr-btn is-icon"
          onClick={() => stepZoom(0.25)}
          title="Zoom in"
          aria-label="Zoom in"
        >
          <FontAwesomeIcon icon={faMagnifyingGlassPlus} />
        </button>
      </div>
    </div>
  );
}
