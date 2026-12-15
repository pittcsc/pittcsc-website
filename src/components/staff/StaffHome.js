import React from "react";
import { Link } from "gatsby";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRight } from "@fortawesome/free-solid-svg-icons";
import { staffToolPath, staffTools } from "../../lib/staff/tools.mjs";
import { toolViews } from "./tools";

export default function StaffHome() {
  return (
    <section className="csc-staff csc-staff-home">
      <header className="csc-crm-heading">
        <h1>Staff Dashboard</h1>
      </header>
      <ul className="csc-staff-tools">
        {staffTools
          .filter((tool) => toolViews[tool.slug])
          .map((tool) => (
            <li key={tool.slug} className="csc-staff-tool">
              <div className="csc-staff-tool-top" aria-hidden="true">
                <span className="csc-staff-tool-icon">
                  <FontAwesomeIcon icon={toolViews[tool.slug].icon} />
                </span>
                <FontAwesomeIcon icon={faArrowRight} />
              </div>
              <h2>
                {/* Stretched over the whole card so the card is the target. */}
                <Link to={staffToolPath(tool.slug)}>{tool.title}</Link>
              </h2>
              <p>{tool.description}</p>
            </li>
          ))}
      </ul>
    </section>
  );
}
