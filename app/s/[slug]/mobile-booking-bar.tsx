"use client";

// MobileBookingBar (every template): sticky booking bar outside the hero. appears only after the visitor scrolls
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

export default function MobileBookingBar({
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
    let pastHero = false;
    let atBooking = false;
    const update = () => setVisible(pastHero && !atBooking);
    const observer = new IntersectionObserver(
      ([entry]) => {
        // Visible only once the hero has scrolled UP past the
        // viewport; while any of it is on screen the bar stays away.
        pastHero = !entry.isIntersecting
          && entry.boundingClientRect.top < 0;
        update();
      },
      { threshold: 0 },
    );
    observer.observe(hero);
    // Hide again at the booking section itself: the form is there,
    // the bar would only cover its submit button.
    const booking = document.getElementById("booking");
    const bookingObserver = booking
      ? new IntersectionObserver(
          ([entry]) => { atBooking = entry.isIntersecting; update(); },
          { threshold: 0.12 },
        )
      : null;
    if (booking && bookingObserver) bookingObserver.observe(booking);
    return () => {
      observer.disconnect();
      bookingObserver?.disconnect();
    };
  }, []);

  return (
    <>
      <div
        className={`${styles.mobileBar}${visible ? ` ${styles.mobileBarVisible}` : ""}`}
        aria-hidden={!visible}
      >
        <span className={styles.mobileBarText}>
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
