import React, { Suspense, lazy } from "react";

// A tab left open across a deployment can ask for a file that no longer exists.
function LoadError({ open }) {
  return open ? (
    <div role="alert">
      <p>We couldn't load the resume review. Please try again.</p>
      <button type="button" onClick={() => window.location.reload()}>
        Reload page
      </button>
    </div>
  ) : null;
}

// The workspace is larger than the member pages that open it, so they show
// without it. The dashboard fetches it soon after they do.
const Modal = lazy(() =>
  import("./ResumeReviewModal").catch(() => ({ default: LoadError })),
);

export default function ResumeReviewModalLazy(props) {
  return (
    <Suspense fallback={null}>
      <Modal {...props} />
    </Suspense>
  );
}
