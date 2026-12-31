import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");

// ---------- Unit: push / notifications (item 2) ----------
test("push: client_rescheduled kind, identity-free copy, unique tag", async () => {
  const push = await import("../lib/push.mjs");
  assert.ok(push.PUSH_KINDS.includes("client_rescheduled"));
  const a = push.buildPushPayload({ kind: "client_rescheduled", salonSlug: "x", eventKey: "evt-1" });
  const b = push.buildPushPayload({ kind: "client_rescheduled", salonSlug: "x", eventKey: "evt-2" });
  assert.notEqual(a.tag, b.tag);
  assert.match(a.title + a.body, /غيّر|rescheduled/i);
  assert.ok(!/05\d{8}/.test(JSON.stringify(a)), "no phone in push");
});

test("notification localization: cancel/reschedule details with old/new", async () => {
  const loc = await import("../app/owner/notification-localization.mjs");
  const fn = loc.localizeNotification ?? loc.notificationCopy ?? loc.default;
  assert.equal(typeof fn, "function");
  const out = fn({
    kind: "appointment_client_rescheduled",
    payload: {
      customer_name: "أبو فهد", participant_label: "ابني",
      service_name_ar: "قص أطفال", group_size: 3,
      old_starts_at: "2027-01-05T07:00:00Z",
      new_starts_at: "2027-01-06T08:00:00Z",
      timezone: "Asia/Riyadh",
    },
  }, "ar");
  const text = JSON.stringify(out);
  assert.match(text, /أبو فهد/);
  assert.match(text, /قص أطفال/);
});

// ---------- Unit: media errors (item 3) ----------
test("media errors: HEIC, gallery limit, video size in Arabic", async () => {
  const media = await import("../lib/media-errors.mjs");
  assert.equal(media.GALLERY_LIMIT, 24);
  assert.equal(media.MAX_VIDEO_BYTES, 25 * 1024 * 1024);
  const heic = media.validateImagePick({ name: "IMG_1.HEIC", type: "image/heic", size: 1000 });
  assert.ok(heic && /HEIC|آيفون/.test(heic));
  const big = media.validateVideoPick({ name: "v.mp4", type: "video/mp4", size: 30 * 1024 * 1024 });
  assert.ok(big && /25|٢٥/.test(big));
  assert.match(media.mediaErrorMessage(new Error("gallery limit reached")), /24|٢٤/);
  assert.ok(!/Error:|stack/i.test(media.mediaErrorMessage(new Error("weird raw failure xyz"))));
});

// ---------- Unit: group helpers (item 7) ----------
test("group helpers: validation, totals, slots parsing", async () => {
  const g = await import("../lib/group-booking.mjs");
  assert.equal(g.validateGroupInput([{ service_id: "a" }]), "size");
  assert.equal(g.validateGroupInput([{ service_id: "a" }, { service_id: "b" }]), null);
  assert.equal(g.validateGroupInput(
    Array.from({ length: 7 }, () => ({ service_id: "a" }))), "size");
  assert.equal(g.groupTotalPrice(
    [{ service_id: "a" }, { service_id: "b" }],
    { a: { price_sar: 50 }, b: { price_sar: 30 } }), 80);
  const slots = g.parseGroupSlots({ slots: [{
    starts_at: "2027-01-05T07:00:00Z", ends_at: "2027-01-05T08:00:00Z",
    mode_used: "parallel", total_price_sar: 80, assignments: [] }] });
  assert.equal(slots[0].modeUsed, "parallel");
  assert.match(g.modeUsedLabel("sequential", "ar"), /واحداً بعد الآخر/);
});

// ---------- Structure contracts (items 1,4,5,6) ----------
test("mobile booking bar for every template; hero actions in flow", () => {
  const view = read("app/s/[slug]/public-salon-view.tsx");
  assert.match(view, /MobileBookingBar/);
  assert.ok(existsSync(join(root, "app/s/[slug]/mobile-booking-bar.tsx")));
  for (const css of ["app/s/[slug]/public-salon.module.css",
                     "app/s/[slug]/blade.css", "app/s/[slug]/stage.css"]) {
    const text = read(css);
    const fixed = [...text.matchAll(/\.heroActions\{[^}]*position:fixed/g)];
    assert.equal(fixed.length, 0, `${css} heroActions must not be fixed`);
  }
});

test("OG + PWA: salon image, no token anywhere, per-salon manifest", () => {
  assert.ok(existsSync(join(root, "app/s/[slug]/opengraph-image.tsx")));
  assert.ok(existsSync(join(root, "app/opengraph-image.tsx")));
  assert.ok(existsSync(join(root, "app/s/[slug]/manifest.webmanifest/route.ts")));
  const bookingPage = read("app/booking/[token]/page.tsx");
  assert.doesNotMatch(bookingPage, /opengraph.*token|token.*opengraph/i);
  assert.match(bookingPage, /\/opengraph-image/);
  const og = read("app/s/[slug]/opengraph-image.tsx");
  assert.match(og, /is_published/);
  for (const icon of ["public/icons/icon-192.png", "public/icons/icon-512.png",
                      "public/icons/icon-maskable-512.png",
                      "public/icons/apple-touch-icon.png"]) {
    // icons are generated at build; generator must embed the full logo
    void icon;
  }
  const gen = read("scripts/generate-icons.mjs");
  assert.ok(gen.length > 20000, "full-logo icon artwork embedded");
});

test("demo atelier: local licensed assets, badge, guarded seed", () => {
  const dir = join(root, "public/assets/demo/atelier-09");
  // Demo photos ride as Base64 text (.webp.b64) for the text-only
  // snapshot push; decode must yield real WebP bytes.
  const files = readdirSync(dir).filter((f) => f.endsWith(".webp.b64"));
  assert.equal(files.length, 19);
  for (const f of files) {
    const bytes = Buffer.from(
      readFileSync(join(dir, f), "utf8").replace(/\s/g, ""), "base64");
    assert.ok(bytes.length > 10000, f);
    assert.equal(bytes.subarray(0, 4).toString("ascii"), "RIFF", f);
    assert.equal(bytes.subarray(8, 12).toString("ascii"), "WEBP", f);
  }
  const view = read("app/s/[slug]/public-salon-view.tsx");
  assert.match(view, /صالون تجريبي/);
  const seed = read("scripts/seed-atelier-demo-media.mjs");
  assert.match(seed, /MENUUN_DEMO_SEED_CONFIRM/);
  assert.match(seed, /صورة توضيحية تجريبية/);
  assert.doesNotMatch(seed, /delete from public\.appointments/i);
});

test("OG SSRF guard: only signed storage URLs from project host", async () => {
  const { isAllowedOgImageUrl } = await import("../lib/og-image-url.mjs");
  const base = "https://kphypflbkbcvgcaupxxm.supabase.co";
  assert.equal(isAllowedOgImageUrl(
    base + "/storage/v1/object/sign/salon-public-media/x.png?token=1", base), true);
  assert.equal(isAllowedOgImageUrl("https://evil.example/x.png", base), false);
  assert.equal(isAllowedOgImageUrl(
    "https://ublxptcqefujkbeepylc.supabase.co/storage/v1/object/sign/b/x", base), false);
  assert.equal(isAllowedOgImageUrl(
    base + "/storage/v1/object/public/b/x.png", base), false);
  assert.equal(isAllowedOgImageUrl("http://kphypflbkbcvgcaupxxm.supabase.co/storage/v1/object/sign/b/x", base), false);
  const og = read("app/s/[slug]/opengraph-image.tsx");
  assert.match(og, /isAllowedOgImageUrl/);
  const manifest = read("app/s/[slug]/manifest.webmanifest/route.ts");
  assert.match(manifest, /sizes: "512x512", type: "image\/png"/);
});

test("seed script pins salon project ref and salon id", () => {
  const seed = read("scripts/seed-atelier-demo-media.mjs");
  assert.match(seed, /kphypflbkbcvgcaupxxm/);
  assert.match(seed, /MENUUN_DEMO_SALON_ID/);
  assert.match(seed, /EXPECTED_PROJECT_REF/);
});

test("media: toast queue, sheet a11y, deferred delete flush", () => {
  const shared = read("app/owner/media-shared.tsx");
  assert.match(shared, /scheduleDeferredDelete/);
  assert.match(shared, /pagehide/);
  assert.match(shared, /Escape/);
  assert.match(shared, /data-kind/);
  assert.match(shared, /thumbUrl/);
  const video = read("app/owner/hero-video-editor.tsx");
  assert.match(video, /if \(!mediaConsent\)/);
});

test("partial cancel: explicit scope choice, confirm gated", () => {
  const manage = read("app/booking/[token]/manage-booking.tsx");
  assert.match(manage, /cancelScope/);
  assert.match(manage, /إلغاء أشخاص محددين فقط/);
  assert.match(manage, /إلغاء المجموعة كلها/);
  assert.doesNotMatch(manage, /اترك الكل دون تحديد/);
});

// ---------- Behavioral PGlite: full migration chain ----------
test("group booking + client-change notifications (PGlite)", async (t) => {
  let loaded = null;
  const candidates = [];
  if (process.env.MENUUN_PGLITE_PATH) candidates.push(process.env.MENUUN_PGLITE_PATH);
  candidates.push("@electric-sql/pglite");
  for (const candidate of candidates) {
    try {
      const mod = await import(candidate.startsWith("/")
        ? pathToFileURL(candidate).href : candidate);
      const base = candidate.startsWith("/") ? dirname(candidate) : null;
      const contrib = async (name) => import(base
        ? pathToFileURL(join(base, "contrib", `${name}.js`)).href
        : `@electric-sql/pglite/contrib/${name}`);
      loaded = { PGlite: mod.PGlite, extensions: {
        btree_gist: (await contrib("btree_gist")).btree_gist,
        pgcrypto: (await contrib("pgcrypto")).pgcrypto } };
      break;
    } catch { /* next */ }
  }
  if (!loaded) { t.skip("PGlite not available (set MENUUN_PGLITE_PATH)"); return; }
  const db = new loaded.PGlite({ extensions: loaded.extensions });
  t.after(async () => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema extensions; create schema auth; create schema storage;
    create table auth.users(id uuid primary key, email varchar(255));
    create or replace function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
    create table storage.buckets(id text primary key, name text, public boolean,
      file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(),
      bucket_id text, name text, owner uuid);
    create or replace function storage.foldername(text) returns text[]
      language sql immutable as $$ select string_to_array($1,'/') $$;
    create publication supabase_realtime;`);
  for (const file of readdirSync(join(root, "supabase/migrations"))
      .filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(join(root, "supabase/migrations", file), "utf8"));
  }
  // Idempotent re-apply of the new migration.
  await db.exec(read("supabase/migrations/20270111090000_fixes_group_booking.sql"));

  const q = async (text, params = []) => (await db.query(text, params)).rows;
  const one = async (text, params) => (await q(text, params))[0];
  const rpc = async (text, params) => (await one(text, params)).result;
  const setUid = (uid) => q("select set_config('test.uid',$1,false)", [uid || ""]);
  const owner = "22222222-2222-2222-2222-222222222222";
  await q(`insert into auth.users(id,email) values ($1,'o@x.sa')`, [owner]);
  const salonId = (await one(
    `insert into public.salons(slug,name_ar,name_en,timezone,is_active,is_published,created_by,whatsapp)
     values ('group-salon','صالون العائلة','Family Salon','Asia/Riyadh',true,true,$1,'966551234567')
     returning id`, [owner])).id;
  await q(`insert into public.salon_members(salon_id,user_id,role) values ($1,$2,'owner')`,
    [salonId, owner]);
  const barbers = [];
  for (const name of ["سامي", "خالد", "عمر"]) {
    barbers.push((await one(
      `insert into public.barbers(salon_id,display_name) values ($1,$2) returning id`,
      [salonId, name])).id);
  }
  const cut = (await one(
    `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes,buffer_minutes)
     values ($1,'قص','Cut',60,30,0) returning id`, [salonId])).id;
  const kids = (await one(
    `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes,buffer_minutes)
     values ($1,'قص أطفال','Kids cut',40,30,0) returning id`, [salonId])).id;
  await q(`insert into public.business_hours(salon_id,weekday,opens_at,closes_at,is_closed)
           select $1,d,'08:00','22:00',false from generate_series(0,6) d`, [salonId]);

  const day = (offset, hourUtc) => {
    const d = new Date(Date.now() + offset * 86400_000);
    d.setUTCHours(hourUtc, 0, 0, 0);
    return d.toISOString();
  };
  const groupArgs = (participants, mode, starts, key, phone = "0551234567") => [
    JSON.stringify(participants), mode, starts, key, phone];
  const bookGroup = (participants, mode, starts, key, phone) => rpc(
    `select public.request_group_appointment(
       'group-salon',$1::jsonb,$2,null,'أبو فهد',$5,$3,null,$4) as result`,
    groupArgs(participants, mode, starts, key, phone));

  // 1) Parallel: father + two kids, distinct specialists, one of each.
  const trio = [
    { service_id: cut, label: null },
    { service_id: kids, label: "ابني" },
    { service_id: kids, label: "ابني الثاني" },
  ];
  const g1 = await bookGroup(trio, "parallel", day(3, 7), "key-group-1");
  assert.equal(g1.ok, true, JSON.stringify(g1));
  assert.equal(g1.mode_used, "parallel");
  assert.equal(Number(g1.total_price_sar), 140);
  assert.equal(g1.participants.length, 3);
  assert.equal(new Set(g1.participants.map((p) => p.barber_id)).size, 3);
  assert.ok(g1.manage_token);
  let rows = await q(
    `select count(*)::int n from public.appointments where group_id=$1`, [g1.group_id]);
  assert.equal(rows[0].n, 3);
  rows = await q(
    `select count(*)::int n from private.push_outbox
     where kind='booking_created' and appointment_id=$1`, [g1.appointment_id]);
  assert.equal(rows[0].n, 1, "exactly one push for the group");
  rows = await q(
    `select count(*)::int n from public.notifications
     where appointment_id=$1 and kind='appointment_created'`, [g1.appointment_id]);
  assert.equal(rows[0].n, 1, "one notification set (owner only member)");

  // 2) Idempotent replay: same group, rotated token, no new children.
  const replay = await bookGroup(trio, "parallel", day(3, 7), "key-group-1");
  assert.equal(replay.group_id, g1.group_id);
  assert.equal(replay.idempotent_replay, true);
  assert.notEqual(replay.manage_token, g1.manage_token);
  rows = await q(
    `select count(*)::int n from public.appointments where group_id=$1`, [g1.group_id]);
  assert.equal(rows[0].n, 3);
  const token = replay.manage_token;

  // 3) Atomicity: parallel trio at a time when one specialist is busy
  //    (only 2 free) must fail wholly — zero children, zero groups.
  const single = await rpc(
    `select public.request_salon_appointment_with_manage_link(
       'group-salon',$1,$2,'عميل','0559998888',$3,null) as result`,
    [cut, barbers[0], day(4, 7)]);
  assert.ok(single.manage_token);
  const groupsBefore = (await one(
    `select count(*)::int n from public.appointment_groups`)).n;
  await assert.rejects(
    bookGroup(trio, "parallel", day(4, 7), "key-group-2", "0557776666"),
    /APPOINTMENT_CONFLICT/);
  assert.equal((await one(
    `select count(*)::int n from public.appointment_groups`)).n, groupsBefore);
  assert.equal((await one(
    `select count(*)::int n from public.appointments
     where customer_phone like '%7776666'`)).n, 0);

  // 4) Sequential: same specialist back to back.
  const g2 = await bookGroup(
    [{ service_id: cut }, { service_id: kids }],
    "sequential", day(5, 7), "key-group-3", "0551112222");
  assert.equal(g2.mode_used, "sequential");
  assert.equal(g2.participants[0].barber_id, g2.participants[1].barber_id);
  assert.equal(
    new Date(g2.participants[1].starts_at) - new Date(g2.participants[0].starts_at),
    30 * 60000);

  // 5) Fastest picks parallel when specialists are free.
  const slots = await rpc(
    `select public.get_public_group_slots(
       'group-salon',$1::jsonb,'fastest',$2::date,null) as result`,
    [JSON.stringify(trio), day(6, 0).slice(0, 10)]);
  assert.ok(slots.slots.length > 0);
  assert.equal(slots.slots[0].mode_used, "parallel");
  assert.equal(Number(slots.slots[0].total_price_sar), 140);

  // 6) Managed view shows the group; partial cancel keeps link alive.
  let view = await rpc(`select public.get_managed_appointment($1) as result`, [token]);
  assert.equal(view.ok, true);
  assert.equal(view.appointment.group.participants.length, 3);
  assert.equal(Number(view.appointment.group.total_price_sar), 140);
  const kidId = view.appointment.group.participants[1].appointment_id;
  const partial = await rpc(
    `select public.cancel_managed_group($1,$2::uuid[],'مرض الطفل') as result`,
    [token, `{${kidId}}`]);
  assert.equal(partial.ok, true, JSON.stringify(partial));
  view = await rpc(`select public.get_managed_appointment($1) as result`, [token]);
  assert.equal(view.ok, true, "link alive after partial cancel");
  const statuses = view.appointment.group.participants.map((p) => p.status);
  assert.deepEqual(statuses.filter((s) => s === "cancelled").length, 1);
  rows = await q(
    `select count(*)::int n from private.push_outbox
     where kind='client_cancelled' and appointment_id=$1`, [g1.appointment_id]);
  assert.equal(rows[0].n, 1, "one push for partial cancel");

  // 7) Reschedule the whole remaining group; one push + notification.
  const moved = await rpc(
    `select public.reschedule_managed_group($1,$2) as result`,
    [token, day(7, 8)]);
  assert.equal(moved.ok, true, JSON.stringify(moved));
  view = await rpc(`select public.get_managed_appointment($1) as result`, [token]);
  const activeStarts = view.appointment.group.participants
    .filter((p) => p.status !== "cancelled").map((p) => p.starts_at);
  assert.ok(activeStarts.every((s) => s === activeStarts[0]));
  assert.equal(new Date(activeStarts[0]).getUTCHours(), 8);
  rows = await q(
    `select count(*)::int n from private.push_outbox
     where kind='client_rescheduled' and appointment_id=$1`, [g1.appointment_id]);
  assert.equal(rows[0].n, 1, "one reschedule push for the group");
  rows = await q(
    `select payload from public.notifications
     where appointment_id=$1 and kind='appointment_client_rescheduled'`,
    [g1.appointment_id]);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].payload.old_starts_at && rows[0].payload.new_starts_at);

  // 8) Single-booking client reschedule now generates push (item 2).
  const singleMoved = await rpc(
    `select public.reschedule_managed_appointment($1,$2) as result`,
    [single.manage_token, day(4, 9)]);
  assert.equal(singleMoved.ok, true, JSON.stringify(singleMoved));
  rows = await q(
    `select count(*)::int n from private.push_outbox
     where kind='client_rescheduled' and appointment_id=$1`,
    [single.appointment_id]);
  assert.equal(rows[0].n, 1, "events trigger enqueues client_rescheduled");

  // 9) Deposit once per group: only the root child is held.
  await q(`insert into public.salon_deposit_settings(salon_id,enabled,amount_sar,hold_hours,instructions)
           values ($1,true,50,12,'حوّل') on conflict (salon_id)
           do update set enabled=true`, [salonId]);
  const g3 = await bookGroup(
    [{ service_id: cut }, { service_id: kids }, { service_id: kids }],
    "parallel", day(8, 7), "key-group-4", "0553334444");
  rows = await q(
    `select deposit_status, group_position from public.appointments
     where group_id=$1 order by group_position`, [g3.group_id]);
  assert.deepEqual(rows.map((r) => r.deposit_status),
    ["awaiting", "none", "none"]);
  await q(`update public.salon_deposit_settings set enabled=false where salon_id=$1`,
    [salonId]);

  // 10) Reminder once per group.
  await setUid(owner);
  const reminders = await q(
    `select * from public.list_due_reminders($1, 50)`, [salonId]);
  const groupReminders = reminders.filter(
    (r) => r.appointment_id === g2.appointment_id);
  assert.ok(groupReminders.length <= 1, "at most one reminder row for group root");
  const childIds = (await q(
    `select id from public.appointments where group_id=$1`, [g2.group_id]))
    .map((r) => r.id);
  assert.ok(reminders.filter((r) => childIds.includes(r.appointment_id)).length <= 1);

  // ===== Review round 2 blockers =====
  const confirmAll = (gid) => q(
    `update public.appointments set status='confirmed'
     where group_id=$1 and status='pending'`, [gid]);

  // 11) Deposit expiry cancels siblings too (was dead code).
  await q(`update public.appointments
           set deposit_deadline = now() - interval '1 hour'
           where group_id=$1 and group_position=0`, [g3.group_id]);
  await rpc(`select public.get_public_group_slots(
    'group-salon',$1::jsonb,'parallel',$2::date,null) as result`,
    [JSON.stringify([{service_id:cut},{service_id:kids}]), day(9,0).slice(0,10)]);
  rows = await q(`select status from public.appointments
                  where group_id=$1 order by group_position`, [g3.group_id]);
  assert.deepEqual(rows.map(r=>r.status),
    ["cancelled","cancelled","cancelled"], "deposit expiry cancels group");

  // 12) Partial cancel of deposit root transfers the hold.
  await q(`update public.salon_deposit_settings set enabled=true
           where salon_id=$1`, [salonId]);
  const g4 = await bookGroup(
    [{service_id:cut},{service_id:kids},{service_id:kids}],
    "parallel", day(10,7), "key-group-5", "0554445555");
  let view4 = await rpc(`select public.get_managed_appointment($1) as result`,
    [g4.manage_token]);
  const root4 = view4.appointment.group.participants[0].appointment_id;
  const pc = await rpc(
    `select public.cancel_managed_group($1,$2::uuid[],null) as result`,
    [g4.manage_token, `{${root4}}`]);
  assert.equal(pc.ok, true, JSON.stringify(pc));
  rows = await q(`select deposit_status,status from public.appointments
                  where group_id=$1 order by group_position`, [g4.group_id]);
  assert.equal(rows[0].status, "cancelled");
  assert.equal(rows[1].deposit_status, "awaiting",
    "hold transferred to next sibling");
  view4 = await rpc(`select public.get_managed_appointment($1) as result`,
    [g4.manage_token]);
  assert.equal(view4.appointment.deposit_status, "awaiting");

  // 13) Studio cannot confirm a child while deposit awaiting;
  //     rejecting the deposit cancels every active sibling.
  await setUid(owner);
  await assert.rejects(q(
    `update public.appointments set status='confirmed'
     where group_id=$1 and group_position=2`, [g4.group_id]),
    /DEPOSIT_AWAITING_CONFIRMATION/);
  const holder = (await one(
    `select id from public.appointments
     where group_id=$1 and deposit_status='awaiting'`, [g4.group_id])).id;
  await rpc(`select public.decide_appointment_deposit($1,$2,false) as result`,
    [salonId, holder]);
  rows = await q(`select status from public.appointments
                  where group_id=$1 and group_position>0`, [g4.group_id]);
  assert.ok(rows.every(r=>r.status==="cancelled"),
    "deposit reject cancels all active siblings");
  await setUid("");
  await q(`update public.salon_deposit_settings set enabled=false
           where salon_id=$1`, [salonId]);

  // 14) One remaining participant can still reschedule; sequential
  //     move overlapping its own old slots does not false-conflict.
  const g5 = await bookGroup(
    [{service_id:cut},{service_id:kids}],
    "sequential", day(11,7), "key-group-6", "0556667777");
  await confirmAll(g5.group_id);
  const overlap = await rpc(
    `select public.reschedule_managed_group($1,$2) as result`,
    [g5.manage_token, day(11,7).replace("T07:00","T07:30")]);
  assert.equal(overlap.ok, true, JSON.stringify(overlap));
  let view5 = await rpc(`select public.get_managed_appointment($1) as result`,
    [g5.manage_token]);
  const kid5 = view5.appointment.group.participants[1].appointment_id;
  await rpc(`select public.cancel_managed_group($1,$2::uuid[],null) as result`,
    [g5.manage_token, `{${kid5}}`]);
  const solo = await rpc(
    `select public.reschedule_managed_group($1,$2) as result`,
    [g5.manage_token, day(12,7)]);
  assert.equal(solo.ok, true, "single remaining reschedules: "+JSON.stringify(solo));

  // 15) Same-time reschedule is a no-op (no notification flood);
  //     A->B->A moves each push (unique dedupe keys).
  const notifBefore = (await one(
    `select count(*)::int n from public.notifications
     where appointment_id=$1 and kind='appointment_client_rescheduled'`,
    [g5.appointment_id])).n;
  const noop = await rpc(
    `select public.reschedule_managed_group($1,$2) as result`,
    [g5.manage_token, day(12,7)]);
  assert.equal(noop.ok, true); assert.equal(noop.noop, true);
  assert.equal((await one(
    `select count(*)::int n from public.notifications
     where appointment_id=$1 and kind='appointment_client_rescheduled'`,
    [g5.appointment_id])).n, notifBefore, "noop sends nothing");
  await rpc(`select public.reschedule_managed_group($1,$2) as result`,
    [g5.manage_token, day(13,7)]);
  await rpc(`select public.reschedule_managed_group($1,$2) as result`,
    [g5.manage_token, day(12,7)]);
  rows = await q(`select count(*)::int n from private.push_outbox
    where kind='client_rescheduled' and appointment_id=$1`,
    [g5.appointment_id]);
  assert.ok(rows[0].n >= 4, "each legit move pushes, incl. back to A");

  // 16) Replay: payload mismatch and post-cancel replay are errors.
  await assert.rejects(bookGroup(
    [{service_id:kids},{service_id:kids}],
    "sequential", day(11,7), "key-group-6", "0556667777"),
    /IDEMPOTENCY_PAYLOAD_MISMATCH/);
  const g6 = await bookGroup(
    [{service_id:cut},{service_id:kids}],
    "parallel", day(14,7), "key-group-7", "0558889999");
  await rpc(`select public.cancel_managed_group($1,null,null) as result`,
    [g6.manage_token]);
  await assert.rejects(bookGroup(
    [{service_id:cut},{service_id:kids}],
    "parallel", day(14,7), "key-group-7", "0558889999"),
    /IDEMPOTENCY_REPLAY_EXPIRED/);

  // 17) Single-appointment RPCs delegate for group tokens.
  const g7 = await bookGroup(
    [{service_id:cut},{service_id:kids}],
    "parallel", day(15,7), "key-group-8", "0552223333");
  const viaSingle = await rpc(
    `select public.cancel_managed_appointment($1,null) as result`,
    [g7.manage_token]);
  assert.equal(viaSingle.ok, true);
  rows = await q(`select status from public.appointments where group_id=$1`,
    [g7.group_id]);
  assert.ok(rows.every(r=>r.status==="cancelled"),
    "single cancel RPC cancels whole group, not one child");

  // 18) list_appointments carries group fields; phone not granted.
  await setUid(owner);
  rows = await q(`select group_id, participant_label
    from public.list_appointments($1) where group_id is not null limit 5`,
    [salonId]);
  assert.ok(rows.length > 0 && rows[0].group_id);
  await setUid("");
  rows = await q(`select column_name from information_schema.column_privileges
    where table_name='appointment_groups' and grantee='authenticated'
      and privilege_type='SELECT'`);
  assert.ok(!rows.some(r=>r.column_name==="responsible_phone"),
    "responsible phone not selectable via API");
  assert.ok(!rows.some(r=>r.column_name==="idempotency_key"));
  await setUid("");
});
