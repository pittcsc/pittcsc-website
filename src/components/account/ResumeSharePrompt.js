import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "gatsby";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleCheck, faFileLines } from "@fortawesome/free-solid-svg-icons";
import { getAuthClient } from "../../lib/auth/client";
import { createAccountClient } from "../../lib/account/client.mjs";
import {
  promptStep,
  resumeFileProblem,
} from "../../lib/account/resume-share-prompt.mjs";
import "../../styles/resume-share-prompt.scss";

// Asks members who joined before resume reviews existed to share a resume.
// The API decides who is asked; this renders nothing for everyone else.
export default function ResumeSharePrompt({ identity }) {
  const [step, setStep] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const dialog = useRef(null);
  const picker = useRef(null);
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
    request("/profile", { userID: identity.id, signal: controller.signal })
      .then((profile) => {
        if (!controller.signal.aborted) setStep(promptStep(profile));
      })
      // The invitation is optional: a failed lookup must not get in the way.
      .catch(() => {});
    return () => controller.abort();
  }, [identity.id, request]);

  useEffect(() => {
    const node = dialog.current;
    if (!step || !node || node.open) return;
    node.showModal();
    // Start on the dialog, not on a button: Enter must not share by accident.
    node.focus();
  }, [step]);

  const answer = (action) =>
    request("/profile/resume-share-prompt", {
      userID: identity.id,
      signal: lifetime.current.signal,
      method: "PUT",
      contentType: "application/json",
      body: JSON.stringify({ action }),
    });

  async function run(label, work) {
    if (busy) return;
    setBusy(label);
    setError("");
    try {
      await work();
    } catch (failure) {
      if (!lifetime.current.signal.aborted) setError(failure.message);
    } finally {
      if (!lifetime.current.signal.aborted) setBusy("");
    }
  }

  const share = () =>
    run("share", async () => {
      await answer("share");
      setStep("done");
    });

  const upload = (file) =>
    run("upload", async () => {
      const problem = resumeFileProblem(file);
      if (problem) throw new Error(problem);
      await request("/profile/resume", {
        userID: identity.id,
        signal: lifetime.current.signal,
        method: "PUT",
        body: file,
        contentType: "application/pdf",
        responseType: "empty",
      });
      await answer("share");
      setStep("done");
    });

  const notNow = () =>
    run("dismiss", async () => {
      await answer("dismiss");
      setStep(null);
    });

  if (!step) return null;
  const done = step === "done";

  return (
    <dialog
      ref={dialog}
      className="csc-resume-prompt"
      tabIndex={-1}
      aria-labelledby="csc-resume-prompt-title"
      // Escape closes it for this visit only; the question stays open until answered.
      onClose={() => setStep(null)}
    >
      <div className="csc-resume-prompt-icon" aria-hidden="true">
        <FontAwesomeIcon icon={done ? faCircleCheck : faFileLines} />
      </div>
      {done ? (
        <>
          <h2 id="csc-resume-prompt-title">Your resume is shared</h2>
          <p>Members can now leave comments on it.</p>
          <div className="csc-resume-prompt-actions">
            <Link
              className="csc-resume-prompt-primary"
              to="/dashboard/resume-reviews"
              onClick={() => setStep(null)}
            >
              See resume reviews
            </Link>
            <button
              type="button"
              className="csc-resume-prompt-quiet"
              onClick={() => setStep(null)}
            >
              Close
            </button>
          </div>
        </>
      ) : (
        <>
          <h2 id="csc-resume-prompt-title">Want feedback on your resume?</h2>
          <p>
            {step === "share"
              ? "Resume reviews are new. Share your resume and other members can leave comments on it."
              : "Resume reviews are new. Upload your resume and other members can leave comments on it."}
          </p>
          <p className="csc-resume-prompt-note">
            Sharing also shows the profile details you added to signed-in
            members. You can turn it off in My Account.
          </p>
          {error && (
            <p className="csc-resume-prompt-error" role="alert">
              {error}
            </p>
          )}
          <div className="csc-resume-prompt-actions">
            {step === "share" ? (
              <button
                type="button"
                className="csc-resume-prompt-primary"
                disabled={Boolean(busy)}
                onClick={share}
              >
                {busy === "share" ? "Sharing…" : "Share my resume"}
              </button>
            ) : (
              <>
                <input
                  ref={picker}
                  type="file"
                  accept="application/pdf,.pdf"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void upload(file);
                  }}
                />
                <button
                  type="button"
                  className="csc-resume-prompt-primary"
                  disabled={Boolean(busy)}
                  onClick={() => picker.current?.click()}
                >
                  {busy === "upload" ? "Uploading…" : "Upload and share"}
                </button>
              </>
            )}
            <button
              type="button"
              className="csc-resume-prompt-quiet"
              disabled={Boolean(busy)}
              onClick={notNow}
            >
              Not at this time
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
