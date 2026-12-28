import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "gatsby";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faComment, faFilePdf } from "@fortawesome/free-regular-svg-icons";
import {
  faArrowUpFromBracket,
  faShareNodes,
} from "@fortawesome/free-solid-svg-icons";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import {
  classYearOptions,
  changeDirectory,
  clearDirectoryFilters,
  countDirectoryFilters,
  DIRECTORY_STATE_KEY,
  directoryPath,
  directorySorts,
  normalizeSearch,
  readDirectoryState,
} from "../../lib/member/directory.mjs";
import Pagination from "../auth/Pagination";
import CompanyPicker, { SelectedCompany } from "../company/CompanyPicker";
import MemberLink from "./MemberLink";
import MemberAvatar from "./MemberAvatar";
import ResumeReviewModal from "../resume-review/ResumeReviewModalLazy";
import "../../styles/directory.scss";

// Employer text typed without picking a catalog company.
const companyLabel = ({ company }) =>
  company && !company.id ? company.name : "";

function formatRelativeTime(iso) {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "";
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

export default function MemberDirectory({
  identity,
  location,
  resumeMode = false,
}) {
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );
  const [filters, setFilters] = useState(() =>
    readDirectoryState(location?.state),
  );
  const latest = useRef(filters);
  const [input, setInput] = useState(filters.name);
  const [companyText, setCompanyText] = useState(() => companyLabel(filters));
  const [reviewTarget, setReviewTarget] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef(null);
  const filterButtonRef = useRef(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const activeFilterCount = countDirectoryFilters(filters);
  const path = directoryPath(
    resumeMode ? { ...filters, hasResume: true, sort: "" } : filters,
  );

  const apply = useCallback((next) => {
    latest.current = next;
    setFilters(next);
    // Written directly because a router navigation would scroll to the top and
    // count a page view for every filter change.
    window.history.replaceState(
      { ...window.history.state, [DIRECTORY_STATE_KEY]: next },
      "",
    );
  }, []);
  const change = useCallback(
    (patch) => apply(changeDirectory(latest.current, patch)),
    [apply],
  );

  // The Members link in the header opens a new history entry without filters.
  const entry = location?.state?.key;
  const shownEntry = useRef(entry);
  useEffect(() => {
    if (shownEntry.current === entry) return;
    shownEntry.current = entry;
    const next = readDirectoryState(location?.state);
    latest.current = next;
    setFilters(next);
    setInput(next.name);
    setCompanyText(companyLabel(next));
    setFiltersOpen(false);
  }, [entry, location?.state]);

  useEffect(() => {
    if (reviewTarget) return undefined;
    const refresh = () => setRetry((value) => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [reviewTarget]);

  useEffect(() => {
    if (!filtersOpen) return undefined;

    function closeOnOutsideClick(event) {
      if (!filtersRef.current?.contains(event.target)) setFiltersOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key !== "Escape") return;
      setFiltersOpen(false);
      filterButtonRef.current?.focus();
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [filtersOpen]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    request(path, {
      userID: identity.id,
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setResult(value);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [identity.id, request, path, retry]);

  const applyText = useCallback(() => {
    const name = normalizeSearch(input);
    const company = normalizeSearch(companyText);
    const patch = {};
    if (name !== latest.current.name) patch.name = name;
    if (company !== companyLabel(latest.current)) {
      patch.company = company ? { name: company } : null;
    }
    if (Object.keys(patch).length) change(patch);
  }, [input, companyText, change]);

  useEffect(() => {
    const timer = setTimeout(applyText, 300);
    return () => clearTimeout(timer);
  }, [applyText]);

  function search(event) {
    event.preventDefault();
    applyText();
    setFiltersOpen(false);
  }

  function clearFilters() {
    setCompanyText("");
    apply(clearDirectoryFilters(latest.current));
  }

  return (
    <section className="csc-member-directory">
      <div className="csc-crm-heading flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1>{resumeMode ? "Resume Reviews" : "Members"}</h1>
          <p>
            {resumeMode ? (
              <>
                Browse members who shared a resume and leave highlights,
                comments, or rewrite suggestions. Please review the{" "}
                <a
                  href="https://pittcs.wiki/guides/zero-to-offer/resume"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  PittCSC Resume Guide
                </a>{" "}
                before submitting.
              </>
            ) : (
              "Find CSC members, including people who’ve interviewed at a company you’re interested in."
            )}
          </p>
        </div>
        {!resumeMode && (
          <Link
            className="csc-profile-edit"
            to="/dashboard/members/my-interviews"
          >
            My Interviews
          </Link>
        )}
        {resumeMode && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="csc-profile-edit"
              onClick={() =>
                setReviewTarget({
                  id: identity.id,
                  name: identity.name || "Your resume",
                })
              }
            >
              <FontAwesomeIcon icon={faFilePdf} />
              Your resume
            </button>
            <Link className="csc-profile-edit" to="/dashboard/account">
              <FontAwesomeIcon icon={faArrowUpFromBracket} />
              Upload resume
            </Link>
            <button
              type="button"
              className="csc-profile-edit"
              onClick={() =>
                setReviewTarget({
                  id: identity.id,
                  name: identity.name || "Your resume",
                  initialOpenShare: true,
                })
              }
            >
              <FontAwesomeIcon icon={faShareNodes} />
              Share review
            </button>
          </div>
        )}
      </div>
      <form role="search" onSubmit={search} className="csc-directory-search">
        <div className="csc-directory-search-row">
          <div className="csc-directory-name-field">
            <label htmlFor="member-search">Name</label>
            <input
              id="member-search"
              type="search"
              value={input}
              maxLength={100}
              onChange={(event) => setInput(event.target.value)}
            />
          </div>
          <div className="csc-directory-filter-menu" ref={filtersRef}>
            <button
              ref={filterButtonRef}
              type="button"
              className="csc-directory-filter-toggle"
              aria-expanded={filtersOpen}
              aria-controls={
                filtersOpen ? "csc-directory-filter-panel" : undefined
              }
              onClick={() => setFiltersOpen((open) => !open)}
            >
              Filters
              {activeFilterCount > 0 && (
                <span className="csc-directory-filter-count">
                  {activeFilterCount}
                </span>
              )}
              <span
                className="csc-directory-filter-chevron"
                aria-hidden="true"
              />
            </button>
            {filtersOpen && (
              <div
                id="csc-directory-filter-panel"
                className="csc-directory-filter-panel"
                role="group"
                aria-label="Member filters"
              >
                <label className="csc-directory-alumni-filter">
                  <input
                    type="checkbox"
                    checked={filters.students}
                    onChange={(event) =>
                      change({ students: event.target.checked })
                    }
                  />
                  <span className="csc-directory-checkbox" aria-hidden="true" />
                  Students only
                </label>
                <label className="csc-directory-alumni-filter">
                  <input
                    type="checkbox"
                    checked={filters.alumni}
                    onChange={(event) =>
                      change({ alumni: event.target.checked })
                    }
                  />
                  <span className="csc-directory-checkbox" aria-hidden="true" />
                  Alumni only
                </label>
                {!resumeMode && (
                  <label className="csc-directory-alumni-filter">
                    <input
                      type="checkbox"
                      checked={filters.hasResume}
                      onChange={(event) =>
                        change({ hasResume: event.target.checked })
                      }
                    />
                    <span
                      className="csc-directory-checkbox"
                      aria-hidden="true"
                    />
                    Has resume
                  </label>
                )}
                <div className="csc-directory-select">
                  <label htmlFor="member-class-year">Class year</label>
                  <select
                    id="member-class-year"
                    value={filters.graduationYear}
                    onChange={(event) =>
                      change({ graduationYear: event.target.value })
                    }
                  >
                    <option value="">Any year</option>
                    {classYearOptions(
                      filters.graduationYear,
                      new Date().getFullYear(),
                    ).map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="csc-directory-company-filter">
                  <CompanyPicker
                    label="Current company"
                    request={request}
                    userID={identity.id}
                    selectedIDs={
                      filters.company?.id ? [filters.company.id] : []
                    }
                    searchText={companyText}
                    onSearchTextChange={setCompanyText}
                    onSelect={(value, checked) =>
                      change({ company: checked ? value : null })
                    }
                  />
                  <p>Pick a company or type any employer name.</p>
                  {filters.company?.id && (
                    <SelectedCompany
                      company={filters.company}
                      compactClear
                      onClear={() => change({ company: null })}
                    />
                  )}
                </div>
                {!resumeMode && (
                  <div className="csc-directory-company-filter">
                    <CompanyPicker
                      label="Interviewed at"
                      request={request}
                      userID={identity.id}
                      selectedIDs={
                        filters.interviewCompany
                          ? [filters.interviewCompany.id]
                          : []
                      }
                      onSelect={(value, checked) =>
                        change({ interviewCompany: checked ? value : null })
                      }
                    />
                    {filters.interviewCompany && (
                      <SelectedCompany
                        company={filters.interviewCompany}
                        compactClear
                        onClear={() => change({ interviewCompany: null })}
                      />
                    )}
                  </div>
                )}
                <div className="csc-directory-filter-actions">
                  <button
                    type="button"
                    className="csc-directory-filter-clear"
                    onClick={clearFilters}
                  >
                    Clear filters
                  </button>
                  <button type="submit" className="csc-directory-filter-apply">
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
          {!resumeMode && (
            <div className="csc-directory-select csc-directory-sort">
              <label htmlFor="member-sort">Sort by</label>
              <select
                id="member-sort"
                value={filters.sort}
                onChange={(event) => change({ sort: event.target.value })}
              >
                {directorySorts.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button type="submit" className="csc-directory-search-submit">
            Search
          </button>
        </div>
      </form>
      {error && (
        <div role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}
      {loading && !result ? (
        <p role="status">Loading members…</p>
      ) : (
        !error &&
        result && (
          <>
            <p role="status">
              {loading
                ? "Searching…"
                : `${result.total} ${result.total === 1 ? "member" : "members"}${
                    filters.name ? ` matching “${filters.name}”` : ""
                  }`}
            </p>
            {result.members.length === 0 ? (
              <p>
                {resumeMode
                  ? "No shared resumes found yet. Members can upload a resume and enable profile sharing in My Account."
                  : "No members found."}
              </p>
            ) : (
              <ul
                className={
                  resumeMode
                    ? "csc-directory-list csc-resume-threads"
                    : "csc-directory-list"
                }
                aria-busy={loading}
              >
                {result.members.map((member) => {
                  if (resumeMode) {
                    const reviewCount = member.reviewCount ?? 0;
                    const commentCount = member.commentCount ?? 0;
                    const relativeTime = formatRelativeTime(
                      member.lastActivityAt,
                    );
                    const contextParts = [
                      member.majors.join(", "),
                      member.graduationYear
                        ? `Class of ${member.graduationYear}`
                        : null,
                      member.jobTitle && member.currentCompany
                        ? `${member.jobTitle} @ ${member.currentCompany}`
                        : member.jobTitle || member.currentCompany,
                    ].filter(Boolean);
                    return (
                      <li key={member.id} className="csc-resume-thread">
                        <div className="csc-resume-thread-head">
                          <div className="csc-resume-thread-title-group">
                            <MemberAvatar
                              member={member}
                              request={request}
                              userID={identity.id}
                            />
                            <div className="csc-resume-thread-heading">
                              <div className="csc-resume-thread-title-row">
                                <button
                                  type="button"
                                  className="csc-resume-thread-title"
                                  onClick={() =>
                                    setReviewTarget({
                                      id: member.id,
                                      name: member.name,
                                    })
                                  }
                                >
                                  {member.name} — Resume Review
                                </button>
                                {member.isAlumni && (
                                  <span className="csc-directory-badge">
                                    Alumni
                                  </span>
                                )}
                              </div>
                              {contextParts.length > 0 && (
                                <p className="csc-resume-thread-subtitle">
                                  {contextParts.join(" · ")}
                                </p>
                              )}
                            </div>
                          </div>
                          <MemberLink
                            id={member.id}
                            className="csc-resume-thread-profile"
                          >
                            Profile
                          </MemberLink>
                        </div>
                        {member.bio && (
                          <p className="csc-resume-thread-preview">
                            <span className="csc-resume-thread-author">
                              {member.name}:
                            </span>{" "}
                            {member.bio}
                          </p>
                        )}
                        <div className="csc-resume-thread-meta">
                          <div className="csc-resume-thread-stats">
                            <span
                              className={
                                reviewCount === 0
                                  ? "csc-resume-thread-pill is-unreviewed"
                                  : "csc-resume-thread-pill"
                              }
                            >
                              {reviewCount === 0
                                ? "Needs first review"
                                : `${reviewCount} ${reviewCount === 1 ? "review" : "reviews"}`}
                            </span>
                            <span className="csc-resume-thread-stat">
                              <FontAwesomeIcon icon={faComment} />
                              {commentCount}
                            </span>
                            {relativeTime && (
                              <span className="csc-resume-thread-stat">
                                · {relativeTime}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="csc-resume-thread-action"
                            onClick={() =>
                              setReviewTarget({
                                id: member.id,
                                name: member.name,
                              })
                            }
                          >
                            <FontAwesomeIcon icon={faFilePdf} />
                            Review Resume
                          </button>
                        </div>
                      </li>
                    );
                  }
                  return (
                    <li key={member.id}>
                      <MemberLink
                        id={member.id}
                        state={{ [DIRECTORY_STATE_KEY]: filters }}
                        className="csc-directory-member"
                      >
                        <MemberAvatar
                          member={member}
                          request={request}
                          userID={identity.id}
                        />
                        <span className="csc-directory-member-details">
                          <strong>{member.name}</strong>
                          <small>
                            {member.majors.join(", ")}
                            {member.graduationYear
                              ? ` · Class of ${member.graduationYear}`
                              : ""}
                          </small>
                          {(member.jobTitle || member.currentCompany) && (
                            <small>
                              {[member.jobTitle, member.currentCompany]
                                .filter(Boolean)
                                .join(" · ")}
                            </small>
                          )}
                          {member.interviewedAt && <small>View profile</small>}
                          {(member.isAlumni || member.hasResume) && (
                            <small className="flex flex-wrap gap-1.5">
                              {member.isAlumni && (
                                <span className="csc-directory-badge">
                                  Alumni
                                </span>
                              )}
                              {member.hasResume && (
                                <span className="csc-directory-badge">
                                  Resume
                                </span>
                              )}
                            </small>
                          )}
                        </span>
                        {member.interviewedAt && (
                          <span className="csc-directory-badge csc-directory-interview-match">
                            Interviewed at {member.interviewedAt}
                          </span>
                        )}
                      </MemberLink>
                    </li>
                  );
                })}
              </ul>
            )}
            {result.total > result.pageSize && (
              <Pagination
                label="Member pages"
                page={filters.page}
                pageCount={Math.ceil(result.total / result.pageSize)}
                onPageChange={(page) => change({ page })}
              />
            )}
          </>
        )
      )}
      {reviewTarget && (
        <ResumeReviewModal
          open
          onClose={() => setReviewTarget(null)}
          memberId={reviewTarget.id}
          memberName={reviewTarget.name}
          identity={identity}
          defaultTheme="light"
          initialOpenShare={Boolean(reviewTarget.initialOpenShare)}
        />
      )}
    </section>
  );
}
