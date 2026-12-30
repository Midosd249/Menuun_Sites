"use client";

// Majlis sticky booking bar: appears only after the visitor scrolls
// past the hero (independent visual review 2026-12-30 — a bar over
// the hero duplicates its own booking buttons). The floating AI
// launcher keeps its constant 96px phone lift (globals.css), which
// clears this 77px bar; a resting-low launcher covered the hero
// WhatsApp button in QA shots, so it does not move.
// Initial state is hidden (server-rendered that way): no flash, and
// with no JS the hero's own booking buttons remain the path.
import { useEffect, useState } from "react";
import styles from "./public-salon.module.css";
import SalonAiAssistant from "./ai-assistant";

type Props = {
  slug: string;
  language: "ar" | "en";
  salonName: string;
  barSubtext: string;
  bookHref: string;
  bookLabel: string;
  bookExternal: boolean;
};

export default function MajlisFloatingBar({
  slug, language, salonName, barSubtext, bookHref, bookLabel, bookExternal,
}: Props) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const hero = document.getElementById("home");
    if (!hero || typeof IntersectionObserver === "undefined") {
      // No hero to observe (should not happen): keep the bar available
      // rather than losing the booking path on phones.
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        // Visible only once the hero has scrolled UP past the viewport;
        // while any of it is on screen (or below it) the bar stays away.
        setVisible(!entry.isIntersecting && entry.boundingClientRect.top < 0);
      },
      { threshold: 0 },
    );
    observer.observe(hero);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div
        className={`${styles.majlisBar}${visible ? ` ${styles.majlisBarVisible}` : ""}`}
        aria-hidden={!visible}
      >
        <span className={styles.majlisBarText}>
          <strong>{salonName}</strong>
          <small>{barSubtext}</small>
        </span>
        <a
          href={bookHref}
          tabIndex={visible ? 0 : -1}
          target={bookExternal ? "_blank" : undefined}
          rel={bookExternal ? "noreferrer" : undefined}
        >
          {bookLabel}
        </a>
      </div>
      <SalonAiAssistant slug={slug} language={language} />
    </>
  );
}
