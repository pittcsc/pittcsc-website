// Pure rules for the resume-only sharing choice. The API enforces visibility;
// this only picks what the member is shown and offered.

// "none": no resume on file, so there is nothing to share or withdraw.
// "off": the member took the resume off review.
// "profile-hidden": resume sharing is on, but profile sharing is off, and a
//   resume is open for review only while both are on.
// "open": other members can see and review the resume.
export function resumeSharingState(profile) {
  if (!profile?.hasResume) return "none";
  if (profile.resumeShared === false) return "off";
  return profile.detailsShared ? "open" : "profile-hidden";
}
