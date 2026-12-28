import React, { useEffect } from "react";
import { navigate } from "gatsby";
import AuthFrame from "../components/auth/AuthFrame";
import SessionStatus, {
  logoutToWebsite,
} from "../components/auth/SessionStatus";
import { useAuth } from "../components/auth/AuthProvider";
import { loginURL, safeReturnTo } from "../lib/auth/policy.mjs";
import MyAccount from "../components/account/MyAccount";
import ResumeSharePrompt from "../components/account/ResumeSharePrompt";
import StaffDashboard from "../components/staff/StaffDashboard";
import MemberHome from "../components/member/MemberHome";
import PointsLeaderboard from "../components/points/PointsLeaderboard";
import PointsProfile from "../components/points/PointsProfile";
import MemberDirectory from "../components/member/MemberDirectory";
import MyInterviews from "../components/member/MyInterviews";
import MemberProfile from "../components/member/MemberProfile";
import Foundry from "../components/member/Foundry";
import ResumeReviewModal from "../components/resume-review/ResumeReviewModal";
import ResumeReviewsBoard from "../components/resume-review/ResumeReviewsBoard";

export default function Dashboard({ location }) {
  const auth = useAuth();
  const sharedReviewToken =
    /^\/dashboard\/resume-review\/([A-Za-z0-9_-]+)\/?$/.exec(
      location.pathname,
    )?.[1];
  useEffect(() => {
    void auth.revalidate();
    const recheck = () => {
      void auth.revalidate();
    };
    const visible = () => {
      if (document.visibilityState === "visible") recheck();
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [location.pathname, auth.revalidate]);
  useEffect(() => {
    if (auth.status === "signedOut" && !sharedReviewToken) {
      void navigate(
        loginURL(location.pathname + location.search + location.hash),
        { replace: true },
      );
    }
  }, [
    auth.status,
    sharedReviewToken,
    location.pathname,
    location.search,
    location.hash,
  ]);

  const authenticated = auth.status === "authenticated";
  const account = /^\/dashboard\/account\/?$/.test(location.pathname);

  useEffect(() => {
    if (
      authenticated &&
      !auth.identity.complete &&
      !account &&
      !sharedReviewToken
    ) {
      const returnTo = safeReturnTo(
        location.pathname + location.search + location.hash,
      );
      void navigate(`/dashboard/account?${new URLSearchParams({ returnTo })}`, {
        replace: true,
      });
    }
  }, [
    authenticated,
    auth.identity?.complete,
    account,
    sharedReviewToken,
    location.pathname,
    location.search,
    location.hash,
  ]);

  const returnTo = safeReturnTo(
    new URLSearchParams(location.search).get("returnTo"),
  );
  const memberID = /^\/dashboard\/members\/([0-9a-fA-F-]{36})\/?$/.exec(
    location.pathname,
  )?.[1];

  const isResumeReviews = /^\/dashboard\/resume-reviews\/?$/.test(
    location.pathname,
  );

  // Status screens keep the website link while the signed-in header is absent.
  return (
    <AuthFrame dashboard websiteLink={!authenticated}>
      {authenticated &&
      !auth.identity.complete &&
      !account &&
      !sharedReviewToken ? (
        <p role="status">Taking you to profile setup…</p>
      ) : authenticated ? (
        <>
          {auth.identity.complete && !account && !sharedReviewToken && (
            <ResumeSharePrompt
              key={`resume-prompt-${auth.identity.id}`}
              identity={auth.identity}
            />
          )}
          {/^\/dashboard\/staff(?:\/|$)/.test(location.pathname) ? (
            <StaffDashboard
              key={auth.identity.id}
              identity={auth.identity}
              revalidate={auth.revalidate}
              pathname={location.pathname}
              search={location.search}
            />
          ) : account ? (
            <MyAccount
              key={auth.identity.id}
              identity={auth.identity}
              onSaved={auth.revalidate}
              onLogout={() => void logoutToWebsite(auth.signOut)}
              returnTo={returnTo}
            />
          ) : /^\/dashboard\/members\/my-interviews\/?$/.test(
              location.pathname,
            ) ? (
            <MyInterviews key={auth.identity.id} identity={auth.identity} />
          ) : memberID ? (
            <MemberProfile
              key={memberID}
              identity={auth.identity}
              memberID={memberID}
              location={location}
            />
          ) : /^\/dashboard\/members\/?$/.test(location.pathname) ? (
            <MemberDirectory
              key={auth.identity.id}
              identity={auth.identity}
              location={location}
            />
          ) : isResumeReviews ? (
            <ResumeReviewsBoard
              key={auth.identity.id}
              identity={auth.identity}
            />
          ) : sharedReviewToken ? (
            <ResumeReviewModal
              open
              shareToken={sharedReviewToken}
              identity={auth.identity}
              onClose={() => void navigate("/dashboard/foundry")}
              defaultTheme="dark"
            />
          ) : /^\/dashboard\/foundry\/?$/.test(location.pathname) ? (
            <Foundry key={auth.identity.id} identity={auth.identity} />
          ) : /^\/dashboard\/points\/submissions\/?$/.test(
              location.pathname,
            ) ? (
            <PointsProfile
              key={auth.identity.id}
              identity={auth.identity}
              variant="submissions"
            />
          ) : /^\/dashboard\/points\/?$/.test(location.pathname) ? (
            <PointsLeaderboard
              key={auth.identity.id}
              identity={auth.identity}
            />
          ) : (
            <MemberHome
              key={auth.identity.id}
              identity={auth.identity}
              revalidate={auth.revalidate}
            />
          )}
        </>
      ) : sharedReviewToken ? (
        <ResumeReviewModal
          open
          shareToken={sharedReviewToken}
          identity={null}
          onClose={() => void navigate("/")}
          defaultTheme="dark"
        />
      ) : auth.status === "signedOut" ? (
        <p role="status">Taking you to sign-in…</p>
      ) : (
        <SessionStatus auth={auth} />
      )}
    </AuthFrame>
  );
}

export const Head = ({ location }) => (
  <>
    <title>
      {/^\/dashboard\/?$/.test(location.pathname)
        ? "Upcoming Events | PittCSC"
        : /^\/dashboard\/resume-reviews\/?$/.test(location.pathname)
          ? "Resume Reviews | PittCSC"
          : /^\/dashboard\/resume-review\//.test(location.pathname)
            ? "Resume Review | PittCSC"
            : "Your account | PittCSC"}
    </title>
    <meta name="robots" content="noindex" />
  </>
);
