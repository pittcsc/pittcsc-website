import { warmApi } from "../lib/auth/warm.mjs";
import React, { useState, useEffect } from "react";
import { Link } from "gatsby";
import { useAuth } from "./auth/AuthProvider";

import logo from "../images/hero_image.png";

import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";

import { faBars, faTimes } from "@fortawesome/free-solid-svg-icons";

import { motion } from "framer-motion";

function Header({ title }) {
  const auth = useAuth();
  const [nav, setNav] = useState(false);
  const [shadow, setShadow] = useState(false);

  const handleScroll = () => {
    if (window) {
      const currentScrollPos = window.pageYOffset;
      if (currentScrollPos > 0) {
        setShadow(true);
      } else {
        setShadow(false);
      }
    }
  };

  useEffect(() => {
    if (window) {
      window.addEventListener(`scroll`, handleScroll);
    }
    return () => {
      window.removeEventListener(`scroll`, handleScroll);
    };
  }, []);

  return (
    <header
      className={`mx-auto w-full p-4 header-max-width transition-shadow ${
        nav || shadow ? "shadow-md" : "shadow-none"
      } md:shadow-none md:w-10/12 md:p-0 md:py-4 fixed bg-white z-30 md:relative md:bg-none md:flex md:justify-between md:items-center md:text-center`}
    >
      <div className="flex items-center justify-between mx-auto md:block md:mx-0">
        <Link to="/">
          <img
            src={logo}
            alt="CSC at Pitt Logo"
            className="relative w-12"
            width={64}
          />
        </Link>

        <button
          className={`cursor-pointer md:hidden z-40 focus:outline-none 
          `}
          onClick={() => setNav(!nav)}
          aria-label="Home"
        >
          {nav ? (
            <FontAwesomeIcon icon={faTimes} className="text-xl" />
          ) : (
            <FontAwesomeIcon icon={faBars} className="text-xl" />
          )}
        </button>
      </div>
      <nav
        className={`transition-all relative bg-white pointer-events-none max-h-0 opacity-0 ${
          nav ? "nav-max-height opacity-100 p-4 pointer-events-auto" : ""
        } md:max-h-full md:bg-none md:opacity-100 md:pointer-events-auto`}
      >
        <ul
          className={`flex flex-col justify-center items-center space-y-2 md:flex-row md:items-center md:gap-3 lg:gap-8 md:space-y-0`}
        >
          <li className="py-2 md:py-0">
            <Link to="/">
              <div className="group relative w-full text-center text-lg font-bold md:text-base">
                Home
                <svg
                  className={`svg-underline absolute bottom-0 left-1/2 mx-auto w-full opacity-0 group-hover:opacity-100 transform-gpu -translate-x-1/2 transition ${
                    title === "home" && "opacity-100"
                  }`}
                  viewBox="0 0 479 20"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M2.5 11.4996C106.5 -17.5 411.5 37.9996 476 7.49968" />
                </svg>
              </div>
            </Link>
          </li>
          <li className="py-2 md:py-0">
            <Link to="/about">
              <div className="group relative w-full text-center text-lg font-bold md:text-base">
                About Us
                <svg
                  className={`svg-underline absolute bottom-0 left-1/2 mx-auto w-full opacity-0 group-hover:opacity-100 transform-gpu -translate-x-1/2 transition ${
                    title === "about" && "opacity-100"
                  }`}
                  viewBox="0 0 479 20"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M2.5 11.4996C106.5 -17.5 411.5 37.9996 476 7.49968" />
                </svg>
              </div>
            </Link>
          </li>
          <li className="py-2 md:py-0">
            <Link to="/initiatives">
              <div className="group relative w-full text-center text-lg font-bold md:text-base">
                Initiatives
                <svg
                  className={`svg-underline absolute bottom-0 left-1/2 mx-auto w-full opacity-0 group-hover:opacity-100 transform-gpu -translate-x-1/2 transition ${
                    title === "initiatives" && "opacity-100"
                  }`}
                  viewBox="0 0 479 20"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M2.5 11.4996C106.5 -17.5 411.5 37.9996 476 7.49968" />
                </svg>
              </div>
            </Link>
          </li>
          <li className="py-2 md:py-0">
            <a
              href="https://pittcs.wiki/"
              target="_blank"
              rel="noreferrer noopener"
            >
              <div className="group relative w-full text-center text-lg font-bold md:text-base">
                Wiki
                <svg
                  className={`svg-underline absolute bottom-0 left-1/2 mx-auto w-full opacity-0 group-hover:opacity-100 transform-gpu -translate-x-1/2 transition ${
                    title === "wiki" && "opacity-100"
                  }`}
                  viewBox="0 0 479 20"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M2.5 11.4996C106.5 -17.5 411.5 37.9996 476 7.49968" />
                </svg>
              </div>
            </a>
          </li>
          <li className="py-2 md:py-0">
            <Link to="/sponsors">
              <div className="group relative w-full text-center text-lg font-bold md:text-base">
                Sponsors
                <svg
                  className={`svg-underline absolute bottom-0 left-1/2 mx-auto w-full opacity-0 group-hover:opacity-100 transform-gpu -translate-x-1/2 transition ${
                    title === "sponsors" && "opacity-100"
                  }`}
                  viewBox="0 0 479 20"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M2.5 11.4996C106.5 -17.5 411.5 37.9996 476 7.49968" />
                </svg>
              </div>
            </Link>
          </li>
          <li className="py-2 md:py-0">
            <a
              href="https://steelhacks.org/"
              target="_blank"
              rel="noreferrer noopener"
            >
              <div className="group relative w-full text-center text-lg font-bold md:text-base">
                SteelHacks
                <svg
                  className="svg-underline absolute bottom-0 left-1/2 mx-auto w-full opacity-0 group-hover:opacity-100 transform-gpu -translate-x-1/2 transition"
                  viewBox="0 0 479 20"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path d="M2.5 11.4996C106.5 -17.5 411.5 37.9996 476 7.49968" />
                </svg>
              </div>
            </a>
          </li>
          <li>
            <motion.div whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }}>
              <Link
                onPointerEnter={warmApi}
                onFocus={warmApi}
                to={auth.status === "authenticated" ? "/dashboard" : "/login"}
                className="block px-4 py-2 w-44 md:w-36 lg:w-auto text-center text-white text-lg font-bold bg-primary rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 hover:shadow-lg shadow-md transition md:text-base"
              >
                {auth.status === "authenticated"
                  ? "Upcoming Events"
                  : "Sign in"}
              </Link>
            </motion.div>
          </li>
        </ul>
      </nav>
    </header>
  );
}

export default Header;
