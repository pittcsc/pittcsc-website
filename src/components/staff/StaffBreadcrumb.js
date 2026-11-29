import React from "react";
import { Link } from "gatsby";
import { STAFF_BASE } from "../../lib/staff/tools.mjs";

export default function StaffBreadcrumb({ current, onLeave, children }) {
  return (
    <nav className="csc-staff-breadcrumb" aria-label="Breadcrumb">
      <ol>
        <li>
          <Link to={STAFF_BASE} onClick={onLeave}>
            Staff Dashboard
          </Link>
        </li>
        {children && <li>{children}</li>}
        <li aria-current="page">{current}</li>
      </ol>
    </nav>
  );
}
