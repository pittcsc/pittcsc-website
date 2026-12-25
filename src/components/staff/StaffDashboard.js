import React, { useEffect, useMemo, useState } from "react";
import { Link } from "gatsby";
import { getAuthClient } from "../../lib/auth/client";
import { hasStaffRole } from "../../lib/auth/roles.mjs";
import { createAccountClient } from "../../lib/account/client.mjs";
import { staffRoute, STAFF_BASE } from "../../lib/staff/tools.mjs";
import { onTabReturn } from "../../lib/tab-return.mjs";
import StaffHome from "./StaffHome";
import { toolViews } from "./tools";
import "../../styles/staff/dashboard.scss";

// Guards every staff page with the API access check, then shows the staff home
// or the tool for this path. Each tool's API routes are authorized in Go.
export default function StaffDashboard({
  identity,
  revalidate,
  pathname,
  search,
}) {
  const [access, setAccess] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const staff = hasStaffRole(identity);
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );

  useEffect(() => {
    if (!staff) return;
    // Session revalidation replaces the identity object even when access is
    // unchanged. Check once per route and user, alongside that revalidation.
    let pending;
    const check = async () => {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      setAccess("loading");
      try {
        await request("/staff/access", {
          userID: identity.id,
          signal: controller.signal,
          responseType: "empty",
        });
        if (!controller.signal.aborted) setAccess("allowed");
      } catch (error) {
        if (controller.signal.aborted) return;
        setAccess(error.status === 403 ? "restricted" : "error");
        if (error.status === 401 || error.status === 403) void revalidate();
      }
    };
    void check();
    const stop = onTabReturn(check);
    return () => {
      pending?.abort();
      stop();
    };
  }, [identity.id, staff, pathname, request, revalidate, attempt]);

  if (!staff || access === "restricted")
    return (
      <>
        <h1>Access restricted</h1>
        <p>You need the staff role to access this page.</p>
        <Link to="/dashboard/account">Go to My Account</Link>
      </>
    );
  if (access === "error")
    return (
      <>
        <p role="alert">We couldn't verify staff access. Please try again.</p>
        <button onClick={() => setAttempt((value) => value + 1)}>
          Retry staff access
        </button>
      </>
    );
  const route = staffRoute(pathname);
  const Tool = route.view === "tool" && toolViews[route.tool.slug]?.Component;
  if (Tool)
    return (
      <>
        {access === "loading" && <p role="status">Checking staff access…</p>}
        {/* Mounted during the check, but hidden and inert: its requests need
            not wait, and drafts survive a recheck. Go authorizes each request,
            and a denial or error above unmounts the tool. */}
        <div hidden={access !== "allowed"}>
          <Tool
            identity={identity}
            request={request}
            revalidate={revalidate}
            search={search}
          />
        </div>
      </>
    );
  if (access === "loading") return <p role="status">Checking staff access…</p>;
  if (route.view === "home") return <StaffHome />;
  return (
    <>
      <h1>Page not found</h1>
      <p>There's no staff tool at this address.</p>
      <Link to={STAFF_BASE}>Go to the Staff Dashboard</Link>
    </>
  );
}
