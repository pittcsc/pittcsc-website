import React, { Suspense, useEffect, useState } from "react";

const Lottie = React.lazy(() => import("react-lottie"));

// Simple wrapper component for Lottie
// The destroy error is handled globally in gatsby-browser.js
const SafeLottie = ({ options, className, eventListeners = [] }) => {
  // Render nothing on the first pass, as the static HTML does. A mismatch makes
  // React discard the server-rendered page and render all of it again.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <Lottie
        options={options}
        className={className}
        eventListeners={eventListeners}
      />
    </Suspense>
  );
};

export default SafeLottie;
