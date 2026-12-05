import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "gatsby";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faFilePdf } from "@fortawesome/free-regular-svg-icons";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import MemberLink from "./MemberLink";
import MemberAvatar from "./MemberAvatar";
import ResumeReviewModal from "../resume-review/ResumeReviewModal";
import "../../styles/directory.scss";

const normalize = (value) => value.trim().replace(/\s+/g, " ");

export default function MemberDirectory({ identity, resumeMode = false }) {
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [companyInput, setCompanyInput] = useState("");
  const [company, setCompany] = useState("");
  const [alumniInput, setAlumniInput] = useState(false);
  const [alumni, setAlumni] = useState(false);
  const [hasResumeInput, setHasResumeInput] = useState(resumeMode);
  const [hasResume, setHasResume] = useState(resumeMode);
  const [reviewTarget, setReviewTarget] = useState(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef(null);
  const filterButtonRef = useRef(null);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const activeFilterCount =
    Number(Boolean(company)) + Number(alumni) + Number(!resumeMode && hasResume);

  useEffect(() => {
    const refresh = () => setRetry((value) => value + 1);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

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
    const params = new URLSearchParams({ page: String(page) });
    if (query) params.set("q", query);
    if (company) params.set("company", company);
    if (alumni) params.set("alumni", "1");
    if (hasResume) params.set("hasResume", "1");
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
  }, [identity.id, request, query, company, alumni, hasResume, page, retry]);

  useEffect(() => {
    const next = normalize(input);
    if (next === query) return undefined;
    const timer = setTimeout(() => {
      setQuery(next);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [input, query]);

  function search(event) {
    event.preventDefault();
    setPage(1);
    setQuery(normalize(input));
    setCompany(normalize(companyInput));
    setAlumni(alumniInput);
    setHasResume(hasResumeInput);
    setFiltersOpen(false);
  }

  function clearFilters() {
    setCompanyInput("");
    setCompany("");
    setAlumniInput(false);
    setAlumni(false);
    setHasResumeInput(resumeMode);
    setHasResume(resumeMode);
    setPage(1);
    setFiltersOpen(false);
  }

  return (
    <section className="csc-member-directory">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1>{resumeMode ? "Resume Reviews" : "Members"}</h1>
          <p>
            {resumeMode
              ? "Browse members who shared a resume and leave highlights, comments, or rewrite suggestions."
              : "Find CSC members by name, current company, or alumni status."}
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
              Upload / share resume
            </Link>
          </div>
        )}
      </div>
      <form role="search" onSubmit={search} className="csc-directory-search">
        <div className="csc-directory-search-row">
          <div className="csc-directory-name-field">
            <label htmlFor="member-search">Name</label>
            <input id="member-search" type="search" value={input} maxLength={100} onChange={(event) => setInput(event.target.value)} />
          </div>
          <div className="csc-directory-filter-menu" ref={filtersRef}>
            <button
              ref={filterButtonRef}
              type="button"
              className="csc-directory-filter-toggle"
              aria-expanded={filtersOpen}
              aria-controls={filtersOpen ? "csc-directory-filter-panel" : undefined}
              onClick={() => setFiltersOpen((open) => !open)}
            >
              Filters
              {activeFilterCount > 0 && (
                <span className="csc-directory-filter-count">{activeFilterCount}</span>
              )}
              <span className="csc-directory-filter-chevron" aria-hidden="true" />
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
                    checked={alumniInput}
                    onChange={(event) => setAlumniInput(event.target.checked)}
                  />
                  <span className="csc-directory-checkbox" aria-hidden="true" />
                  Alumni only
                </label>
                {!resumeMode && (
                  <label className="csc-directory-alumni-filter">
                    <input
                      type="checkbox"
                      checked={hasResumeInput}
                      onChange={(event) => setHasResumeInput(event.target.checked)}
                    />
                    <span className="csc-directory-checkbox" aria-hidden="true" />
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
                  <button type="button" className="csc-directory-filter-clear" onClick={clearFilters}>
                    Clear filters
                  </button>
                  <button type="submit" className="csc-directory-filter-apply">
                    Apply
                  </button>
                </div>
              </div>
            )}
          </div>
          <button type="submit" className="csc-directory-search-submit">Search</button>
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
                    query ? ` matching “${query}”` : ""
                  }`}
            </p>
            {result.members.length === 0 ? (
              <p>
                {resumeMode
                  ? "No shared resumes found yet. Members can upload a resume and enable profile sharing in My Account."
                  : "No members found."}
              </p>
            ) : (
              <ul className="csc-directory-list" aria-busy={loading}>
                {result.members.map((member) => (
                  <li key={member.id} className={resumeMode ? "csc-directory-resume-row" : undefined}>
                    <MemberLink id={member.id} className="csc-directory-member">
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
                          <small>{[member.jobTitle, member.currentCompany].filter(Boolean).join(" · ")}</small>
                        )}
                        {(member.isAlumni || (!resumeMode && member.hasResume)) && (
                          <small className="flex flex-wrap gap-1.5">
                            {member.isAlumni && (
                              <span className="csc-directory-badge">Alumni</span>
                            )}
                            {!resumeMode && member.hasResume && (
                              <span className="csc-directory-badge">Resume</span>
                            )}
                          </small>
                        )}
                      </span>
                    </MemberLink>
                    {resumeMode && member.hasResume && (
                      <button
                        type="button"
                        className="csc-profile-edit"
                        onClick={() =>
                          setReviewTarget({ id: member.id, name: member.name })
                        }
                      >
                        <FontAwesomeIcon icon={faFilePdf} />
                        Review Resume
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {result.total > result.pageSize && (
              <nav className="csc-directory-pages" aria-label="Member pages">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </button>
                <span>
                  Page {page} of {Math.ceil(result.total / result.pageSize)}
                </span>
                <button
                  type="button"
                  disabled={page * result.pageSize >= result.total}
                  onClick={() => setPage(page + 1)}
                >
                  Next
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
        />
      )}
    </section>
  );
}
