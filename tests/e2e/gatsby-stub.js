import React from "react";

export function navigate(to) {
  window.__pointClaimsNavigate?.(to);
}

export function Link({ to, children, ...props }) {
  return React.createElement("a", { href: to, ...props }, children);
}
