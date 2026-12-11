// Pure rules for the invitation to share a resume for review. The API decides
// who is asked (`resumeSharePrompt`); this only picks what the dialog offers.

export const RESUME_MAX_BYTES = 10 * 1024 * 1024;

// "share": one press shares the resume already on file.
// "upload": the member has no resume yet, so the press opens a file picker.
// null: nothing to ask.
export function promptStep(profile) {
  if (!profile?.resumeSharePrompt || !profile.complete) return null;
  return profile.hasResume ? "share" : "upload";
}

// Returns a message for a file the API would reject, or "" when it can be sent.
export function resumeFileProblem(file) {
  if (!file) return "Choose a PDF to upload.";
  const pdf =
    file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  if (!pdf) return "Your resume needs to be a PDF.";
  if (file.size > RESUME_MAX_BYTES) return "Choose a PDF up to 10 MB.";
  return "";
}
