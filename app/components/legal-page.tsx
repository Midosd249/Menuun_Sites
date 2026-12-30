import Link from "next/link";
import {
  LEGAL_LINKS, SUPPORT_HOURS, SUPPORT_WHATSAPP_DISPLAY,
  supportMessage, supportWhatsAppUrl,
} from "@/lib/support.mjs";
import styles from "./legal-page.module.css";

export type LegalSection = { heading: string; body: string[] };
export type LegalDoc = {
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
};

// Shared shell for /privacy, /terms, /refunds. Arabic is the default;
// ?lang=en renders the English text. These are operational drafts
// written to match how the product actually behaves — they are not
// legal advice and should be reviewed by a lawyer before scale-up.
export default function LegalPage({
  doc, english, path,
}: {
  doc: LegalDoc; english: boolean; path: string;
}) {
  const lang = english ? "en" : "ar";
  return (
    <main dir={english ? "ltr" : "rtl"} lang={lang} className={styles.page}>
      <header className={styles.header}>
        <Link href="/" className={styles.brand} aria-label="Menuun home">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={english
              ? "/assets/brand/menuun/final/menuun-logo-en.svg"
              : "/assets/brand/menuun/final/menuun-logo-ar.svg"}
            alt="Menuun" width={132} height={48}
          />
        </Link>
        <Link
          href={`${path}?lang=${english ? "ar" : "en"}`}
          className={styles.langToggle}
        >
          {english ? "العربية" : "English"}
        </Link>
      </header>

      <article className={styles.article}>
        <h1>{doc.title}</h1>
        <p className={styles.updated}>{doc.updated}</p>
        <p className={styles.intro}>{doc.intro}</p>
        {doc.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.body.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </section>
        ))}

        <section className={styles.contact}>
          <h2>{english ? "Contact us" : "تواصل معنا"}</h2>
          <p>
            {english
              ? `WhatsApp support: ${SUPPORT_WHATSAPP_DISPLAY}. ${SUPPORT_HOURS.en}`
              : `دعم واتساب: ${SUPPORT_WHATSAPP_DISPLAY}. ${SUPPORT_HOURS.ar}`}
          </p>
          <a
            className={styles.supportButton}
            href={supportWhatsAppUrl(supportMessage(lang))}
            target="_blank" rel="noopener noreferrer"
          >
            {english ? "Message support on WhatsApp" : "راسل الدعم عبر واتساب"}
          </a>
        </section>
      </article>

      <footer className={styles.footer}>
        <nav aria-label={english ? "Legal pages" : "الصفحات القانونية"}>
          {LEGAL_LINKS.map((link) => (
            <Link
              key={link.href}
              href={english ? `${link.href}?lang=en` : link.href}
              aria-current={link.href === path ? "page" : undefined}
            >
              {english ? link.en : link.ar}
            </Link>
          ))}
          <Link href="/">{english ? "Home" : "الرئيسية"}</Link>
        </nav>
        <small>© {new Date().getFullYear()} Menuun</small>
      </footer>
    </main>
  );
}
