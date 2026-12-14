import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, navigate } from "gatsby";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faComment, faFilePdf } from "@fortawesome/free-regular-svg-icons";
import {
  faArrowUpFromBracket,
  faChevronLeft,
  faChevronRight,
  faShareNodes,
} from "@fortawesome/free-solid-svg-icons";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import MemberLink from "./MemberLink";
import MemberAvatar from "./MemberAvatar";
import ResumeReviewModal from "../resume-review/ResumeReviewModal";
import {
  appliedFilterCount,
  directoryQuery,
  filtersFromSearch,
  normalizeDirectoryText,
} from "../../lib/member/directory-search.mjs";
import "../../styles/directory.scss";

const normalize = normalizeDirectoryText;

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
  resumeMode = false,
  location,
}) {
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );
  const applied = filtersFromSearch(resumeMode ? "" : location?.search || "");
  const [input, setInput] = useState(applied.name);
  const [companyInput, setCompanyInput] = useState(applied.company);
  const [alumniInput, setAlumniInput] = useState(applied.alumni);
  const [studentInput, setStudentInput] = useState(applied.student);
  const [hasResumeInput, setHasResumeInput] = useState(
    resumeMode || applied.hasResume,
  );
  const [sortClassInput, setSortClassInput] = useState(applied.sortClass);
  const [reviewTarget, setReviewTarget] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef(null);
  const filterButtonRef = useRef(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const visibleFilters = filtersOpen
    ? {
        company: companyInput,
        alumni: alumniInput,
        student: studentInput,
        hasResume: hasResumeInput,
        sortClass: sortClassInput,
      }
    : applied;
  const activeFilterCount = appliedFilterCount(visibleFilters, { resumeMode });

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
    const params = directoryQuery({
      ...applied,
      hasResume: resumeMode || applied.hasResume,
    });
    request(`/members?${params}`, {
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
  }, [
    identity.id,
    request,
    applied.name,
    applied.company,
    applied.alumni,
    applied.student,
    applied.hasResume,
    applied.sortClass,
    applied.page,
    resumeMode,
    retry,
  ]);

  useEffect(() => {
    if (filtersOpen) return;
    setInput(applied.name);
    setCompanyInput(applied.company);
    setAlumniInput(applied.alumni);
    setStudentInput(applied.student);
    setHasResumeInput(resumeMode || applied.hasResume);
    setSortClassInput(applied.sortClass);
  }, [
    applied.name,
    applied.company,
    applied.alumni,
    applied.student,
    applied.hasResume,
    applied.sortClass,
    resumeMode,
    filtersOpen,
  ]);

  useEffect(() => {
    const next = normalize(input);
    if (resumeMode || next === applied.name) return undefined;
    const timer = setTimeout(() => {
      showMembers({ ...applied, name: next, page: 1 });
    }, 300);
    return () => clearTimeout(timer);
  }, [input, applied.name, resumeMode]);

  function showMembers(filters) {
    if (resumeMode) return;
    const search = directoryQuery(filters).toString();
    navigate(`/dashboard/members${search ? `?${search}` : ""}`, {
      replace: true,
    });
  }

  function search(event) {
    event.preventDefault();
    const next = {
      name: normalize(input),
      company: normalize(companyInput),
      alumni: alumniInput && !studentInput,
      student: studentInput && !alumniInput,
      hasResume: hasResumeInput,
      sortClass: sortClassInput,
      page: 1,
    };
    setFiltersOpen(false);
    showMembers(next);
  }

  function clearFilters() {
    setCompanyInput("");
    setAlumniInput(false);
    setStudentInput(false);
    setHasResumeInput(resumeMode);
    setSortClassInput(false);
    setFiltersOpen(false);
    showMembers({
      name: normalize(input),
      company: "",
      alumni: false,
      student: false,
      hasResume: resumeMode,
      sortClass: false,
      page: 1,
    });
  }

  function toggleFilters() {
    if (!filtersOpen) {
      setCompanyInput(applied.company);
      setAlumniInput(applied.alumni);
      setStudentInput(applied.student);
      setHasResumeInput(resumeMode || applied.hasResume);
      setSortClassInput(applied.sortClass);
    }
    setFiltersOpen((open) => !open);
  }

  return (
    <section className="csc-member-directory">
      <div className="flex flex-wrap items-start justify-between gap-3">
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
              "Find CSC members by name, class, company, or alumni status."
            )}
          </p>
        </div>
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
              onClick={toggleFilters}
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
                    checked={sortClassInput}
                    onChange={(event) =>
                      setSortClassInput(event.target.checked)
                    }
                  />
                  <span className="csc-directory-checkbox" aria-hidden="true" />
                  Sort by class
                </label>
                <label className="csc-directory-alumni-filter">
                  <input
                    type="checkbox"
                    checked={studentInput}
                    onChange={(event) => {
                      setStudentInput(event.target.checked);
                      if (event.target.checked) setAlumniInput(false);
                    }}
                  />
                  <span className="csc-directory-checkbox" aria-hidden="true" />
                  Student only
                </label>
                <label className="csc-directory-alumni-filter">
                  <input
                    type="checkbox"
                    checked={alumniInput}
                    onChange={(event) => {
                      setAlumniInput(event.target.checked);
                      if (event.target.checked) setStudentInput(false);
                    }}
                  />
                  <span className="csc-directory-checkbox" aria-hidden="true" />
                  Alumni only
                </label>
                {!resumeMode && (
                  <label className="csc-directory-alumni-filter">
                    <input
                      type="checkbox"
                      checked={hasResumeInput}
                      onChange={(event) =>
                        setHasResumeInput(event.target.checked)
                      }
                    />
                    <span
                      className="csc-directory-checkbox"
                      aria-hidden="true"
                    />
                    Has resume
                  </label>
                )}
                <label htmlFor="company-search">Current company</label>
                <input
                  id="company-search"
                  type="search"
                  value={companyInput}
                  maxLength={160}
                  placeholder="e.g. Google"
                  onChange={(event) => setCompanyInput(event.target.value)}
                />
                <div className="csc-directory-filter-actions">
                  <button
                    type="button"
                    className="csc-directory-filter-clear"
                    onClick={clearFilters}
                  >
                    Clear filters
                  </button>
                  <button type="submit" className="csc-directory-filter-apply">
                    Apply
                  </button>
                </div>
              </div>
            )}
          </div>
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
                    applied.name ? ` matching “${applied.name}”` : ""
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
                            state={{ membersSearch: location?.search || "" }}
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
                        className="csc-directory-member"
                        state={{ membersSearch: location?.search || "" }}
                      >
                        <MemberAvatar
                          member={member}
                          request={request}
                          userID={identity.id}
                        />
                        <span>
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
                      </MemberLink>
                    </li>
                  );
                })}
              </ul>
            )}
            {result.total > result.pageSize && (
              <nav className="csc-directory-pages" aria-label="Member pages">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={applied.page <= 1}
                  onClick={() =>
                    showMembers({ ...applied, page: applied.page - 1 })
                  }
                >
                  <FontAwesomeIcon icon={faChevronLeft} aria-hidden="true" />
                </button>
                <span aria-live="polite">
                  Page {applied.page} of{" "}
                  {Math.ceil(result.total / result.pageSize)}
                </span>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={applied.page * result.pageSize >= result.total}
                  onClick={() =>
                    showMembers({ ...applied, page: applied.page + 1 })
                  }
                >
                  <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" />
                </button>
              </nav>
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
