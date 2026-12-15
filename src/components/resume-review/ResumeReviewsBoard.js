import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "gatsby";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowUpRightFromSquare,
  faBookOpen,
  faChevronDown,
  faMagnifyingGlass,
  faPlus,
  faSliders,
} from "@fortawesome/free-solid-svg-icons";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import { resumeSharingState } from "../../lib/account/resume-sharing.mjs";
import ResumeSharingControl from "../account/ResumeSharingControl";
import { normalizeReviewState } from "../../lib/resume-review/review-state.mjs";
import {
  resumeReviewViewportMessage,
  useResumeReviewViewport,
} from "../../lib/resume-review/viewport.mjs";
import MemberLink from "../member/MemberLink";
import MemberAvatar from "../member/MemberAvatar";
import ResumeReviewModal from "./ResumeReviewModal";
import "../../styles/resume-reviews-board.scss";

const normalize = (value) => value.trim().replace(/\s+/g, " ");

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
  if (days === 1) return "yesterday";
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function getReviewStatus(member) {
  const reviews = member.reviewCount ?? 0;
  const comments = member.commentCount ?? 0;
  const resolved = member.resolvedCount ?? 0;
  const archives = member.archiveCount ?? 0;
  if (reviews === 0 && archives === 0) {
    return { key: "awaiting", label: "Awaiting review" };
  }
  if (reviews === 0 && archives > 0) {
    return { key: "new-revision", label: "New revision" };
  }
  if (comments > 0 && resolved >= comments) {
    return { key: "addressed", label: "Feedback addressed" };
  }
  return null;
}

function formatGradYear(year) {
  if (!year) return "";
  const s = String(year);
  return s.length === 4 ? `'${s.slice(2)}` : s;
}

export default function ResumeReviewsBoard({ identity }) {
  const { fits, hasFit } = useResumeReviewViewport();

  return (
    <>
      {fits === false && (
        <section className="csc-rrb csc-rrb-header-copy">
          <h1>Resume Reviews</h1>
          <p>{resumeReviewViewportMessage}</p>
        </section>
      )}
      {hasFit && (
        <div hidden={!fits}>
          <ResumeReviewsWorkspace identity={identity} />
        </div>
      )}
    </>
  );
}

function ResumeReviewsWorkspace({ identity }) {
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );

  const [tab, setTab] = useState("community");
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [companyInput, setCompanyInput] = useState("");
  const [company, setCompany] = useState("");
  const [alumniInput, setAlumniInput] = useState(false);
  const [alumni, setAlumni] = useState(false);
  const [sort, setSort] = useState("needs_feedback");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersRef = useRef(null);
  const filterButtonRef = useRef(null);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [reviewTarget, setReviewTarget] = useState(null);
  const [unavailable, setUnavailable] = useState([]);
  const [unavailableError, setUnavailableError] = useState("");
  const [removingReview, setRemovingReview] = useState("");

  const [myResumeMeta, setMyResumeMeta] = useState(null);
  const [myResumeLoading, setMyResumeLoading] = useState(false);
  const [myResumeError, setMyResumeError] = useState("");
  const [myProfile, setMyProfile] = useState(null);

  const activeFilterCount = Number(Boolean(company)) + Number(alumni);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = normalize(input);
      setQuery((prev) => {
        if (prev !== next) setPage(1);
        return next;
      });
    }, 220);
    return () => clearTimeout(timer);
  }, [input]);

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
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [filtersOpen]);

  useEffect(() => {
    if (tab === "my-resume") return undefined;
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams();
    params.set("hasResume", "1");
    params.set("sort", sort);
    if (tab === "my-reviews") params.set("reviewedByMe", "1");
    if (query) params.set("q", query);
    if (company) params.set("company", company);
    if (alumni) params.set("alumni", "1");
    if (page > 1) params.set("page", String(page));

    setLoading(true);
    setError("");
    request(`/members?${params}`, {
      userID: identity.id,
      signal: controller.signal,
    })
      .then((data) => {
        if (!active) return;
        setResult(data);
        setLoading(false);
      })
      .catch((err) => {
        if (!active || err.name === "AbortError") return;
        setError(err.message);
        setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [tab, query, company, alumni, sort, page, retry, request, identity.id]);

  useEffect(() => {
    if (tab !== "my-resume") return undefined;
    let active = true;
    const controller = new AbortController();
    setMyResumeLoading(true);
    setMyResumeError("");
    Promise.all([
      request(`/members/${identity.id}/resume-review`, {
        userID: identity.id,
        signal: controller.signal,
      }),
      request("/profile", { userID: identity.id, signal: controller.signal }),
    ])
      .then(([data, profile]) => {
        if (!active) return;
        setMyResumeMeta(data);
        setMyProfile(profile);
        setMyResumeLoading(false);
      })
      .catch((err) => {
        if (!active || err.name === "AbortError") return;
        setMyResumeError(err.message || "Could not load your resume status.");
        setMyResumeLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [tab, retry, request, identity.id]);

  useEffect(() => {
    if (tab !== "my-reviews") return undefined;
    const controller = new AbortController();
    setUnavailableError("");
    request("/resume-reviews/mine/unavailable", {
      userID: identity.id,
      signal: controller.signal,
    })
      .then((reviews) => {
        if (!controller.signal.aborted) setUnavailable(reviews);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setUnavailableError(err.message);
      });
    return () => controller.abort();
  }, [tab, retry, request, identity.id]);

  async function removeUnavailableReview(review) {
    if (
      removingReview ||
      !window.confirm("Delete this review and its feedback?")
    )
      return;
    setRemovingReview(review.id);
    setUnavailableError("");
    const root = `/members/${review.candidateId}/resume-review`;
    try {
      await request(
        review.archived
          ? `${root}/archives/${review.id}`
          : `${root}?reviewId=${review.id}`,
        {
          userID: identity.id,
          method: "DELETE",
          responseType: "empty",
        },
      );
      setUnavailable((previous) =>
        previous.filter(({ id }) => id !== review.id),
      );
    } catch (err) {
      setUnavailableError(err.message);
    } finally {
      setRemovingReview("");
    }
  }

  function applyFilters(event) {
    event.preventDefault();
    setPage(1);
    setCompany(normalize(companyInput));
    setAlumni(alumniInput);
    setFiltersOpen(false);
  }

  function clearFilters() {
    setCompanyInput("");
    setCompany("");
    setAlumniInput(false);
    setAlumni(false);
    setPage(1);
    setFiltersOpen(false);
  }

  const awaitingCount = useMemo(() => {
    if (!result?.members) return 0;
    return result.members.filter((m) => (m.reviewCount ?? 0) === 0).length;
  }, [result]);

  const myStats = useMemo(() => {
    if (!myResumeMeta) return null;
    const state = normalizeReviewState(myResumeMeta.annotationsJson);
    const totalComments = state.comments.length;
    const resolvedCount = state.comments.filter((c) => c.resolved).length;
    const reviewsReceived = myResumeMeta.reviews?.length || 0;
    const pastVersions = new Set([
      ...(myResumeMeta.reviews || [])
        .map((review) => review.resumeAssetId)
        .filter((id) => id && id !== myResumeMeta.currentResumeAssetId),
      ...(myResumeMeta.archives || []).map((archive) => archive.archivedAt),
    ]).size;
    const hasHistory = reviewsReceived > 0 || myResumeMeta.archives?.length > 0;
    const remaining = Math.max(0, totalComments - resolvedCount);
    return {
      hasResume: Boolean(myResumeMeta.currentResumeAssetId),
      hasHistory,
      reviewsReceived,
      totalComments,
      resolvedCount,
      remaining,
      pastVersions,
      updatedAt: myResumeMeta.resumeUpdatedAt,
    };
  }, [myResumeMeta]);

  return (
    <section className="csc-rrb">
      <header className="csc-rrb-header">
        <div className="csc-rrb-header-copy">
          <h1>Resume Reviews</h1>
          <p className="csc-rrb-subtitle">
            Share your resume, get feedback, and review resumes from the PittCSC
            community.{" "}
            <a
              className="csc-rrb-guide-link"
              href="https://pittcs.wiki/guides/zero-to-offer/resume"
              target="_blank"
              rel="noopener noreferrer"
            >
              <FontAwesomeIcon icon={faBookOpen} />
              Resume guide
              <FontAwesomeIcon icon={faArrowUpRightFromSquare} />
            </a>
          </p>
        </div>
        <Link className="csc-rrb-primary-btn" to="/dashboard/account">
          <FontAwesomeIcon icon={faPlus} />
          Submit resume
        </Link>
      </header>

      <nav className="csc-rrb-tabs" aria-label="Resume review views">
        <button
          type="button"
          className={`csc-rrb-tab ${tab === "community" ? "is-active" : ""}`}
          onClick={() => {
            setTab("community");
            setPage(1);
          }}
        >
          Community
        </button>
        <button
          type="button"
          className={`csc-rrb-tab ${tab === "my-resume" ? "is-active" : ""}`}
          onClick={() => setTab("my-resume")}
        >
          My resume
        </button>
        <button
          type="button"
          className={`csc-rrb-tab ${tab === "my-reviews" ? "is-active" : ""}`}
          onClick={() => {
            setTab("my-reviews");
            setPage(1);
          }}
        >
          My reviews
        </button>
      </nav>

      {tab === "my-reviews" && (unavailable.length > 0 || unavailableError) && (
        <section className="csc-rrb-panel csc-rrb-pad">
          <h2>Reviews without an available resume</h2>
          {unavailableError && <p role="alert">{unavailableError}</p>}
          <ul>
            {unavailable.map((review) => (
              <li key={review.id} className="flex items-center gap-3">
                <span>
                  {review.archived ? "Archived review" : "Review"} ·{" "}
                  {new Date(review.updatedAt).toLocaleString()}
                </span>
                <button
                  type="button"
                  className="csc-rrb-control-btn"
                  disabled={Boolean(removingReview)}
                  onClick={() => void removeUnavailableReview(review)}
                >
                  Delete review
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "my-resume" ? (
        <div className="csc-rrb-panel">
          {myResumeLoading && !myResumeMeta ? (
            <p className="csc-rrb-meta csc-rrb-pad" role="status">
              Loading your resume…
            </p>
          ) : myResumeError ? (
            <div className="csc-rrb-pad" role="alert">
              <p className="csc-rrb-body">{myResumeError}</p>
              <button
                type="button"
                className="csc-rrb-control-btn"
                onClick={() => setRetry((n) => n + 1)}
              >
                Retry
              </button>
            </div>
          ) : !myStats?.hasResume ? (
            <div className="csc-rrb-pad csc-rrb-empty">
              <h2>No resume uploaded yet</h2>
              <p className="csc-rrb-body">
                Upload your PDF resume and enable profile sharing in My Account
                to start receiving peer feedback.
              </p>
              {myStats?.hasHistory && (
                <button
                  type="button"
                  className="csc-rrb-control-btn"
                  onClick={() => setReviewTarget({ id: identity.id })}
                >
                  Previous reviews
                </button>
              )}
            </div>
          ) : (
            <div className="csc-rrb-my-body">
              <div className="csc-rrb-my-head">
                <div>
                  <h2>Your resume</h2>
                  <p className="csc-rrb-meta">
                    {myStats.updatedAt
                      ? `Uploaded ${formatRelativeTime(myStats.updatedAt)}`
                      : ""}
                  </p>
                  <p className="csc-rrb-meta" role="status">
                    {
                      {
                        open: "Open for review by members.",
                        off: "Not shared. Members cannot see your resume.",
                        "profile-hidden":
                          "Not shared. Turn on profile sharing in My Account to open it for review.",
                      }[resumeSharingState(myProfile)]
                    }
                  </p>
                </div>
                <div className="csc-rrb-my-actions">
                  <ResumeSharingControl
                    profile={myProfile}
                    userID={identity.id}
                    request={request}
                    onProfile={setMyProfile}
                    buttonClassName="csc-rrb-control-btn"
                    className="csc-rrb-sharing"
                  />
                  <Link className="csc-rrb-control-btn" to="/dashboard/account">
                    Upload revision
                  </Link>
                </div>
              </div>

              <div className="csc-rrb-stats-row">
                <div className="csc-rrb-stat-item">
                  <span className="csc-rrb-meta">Reviews received</span>
                  <strong>{myStats.reviewsReceived}</strong>
                </div>
                <div className="csc-rrb-stat-item">
                  <span className="csc-rrb-meta">Suggestions addressed</span>
                  <strong>
                    {myStats.resolvedCount}/{myStats.totalComments}
                  </strong>
                </div>
                <div className="csc-rrb-stat-item">
                  <span className="csc-rrb-meta">Earlier reviewed PDFs</span>
                  <strong>{myStats.pastVersions}</strong>
                </div>
              </div>

              <div className="csc-rrb-my-footer">
                <span className="csc-rrb-meta">
                  {myStats.totalComments === 0
                    ? "Waiting for first review"
                    : myStats.remaining === 0
                      ? "All suggestions addressed"
                      : `${myStats.remaining} ${myStats.remaining === 1 ? "suggestion" : "suggestions"} remaining`}
                </span>
                <div className="csc-rrb-my-actions">
                  <button
                    type="button"
                    className="csc-rrb-primary-btn"
                    onClick={() =>
                      setReviewTarget({
                        id: identity.id,
                        name: identity.name || "Your resume",
                      })
                    }
                  >
                    View feedback
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="csc-rrb-toolbar">
            <div className="csc-rrb-search-wrap">
              <FontAwesomeIcon
                icon={faMagnifyingGlass}
                className="csc-rrb-search-icon"
              />
              <input
                type="search"
                className="csc-rrb-search-input csc-field-bare"
                aria-label="Search resumes"
                placeholder="Search resumes..."
                value={input}
                maxLength={100}
                onChange={(event) => setInput(event.target.value)}
              />
            </div>
            <div className="csc-rrb-filter-menu" ref={filtersRef}>
              <button
                ref={filterButtonRef}
                type="button"
                className="csc-rrb-control-btn"
                aria-expanded={filtersOpen}
                aria-controls={filtersOpen ? "csc-rrb-filter-panel" : undefined}
                onClick={() => setFiltersOpen((open) => !open)}
              >
                <FontAwesomeIcon icon={faSliders} />
                Filters
                {activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
              </button>
              {filtersOpen && (
                <form
                  id="csc-rrb-filter-panel"
                  className="csc-rrb-filter-panel"
                  onSubmit={applyFilters}
                >
                  <label className="csc-rrb-checkbox-label">
                    <input
                      type="checkbox"
                      checked={alumniInput}
                      onChange={(event) => setAlumniInput(event.target.checked)}
                    />
                    Alumni only
                  </label>
                  <label className="csc-rrb-field-label" htmlFor="rrb-company">
                    Current company
                  </label>
                  <input
                    id="rrb-company"
                    type="search"
                    className="csc-rrb-filter-input csc-field-bare"
                    value={companyInput}
                    maxLength={160}
                    placeholder="e.g. Google"
                    onChange={(event) => setCompanyInput(event.target.value)}
                  />
                  <div className="csc-rrb-filter-actions">
                    <button
                      type="button"
                      className="csc-rrb-control-btn"
                      onClick={clearFilters}
                    >
                      Clear
                    </button>
                    <button type="submit" className="csc-rrb-primary-btn">
                      Apply
                    </button>
                  </div>
                </form>
              )}
            </div>
            <label className="csc-rrb-sort-wrap">
              <span className="sr-only">Sort resumes</span>
              <select
                className="csc-rrb-sort-select"
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value);
                  setPage(1);
                }}
              >
                <option value="needs_feedback">Needs feedback first</option>
                <option value="recent">Most recent</option>
              </select>
              <FontAwesomeIcon
                icon={faChevronDown}
                className="csc-rrb-sort-chevron"
              />
            </label>
          </div>

          <p className="csc-rrb-meta" role="status">
            {loading && !result
              ? "Loading resumes…"
              : loading
                ? "Updating…"
                : result
                  ? `${result.total} ${result.total === 1 ? "resume" : "resumes"}${
                      awaitingCount > 0 && tab === "community"
                        ? ` · ${awaitingCount} awaiting review`
                        : ""
                    }`
                  : ""}
          </p>

          {error && (
            <div className="csc-rrb-panel csc-rrb-pad" role="alert">
              <p className="csc-rrb-body">{error}</p>
              <button
                type="button"
                className="csc-rrb-control-btn"
                onClick={() => setRetry((n) => n + 1)}
              >
                Retry
              </button>
            </div>
          )}

          {!error && result && (
            <>
              {result.members.length === 0 ? (
                <div className="csc-rrb-panel csc-rrb-pad">
                  <p className="csc-rrb-body">
                    {tab === "my-reviews"
                      ? "You haven't reviewed any resumes yet."
                      : "No shared resumes match your search."}
                  </p>
                </div>
              ) : (
                <ul className="csc-rrb-list" aria-busy={loading}>
                  {result.members.map((member) => {
                    const reviewCount = member.reviewCount ?? 0;
                    const commentCount = member.commentCount ?? 0;
                    const revisionNumber = (member.archiveCount ?? 0) + 1;
                    const relativeTime = formatRelativeTime(
                      member.lastActivityAt,
                    );
                    const status = getReviewStatus(member);
                    const majorPart = member.majors.join(" & ");
                    const gradPart = formatGradYear(member.graduationYear);
                    const eduLine = [majorPart, gradPart]
                      .filter(Boolean)
                      .join(" ");
                    const expPart =
                      member.jobTitle && member.currentCompany
                        ? `${member.jobTitle} at ${member.currentCompany}`
                        : member.jobTitle || member.currentCompany;
                    const contextLine = [eduLine, expPart]
                      .filter(Boolean)
                      .join(" · ");

                    const metaParts = [];
                    if (reviewCount === 0) {
                      metaParts.push("No reviews yet");
                    } else {
                      metaParts.push(
                        `${reviewCount} ${reviewCount === 1 ? "review" : "reviews"} · ${commentCount} ${commentCount === 1 ? "comment" : "comments"}`,
                      );
                    }
                    if (revisionNumber > 1) {
                      metaParts.push(`v${revisionNumber}`);
                    }
                    if (relativeTime) {
                      metaParts.push(
                        `${reviewCount === 0 ? "Submitted" : "Updated"} ${relativeTime}`,
                      );
                    }

                    return (
                      <li
                        key={member.id}
                        className="csc-rrb-row"
                        onClick={(event) => {
                          if (event.target.closest("a, button")) return;
                          setReviewTarget({
                            id: member.id,
                            name: member.name,
                          });
                        }}
                      >
                        <MemberLink
                          id={member.id}
                          className="csc-rrb-avatar-link"
                          aria-label={`${member.name} profile`}
                        >
                          <MemberAvatar
                            member={member}
                            request={request}
                            userID={identity.id}
                          />
                        </MemberLink>
                        <div className="csc-rrb-row-main">
                          <div className="csc-rrb-row-top">
                            <MemberLink
                              id={member.id}
                              className="csc-rrb-name-link"
                            >
                              {member.name}
                            </MemberLink>
                            {status && (
                              <span
                                className={`csc-rrb-status is-${status.key}`}
                              >
                                <span
                                  className="csc-rrb-status-dot"
                                  aria-hidden="true"
                                />
                                {status.label}
                              </span>
                            )}
                          </div>
                          {contextLine && (
                            <p className="csc-rrb-context">{contextLine}</p>
                          )}
                          {member.bio && (
                            <p className="csc-rrb-feedback-text">
                              {member.bio}
                            </p>
                          )}
                          <div className="csc-rrb-row-footer">
                            <span className="csc-rrb-meta">
                              {metaParts.join(" · ")}
                            </span>
                            <button
                              type="button"
                              className="csc-rrb-text-action"
                              onClick={() =>
                                setReviewTarget({
                                  id: member.id,
                                  name: member.name,
                                })
                              }
                            >
                              {reviewCount === 0
                                ? "Review resume →"
                                : "View resume →"}
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {result.total > result.pageSize && (
                <nav className="csc-rrb-pages" aria-label="Resume pages">
                  <button
                    type="button"
                    className="csc-rrb-control-btn"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </button>
                  <span className="csc-rrb-meta">
                    Page {page} of {Math.ceil(result.total / result.pageSize)}
                  </span>
                  <button
                    type="button"
                    className="csc-rrb-control-btn"
                    disabled={page * result.pageSize >= result.total}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </button>
                </nav>
              )}
            </>
          )}
        </>
      )}

      {reviewTarget && (
        <ResumeReviewModal
          open
          onClose={() => setReviewTarget(null)}
          memberId={reviewTarget.id}
          memberName={reviewTarget.name}
          identity={identity}
          defaultTheme="light"
          backLabel="Resume Reviews"
        />
      )}
    </section>
  );
}
