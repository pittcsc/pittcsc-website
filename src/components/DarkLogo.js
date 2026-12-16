import React from "react";
import logo from "../images/logo-white-outline.png";

export default function DarkLogo(props) {
  return (
    <svg
      viewBox="169 131 517 413"
      width={64}
      height={51}
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {/* Frame the artwork without the original PNG's transparent margins. */}
      <image href={logo} width={815} height={855} />
    </svg>
  );
}
