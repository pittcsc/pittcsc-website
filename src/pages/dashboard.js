import React, { Suspense, lazy, useEffect } from "react";
import { navigate } from "gatsby";
import AuthFrame from "../components/auth/AuthFrame";
import SessionStatus, {
  logoutToWebsite,
} from "../components/auth/SessionStatus";
import { useAuth } from "../components/auth/AuthProvider";
import { loginURL, safeReturnTo } from "../lib/auth/policy.mjs";
import { onTabReturn } from "../lib/tab-return.mjs";
import { earlyRequests } from "../lib/early-requests.mjs";
// Views loaded on demand would change the order of the sitewide stylesheet, and
// so the cascade. These imports keep it.
import "../styles/company-picker.scss";
import "../styles/submission-summary.scss";
import "../styles/points.scss";
import "../styles/account.scss";
import "../styles/resume-share-prompt.scss";
import "../styles/staff/user-management.scss";
import "../styles/staff/events.scss";
import "../styles/staff/points.scss";
import "../styles/staff/attendance.scss";
import "../styles/staff/dashboard.scss";
import "../styles/member.scss";
import "../styles/resume-review.scss";
import "../styles/directory.scss";
import "../styles/foundry.scss";
import "../styles/resume-reviews-board.scss";
import ResumeSharePrompt from "../components/account/ResumeSharePrompt";
import MemberHome from "../components/member/MemberHome";
import PointsLeaderboard from "../components/points/PointsLeaderboard";
import PointsProfile from "../components/points/PointsProfile";
import MyInterviews from "../components/member/MyInterviews";
import Foundry from "../components/member/Foundry";

// A tab left open across a deployment can ask for a file that no longer exists.
function LoadError({ onLeave }) {
  useEffect(() => onLeave, [onLeave]);
  return (
    <>
      <p role="alert">We couldn't load this page. Please try again.</p>
      <button onClick={() => window.location.reload()}>Reload page</button>
    </>
  );
}

const views = [];
function view(path, load) {
  views.push({ path, load });
  // React keeps the outcome of a lazy import. Discard a failed one when the user
  // leaves, so that the next visit loads the view again.
  let View;
  const reset = () => {
    const Failed = () => <LoadError onLeave={reset} />;
    View = lazy(() => load().catch(() => ({ default: Failed })));
  };
  reset();
  return (props) => <View {...props} />;
}
// Rendering the view reports a failed load.
const preload = (selected) => {
  for (const { load } of selected) load().catch(() => {});
};

// Kept out of the code that the first dashboard screen waits for. Do not use
// webpackPrefetch here: its runtime leaves chunk errors unhandled, and Gatsby
// answers those by reloading the page, without end if the file stays missing.
const MyAccount = view(
  /^account/,
  () => import("../components/account/MyAccount"),
);
const StaffDashboard = view(
  /^staff/,
  () => import("../components/staff/StaffDashboard"),
);
const MemberDirectory = view(
  /^members\/?$/,
  () => import("../components/member/MemberDirectory"),
);
const MemberProfile = view(
  /^members\/[0-9a-f-]{36}/i,
  () => import("../components/member/MemberProfile"),
);
const ResumeReviewModal = view(
  /^resume-review\//,
  () => import("../components/resume-review/ResumeReviewModal"),
);
const ResumeReviewsBoard = view(
  /^resume-reviews/,
  () => import("../components/resume-review/ResumeReviewsBoard"),
);

const preloadView = (pathname) => {
  const route = pathname.replace(/^\/dashboard\//, "");
  preload(views.filter(({ path }) => path.test(route)));
};
// A page load can fetch its view while React is still starting.
if (typeof window !== "undefined") preloadView(window.location.pathname);

const loadingView = <p role="status">Loading…</p>;

export default function Dashboard({ location }) {
  const auth = useAuth();
  // Answers that no view took must not outlive the visit or the session.
  useEffect(() => earlyRequests.drop, []);
  const ended = auth.status !== "loading" && auth.status !== "authenticated";
  useEffect(() => {
    if (ended) earlyRequests.drop();
  }, [ended]);
  const sharedReviewToken =
    /^\/dashboard\/resume-review\/([A-Za-z0-9_-]+)\/?$/.exec(
      location.pathname,
    )?.[1];
  useEffect(() => {
    void auth.revalidate();
    return onTabReturn(() => void auth.revalidate());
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
  // Fetch this view's code while the session is still being checked.
  useEffect(() => preloadView(location.pathname), [location.pathname]);
  // Fetch the other views once this one has settled, so that navigation works
  // without a wait, and after a deployment that removes these files.
  useEffect(() => {
    if (!authenticated) return undefined;
    const timer = setTimeout(() => preload(views), 2000);
    return () => clearTimeout(timer);
  }, [authenticated]);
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
        <Suspense fallback={loadingView}>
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
        </Suspense>
      ) : sharedReviewToken ? (
        <Suspense fallback={loadingView}>
          <ResumeReviewModal
            open
            shareToken={sharedReviewToken}
            identity={null}
            onClose={() => void navigate("/")}
            defaultTheme="dark"
          />
        </Suspense>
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
