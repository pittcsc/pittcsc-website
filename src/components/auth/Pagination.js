import React from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faChevronLeft,
  faChevronRight,
} from "@fortawesome/free-solid-svg-icons";

export default function Pagination({
  label,
  page,
  pageCount,
  hasMore = page < pageCount,
  disabled = false,
  onPageChange,
}) {
  return (
    <nav className="csc-pagination" aria-label={label}>
      <button
        type="button"
        className="csc-pagination-arrow"
        aria-label="Previous page"
        disabled={disabled || page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        <FontAwesomeIcon icon={faChevronLeft} aria-hidden="true" />
      </button>
      <span aria-live="polite">
        Page {page}
        {pageCount !== undefined && ` of ${pageCount}`}
      </span>
      <button
        type="button"
        className="csc-pagination-arrow"
        aria-label="Next page"
        disabled={disabled || !hasMore}
        onClick={() => onPageChange(page + 1)}
      >
        <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" />
      </button>
    </nav>
  );
}
