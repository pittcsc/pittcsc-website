import React, { useEffect, useId, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faAmazon,
  faApple,
  faMeta,
  faMicrosoft,
} from "@fortawesome/free-brands-svg-icons";
import { faCheck, faXmark } from "@fortawesome/free-solid-svg-icons";
import google from "../../images/sponsors/google.png";
import pnc from "../../images/sponsors/PNC_logo.png";
import bny from "../../images/sponsors/BNY_logo_2024.svg";
import roblox from "../../images/sponsors/roblox_logo.png";
import sap from "../../images/sponsors/SAP-Logo.svg";
import cgi from "../../images/sponsors/CGI_logo.svg";
import susquehanna from "../../images/companies/susquehanna.png";
import "../../styles/company-picker.scss";

const logos = new Map(
  Object.entries({ google, pnc, bny, roblox, sap, cgi, susquehanna }),
);
const icons = new Map(
  Object.entries({
    amazon: faAmazon,
    apple: faApple,
    meta: faMeta,
    microsoft: faMicrosoft,
  }),
);

export function CompanyName({ company }) {
  const [brokenLogo, setBrokenLogo] = useState(null);
  const file = /^catalog\/([a-z0-9-]+\.(?:svg|png|webp|jpg|ico))$/.exec(
    company.logo || "",
  )?.[1];
  const logo = file ? `/company-logos/${file}` : logos.get(company.logo);
  const icon = icons.get(company.logo);
  const initials = company.name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0])
    .join("")
    .toUpperCase();
  return (
    <span className="csc-company-name">
      <span className="csc-company-logo" aria-hidden="true">
        {logo && logo !== brokenLogo ? (
          <img src={logo} alt="" onError={() => setBrokenLogo(logo)} />
        ) : icon ? (
          <FontAwesomeIcon icon={icon} />
        ) : (
          initials
        )}
      </span>
      <span>{company.name}</span>
    </span>
  );
}

export function SelectedCompany({ company, onClear, compactClear = false }) {
  return (
    <div className="csc-company-selected">
      <CompanyName company={company} />
      <button
        type="button"
        aria-label={`Clear ${company.name}`}
        className={compactClear ? "csc-company-clear-compact" : undefined}
        onClick={onClear}
      >
        {compactClear ? (
          <span aria-hidden="true">×</span>
        ) : (
          <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

export default function CompanyPicker({
  label,
  request,
  userID,
  selectedIDs = [],
  onSelect,
  onCreate,
  createDescription,
  successMessage,
  disabled = false,
  optionsDisabled = false,
  suggestedName = "",
  searchText,
  onSearchTextChange,
}) {
  const id = useId();
  const picker = useRef(null);
  const input = useRef(null);
  const panel = useRef(null);
  const [internalValue, setInternalValue] = useState(suggestedName);
  const value = searchText ?? internalValue;
  const setValue = onSearchTextChange ?? setInternalValue;
  const [open, setOpen] = useState(false);
  const [response, setResponse] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const query = value.trim().replace(/\s+/g, " ");
  const result = response?.query === query ? response : null;

  useEffect(() => {
    if (!open || !query || disabled) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      request(`/companies?${new URLSearchParams({ q: query })}`, {
        userID,
        signal: controller.signal,
      })
        .then((data) => {
          if (!controller.signal.aborted) setResponse({ query, ...data });
        })
        .catch((error) => {
          if (!controller.signal.aborted)
            setResponse({ query, error: error.message });
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, disabled, open, query, request, userID]);

  useEffect(() => {
    if (!open) return undefined;
    function closeOutside(event) {
      if (!picker.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  async function choose(action) {
    const saved = await action();
    if (saved === false || input.current?.value !== value) return;
    input.current.focus();
    setValue("");
    setOpen(false);
  }

  function keyDown(event) {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      input.current.focus();
      setOpen(false);
    }
    if (
      event.target === input.current &&
      (event.key === "ArrowDown" ||
        (event.key === "Enter" && !onSearchTextChange)) &&
      query
    ) {
      event.preventDefault();
      setOpen(true);
      panel.current?.querySelector("button:not(:disabled)")?.focus();
    }
  }

  return (
    <div
      ref={picker}
      className="csc-company-picker"
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setOpen(false);
        }
      }}
      onKeyDown={keyDown}
    >
      <label htmlFor={id}>{label}</label>
      <div className="csc-company-search-row">
        <input
          ref={input}
          id={id}
          type="search"
          autoComplete="off"
          maxLength={160}
          placeholder="Start typing a company"
          aria-controls={open && query ? `${id}-results` : undefined}
          value={value}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setValue(event.target.value);
            setResponse(null);
            setOpen(true);
          }}
        />
        {successMessage !== undefined && (
          <span className="csc-company-search-success" role="status">
            {successMessage}
          </span>
        )}
      </div>
      {open && query && (
        <div
          ref={panel}
          id={`${id}-results`}
          className="csc-company-options"
          role="group"
          aria-label={`${label} suggestions`}
        >
          {!result && <p role="status">Searching companies…</p>}
          {result?.error && (
            <>
              <p role="alert">{result.error}</p>
              <button
                type="button"
                onClick={() => {
                  input.current.focus();
                  setResponse(null);
                  setAttempt((count) => count + 1);
                }}
              >
                Retry search
              </button>
            </>
          )}
          {result?.companies?.map((company) => {
            const checked = selectedIDs.includes(company.id);
            return (
              <button
                key={company.id}
                className="csc-company-option"
                type="button"
                role="checkbox"
                aria-checked={checked}
                disabled={optionsDisabled}
                onClick={() => choose(() => onSelect(company, !checked))}
              >
                <span className="csc-company-option-check" aria-hidden="true">
                  {checked && <FontAwesomeIcon icon={faCheck} />}
                </span>
                <CompanyName company={company} />
              </button>
            );
          })}
          {result?.companies?.length === 0 && (
            <p role="status">No matching companies</p>
          )}
          {result?.companies && !result.exactMatch && onCreate && (
            <div className="csc-company-create">
              <button
                type="button"
                aria-describedby={
                  createDescription ? `${id}-create-description` : undefined
                }
                disabled={optionsDisabled}
                onClick={() => choose(() => onCreate(query))}
              >
                Add “{query}”
              </button>
              {createDescription && (
                <p id={`${id}-create-description`}>{createDescription}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
