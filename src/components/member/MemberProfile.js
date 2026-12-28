import React, { useEffect, useMemo, useState } from "react";
import { Link } from "gatsby";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowUpRightFromSquare,
  faBriefcase,
  faCode,
  faFilePdf,
  faGraduationCap,
  faTerminal,
  faTrophy,
} from "@fortawesome/free-solid-svg-icons";
import {
  faCalendar,
  faPenToSquare,
  faStar,
} from "@fortawesome/free-regular-svg-icons";
import {
  DIRECTORY_STATE_KEY,
  readDirectoryState,
} from "../../lib/member/directory.mjs";
import SharedSubmissions from "../points/SharedSubmissions";
import MemberAvatar from "./MemberAvatar";
import ResumeReviewModal from "../resume-review/ResumeReviewModalLazy";
import "../../styles/directory.scss";

export default function MemberProfile({ identity, memberID, location }) {
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );
  const [member, setMember] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [reviewOpen, setReviewOpen] = useState(false);

  useEffect(() => {
    const refresh = () => {
      if (!reviewOpen) setRetry((value) => value + 1);
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [reviewOpen]);

  useEffect(() => {
    setMember(null);
    setLoading(true);
  }, [memberID]);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    request(`/members/${memberID}`, {
      userID: identity.id,
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setMember(value);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [identity.id, memberID, request, retry]);

  const links = member
    ? [
        member.githubUsername && {
          label: "GitHub",
          icon: faCode,
          href: `https://github.com/${member.githubUsername}`,
        },
        member.leetcodeUsername && {
          label: "LeetCode",
          icon: faTerminal,
          href: `https://leetcode.com/u/${member.leetcodeUsername}`,
        },
        member.linkedinUsername && {
          label: "LinkedIn",
          icon: faBriefcase,
          href: `https://www.linkedin.com/in/${member.linkedinUsername}`,
        },
        member.personalWebsite?.startsWith("https://") && {
          label: "Personal website",
          icon: faArrowUpRightFromSquare,
          href: member.personalWebsite,
        },
      ].filter(Boolean)
    : [];

  return (
    <article className="csc-member-profile">
      <div className="csc-profile-banner">
        <Link
          className="csc-profile-back"
          to="/dashboard/members"
          state={{
            [DIRECTORY_STATE_KEY]: readDirectoryState(location?.state),
          }}
        >
          ← Members
        </Link>
      </div>
      {loading ? (
        <p role="status">Loading profile…</p>
      ) : error ? (
        <div role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => setRetry((n) => n + 1)}>
            Retry
          </button>
        </div>
      ) : (
        member && (
          <>
            <header className="csc-profile-heading">
              <MemberAvatar
                member={member}
                request={request}
                userID={identity.id}
              />
              <div className="csc-profile-identity">
                <h1>{member.name || "CSC member"}</h1>
                <ul className="csc-profile-tags">
                  {member.majors.map((major) => (
                    <li key={major}>
                      <FontAwesomeIcon icon={faGraduationCap} />
                      {major}
                    </li>
                  ))}
                  {member.graduationYear && (
                    <li>
                      <FontAwesomeIcon icon={faCalendar} />
                      Class of {member.graduationYear}
                    </li>
                  )}
                  {member.isAlumni && <li>Alumni</li>}
                  {!member.complete && (
                    <li className="is-warning">
                      Profile incomplete · staff view
                    </li>
                  )}
                </ul>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(member.hasResume || member.id === identity.id) && (
                  <button
                    type="button"
                    className="csc-profile-edit"
                    onClick={() => setReviewOpen(true)}
                  >
                    <FontAwesomeIcon icon={faFilePdf} />
                    Review Resume
                  </button>
                )}
                {member.id === identity.id && (
                  <Link className="csc-profile-edit" to="/dashboard/account">
                    <FontAwesomeIcon icon={faPenToSquare} />
                    Edit profile
                  </Link>
                )}
              </div>
            </header>
            {member.pointsLeaderboardShared && (
              <section className="csc-profile-stats" aria-label="Points">
                <div className="csc-profile-stat">
                  <span className="csc-profile-stat-icon">
                    <FontAwesomeIcon icon={faStar} />
                  </span>
                  <div>
                    <h2>Total points</h2>
                    <p>
                      <strong>{member.allTimePoints}</strong>
                    </p>
                  </div>
                </div>
                <div className="csc-profile-stat is-gold">
                  <span className="csc-profile-stat-icon">
                    <FontAwesomeIcon icon={faTrophy} />
                  </span>
                  <div>
                    <h2>7-day leaderboard</h2>
                    <p>
                      <strong>
                        {member.rank7Days ? `#${member.rank7Days}` : "—"}
                      </strong>
                      {member.rank7Days === 1
                        ? "Top of the club"
                        : !member.rank7Days && "Unranked"}
                    </p>
                  </div>
                </div>
              </section>
            )}
            {member.pointsLeaderboardShared && (
              <SharedSubmissions
                key={member.id}
                identity={identity}
                memberID={member.id}
                request={request}
              />
            )}
            {(member.jobTitle || member.currentCompany || member.location) && (
              <section
                className="csc-profile-details"
                aria-label="Career details"
              >
                <h2 className="csc-profile-eyebrow">Career</h2>
                <dl>
                  {member.jobTitle && (
                    <div>
                      <dt>Job title</dt>
                      <dd>{member.jobTitle}</dd>
                    </div>
                  )}
                  {member.currentCompany && (
                    <div>
                      <dt>Current company</dt>
                      <dd>{member.currentCompany}</dd>
                    </div>
                  )}
                  {member.location && (
                    <div>
                      <dt>Location</dt>
                      <dd>{member.location}</dd>
                    </div>
                  )}
                </dl>
              </section>
            )}
            {member.bio && (
              <section className="csc-profile-details" aria-label="About">
                <h2 className="csc-profile-eyebrow">About</h2>
                <p className="csc-profile-bio">{member.bio}</p>
              </section>
            )}
            {member.contactEmail && (
              <section className="csc-profile-details" aria-label="Contact">
                <h2 className="csc-profile-eyebrow">Contact</h2>
                <a href={`mailto:${member.contactEmail}`}>
                  {member.contactEmail}
                </a>
              </section>
            )}
            {(member.offersCoffee ||
              member.offersMentorship ||
              member.offersReferrals ||
              member.offersResumeReview) && (
              <section
                className="csc-profile-details"
                aria-label="Help offered"
              >
                <h2 className="csc-profile-eyebrow">Happy to help with</h2>
                <ul className="csc-profile-help">
                  {member.offersCoffee && <li>Coffee chats</li>}
                  {member.offersMentorship && <li>Mentorship</li>}
                  {member.offersReferrals && <li>Referrals</li>}
                  {member.offersResumeReview && <li>Resume reviews</li>}
                </ul>
              </section>
            )}
            {links.length > 0 && (
              <section aria-labelledby="csc-profile-links-heading">
                <h2
                  id="csc-profile-links-heading"
                  className="csc-profile-eyebrow"
                >
                  Profiles
                </h2>
                <ul className="csc-profile-links">
                  {links.map((link) => (
                    <li key={link.label}>
                      <a
                        href={link.href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <FontAwesomeIcon icon={link.icon} />
                        {link.label}
                        <FontAwesomeIcon
                          className="csc-profile-link-arrow"
                          icon={faArrowUpRightFromSquare}
                        />
                        <span className="sr-only"> (opens in new tab)</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )
      )}
      {member && (
        <ResumeReviewModal
          open={reviewOpen}
          onClose={() => setReviewOpen(false)}
          memberId={member.id}
          memberName={member.name}
          identity={identity}
          defaultTheme="light"
        />
      )}
    </article>
  );
}
