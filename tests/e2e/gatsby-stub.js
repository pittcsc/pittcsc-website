import React from "react";

export function navigate(to) {
  window.__pointClaimsNavigate?.(to);
}

export function Link({ to, children, onClick, ...props }) {
  return React.createElement(
    "a",
    {
      ...props,
      href: to,
      onClick(event) {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          event.button !== 0
        ) {
          return;
        }
        if (typeof to === "string" && to.startsWith("/dashboard/members/")) {
          event.preventDefault();
          window.__pointClaimsMember?.(to);
        }
      },
    },
    children,
  );
}
