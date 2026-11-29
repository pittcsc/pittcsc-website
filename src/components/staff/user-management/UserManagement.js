import React, { useEffect, useRef, useState } from "react";
import {
  confirmMessage,
  displayName,
  formatGrantExpiry,
  foundryGrantPath,
  lockReason,
  pageCount,
  pageSummary,
  rolePath,
  searchPath,
} from "../../../lib/staff/user-management.mjs";
import "../../../styles/staff/user-management.scss";
import MemberLink from "../../member/MemberLink";
import StaffBreadcrumb from "../StaffBreadcrumb";

export default function UserManagement({ identity, request, revalidate }) {
  const [catalog, setCatalog] = useState(null);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState({ query: "", role: "", page: 1 });
  const [roleDraft, setRoleDraft] = useState("");
  const [response, setResponse] = useState(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [catalogError, setCatalogError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState({});
  const [grantPending, setGrantPending] = useState({});
  const [grantRetry, setGrantRetry] = useState({});
  const [rowErrors, setRowErrors] = useState({});
  const [confirming, setConfirming] = useState(null);
  const lifetime = useRef(null);
  const section = useRef(null);
  const trimmedQuery = query.trim();
  const { role: roleFilter, page } = filters;
  const path = filters.query === trimmedQuery ? searchPath(filters) : null;
  const settled =
    response?.path === path && response.searchAttempt === searchAttempt;
  const results = settled ? response.results : null;
  const error = settled ? response.error : "";
  const loading = !settled;

  const denied = (failure) => {
    if (failure.status === 401 || failure.status === 403) void revalidate();
  };

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setCatalogError("");
    request("/staff/roles", { userID: identity.id, signal: controller.signal })
      .then((value) => setCatalog(value.roles))
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setCatalogError(failure.message);
        denied(failure);
      });
    return () => controller.abort();
  }, [identity.id, request, attempt]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((previous) =>
        previous.query === trimmedQuery
          ? previous
          : { ...previous, query: trimmedQuery, page: 1 },
      );
    }, 300);
    return () => clearTimeout(timer);
  }, [trimmedQuery]);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    request(path, { userID: identity.id, signal: controller.signal })
      .then((results) => {
        if (!controller.signal.aborted)
          setResponse({ path, searchAttempt, results });
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setResponse({ path, searchAttempt, error: failure.message });
        denied(failure);
      });
    return () => controller.abort();
  }, [identity.id, request, revalidate, path, searchAttempt]);

  useEffect(() => {
    function dismissOutside(event) {
      for (const menu of section.current.querySelectorAll("details[open]")) {
        if (!menu.contains(event.target)) menu.open = false;
      }
    }
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, []);

  function closeMenu(menu) {
    menu.open = false;
    menu.querySelector("summary").focus();
  }

  function chooseRole(role, event) {
    setFilters({ query: trimmedQuery, role, page: 1 });
    closeMenu(event.currentTarget.closest("details"));
  }

  function updateMember(updated) {
    setResponse((previous) =>
      previous?.results
        ? {
            ...previous,
            results: {
              ...previous.results,
              users: previous.results.users.map((user) =>
                user.id === updated.id ? updated : user,
              ),
            },
          }
        : previous,
    );
  }

  async function change(member, role, grant) {
    const key = member.id;
    if (pending[key] || grantPending[key]) return;
    setConfirming(null);
    setRowErrors(({ [member.id]: _, ...rest }) => rest);
    setPending((value) => ({ ...value, [key]: true }));
    try {
      const updated = await request(rolePath(member.id, role.name), {
        userID: identity.id,
        signal: lifetime.current.signal,
        method: grant ? "PUT" : "DELETE",
      });
      updateMember(updated);
      if (!grant) {
        setFilters((previous) =>
          previous.role === role.name ? { ...previous, page: 1 } : previous,
        );
        setSearchAttempt((value) => value + 1);
      }
    } catch (failure) {
      if (lifetime.current.signal.aborted) return;
      setRowErrors((value) => ({ ...value, [member.id]: failure.message }));
      denied(failure);
    } finally {
      setPending(({ [key]: _, ...rest }) => rest);
    }
  }

  function toggle(member, role) {
    const grant = !member.roles.includes(role.name);
    if (role.confirm) setConfirming({ member, role, grant });
    else void change(member, role, grant);
  }

  async function changeGrant(member, grant) {
    if (grantPending[member.id] || pending[member.id]) return;
    const previous = grantRetry[member.id];
    const requestId =
      previous?.grant === grant ? previous.requestId : crypto.randomUUID();
    setRowErrors(({ [member.id]: _, ...rest }) => rest);
    setGrantPending((value) => ({ ...value, [member.id]: true }));
    try {
      const updated = await request(foundryGrantPath(member.id, !grant), {
        userID: identity.id,
        signal: lifetime.current.signal,
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({ requestId }),
      });
      updateMember(updated);
      setGrantRetry(({ [member.id]: _, ...rest }) => rest);
    } catch (failure) {
      if (lifetime.current.signal.aborted) return;
      setRowErrors((value) => ({ ...value, [member.id]: failure.message }));
      setGrantRetry((value) => ({
        ...value,
        [member.id]: { grant, requestId },
      }));
      denied(failure);
    } finally {
      setGrantPending(({ [member.id]: _, ...rest }) => rest);
    }
  }

  const pages = results ? pageCount(results) : 1;

  return (
    <section
      className="csc-staff csc-staff-users"
      ref={section}
      onKeyDown={(event) => {
        const menu = event.target.closest("details[open]");
        if (event.key === "Escape" && menu) {
          event.preventDefault();
          closeMenu(menu);
        }
      }}
    >
      <StaffBreadcrumb current="User Management" />
      <h1>User Management</h1>
      <div className="csc-staff-search">
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setFilters({ query: trimmedQuery, role: roleFilter, page: 1 });
          }}
        >
          <label htmlFor="csc-staff-query">Search by name or email</label>
          <input
            id="csc-staff-query"
            type="search"
            maxLength={100}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </form>
        <details
          className="csc-staff-disclosure"
          onToggle={(event) => {
            if (event.currentTarget.open) setRoleDraft(roleFilter);
          }}
        >
          <summary className="csc-auth-secondary">Filters</summary>
          <form
            className="csc-staff-disclosure-panel"
            onSubmit={(event) => {
              event.preventDefault();
              chooseRole(roleDraft, event);
            }}
          >
            <label htmlFor="csc-staff-role">Role</label>
            <select
              id="csc-staff-role"
              value={roleDraft}
              onChange={(event) => setRoleDraft(event.target.value)}
            >
              <option value="">All roles</option>
              {catalog?.map((role) => (
                <option key={role.name} value={role.name}>
                  {role.label}
                </option>
              ))}
            </select>
            <div className="csc-staff-filter-actions">
              <button
                type="button"
                className="csc-auth-secondary"
                onClick={(event) => chooseRole("", event)}
              >
                Clear
              </button>
              <button type="submit">Apply filters</button>
            </div>
          </form>
        </details>
      </div>
      {roleFilter && (
        <p className="csc-staff-active-filter">
          Role ·{" "}
          {catalog?.find((role) => role.name === roleFilter)?.label ||
            roleFilter}
        </p>
      )}

      {(catalogError || error) && (
        <>
          <p role="alert">{catalogError || error}</p>
          <button
            className="csc-auth-secondary"
            onClick={() => {
              if (catalogError) setAttempt((value) => value + 1);
              if (error) setSearchAttempt((value) => value + 1);
            }}
          >
            Try again
          </button>
        </>
      )}
      <p role="status" className="csc-staff-summary">
        {loading ? "Loading members…" : results && pageSummary(results)}
      </p>

      {catalog && results && (
        <ul className="csc-staff-members" aria-busy={loading}>
          {results.users.map((member) => {
            const name = displayName(member);
            const busy = Boolean(pending[member.id] || grantPending[member.id]);
            const hasGrant = Boolean(member.foundryGrantExpiresAt);

            return (
              <li key={member.id} className="csc-staff-member">
                <div className="csc-staff-member-row">
                  <div className="csc-staff-member-info">
                    <strong>
                      <MemberLink id={member.id}>{name}</MemberLink>
                    </strong>
                    <span>{member.email}</span>
                    {member.graduationYear && (
                      <span>Class of {member.graduationYear}</span>
                    )}
                  </div>
                  <ul
                    className="csc-staff-role-badges"
                    aria-label="Current roles and Foundry status"
                  >
                    {catalog
                      .filter((role) => member.roles.includes(role.name))
                      .map((role) => (
                        <li key={role.name}>{role.label}</li>
                      ))}
                    {member.foundryActive && (
                      <li className="csc-staff-foundry-badge">Foundry</li>
                    )}
                  </ul>
                  <details className="csc-staff-disclosure csc-staff-member-actions">
                    <summary
                      id={`staff-actions-${member.id}`}
                      className="csc-auth-secondary"
                      aria-label={`Actions for ${name}`}
                    >
                      Actions
                    </summary>
                    <div className="csc-staff-disclosure-panel">
                      <div role="group" aria-label="Roles">
                        <strong>Roles</strong>
                        {catalog.map((role) => {
                          const reason = lockReason(role, member, identity.id);
                          const assigned = member.roles.includes(role.name);
                          return (
                            <div key={role.name}>
                              <button
                                type="button"
                                disabled={busy || Boolean(reason)}
                                aria-describedby={
                                  reason
                                    ? `staff-lock-${member.id}-${role.name}`
                                    : undefined
                                }
                                onClick={(event) => {
                                  closeMenu(
                                    event.currentTarget.closest("details"),
                                  );
                                  toggle(member, role);
                                }}
                              >
                                {reason
                                  ? role.label
                                  : `${assigned ? "Remove" : "Grant"} ${role.label}`}
                              </button>
                              {reason && (
                                <small
                                  id={`staff-lock-${member.id}-${role.name}`}
                                >
                                  {reason}
                                </small>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <div role="group" aria-label="Foundry grant">
                        <strong>Foundry grant</strong>
                        <small>
                          {hasGrant
                            ? `Active until ${formatGrantExpiry(member.foundryGrantExpiresAt)}`
                            : "No active staff grant"}
                        </small>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={(event) => {
                            closeMenu(event.currentTarget.closest("details"));
                            void changeGrant(member, true);
                          }}
                        >
                          {grantRetry[member.id]?.grant === true
                            ? "Retry 30-day grant"
                            : hasGrant
                              ? "Renew 30-day grant"
                              : "Give 30-day grant"}
                        </button>
                        {hasGrant && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={(event) => {
                              closeMenu(event.currentTarget.closest("details"));
                              void changeGrant(member, false);
                            }}
                          >
                            {grantRetry[member.id]?.grant === false
                              ? "Retry revoke"
                              : "Revoke grant"}
                          </button>
                        )}
                      </div>
                    </div>
                  </details>
                </div>
                {busy && <p role="status">Updating {name}…</p>}
                {confirming?.member.id === member.id && (
                  <div
                    className="csc-staff-confirm"
                    role="group"
                    aria-label="Confirm role change"
                  >
                    <p>
                      {confirmMessage(
                        confirming.role,
                        confirming.member,
                        confirming.grant,
                      )}
                    </p>
                    <div className="csc-auth-actions">
                      <button
                        autoFocus
                        onClick={() =>
                          void change(
                            confirming.member,
                            confirming.role,
                            confirming.grant,
                          )
                        }
                      >
                        {confirming.grant ? "Grant" : "Remove"}{" "}
                        {confirming.role.label}
                      </button>
                      <button
                        className="csc-auth-secondary"
                        onClick={() => {
                          setConfirming(null);
                          document
                            .getElementById(`staff-actions-${member.id}`)
                            ?.focus();
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                {rowErrors[member.id] && (
                  <p role="alert">{rowErrors[member.id]}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {results && pages > 1 && (
        <nav className="csc-auth-actions" aria-label="Member pages">
          <button
            className="csc-auth-secondary"
            disabled={page <= 1 || loading}
            onClick={() =>
              setFilters((previous) => ({
                ...previous,
                page: previous.page - 1,
              }))
            }
          >
            Previous
          </button>
          <span className="csc-staff-page">
            Page {page} of {pages}
          </span>
          <button
            className="csc-auth-secondary"
            disabled={page >= pages || loading}
            onClick={() =>
              setFilters((previous) => ({
                ...previous,
                page: previous.page + 1,
              }))
            }
          >
            Next
          </button>
        </nav>
      )}
    </section>
  );
}
