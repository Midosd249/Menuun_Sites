"use client";

// Below-the-fold interactive homepage sections (booking simulation +
// template showcase), lazy-loaded via next/dynamic from app/page.tsx
// to keep the marketing first load lean. Copy still lives in
// app/page.tsx and arrives via props; the simulation sends nothing.

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpLeft, Check } from "lucide-react";
import type { HomeCopy } from "./page";
import styles from "./marketing.module.css";
import lazyStyles from "./home-lazy.module.css";

const simCopy = {
  ar: {
  simKicker: "جرّب بنفسك — محاكاة تفاعلية",
  simTitle: "احجز كما سيحجز عميلك، في ثلاث لمسات",
  simLead: "محاكاة توضيحية داخل هذه الصفحة ببيانات نموذجية: اختر الخدمة وعدد الأشخاص والوقت، وشاهد كيف يبدو تأكيد الحجز. الحجز الجماعي الحقيقي في Menuun يستوعب من شخصين إلى ستة في موعد واحد.",
  simSteps: ["الخدمة", "عدد الأشخاص", "الوقت"],
  simServices: [["قص شعر + لحية", "٤٥ دقيقة"], ["حلاقة كلاسيكية", "٣٠ دقيقة"], ["تصفيف وعناية", "٦٠ دقيقة"]],
  simTimes: ["10:00", "11:30", "13:00", "16:30"],
  simPartySingle: "حجز فردي",
  simPartyGroup: (n: number) => `حجز جماعي · ${n} أشخاص في موعد واحد`,
  simSummary: "ملخص الحجز",
  simPeople: (n: number) => (n === 1 ? "شخص واحد" : `${n} أشخاص`),
  simConfirm: "تأكيد الحجز (محاكاة)",
  simDoneTitle: "تم! هكذا يصل الحجز إلى صالونك",
  simDoneNote: "محاكاة توضيحية فقط — لم يُنشأ أي حجز حقيقي ولم تُرسل أي بيانات. في صالونك الحقيقي يصل هذا الحجز إلى تقويمك مع إشعار Push، ويصل عميلك رابط إدارة آمن لموعدِه.",
  simReset: "جرّب مرة أخرى",
  simDemo: "جرّب الحجز الفعلي في المثال الحي",
    simStageNote: "المعاينة توضيحية وليست بيانات صالون حقيقي.",
  },
  en: {
  simKicker: "Try it yourself — interactive simulation",
  simTitle: "Book the way your client will, in three taps",
  simLead: "An illustrative simulation on this page with sample content: pick a service, party size and time, and see how a booking confirmation feels. Real group booking in Menuun seats 2 to 6 people in one appointment.",
  simSteps: ["Service", "Party size", "Time"],
  simServices: [["Haircut + beard", "45 min"], ["Classic shave", "30 min"], ["Styling & care", "60 min"]],
  simTimes: ["10:00", "11:30", "13:00", "16:30"],
  simPartySingle: "Solo booking",
  simPartyGroup: (n: number) => `Group booking · ${n} people, one appointment`,
  simSummary: "Booking summary",
  simPeople: (n: number) => (n === 1 ? "1 person" : `${n} people`),
  simConfirm: "Confirm booking (simulation)",
  simDoneTitle: "Done! This is how a booking reaches your salon",
  simDoneNote: "Illustrative simulation only — no real booking was created and no data was sent. In your real salon this booking lands in your calendar with a Push alert, and your client receives a secure manage link for their appointment.",
  simReset: "Try again",
  simDemo: "Try real booking in the live example",
    simStageNote: "This preview is illustrative and contains no real salon data.",
  },
} as const;


export function BookingSimulation({ lang }: { lang: "ar" | "en" }) {
  const t = simCopy[lang];
  const [simService, setSimService] = useState(0);
  const [simParty, setSimParty] = useState(4);
  const [simTime, setSimTime] = useState(1);
  const [simDone, setSimDone] = useState(false);
  return (
    <section className={styles.section} id="try-booking" data-section="try-booking">
          <div className={styles.wrap}>
            <div className={`${styles.head} ${styles.headCenter}`}>
              <p className={styles.kicker}>{t.simKicker}</p>
              <h2>{t.simTitle}</h2>
              <p>{t.simLead}</p>
            </div>
            <div className={lazyStyles.sim}>
              <div className={lazyStyles.simSteps}>
                <fieldset>
                  <legend><b aria-hidden="true">1</b>{t.simSteps[0]}</legend>
                  <div className={lazyStyles.simOptions}>
                    {t.simServices.map(([name, duration], index) => (
                      <button key={name} type="button" aria-pressed={simService === index}
                        className={simService === index ? lazyStyles.simOn : undefined}
                        onClick={() => { setSimService(index); setSimDone(false); }}>
                        {name}<small>{duration}</small>
                      </button>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend><b aria-hidden="true">2</b>{t.simSteps[1]}</legend>
                  <div className={lazyStyles.simParty} role="group" aria-label={t.simSteps[1]}>
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <button key={n} type="button" aria-pressed={simParty === n}
                        className={simParty === n ? lazyStyles.simOn : undefined}
                        onClick={() => { setSimParty(n); setSimDone(false); }}>
                        {n}
                      </button>
                    ))}
                  </div>
                  <p className={lazyStyles.simPartyNote} aria-live="polite">
                    {simParty === 1 ? t.simPartySingle : t.simPartyGroup(simParty)}
                  </p>
                </fieldset>
                <fieldset>
                  <legend><b aria-hidden="true">3</b>{t.simSteps[2]}</legend>
                  <div className={lazyStyles.simOptions}>
                    {t.simTimes.map((time, index) => (
                      <button key={time} type="button" dir="ltr" aria-pressed={simTime === index}
                        className={simTime === index ? lazyStyles.simOn : undefined}
                        onClick={() => { setSimTime(index); setSimDone(false); }}>
                        {time}
                      </button>
                    ))}
                  </div>
                </fieldset>
              </div>
              <div className={lazyStyles.simTicket} aria-live="polite">
                {simDone ? (
                  <div className={lazyStyles.simSuccess}>
                    <span className={lazyStyles.simCheck} aria-hidden="true"><Check size={34} /></span>
                    <h3>{t.simDoneTitle}</h3>
                    <p className={lazyStyles.simTicketLine}>
                      {t.simServices[simService][0]} · {t.simPeople(simParty)} · <bdi dir="ltr">{t.simTimes[simTime]}</bdi>
                    </p>
                    <p>{t.simDoneNote}</p>
                    <div className={lazyStyles.simActions}>
                      <button type="button" className={`${styles.btnGhost} ${lazyStyles.simResetBtn}`} onClick={() => setSimDone(false)}>{t.simReset}</button>
                      <Link className={styles.btnPrimary} href="/s/atelier-09" target="_blank" rel="noreferrer">{t.simDemo}</Link>
                    </div>
                  </div>
                ) : (
                  <>
                    <h3>{t.simSummary}</h3>
                    <dl>
                      <div><dt>{t.simSteps[0]}</dt><dd>{t.simServices[simService][0]}<small>{t.simServices[simService][1]}</small></dd></div>
                      <div><dt>{t.simSteps[1]}</dt><dd>{t.simPeople(simParty)}</dd></div>
                      <div><dt>{t.simSteps[2]}</dt><dd><bdi dir="ltr">{t.simTimes[simTime]}</bdi></dd></div>
                    </dl>
                    <span className={lazyStyles.simAvatars} aria-hidden="true">
                      {Array.from({ length: simParty }).map((_, i) => <i key={i} />)}
                    </span>
                    <button type="button" className={`${styles.btnLime} ${lazyStyles.simConfirmBtn}`} onClick={() => setSimDone(true)}>
                      {t.simConfirm}<ArrowUpLeft size={18} aria-hidden="true" />
                    </button>
                    <p className={lazyStyles.simHonest}>{t.simStageNote}</p>
                  </>
                )}
              </div>
            </div>
          </div>
        </section>
  );
}

export function TemplateShowcase({ t, templateIdx, onSelect, Phone, artClasses }: {
  t: HomeCopy; templateIdx: number; onSelect: (index: number) => void;
  Phone: (props: { t: HomeCopy; index: number; className?: string }) => ReactNode;
  artClasses: string[];
}) {
  return (
    <div className={lazyStyles.showcase}>
              <div className={lazyStyles.showcasePhoneWrap}>
                <Phone t={t} index={templateIdx} className={lazyStyles.showcasePhone} />
                <Link className={`${styles.liveBadge} ${lazyStyles.showcaseBadge}`} href="/s/atelier-09" target="_blank" rel="noreferrer">
                  <i aria-hidden="true" />{t.liveExample}
                </Link>
              </div>
              <div className={styles.templateGrid}>
                {t.templateCards.map(([name, text, artLine], index) => (
                  <button
                    type="button"
                    className={templateIdx === index ? `${styles.templateCard} ${lazyStyles.templateSelected}` : styles.templateCard}
                    key={name}
                    aria-pressed={templateIdx === index}
                    onClick={() => onSelect(index)}
                  >
                    <span className={`${styles.templateArt} ${artClasses[index]}`} aria-hidden="true">
                      <small dir="ltr">{name.toUpperCase()}</small>
                      <b>{artLine}</b>
                    </span>
                    <span className={styles.templateBody}>
                      <span className={styles.templateName}>{name}</span>
                      <span className={styles.templateText}>{text}</span>
                      <span className={styles.liveBadge}>
                        <i aria-hidden="true" />{templateIdx === index ? t.previewNow : t.previewTap}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
  );
}
