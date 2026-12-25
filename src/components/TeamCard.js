import React, { useState } from "react";
import Modal from "./Modal";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPaperPlane } from "@fortawesome/free-regular-svg-icons";
import { faLinkedin } from "@fortawesome/free-brands-svg-icons";
import { motion, AnimatePresence } from "framer-motion";

function getInitials(name = "") {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("");
}

function TeamAvatar({ image, portrait, name, className }) {
  if (image) {
    // Without a resized portrait, the original still works.
    const { sources = [], fallback } = portrait?.images || {
      fallback: { src: image },
    };
    // "contents" keeps the img itself as the layout child of the card.
    return (
      <picture className="contents">
        {sources.map(({ type, srcSet }) => (
          <source
            key={type}
            type={type}
            srcSet={srcSet}
            sizes={fallback.sizes}
          />
        ))}
        <img
          className={`${className} object-cover object-center`}
          loading="lazy"
          decoding="async"
          width={192}
          height={192}
          src={fallback.src}
          srcSet={fallback.srcSet}
          sizes={fallback.sizes}
          alt={`Portrait of ${name}`}
        />
      </picture>
    );
  }
  return (
    <div
      className={`${className} flex items-center justify-center bg-primary text-white text-4xl font-bold select-none`}
      aria-label={`Portrait of ${name}`}
    >
      {getInitials(name)}
    </div>
  );
}

function TeamCard({
  bio,
  image,
  portrait,
  name,
  title,
  linkedIn,
  email,
  compact = false,
}) {
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <>
      <AnimatePresence mode="wait">
        {modalOpen && (
          <Modal open={modalOpen} onClose={() => setModalOpen(false)}>
            <div className="flex flex-col items-center justify-center px-4 py-8 max-w-5xl bg-gray-100 rounded-2xl space-x-8 md:flex-row md:p-8">
              <TeamAvatar
                image={image}
                portrait={portrait}
                name={name}
                className="mx-auto w-48 h-48 rounded-full shadow-md"
              />
              <figcaption className="max-w-lg text-left">
                <div className="pt-4 text-xl font-medium md:text-xl lg:text-2xl">
                  {name}
                </div>
                <div className="text-sm">{title}</div>
                <div className="my-4 whitespace-pre-line text-sm leading-relaxed">
                  {bio}
                </div>
                <div className="flex items-center justify-start space-x-8">
                  {linkedIn && (
                    <motion.a
                      whileHover={{ scale: 1.1 }}
                      whileTap={{ scale: 0.9 }}
                      href={linkedIn}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center text-3xl"
                    >
                      <FontAwesomeIcon icon={faLinkedin} />
                    </motion.a>
                  )}
                  {email && (
                    <motion.a
                      whileHover={{ scale: 1.1 }}
                      whileTap={{ scale: 0.9 }}
                      href={`mailto:${email}`}
                      rel="noopener noreferrer"
                      className="flex items-center justify-center text-3xl"
                    >
                      <FontAwesomeIcon icon={faPaperPlane} />
                    </motion.a>
                  )}
                </div>
              </figcaption>
            </div>
          </Modal>
        )}
      </AnimatePresence>
      <div
        className={`relative bg-gray-100 rounded-2xl focus:outline-none hover:shadow-lg shadow-md ${
          bio !== undefined ? "cursor-pointer" : "cursor-default"
        } transform-gpu hover:scale-105 active:scale-95 transition ${
          compact ? "p-6 pb-10 w-56" : "p-8 w-64 md:w-72"
        }`}
        onClick={bio ? () => setModalOpen(true) : undefined}
        onKeyDown={
          bio
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setModalOpen(true);
                }
              }
            : undefined
        }
        role={bio ? "button" : undefined}
        tabIndex={bio ? 0 : undefined}
      >
        <TeamAvatar
          image={image}
          portrait={portrait}
          name={name}
          className={`mx-auto rounded-full shadow-md overflow-hidden ${
            compact ? "-mt-14 w-36 h-36" : "-mt-16 w-48 h-48"
          }`}
        />
        <figcaption className="text-center">
          <div
            className={`pt-4 font-medium ${compact ? "text-base md:text-lg" : "text-lg md:text-xl"}`}
          >
            {name}
          </div>
          <div className="px-2 text-xs">{title}</div>
        </figcaption>
        {linkedIn && (
          <motion.a
            whileHover={{ scale: 1.1 }}
            whileTap={{ scale: 0.9 }}
            href={linkedIn}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${name} on LinkedIn`}
            onClick={(e) => e.stopPropagation()}
            className={`absolute flex items-center justify-center ${compact ? "bottom-3 left-4 text-xl" : "bottom-4 left-4 text-2xl"}`}
          >
            <FontAwesomeIcon icon={faLinkedin} />
          </motion.a>
        )}
        {email && (
          <motion.a
            whileHover={{ scale: 1.1 }}
            whileTap={{ scale: 0.9 }}
            href={`mailto:${email}`}
            rel="noopener noreferrer"
            aria-label={`Email ${name}`}
            onClick={(e) => e.stopPropagation()}
            className={`absolute ${compact ? "bottom-3 right-4 text-xl" : "bottom-4 right-4 text-2xl"}`}
          >
            <FontAwesomeIcon icon={faPaperPlane} />
          </motion.a>
        )}
      </div>
    </>
  );
}

export default TeamCard;
