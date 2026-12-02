import React, { useEffect } from "react";
import { officerList } from "../components/data";
import { initiativeLeadList } from "../components/data";
import { hotjar } from "react-hotjar";
import ReactGA from "react-ga";
import { motion } from "framer-motion";
import FallReport from "../downloads/gbm-fall-2022.pdf";

import Layout from "../layouts/layout";
import TeamCard from "../components/TeamCard";
import { StaticImage } from "gatsby-plugin-image";
import { CLUB_POSITIONING, CLUB_STATS } from "../lib/site/stats.mjs";
import { PAGE_SEO } from "../lib/site/seo.mjs";

const AboutPage = () => {
  useEffect(() => {
    hotjar.initialize(2276434, 6);
    ReactGA.initialize("UA-58446605-1");
    ReactGA.pageview("/about");
  }, []);

  return (
    <Layout
      title={PAGE_SEO.about.title}
      description={PAGE_SEO.about.description}
      header="about"
    >
      <motion.div
        className="overflow-hidden"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <div className="mt-24 my-8 min-h-screen space-y-16 lg:space-y-20 xl:my-20">
          <section className="container mx-auto flex w-full flex-col items-center px-4 sm:px-6">
            <div className="flex w-full max-w-4xl flex-col items-center space-y-8">
              <div className="flex flex-col items-center space-y-4">
                <h1 className="relative z-10 w-full text-center text-4xl font-bold lg:text-6xl">
                  About the Club
                  <svg
                    className="svg-underline relative z-10 mx-auto w-64 lg:w-full"
                    viewBox="0 0 422 12"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <motion.path
                      initial={{
                        pathLength: 0,
                        opacity: 0,
                      }}
                      animate={{
                        pathLength: 1,
                        opacity: 1,
                      }}
                      transition={{
                        delay: 0.2,
                        duration: 0.8,
                      }}
                      d="M3 9C118.957 4.47226 364.497 -1.86658 419 9"
                    />
                  </svg>
                </h1>
                <p className="max-w-2xl text-center text-base leading-relaxed text-slate-600">
                  {CLUB_POSITIONING.summarySentence}
                </p>
              </div>

              <div
                className="w-full overflow-hidden rounded-2xl shadow-lg"
                style={{ aspectRatio: "16 / 7" }}
              >
                <StaticImage
                  src="../images/csc_auditorium_2024.jpg"
                  alt="CSC General Body Meeting"
                  className="h-full w-full"
                  imgClassName="h-full w-full object-cover object-center"
                  placeholder="blurred"
                />
              </div>

              <div className="grid w-full grid-cols-1 gap-6 sm:grid-cols-2 lg:gap-8">
                <div className="flex h-36 flex-col items-center justify-center rounded-2xl bg-primary p-6 shadow-md lg:h-44">
                  <span className="text-white text-6xl font-bold lg:text-7xl">
                    {CLUB_STATS.members.value}
                  </span>
                  <span className="mt-1 text-white text-lg lg:text-xl">
                    Members
                  </span>
                </div>
                <div className="flex h-36 flex-col items-center justify-center rounded-2xl bg-primary p-6 shadow-md lg:h-44">
                  <span className="text-white text-6xl font-bold lg:text-7xl">
                    {CLUB_STATS.eventsPerYear.about}
                  </span>
                  <span className="mt-1 text-white text-lg lg:text-xl">
                    Events
                  </span>
                </div>
              </div>
            </div>
          </section>
          <div className="w-screen bg-gradient-to-r from-primary to-blue-800">
            <section className="container mx-auto flex w-full flex-col items-center justify-center px-6 py-16 lg:py-20">
              <div className="mx-auto max-w-3xl text-center">
                <h2 className="mx-auto mb-6 max-w-xl text-white text-2xl font-bold lg:text-4xl xl:text-5xl">
                  Supporting Tech at Pitt
                  <svg
                    className="mx-auto my-2 w-64 sm:w-80"
                    viewBox="0 0 470 12"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M467 9.00001C323.851 9.00006 37.5532 -4.49999 3.00001 8.99995"
                      stroke="#FFB81C"
                      strokeWidth="5"
                      strokeLinecap="round"
                    />
                  </svg>
                </h2>
                <p className="text-white text-base leading-loose">
                  The Computer Science Club at Pitt, shortened as CSC at Pitt,
                  is the largest and premier technology-related student
                  organization at the University of Pittsburgh.
                </p>
                <p className="mt-4 text-white text-base leading-loose">
                  Open to all majors, we host a variety of events that help us
                  build a welcoming and inclusive community of motivated
                  students interested in fields such as computer science,
                  information science, digital design, and much more.
                </p>
              </div>
            </section>
          </div>
          <section className="container flex flex-col items-center justify-center mx-auto w-full">
            <h2 className="mb-8 mt-4 max-w-lg text-2xl font-bold lg:text-5xl">
              The Officers
            </h2>
            <div className="grid gap-24 2xl:gap-32 grid-cols-1 my-8 md:grid-cols-2 lg:grid-cols-3">
              {officerList.map(
                ({ name, title, linkedIn, email, image, bio }) => (
                  <TeamCard
                    image={image}
                    name={name}
                    title={title}
                    linkedIn={linkedIn}
                    email={email}
                    bio={bio}
                    key={name}
                  />
                )
              )}
            </div>
          </section>
          <section className="container flex flex-col items-center justify-center mx-auto w-full">
            <h2 className="mb-8 mt-4 max-w-lg text-2xl font-bold lg:text-5xl">
              The Initiative Leads
            </h2>
            <div className="grid gap-20 lg:gap-8 xl:gap-10 grid-cols-1 mt-16 mb-8 sm:grid-cols-2 lg:grid-cols-4">
              {initiativeLeadList.map(
                ({ name, title, linkedIn, email, image, bio }) => (
                  <TeamCard
                    image={image}
                    name={name}
                    title={title}
                    linkedIn={linkedIn}
                    email={email}
                    bio={bio}
                    compact
                    key={name}
                  />
                )
              )}
            </div>
            <p className="mt-8 text-center text-xs text-slate-500">
              <a href="/about.md" className="underline hover:text-primary">
                Plain-text version (/about.md)
              </a>
              {" · "}
              <a href="/llms.txt" className="underline hover:text-primary">
                Machine-readable summary (/llms.txt)
              </a>
            </p>
          </section>
        </div>
      </motion.div>
    </Layout>
  );
};

export default AboutPage;
