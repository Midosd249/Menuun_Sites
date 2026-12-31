import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const exists = (path) => existsSync(new URL(`../${path}`, import.meta.url));

const DATA = "app/owner/appointments-data.tsx";
const SHEET = "app/owner/appointments-sheet.tsx";
const WORKSPACE = "app/owner/appointments.tsx";

test("batch 3 appointment UI files exist and page mounts the workspace", () => {
  for (const f of [DATA, SHEET, WORKSPACE]) assert.ok(exists(f), `missing ${f}`);
  const page = read("app/owner/page.tsx");
  assert.match(page, /dynamic\(\(\) => import\("\.\/appointments"\)/);
  assert.match(page, /<AppointmentsWorkspace/);
  // Overview pending/today lists stay (no regression for other tabs).
  assert.match(page, /pendingTitle/);
  assert.match(page, /todayTitle/);
});

test("data layer is isolated behind an adapter with honest degradation", () => {
  const data = read(DATA);
  assert.match(data, /createAppointmentsAdapter/);
  // Preferred backend contract (batch 3 RPCs), each with a fallback path.
  for (const rpc of [
    "list_appointments",
    "get_appointment_detail",
    "list_appointment_events",
    "set_appointment_status",
    "reschedule_appointment",
    "assign_appointment_barber",
    "set_appointment_internal_note",
    "create_manual_appointment",
  ]) assert.ok(data.includes(rpc), `adapter must call ${rpc}`);
  assert.match(data, /isMissingBackend/);
  assert.match(data, /degraded/);
  // Existing payment RPCs are reused, never a direct payment-column write.
  assert.ok(data.includes("record_appointment_payment"));
  assert.ok(!/update\(\{[^}]*is_paid/.test(data), "no direct is_paid write");
  // No hard 200/500 cap in the new layer: cursor/range pagination instead.
  assert.ok(!/\.limit\((200|500)\)/.test(data), "no fixed 200/500 cap");
  assert.match(data, /hasMore/);
});

test("calendar: day and week views, specialist lanes, date navigation, today marked", () => {
  const ws = read(WORKSPACE);
  for (const token of [
    "appt-view-switch", "appt-day-grid", "appt-lane", "appt-week",
    "appt-date-nav", "is-today", "appt-now-line",
  ]) assert.ok(ws.includes(token), `workspace missing ${token}`);
  // Arabic + English copy for the main controls (text buttons, not icon-only).
  for (const label of ["اليوم", "الأسبوع", "القائمة", "موعد يدوي جديد",
    "Today", "Week", "List", "New manual appointment"]) {
    assert.ok(ws.includes(label) || read(DATA).includes(label), `missing label ${label}`);
  }
});

test("detail sheet covers every appointment action with booking code and event log", () => {
  const sheet = read(SHEET);
  for (const label of [
    "تأكيد الموعد", "إكمال وتحصيل", "إلغاء الموعد", "لم تحضر",
    "إعادة الجدولة", "تغيير المختص", "ملاحظات داخلية", "سجل الأحداث",
    "رقم الحجز", "سبب الإلغاء",
    "Confirm appointment", "Complete & collect", "Cancel appointment",
    "No-show", "Reschedule", "Change specialist", "Internal notes",
    "Event history", "Booking code", "Cancellation reason",
  ]) assert.ok(sheet.includes(label), `sheet missing ${label}`);
  // Conflict alternatives are offered as tappable text choices.
  assert.match(sheet, /alternatives/);
  assert.match(sheet, /أوقات بديلة متاحة/);
});

test("manual creation: phone/walk-in, conflict check, clear Arabic conflict message", () => {
  const sheet = read(SHEET);
  for (const label of ["حجز هاتفي", "حضوري", "اسم العميلة", "رقم الجوال",
    "Phone booking", "Walk-in", "Customer name", "Mobile number"]) {
    assert.ok(sheet.includes(label), `create form missing ${label}`);
  }
  assert.match(sheet, /checkAvailability|findConflict/);
  assert.ok(sheet.includes("هذا الوقت محجوز"), "clear Arabic conflict message");
});

test("filters, search by name/phone/booking code, load-more, archive without deletion", () => {
  const ws = read(WORKSPACE);
  const data = read(DATA);
  assert.match(ws, /appt-filters/);
  assert.ok(ws.includes("ابحث بالاسم أو الجوال أو رقم الحجز"));
  assert.ok(ws.includes("Search name, phone or booking code"));
  assert.ok(ws.includes("تحميل المزيد") && ws.includes("Load more"));
  assert.ok(ws.includes("أرشيف المنتهية") && ws.includes("Finished archive"));
  assert.match(data, /partitionArchive/);
  // Archiving is a view partition only: no delete call anywhere in batch 3 UI.
  for (const f of [DATA, SHEET, WORKSPACE]) {
    assert.ok(!/\.delete\(\)/.test(read(f)), `${f} must never delete appointments`);
  }
});

test("designed states and in-studio alerts", () => {
  const ws = read(WORKSPACE);
  for (const token of ["appt-state-empty", "appt-state-loading", "appt-state-error", "appt-alerts"]) {
    assert.ok(ws.includes(token), `missing state ${token}`);
  }
  assert.ok(ws.includes("طلب حجز جديد") && ws.includes("New booking request"));
  assert.ok(ws.includes("تم إلغاء موعد") && ws.includes("Appointment cancelled"));
  assert.match(ws, /aria-live="polite"/);
});

test("batch 3 CSS: phone-first lanes, 44px targets, status contrast pairs", () => {
  const css = read("app/globals.css");
  assert.ok(css.includes("BATCH 3 APPOINTMENTS"), "batch 3 CSS layer marker");
  const layer = css.slice(css.indexOf("BATCH 3 APPOINTMENTS"));
  assert.match(layer, /\.appt-block\{[^}]*min-height:44px/);
  assert.match(layer, /\.appt-lane-head\{[^}]*position:sticky/);
  assert.match(layer, /@media\(max-width:760px\)/);
  // Status text/background pairs used by calendar blocks meet 4.5:1.
  const pairs = [
    ["#7A4D0E", "#FBECD0"], // pending
    ["#1F5C3D", "#E2F0E4"], // confirmed/completed
    ["#3E4A41", "#EFE9DC"], // cancelled/no-show
    ["#2A5678", "#E4EEF4"], // reschedule requested
    ["#9C3427", "#FBE9E4"], // conflict/error
  ];
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  for (const [fg, bg] of pairs) {
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    assert.ok((hi + 0.05) / (lo + 0.05) >= 4.5, `${fg} on ${bg} below 4.5:1`);
    assert.ok(layer.includes(fg) || css.includes(fg), `token ${fg} not in CSS`);
  }
});
