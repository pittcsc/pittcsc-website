import { useEffect, useState, useSyncExternalStore } from "react";

// Allow a full-size tablet while keeping short phone viewports out of the workspace.
const reviewViewport = "(min-width: 768px) and (min-height: 600px)";

export const resumeReviewViewportMessage =
  "Please sign in to desktop or expand your screen.";

function subscribe(onChange) {
  const media = window.matchMedia(reviewViewport);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getSnapshot() {
  return window.matchMedia(reviewViewport).matches;
}

export function useResumeReviewViewport() {
  const fits = useSyncExternalStore(subscribe, getSnapshot, () => null);
  const [hasFit, setHasFit] = useState(false);
  // Keep an opened workspace mounted on resize so review drafts survive.
  useEffect(() => {
    if (fits) setHasFit(true);
  }, [fits]);
  return { fits, hasFit: fits === true || hasFit };
}
