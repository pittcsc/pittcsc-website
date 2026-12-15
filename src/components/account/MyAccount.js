import React, { useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "gatsby";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleCheck } from "@fortawesome/free-solid-svg-icons";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import {
  formFromProfile,
  profileInput,
  HANDLES,
  pastedHandle,
  MAJOR_OPTIONS,
} from "../../lib/account/form.mjs";
import CompanyPicker, { SelectedCompany } from "../company/CompanyPicker";
import AccountFiles from "./AccountFiles";
import { applyResumeSuggestions } from "../../lib/account/resume/suggestions.mjs";
import PointsProfile from "../points/PointsProfile";
import "../../styles/account.scss";

/* The field groups are shared: the guided flow shows one per step, the editor
   shows them all at once, and both render exactly the same inputs. */

function NameFields({ form, change }) {
  return (
    <>
      <div className="csc-account-name-grid">
        <div>
          <label htmlFor="first-name">First name</label>
          <input
            id="first-name"
            autoComplete="given-name"
            maxLength={100}
            value={form.firstName}
            onChange={(event) => change("firstName", event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="last-name">Last name</label>
          <input
            id="last-name"
            autoComplete="family-name"
            maxLength={100}
            value={form.lastName}
            onChange={(event) => change("lastName", event.target.value)}
          />
        </div>
      </div>
      <div>
        <label htmlFor="preferred-name">
          Preferred name <span>(optional)</span>
        </label>
        <input
          id="preferred-name"
          autoComplete="nickname"
          maxLength={100}
          value={form.preferredName}
          onChange={(event) => change("preferredName", event.target.value)}
        />
      </div>
    </>
  );
}

function YearField({ form, change }) {
  return (
    <div>
      <label htmlFor="graduation-year">Graduation year</label>
      <input
        id="graduation-year"
        type="number"
        inputMode="numeric"
        min="1900"
        max="2100"
        step="1"
        placeholder="2028"
        value={form.graduationYear}
        onChange={(event) => change("graduationYear", event.target.value)}
      />
    </div>
  );
}

function MajorFields({ form, change }) {
  const updateMajor = (index, value, isOther) => {
    change(
      "majors",
      form.majors.map((major, i) => (i === index ? value : major)),
    );
    change(
      "majorOther",
      form.majorOther.map((other, i) => (i === index ? isOther : other)),
    );
  };

  return (
    <>
      {form.majors.map((major, index) => {
        const isOther = form.majorOther[index];
        return (
          <div className="csc-account-major" key={index}>
            <div className="csc-account-major-fields">
              <label htmlFor={`major-${index}`}>Major {index + 1}</label>
              <select
                id={`major-${index}`}
                value={isOther ? "other" : major}
                onChange={(event) => {
                  const choice = event.target.value;
                  updateMajor(
                    index,
                    choice === "other" ? "" : choice,
                    choice === "other",
                  );
                }}
              >
                <option value="">Select a major</option>
                {MAJOR_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
                <option value="other">Other</option>
              </select>
              {isOther && (
                <div>
                  <label htmlFor={`major-other-${index}`}>Other major</label>
                  <input
                    id={`major-other-${index}`}
                    maxLength={120}
                    value={major}
                    onChange={(event) =>
                      updateMajor(index, event.target.value, true)
                    }
                  />
                </div>
              )}
            </div>
            <button
              type="button"
              className="csc-auth-secondary"
              aria-label={`Remove major ${index + 1}`}
              onClick={() => {
                change(
                  "majors",
                  form.majors.length === 1
                    ? [""]
                    : form.majors.filter((_, i) => i !== index),
                );
                change(
                  "majorOther",
                  form.majors.length === 1
                    ? [false]
                    : form.majorOther.filter((_, i) => i !== index),
                );
              }}
            >
              Remove
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="csc-auth-secondary"
        disabled={form.majors.length >= 8}
        onClick={() => {
          change("majors", [...form.majors, ""]);
          change("majorOther", [...form.majorOther, false]);
        }}
      >
        Add another major
      </button>
    </>
  );
}

function HandleFields({ form, change }) {
  return Object.entries(HANDLES).map(([field, spec]) => (
    <div className="csc-account-handle" key={field}>
      <label htmlFor={field}>{spec.label}</label>
      <div className="csc-account-handle-input">
        <span aria-hidden="true">{spec.base}</span>
        <input
          id={field}
          className="csc-field-bare"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck="false"
          maxLength={100}
          placeholder={spec.placeholder}
          value={form[field]}
          onChange={(event) => change(field, event.target.value)}
          onPaste={(event) => {
            const handle = pastedHandle(event.clipboardData.getData("text"));
            if (handle === null) return;
            event.preventDefault();
            change(field, handle);
          }}
        />
      </div>
    </div>
  ));
}

const HELP_OFFERS = [
  ["offersCoffee", "Coffee chats"],
  ["offersMentorship", "Mentorship"],
  ["offersReferrals", "Referrals"],
  ["offersResumeReview", "Resume reviews"],
];

function CareerFields({
  form,
  change,
  profile,
  selectCompany,
  request,
  userID,
}) {
  const needsConfirmation =
    form.currentCompany &&
    !form.currentCompanyId &&
    !form.createCompany &&
    form.currentCompany !== profile.currentCompany;
  return (
    <fieldset className="csc-account-card csc-account-career">
      <legend>Career</legend>
      <p>Optional details to help members get to know your work.</p>
      <div className="csc-account-name-grid">
        <div>
          {form.currentCompany && !needsConfirmation && (
            <SelectedCompany
              company={{
                name: form.currentCompany,
                logo: form.currentCompanyLogo,
              }}
              onClear={() => selectCompany(null)}
            />
          )}
          <CompanyPicker
            key={needsConfirmation ? form.currentCompany : ""}
            label="Current company"
            request={request}
            userID={userID}
            suggestedName={needsConfirmation ? form.currentCompany : ""}
            selectedIDs={form.currentCompanyId ? [form.currentCompanyId] : []}
            onSelect={(company, checked) =>
              selectCompany(checked ? company : null)
            }
            onCreate={(name) => selectCompany({ name }, true)}
          />
          {needsConfirmation && (
            <p>Confirm the company suggested by your resume.</p>
          )}
          {form.createCompany && (
            <p>
              This name will be added to the shared company catalog when you
              save.
            </p>
          )}
        </div>
        <div>
          <label htmlFor="job-title">Job title</label>
          <input
            id="job-title"
            autoComplete="organization-title"
            maxLength={160}
            value={form.jobTitle}
            onChange={(event) => change("jobTitle", event.target.value)}
          />
        </div>
      </div>
      <div>
        <label htmlFor="profile-location">Location</label>
        <input
          id="profile-location"
          autoComplete="address-level2"
          maxLength={160}
          value={form.location}
          onChange={(event) => change("location", event.target.value)}
        />
      </div>
    </fieldset>
  );
}

function BioContactFields({ form, change }) {
  return (
    <fieldset className="csc-account-card csc-account-career">
      <legend>Bio &amp; contact</legend>
      <p>These details stay private until you choose to share your profile.</p>
      <div>
        <label htmlFor="personal-website">Personal website</label>
        <input
          id="personal-website"
          type="url"
          placeholder="https://example.com"
          maxLength={500}
          value={form.personalWebsite}
          onChange={(event) => change("personalWebsite", event.target.value)}
        />
      </div>
      <div>
        <label htmlFor="contact-email">Contact email</label>
        <input
          id="contact-email"
          type="email"
          maxLength={254}
          value={form.contactEmail}
          onChange={(event) => change("contactEmail", event.target.value)}
        />
      </div>
      <div>
        <label htmlFor="profile-bio">Bio</label>
        <textarea
          id="profile-bio"
          maxLength={2000}
          rows={5}
          value={form.bio}
          onChange={(event) => change("bio", event.target.value)}
        />
      </div>
    </fieldset>
  );
}

function CommunityFields({ form, change }) {
  return (
    <fieldset className="csc-account-card csc-account-offers">
      <legend>Community</legend>
      <p>Let members know how you can help.</p>
      <div className="csc-account-offer-grid">
        {HELP_OFFERS.map(([key, label]) => (
          <label key={key} className="csc-account-checkbox">
            <input
              type="checkbox"
              checked={form[key]}
              onChange={(event) => change(key, event.target.checked)}
            />
            <span className="csc-account-checkbox-mark" aria-hidden="true" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function PointsLeaderboardFields({ form, change }) {
  return (
    <fieldset className="csc-account-card">
      <legend>Points leaderboard</legend>
      <label className="csc-points-visibility">
        <input
          type="checkbox"
          checked={form.pointsLeaderboardShared}
          onChange={(event) =>
            change("pointsLeaderboardShared", event.target.checked)
          }
          aria-describedby="points-leaderboard-sharing"
        />
        Show me on the points leaderboard
      </label>
      <p id="points-leaderboard-sharing">
        When enabled, signed-in members can see your rank, scores, and full
        submission history, including links and summaries.
      </p>
    </fieldset>
  );
}
const STEPS = [
  { id: "name", title: "What’s your name?", Fields: NameFields },
  { id: "year", title: "When do you graduate?", Fields: YearField },
  { id: "majors", title: "What are you studying?", Fields: MajorFields },
];

// Each Next saves, so someone who leaves mid-flow should come back to the
// first question they have not answered rather than clicking through
// pre-filled steps.
function firstUnanswered(profile) {
  const answered = [
    profile.firstName && profile.lastName,
    profile.graduationYear,
    profile.majors?.length,
  ];
  const index = answered.findIndex((value) => !value);
  return index === -1 ? STEPS.length - 1 : index;
}

export default function MyAccount({ identity, onSaved, onLogout, returnTo }) {
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [autofilling, setAutofilling] = useState(false);
  const [claimingAlumni, setClaimingAlumni] = useState(false);
  const [sharing, setSharingBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Fixed when the profile first loads, so finishing a step mid-flow cannot
  // flip the page out from under someone the moment it becomes complete.
  const [guided, setGuided] = useState(null);
  const [step, setStep] = useState(0);
  const lifetime = useRef(null);
  const request = useMemo(
    () =>
      createAccountClient({
        getClient: getAuthClient,
        apiURL: process.env.GATSBY_API_URL,
      }),
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setAutofilling(false);
    setLoading(true);
    setError("");
    request("/profile", { userID: identity.id, signal: controller.signal })
      .then((value) => {
        if (controller.signal.aborted) return;
        setProfile(value);
        setForm(formFromProfile(value));
        setGuided((current) => {
          if (current !== null) return current;
          if (value.complete) return false;
          setStep(firstUnanswered(value));
          return true;
        });
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [identity.id, request, attempt]);

  // Writes whatever is filled in so far. Blank fields are valid and clear, so
  // a half-finished profile saves without inventing anything.
  async function persist() {
    const signal = lifetime.current.signal;
    if (
      form.currentCompany &&
      !form.currentCompanyId &&
      !form.createCompany &&
      form.currentCompany !== profile.currentCompany
    ) {
      throw new Error(
        "Choose the current company from the suggestions or add it before saving.",
      );
    }
    const input = {
      ...profileInput(form, profile.email),
      currentCompanyId: form.currentCompanyId,
      createCompany: form.createCompany,
    };
    setSaving(true);
    try {
      const value = await request("/profile", {
        userID: identity.id,
        signal,
        method: "PUT",
        contentType: "application/json",
        body: JSON.stringify(input),
      });
      if (signal.aborted) return null;
      setProfile(value);
      setForm(formFromProfile(value));
      await onSaved?.();
      if (!profile.complete && value.complete) {
        void navigate(returnTo || "/dashboard", { replace: true });
      }
      return value;
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    if (saving || autofilling) return;
    setError("");
    setNotice("");
    try {
      const value = await persist();
      if (value)
        setNotice(
          profile.detailsShared && !value.detailsShared
            ? "Your profile was saved. Sharing was turned off because your profile is incomplete; choose Share again after completing it."
            : "Your profile has been saved.",
        );
    } catch (failure) {
      if (!lifetime.current.signal.aborted) setError(failure.message);
    }
  }

  async function next(event) {
    event.preventDefault();
    if (saving) return;
    setError("");
    setNotice("");
    try {
      if (!(await persist())) return;
      if (lifetime.current.signal.aborted) return;
      if (step < STEPS.length - 1) {
        setStep(step + 1);
        setNotice("Saved so far.");
      } else {
        setGuided(false);
      }
    } catch (failure) {
      if (!lifetime.current.signal.aborted) setError(failure.message);
    }
  }

  async function changeAlumniStatus() {
    if (claimingAlumni) return;
    setClaimingAlumni(true);
    setError("");
    setNotice("");
    const signal = lifetime.current.signal;
    try {
      const value = await request("/profile/alumni", {
        userID: identity.id,
        signal,
        method: profile.alumniClaimed ? "DELETE" : "PUT",
      });
      if (signal.aborted) return;
      setProfile(value);
      setNotice(
        value.alumniClaimed
          ? "You’re marked as alumni."
          : "Your alumni status has been removed.",
      );
      await onSaved?.();
    } catch (failure) {
      if (!signal.aborted) setError(failure.message);
    } finally {
      if (!signal.aborted) setClaimingAlumni(false);
    }
  }

  async function changeSharing() {
    if (sharing || saving) return;
    const signal = lifetime.current.signal;
    setSharingBusy(true);
    setError("");
    setNotice("");
    try {
      const value = await request("/profile/sharing", {
        userID: identity.id,
        signal,
        method: "PUT",
        contentType: "application/json",
        body: JSON.stringify({ shared: !profile.detailsShared }),
      });
      if (signal.aborted) return;
      setProfile(value);
      setNotice(
        value.detailsShared
          ? "Your optional profile details are now visible to signed-in members."
          : "Your optional profile details are now hidden from other members.",
      );
    } catch (failure) {
      if (!signal.aborted) setError(failure.message);
    } finally {
      if (!signal.aborted) setSharingBusy(false);
    }
  }

  const change = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }));
    setNotice("");
  };

  function selectCompany(company, createCompany = false) {
    setForm((current) => ({
      ...current,
      currentCompany: company?.name || "",
      currentCompanyId: company?.id || null,
      currentCompanyLogo: company?.logo || null,
      createCompany,
    }));
    setNotice("");
  }

  const renderFiles = (only) =>
    profile && (
      <AccountFiles
        profile={profile}
        userID={identity.id}
        request={request}
        only={only}
        onProfile={setProfile}
        autofill={
          guided
            ? undefined
            : {
                form,
                email: profile.email,
                busy: autofilling,
                disabled: saving || sharing || claimingAlumni,
                onBusyChange: setAutofilling,
                onApply: (suggestions) => {
                  setForm((current) => {
                    const next = applyResumeSuggestions(current, suggestions);
                    if (next.currentCompany !== current.currentCompany) {
                      next.currentCompanyId = null;
                      next.currentCompanyLogo = null;
                      next.createCompany = false;
                    }
                    return next;
                  });
                  setNotice("");
                  setError("");
                },
              }
        }
        onChanged={async (signal) => {
          const value = await request("/profile", {
            userID: identity.id,
            signal,
          });
          if (!signal.aborted) setProfile(value);
        }}
      />
    );

  function renderGuided() {
    const current = STEPS[step];
    const last = step === STEPS.length - 1;
    return (
      <>
        <div className="csc-account-steps">
          <div>
            {STEPS.map((entry, index) => (
              <span
                key={entry.id}
                className={index <= step ? "done" : undefined}
              />
            ))}
          </div>
          <p>
            Step {step + 1} of {STEPS.length}
          </p>
        </div>
        <form onSubmit={next}>
          <fieldset disabled={saving || autofilling}>
            <legend>{current.title}</legend>
            {current.hint && <p className="csc-account-hint">{current.hint}</p>}
            {current.Fields && <current.Fields form={form} change={change} />}
            {last && <PointsLeaderboardFields form={form} change={change} />}
          </fieldset>
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          <div className="csc-account-nav">
            {step > 0 && (
              <button
                type="button"
                className="csc-auth-secondary"
                disabled={saving}
                onClick={() => {
                  setStep(step - 1);
                  setError("");
                  setNotice("");
                }}
              >
                Back
              </button>
            )}
            <button type="submit" disabled={saving}>
              {saving ? "Saving…" : last ? "Finish" : "Next"}
            </button>
          </div>
        </form>
      </>
    );
  }

  function renderEditor() {
    return (
      <>
        <form onSubmit={save}>
          <fieldset
            className="csc-account-editor-group"
            disabled={saving || autofilling}
            aria-label="Edit your profile"
          >
            <fieldset className="csc-account-card">
              <legend>About you</legend>
              <NameFields form={form} change={change} />
            </fieldset>
            <fieldset className="csc-account-card">
              <legend>Education</legend>
              <YearField form={form} change={change} />
              <fieldset className="csc-account-majors">
                <legend>Majors</legend>
                <MajorFields form={form} change={change} />
              </fieldset>
            </fieldset>
            <CareerFields
              form={form}
              change={change}
              profile={profile}
              request={request}
              userID={identity.id}
              selectCompany={selectCompany}
            />
            <fieldset className="csc-account-card csc-account-handles">
              <legend>Profile links</legend>
              <HandleFields form={form} change={change} />
            </fieldset>
            <BioContactFields form={form} change={change} />
            <CommunityFields form={form} change={change} />
            <PointsLeaderboardFields form={form} change={change} />
          </fieldset>
          <div className="csc-account-card csc-account-save">
            <p>
              Save changes across your profile cards. Files and account settings
              save separately.
            </p>
            {error && <p role="alert">{error}</p>}
            {notice && <p role="status">{notice}</p>}
            <button type="submit" disabled={saving || autofilling}>
              {saving ? "Saving…" : "Save profile"}
            </button>
          </div>
        </form>
        <section
          className="csc-account-card csc-account-sharing"
          aria-label="Profile sharing"
        >
          <h2>Profile sharing</h2>
          <p>
            {profile.detailsShared
              ? "Your optional profile details are visible to other signed-in members."
              : "Your optional profile details are hidden from other members."}
          </p>
          <p>
            Your basic member entry remains visible. Sharing includes your
            photo, profile links, career details, bio, website, help offers, and
            contact email if provided. The Members directory never shows your
            Pitt sign-in email or resume.
          </p>
          {JSON.stringify(form) !==
            JSON.stringify(formFromProfile(profile)) && (
            <p>Save your profile changes before changing sharing.</p>
          )}
          <button
            type="button"
            className="csc-auth-secondary"
            disabled={
              sharing ||
              saving ||
              autofilling ||
              !profile.complete ||
              (!profile.detailsShared &&
                JSON.stringify(form) !==
                  JSON.stringify(formFromProfile(profile)))
            }
            onClick={changeSharing}
          >
            {sharing
              ? "Saving…"
              : profile.detailsShared
                ? "Stop sharing my profile details"
                : "Share my profile details"}
          </button>
        </section>
        <section
          className="csc-account-card csc-account-alumni"
          aria-label="Alumni status"
        >
          <div className="csc-account-alumni-icon" aria-hidden="true">
            🎓
          </div>
          <div>
            <h2>Alumni status</h2>
            <p>
              Graduated from Pitt? You can identify yourself as alumni once your
              graduation year is the current year or earlier. This badge appears
              to other signed-in members separately from your sharing choice.
            </p>
            {profile.alumniClaimed && (
              <p>
                {profile.isAlumni
                  ? "You’re marked as alumni."
                  : "Your alumni badge is hidden because your saved graduation year is in the future."}
              </p>
            )}
          </div>
          <button
            type="button"
            className="csc-auth-secondary"
            disabled={
              autofilling ||
              claimingAlumni ||
              (!profile.alumniClaimed &&
                (!profile.graduationYear ||
                  profile.graduationYear >
                    Number(
                      new Intl.DateTimeFormat("en-US", {
                        year: "numeric",
                        timeZone: "America/New_York",
                      }).format(new Date()),
                    )))
            }
            onClick={changeAlumniStatus}
          >
            {claimingAlumni
              ? "Saving…"
              : profile.alumniClaimed
                ? "Remove my alumni status"
                : "Mark me as alumni"}
          </button>
        </section>
        {renderFiles()}
      </>
    );
  }

  return (
    <div
      className={`csc-account${guided === false ? " csc-account--editor" : ""}`}
    >
      <header className="csc-crm-heading">
        <h1>My Account</h1>
        <p>Your profile, files, and account settings.</p>
      </header>
      {loading ? (
        <p role="status">Loading your profile…</p>
      ) : !profile ? (
        <>
          <p role="alert">{error}</p>
          <button onClick={() => setAttempt((value) => value + 1)}>
            Retry
          </button>
        </>
      ) : (
        <>
          <div className="csc-account-card csc-account-summary">
            <div
              className={`csc-account-completion${profile.complete ? " is-complete" : ""}`}
            >
              <strong>
                {profile.complete ? (
                  <>
                    <FontAwesomeIcon icon={faCircleCheck} aria-hidden="true" />{" "}
                    Profile complete
                  </>
                ) : (
                  "Complete your profile"
                )}
              </strong>
              {!profile.complete && !guided && (
                <p>
                  Add your first and last name, graduation year, and at least
                  one major before using the member dashboard.
                </p>
              )}
            </div>
            <p className="csc-account-email">
              Signed in as <strong>{profile.email}</strong>
            </p>
          </div>
          {guided ? renderGuided() : renderEditor()}
          {profile.complete && <PointsProfile identity={identity} />}
        </>
      )}
      {guided === false && profile && (
        <section
          className="csc-account-card csc-account-session"
          aria-label="Account session"
        >
          <div>
            <h2>Account session</h2>
          </div>
          <button
            type="button"
            className="csc-auth-secondary"
            onClick={onLogout}
          >
            Log out
          </button>
        </section>
      )}
    </div>
  );
}
