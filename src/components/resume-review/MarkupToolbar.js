import React from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowPointer,
  faArrowRight,
  faHighlighter,
  faPen,
  faRotateLeft,
  faRotateRight,
  faSlash,
  faTrashCan,
} from "@fortawesome/free-solid-svg-icons";
import { faCircle, faSquare } from "@fortawesome/free-regular-svg-icons";

export const MARKUP_TOOLS = [
  { id: "select", label: "Select text", shortcut: "V", icon: faArrowPointer },
  { id: "pen", label: "Pen", shortcut: "P", icon: faPen },
  {
    id: "highlighter",
    label: "Highlighter",
    shortcut: "H",
    icon: faHighlighter,
  },
  { id: "arrow", label: "Arrow", shortcut: "A", icon: faArrowRight },
  { id: "rect", label: "Rectangle", shortcut: "R", icon: faSquare },
  { id: "ellipse", label: "Ellipse", shortcut: "O", icon: faCircle },
  { id: "crossout", label: "Cross-out", shortcut: "X", icon: faSlash },
];

export const MARKUP_COLORS = [
  { value: "#ef4444", label: "Red" },
  { value: "#f59e0b", label: "Amber" },
  { value: "#22c55e", label: "Green" },
  { value: "#3b82f6", label: "Blue" },
  { value: "#a855f7", label: "Purple" },
  { value: "#171717", label: "Ink" },
];

export default function MarkupToolbar({
  tool,
  onToolChange,
  color,
  onColorChange,
  strokeWidth,
  onStrokeWidthChange,
  canEdit,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClearStrokes,
  hasStrokes,
}) {
  return (
    <div className="csc-rr-toolbar" role="toolbar" aria-label="Markup controls">
      <div className="csc-rr-toolgroup">
        {canEdit ? (
          <>
            <div
              className="csc-rr-segmented"
              role="group"
              aria-label="Annotation tools"
            >
              {MARKUP_TOOLS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`csc-rr-seg-btn ${tool === item.id ? "is-active" : ""}`}
                  onClick={() => onToolChange(item.id)}
                  title={`${item.label} (${item.shortcut})`}
                  aria-label={`${item.label} (${item.shortcut})`}
                  aria-pressed={tool === item.id}
                >
                  <FontAwesomeIcon icon={item.icon} />
                </button>
              ))}
            </div>

            <span className="csc-rr-divider" aria-hidden="true" />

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
          </>
        ) : null}
      </div>
    </div>
  );
}
