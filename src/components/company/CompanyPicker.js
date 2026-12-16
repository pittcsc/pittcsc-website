import React, { useEffect, useId, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faAmazon,
  faApple,
  faMeta,
  faMicrosoft,
} from "@fortawesome/free-brands-svg-icons";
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

export function SelectedCompany({ company, onClear }) {
  return (
    <div className="csc-company-selected">
      <CompanyName company={company} />
      <button
        type="button"
        aria-label={`Clear ${company.name}`}
        onClick={onClear}
      >
        ×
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
  multiple = false,
  disabled = false,
  optionsDisabled = false,
  suggestedName = "",
}) {
  const id = useId();
  const input = useRef(null);
  const panel = useRef(null);
  const [value, setValue] = useState(suggestedName);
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

  async function choose(action, close = !multiple) {
    const saved = await action();
    if (saved === false || !close || !input.current) return;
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
      ["ArrowDown", "Enter"].includes(event.key) &&
      query
    ) {
      event.preventDefault();
      setOpen(true);
      panel.current?.querySelector("input, button")?.focus();
    }
  }

  return (
    <div
      className="csc-company-picker"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={keyDown}
    >
      <label htmlFor={id}>{label}</label>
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
          {result?.companies?.map((company) => (
            <label key={company.id} className="csc-company-option">
              <input
                type="checkbox"
                checked={selectedIDs.includes(company.id)}
                disabled={optionsDisabled}
                onChange={(event) =>
                  choose(() => onSelect(company, event.target.checked))
                }
              />
              <CompanyName company={company} />
            </label>
          ))}
          {result?.companies?.length === 0 && (
            <p role="status">No matching companies</p>
          )}
          {result?.companies && !result.exactMatch && onCreate && (
            <button
              type="button"
              disabled={optionsDisabled}
              onClick={() => choose(() => onCreate(query), true)}
            >
              Add “{query}”
            </button>
          )}
        </div>
      )}
    </div>
  );
}
