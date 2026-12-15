import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "gatsby";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import CompanyPicker, { CompanyName } from "../company/CompanyPicker";
import "../../styles/directory.scss";

export default function MyInterviews({ identity }) {
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );
  const lifetime = useRef(null);
  const pending = useRef(false);
  const [result, setResult] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    request("/profile/interviews", {
      userID: identity.id,
      signal: controller.signal,
    })
      .then((value) => {
        if (!controller.signal.aborted) setResult(value);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setLoadError(failure.message);
      });
    return () => controller.abort();
  }, [attempt, request, identity.id]);

  async function save(company, checked, create = false) {
    if (pending.current) return false;
    pending.current = true;
    const signal = lifetime.current.signal;
    setSaving(true);
    setWriteError("");
    setNotice("");
    try {
      const saved = await request(
        create ? "/profile/interviews" : `/profile/interviews/${company.id}`,
        {
          userID: identity.id,
          signal,
          method: create ? "POST" : checked ? "PUT" : "DELETE",
          contentType: create ? "application/json" : undefined,
          body: create
            ? JSON.stringify({ companyName: company.name })
            : undefined,
          responseType: checked ? "json" : "empty",
        },
      );
      if (signal.aborted) return false;
      setResult((current) => ({
        ...current,
        companies: checked
          ? [
              ...current.companies.filter(({ id }) => id !== saved.id),
              saved,
            ].sort((a, b) => a.name.localeCompare(b.name))
          : current.companies.filter(({ id }) => id !== company.id),
      }));
      setNotice(checked ? `Saved ${saved.name}.` : `Removed ${company.name}.`);
      return true;
    } catch (failure) {
      if (!signal.aborted) setWriteError(failure.message);
      return false;
    } finally {
      pending.current = false;
      if (!signal.aborted) setSaving(false);
    }
  }

  return (
    <section className="csc-member-directory">
      <Link className="csc-directory-back" to="/dashboard/members">
        ← Members
      </Link>
      <header className="csc-crm-heading">
        <h1>My Interviews</h1>
        <p>
          Check each company where you’ve completed an interview. Signed-in
          members can find you by company when you share a contact email or
          LinkedIn profile.
        </p>
      </header>
      {loadError ? (
        <>
          <p role="alert">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setLoadError("");
              setAttempt((value) => value + 1);
            }}
          >
            Retry
          </button>
        </>
      ) : !result ? (
        <p role="status">Loading your interviews…</p>
      ) : (
        <div className="csc-my-interviews">
          <CompanyPicker
            label="Add a company"
            request={request}
            userID={identity.id}
            selectedIDs={result.companies.map(({ id }) => id)}
            onSelect={save}
            onCreate={(name) => save({ name }, true, true)}
            optionsDisabled={saving}
            multiple
          />
          <p>Adding a new company also adds its name to the shared catalog.</p>
          {!result.contactReady && (
            <p className="csc-my-interviews-contact">
              <Link to="/dashboard/account">
                Share contact details in My Account
              </Link>{" "}
              to appear in interview search.
            </p>
          )}
          <div aria-live="polite">{saving ? "Saving…" : notice}</div>
          {writeError && <p role="alert">{writeError}</p>}
          <h2>Companies you’ve interviewed with</h2>
          {result.companies.length === 0 ? (
            <p>No interviews added yet.</p>
          ) : (
            <ul className="csc-my-interviews-list">
              {result.companies.map((company) => (
                <li key={company.id}>
                  <label className="csc-company-option">
                    <input
                      type="checkbox"
                      checked
                      disabled={saving}
                      onChange={() => void save(company, false)}
                    />
                    <CompanyName company={company} />
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
