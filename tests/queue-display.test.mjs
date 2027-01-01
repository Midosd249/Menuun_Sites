import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");
const MIGRATION = "supabase/migrations/20270112090000_queue_display.sql";

// ---------- Unit: privacy projection ----------
test("queue privacy: display entry never carries phone or full name", async () => {
  const q = await import("../lib/queue-display.mjs");
  const entry = {
    entry_key: "e1", code: "M-AB12CD34",
    customer_name: "أحمد محمد علي الشمري",
    customer_phone: "0551234567", phone: "0551234567",
    price_sar_snapshot: 80, customer_note: "سر",
    state: "waiting", position: 2, position_ahead: 1, party_size: 1,
    service_names_ar: ["قص"], barber_names: ["سامي"],
    starts_at: "2027-01-12T10:00:00Z", estimated_wait_minutes: 25,
  };
  for (const mode of q.DISPLAY_MODES) {
    const out = q.toDisplayEntry(entry, {
      display_mode: mode, show_service: true, show_specialist: true,
    });
    const text = JSON.stringify(out);
    assert.ok(!text.includes("0551234567"), `${mode}: no phone`);
    assert.ok(!text.includes("محمد"), `${mode}: no full name`);
    assert.ok(!text.includes("الشمري"), `${mode}: no family name`);
    assert.ok(!("customer_name" in out) && !("customer_phone" in out));
    assert.equal(out.code, "AB12");
    if (mode === "code") assert.equal(out.display_name, null);
    else assert.equal(out.display_name, "أحمد");
  }
  // Toggles strip service/specialist too.
  const bare = q.toDisplayEntry(entry, {
    display_mode: "code", show_service: false, show_specialist: false,
  });
  assert.deepEqual(bare.service_names_ar, []);
  assert.deepEqual(bare.specialist_names, []);
  // A regressed server payload is re-whitelisted on the TV.
  const payload = q.sanitizeQueueDisplayPayload({
    ok: true,
    settings: { display_mode: "first_name" },
    salon: { name_ar: "صالون", phone: "0551234567", whatsapp: "0551234567" },
    lanes: [{ barber_id: "b1", barber_name: "سامي", entries: [entry] }],
  });
  const text = JSON.stringify(payload);
  assert.ok(!text.includes("0551234567"), "payload: no phone anywhere");
  assert.ok(!text.includes("محمد"), "payload: no full name anywhere");
  assert.equal(payload.lanes[0].entries[0].display_name, "أحمد");
});

test("queue helpers: first name, short code, token shape, link", async () => {
  const q = await import("../lib/queue-display.mjs");
  assert.equal(q.firstNameOf("  أبو   فهد السالم "), "أبو");
  assert.equal(q.firstNameOf(""), null);
  assert.equal(q.firstNameOf("0549598318"), null);
  assert.equal(q.firstNameOf("AhmedMohamedAlSalemLong"), null);
  assert.equal(q.shortQueueCode("M-XY98ZZ77"), "XY98");
  assert.equal(q.shortQueueCode("0551234567"), null);
  assert.equal(q.shortQueueCode("أحمد محمد"), null);
  const token = "A".repeat(43);
  assert.ok(q.isQueueTokenShape(token));
  assert.ok(!q.isQueueTokenShape("short"));
  assert.equal(
    q.buildQueueDisplayLink("https://salon.menuun.com", token),
    `https://salon.menuun.com/queue/${token}`,
  );
  assert.equal(q.buildQueueDisplayLink("http://evil.example", token), null);
  assert.equal(q.buildQueueDisplayLink("https://salon.menuun.com", "x"), null);
});

// ---------- Unit: ordering, group collapse, wait estimates ----------
test("queue ordering + estimates: serving, called, waiting, upcoming", async () => {
  const q = await import("../lib/queue-display.mjs");
  const now = Date.parse("2027-01-12T10:00:00Z");
  const rows = [
    // Upcoming at 10:30, 30 min.
    { id: "u1", customer_name: "قادم واحد", booking_code: "M-UU110000",
      barber_id: "b1", barber_name: "سامي", starts_at: "2027-01-12T10:30:00Z",
      duration_minutes: 30, status: "confirmed" },
    // Waiting since 09:50, 20 min.
    { id: "w1", customer_name: "منتظر واحد", booking_code: "M-WW110000",
      barber_id: "b1", barber_name: "سامي", starts_at: "2027-01-12T10:00:00Z",
      duration_minutes: 20, status: "confirmed",
      arrived_at: "2027-01-12T09:50:00Z" },
    // Serving since 09:45, 30 min => 15 min remaining.
    { id: "s1", customer_name: "يُخدم الآن", booking_code: "M-SS110000",
      barber_id: "b1", barber_name: "سامي", starts_at: "2027-01-12T09:45:00Z",
      duration_minutes: 30, status: "confirmed",
      arrived_at: "2027-01-12T09:40:00Z",
      serving_started_at: "2027-01-12T09:45:00Z" },
    // Called, 10 min.
    { id: "c1", customer_name: "منادى الآن", booking_code: "M-CC110000",
      barber_id: "b1", barber_name: "سامي", starts_at: "2027-01-12T10:00:00Z",
      duration_minutes: 10, status: "confirmed",
      arrived_at: "2027-01-12T09:55:00Z",
      called_at: "2027-01-12T09:59:00Z" },
  ];
  const lanes = q.buildQueueLanes(q.collapseQueueRows(rows), now);
  assert.equal(lanes.length, 1);
  const entries = lanes[0].entries;
  assert.deepEqual(entries.map((e) => e.state),
    ["serving", "called", "waiting", "upcoming"]);
  assert.equal(entries[1].estimated_wait_minutes, 15, "called waits serving remainder");
  assert.equal(entries[2].estimated_wait_minutes, 25, "waiting = 15 + called 10");
  assert.equal(entries[2].position_ahead, 1);
  // Upcoming: max(10:30 appointment, 10:00 + 15+10+20=10:45) => 45 min.
  assert.equal(entries[3].estimated_wait_minutes, 45);
  assert.equal(entries[3].estimated_start_at, "2027-01-12T10:45:00.000Z");
});

test("queue group: children collapse to one turn with party size", async () => {
  const q = await import("../lib/queue-display.mjs");
  const base = {
    group_id: "g1", responsible_name: "أبو فهد السالم",
    starts_at: "2027-01-12T10:00:00Z", status: "confirmed",
    arrived_at: "2027-01-12T09:58:00Z",
  };
  const parallel = q.collapseQueueRows([
    { ...base, id: "a1", group_position: 0, booking_code: "M-GG110000",
      customer_name: "أبو فهد السالم", barber_id: "b1", barber_name: "سامي",
      duration_minutes: 30, mode_used: "parallel" },
    { ...base, id: "a2", group_position: 1, booking_code: "M-GG220000",
      customer_name: "ابن أبو فهد", barber_id: "b2", barber_name: "خالد",
      duration_minutes: 20, mode_used: "parallel" },
    { ...base, id: "a3", group_position: 2, booking_code: "M-GG330000",
      customer_name: "ابن ثان", barber_id: "b3", barber_name: "عمر",
      duration_minutes: 40, mode_used: "parallel" },
  ]);
  assert.equal(parallel.length, 1, "one turn for the whole group");
  assert.equal(parallel[0].party_size, 3);
  assert.equal(parallel[0].duration_minutes, 40, "parallel = longest child");
  assert.equal(parallel[0].first_name, "أبو");
  assert.equal(parallel[0].state, "waiting");
  assert.deepEqual(parallel[0].barber_names, ["سامي", "خالد", "عمر"]);

  const sequential = q.collapseQueueRows([
    { ...base, id: "a1", group_position: 0, booking_code: "M-GG110000",
      customer_name: "أبو فهد", barber_id: "b1", barber_name: "سامي",
      duration_minutes: 30, mode_used: "sequential" },
    { ...base, id: "a2", group_position: 1, booking_code: "M-GG220000",
      customer_name: "ابنه", barber_id: "b1", barber_name: "سامي",
      duration_minutes: 20, mode_used: "sequential" },
  ]);
  assert.equal(sequential[0].duration_minutes, 50, "sequential = sum");
});

test("queue new-call detection drives flash/chime only on fresh calls", async () => {
  const q = await import("../lib/queue-display.mjs");
  const lane = (entries) => [{ barber_id: "b1", entries }];
  const waiting = { entry_key: "e1", state: "waiting", called_at: null };
  const called = { entry_key: "e1", state: "called", called_at: "2027-01-12T10:00:00Z" };
  assert.equal(q.detectNewCalls(lane([waiting]), lane([called])).length, 1);
  assert.equal(q.detectNewCalls(lane([called]), lane([called])).length, 0);
  const recalled = { ...called, called_at: "2027-01-12T10:02:00Z" };
  assert.equal(q.detectNewCalls(lane([called]), lane([recalled])).length, 1,
    "re-announce counts as a fresh call");
});

// ---------- Structure contracts ----------
test("queue migration contract: hash-only token, restricted grants", () => {
  const sql = read(MIGRATION);
  assert.match(sql, /kphypflbkbcvgcaupxxm/);
  assert.match(sql, /create table if not exists private\.salon_queue_displays/);
  assert.match(sql, /token_hash bytea not null unique/);
  assert.match(sql, /revoke all on table private\.salon_queue_displays/);
  assert.match(sql, /display_mode in \('code', 'first_name', 'code_first_name'\)/);
  assert.ok(!sql.includes("'full_name'"), "no full-name display mode");
  // The anonymous door never selects phone/price/note.
  const displayFn = sql.slice(sql.indexOf("private.get_queue_display(p_token"));
  assert.ok(!displayFn.includes("customer_phone"), "TV RPC: no phone");
  assert.ok(!displayFn.includes("price_sar"), "TV RPC: no price");
  assert.match(sql, /grant execute on function public\.get_queue_display\(text\)\s+to anon, authenticated/);
  // Studio token management is owner/manager only.
  assert.match(sql, /rotate_queue_display_token[\s\S]*?array\['owner', 'manager'\]/);
  // Idempotent shapes.
  assert.match(sql, /add column if not exists arrived_at/);
  assert.match(sql, /create or replace function private\.queue_entries/);
  assert.match(sql, /drop trigger if exists appointments_queue_lifecycle/);
});

test("queue UI files exist and stay out of the homepage", () => {
  for (const p of [
    "lib/queue-display.mjs", "lib/queue-display.d.mts",
    "app/queue/[token]/page.tsx", "app/queue/[token]/queue-display.tsx",
    "app/queue/[token]/queue.module.css",
    "app/owner/queue-panel.tsx", "app/owner/queue-panel.module.css",
    "app/booking/[token]/queue-position.tsx",
  ]) assert.ok(existsSync(join(root, p)), p);
  const page = read("app/queue/[token]/page.tsx");
  assert.match(page, /index: false/);
  assert.match(page, /no-referrer/);
  const tv = read("app/queue/[token]/queue-display.tsx");
  assert.match(tv, /sanitizeQueueDisplayPayload/);
  assert.match(tv, /get_queue_display/);
  assert.ok(!tv.includes("customer_phone"), "TV component never touches phone");
  const panel = read("app/owner/queue-panel.tsx");
  for (const rpc of ["get_queue_board", "set_queue_state", "call_next_in_queue",
                     "rotate_queue_display_token", "revoke_queue_display_token",
                     "update_queue_display_settings", "get_queue_display_status"]) {
    assert.ok(panel.includes(rpc), `studio panel calls ${rpc}`);
  }
  assert.match(panel, /qrSvgDataUrl/, "QR from the existing local generator");
});

// ---------- Behavioral PGlite: full migration chain ----------
test("queue display end-to-end (PGlite)", async (t) => {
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
  await db.exec(read(MIGRATION));

  const q = async (text, params = []) => (await db.query(text, params)).rows;
  const one = async (text, params) => (await q(text, params))[0];
  const rpc = async (text, params) => (await one(text, params)).result;
  const setUid = (uid) => q("select set_config('test.uid',$1,false)", [uid || ""]);
  const owner = "33333333-3333-3333-3333-333333333333";
  const receptionist = "44444444-4444-4444-4444-444444444444";
  await q(`insert into auth.users(id,email) values ($1,'o@x.sa'),($2,'r@x.sa')`,
    [owner, receptionist]);
  const salonId = (await one(
    `insert into public.salons(slug,name_ar,name_en,timezone,is_active,is_published,created_by,whatsapp)
     values ('queue-salon','صالون الدور','Queue Salon','Asia/Riyadh',true,true,$1,'966551234567')
     returning id`, [owner])).id;
  await q(`insert into public.salon_members(salon_id,user_id,role)
           values ($1,$2,'owner'),($1,$3,'receptionist')`,
    [salonId, owner, receptionist]);
  const barber = (await one(
    `insert into public.barbers(salon_id,display_name) values ($1,'سامي') returning id`,
    [salonId])).id;
  const barber2 = (await one(
    `insert into public.barbers(salon_id,display_name) values ($1,'خالد') returning id`,
    [salonId])).id;
  const cut = (await one(
    `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes,buffer_minutes)
     values ($1,'قص','Cut',60,30,0) returning id`, [salonId])).id;
  await q(`insert into public.business_hours(salon_id,weekday,opens_at,closes_at,is_closed)
           select $1,d,'00:00','23:59',false from generate_series(0,6) d`, [salonId]);

  // Today's appointments (salon-local), inserted directly like the
  // other behavioral suites seed theirs.
  const todayAt = async (minutesFromNow) => (await one(
    `select (now() + ($1 || ' minutes')::interval) as ts`,
    [String(minutesFromNow)])).ts;
  const insertAppt = async (name, phone, barberId, startMin, dur = 30,
                            status = "confirmed", source = "public_web") => {
    const start = await todayAt(startMin);
    return (await one(
      `insert into public.appointments(
         salon_id, service_id, barber_id, customer_name, customer_phone,
         starts_at, ends_at, status, service_name_ar_snapshot,
         price_sar_snapshot, duration_minutes_snapshot, source)
       values ($1,$2,$3,$4,$5,$6::timestamptz,$6::timestamptz + ($7 || ' minutes')::interval,$8,'قص',60,$7::integer,$9)
       returning id, booking_code`,
      [salonId, cut, barberId, name, phone, start, String(dur), status, source]));
  };
  const serving = await insertAppt("خالد محمد الشمري", "0551112222", barber, -10);
  const waiting = await insertAppt("أحمد محمد علي", "0553334444", barber, 20);
  const walkIn = await insertAppt("زائر مباشر", "0555556666", barber, 50, 30,
    "confirmed", "walk_in");
  const pending = await insertAppt("طلب معلق", "0557778888", barber2, 30, 30,
    "pending");

  await setUid(owner);
  // No link yet: status is honest, settings can be chosen first.
  let status = await rpc(
    `select public.get_queue_display_status($1) as result`, [salonId]);
  assert.equal(status.has_token, false);
  assert.equal(status.settings.display_mode, "code");

  const rotated = await rpc(
    `select public.rotate_queue_display_token($1) as result`, [salonId]);
  assert.ok(rotated.display_token, "token returned once");
  assert.match(rotated.display_token, /^[A-Za-z0-9_-]{43}$/);
  // Only the hash is stored.
  const stored = await one(
    `select encode(token_hash,'hex') as h from private.salon_queue_displays
     where salon_id=$1`, [salonId]);
  assert.ok(!stored.h.includes(rotated.display_token));

  // Receptionist may view status but not rotate/revoke.
  await setUid(receptionist);
  status = await rpc(
    `select public.get_queue_display_status($1) as result`, [salonId]);
  assert.equal(status.is_active, true);
  assert.ok(!JSON.stringify(status).includes(rotated.display_token));
  await assert.rejects(
    rpc(`select public.rotate_queue_display_token($1) as result`, [salonId]),
    /SALON_ROLE_REQUIRED/);
  await setUid(owner);

  // Queue actions: serving + waiting; pending cannot be marked arrived.
  let res = await rpc(
    `select public.set_queue_state($1,$2,'serving') as result`,
    [salonId, serving.id]);
  assert.equal(res.entry.state, "serving");
  res = await rpc(
    `select public.set_queue_state($1,$2,'arrived') as result`,
    [salonId, waiting.id]);
  assert.equal(res.entry.state, "waiting");
  await assert.rejects(
    rpc(`select public.set_queue_state($1,$2,'arrived') as result`,
      [salonId, pending.id]),
    /QUEUE_REQUIRES_CONFIRMED/);

  // TV payload (anon door): privacy + ordering + estimate.
  await setUid(null);
  let display = await rpc(
    `select public.get_queue_display($1) as result`, [rotated.display_token]);
  assert.equal(display.ok, true, JSON.stringify(display));
  const text = JSON.stringify(display);
  for (const leak of ["0551112222", "0553334444", "محمد", "الشمري", "علي",
                      "طلب معلق", "price"]) {
    assert.ok(!text.includes(leak), `TV payload must not contain ${leak}`);
  }
  assert.equal(display.lanes.length, 1, "pending-only lane never reaches TV");
  const entries = display.lanes[0].entries;
  assert.deepEqual(entries.map((e) => e.state),
    ["serving", "waiting", "upcoming"]);
  assert.equal(entries[0].display_name, null, "code mode shows no name");
  assert.match(entries[0].code, /^[A-Z0-9]{4}$/);
  assert.ok(entries[1].estimated_wait_minutes > 0,
    "waiting estimate from serving remainder");
  assert.equal(entries[1].position_ahead, 0);

  // Call next promotes the waiting turn; calling again re-announces.
  await setUid(owner);
  res = await rpc(
    `select public.call_next_in_queue($1,$2) as result`, [salonId, barber]);
  assert.equal(res.called.state, "called");
  assert.equal(res.called.appointment_id, waiting.id);
  const firstCalledAt = res.called.called_at;
  res = await rpc(
    `select public.call_next_in_queue($1,$2) as result`, [salonId, barber]);
  assert.equal(res.called.appointment_id, waiting.id, "re-announce same turn");
  assert.ok(res.called.called_at >= firstCalledAt);

  // First-name mode: first name only, still no full name / phone.
  await rpc(
    `select public.update_queue_display_settings($1,'first_name',true,true,false) as result`,
    [salonId]);
  await setUid(null);
  display = await rpc(
    `select public.get_queue_display($1) as result`, [rotated.display_token]);
  const named = display.lanes[0].entries.find((e) => e.state === "called");
  assert.equal(named.display_name, "أحمد");
  assert.ok(!JSON.stringify(display).includes("محمد"));

  // Group booking = one turn on the board and the TV.
  await setUid(owner);
  const groupStart = await todayAt(120);
  const group = await rpc(
    `select public.request_group_appointment(
       'queue-salon',$1::jsonb,'parallel',null,'أبو فهد السالم','0559990000',
       $2,null,'key-queue-group') as result`,
    [JSON.stringify([{ service_id: cut, label: null },
                     { service_id: cut, label: "ابني" }]), groupStart]);
  assert.equal(group.ok, true, JSON.stringify(group));
  // Public group requests start pending; the studio confirms first.
  await q(`update public.appointments set status='confirmed'
           where group_id=$1`, [group.group_id]);
  const board = await rpc(
    `select public.get_queue_board($1) as result`, [salonId]);
  const groupEntries = board.entries.filter((e) => e.group_id === group.group_id);
  assert.equal(groupEntries.length, 1, "group is one board entry");
  assert.equal(groupEntries[0].party_size, 2);
  // Marking one child arrived marks the whole turn.
  res = await rpc(
    `select public.set_queue_state($1,$2,'arrived') as result`,
    [salonId, group.appointment_id]);
  assert.equal(res.entry.state, "waiting");
  assert.equal(res.entry.party_size, 2);
  const childStamps = await q(
    `select count(*)::int n from public.appointments
     where group_id=$1 and arrived_at is not null`, [group.group_id]);
  assert.equal(childStamps[0].n, 2, "both children stamped");

  // Client position via the existing manage token: own data only.
  await setUid(null);
  const position = await rpc(
    `select public.get_managed_queue_position($1) as result`,
    [group.manage_token]);
  assert.equal(position.ok, true, JSON.stringify(position));
  assert.equal(position.state, "waiting");
  assert.equal(position.party_size, 2);
  assert.ok(!JSON.stringify(position).includes("055"),
    "client position carries no phone");

  // Revocation is immediate; rotation kills the old link too.
  await setUid(owner);
  await rpc(`select public.revoke_queue_display_token($1) as result`, [salonId]);
  await setUid(null);
  display = await rpc(
    `select public.get_queue_display($1) as result`, [rotated.display_token]);
  assert.deepEqual(display, { ok: false, error: "QUEUE_DISPLAY_INVALID" });
  await setUid(owner);
  const rotated2 = await rpc(
    `select public.rotate_queue_display_token($1) as result`, [salonId]);
  assert.notEqual(rotated2.display_token, rotated.display_token);
  await setUid(null);
  display = await rpc(
    `select public.get_queue_display($1) as result`, [rotated.display_token]);
  assert.equal(display.ok, false, "old link stays dead after rotation");
  display = await rpc(
    `select public.get_queue_display($1) as result`, [rotated2.display_token]);
  assert.equal(display.ok, true, "new link works");
  // Unknown token: same unified error.
  display = await rpc(
    `select public.get_queue_display($1) as result`, ["B".repeat(43)]);
  assert.deepEqual(display, { ok: false, error: "QUEUE_DISPLAY_INVALID" });

  // Specialist sees only entries involving their own profile and
  // cannot act on another specialist's turn.
  const specialist = "55555555-5555-5555-5555-555555555555";
  await q(`insert into auth.users(id,email) values ($1,'s@x.sa')`, [specialist]);
  await q(`insert into public.salon_members(salon_id,user_id,role,barber_id)
           values ($1,$2,'specialist',$3)`, [salonId, specialist, barber2]);
  const otherTurn = await insertAppt("عميل مختص آخر", "0552223333", barber, 300);
  await setUid(specialist);
  const ownBoard = await rpc(
    `select public.get_queue_board($1) as result`, [salonId]);
  assert.ok(ownBoard.entries.every(
    (e) => e.barber_ids.includes(barber2) || e.group_id === group.group_id),
    "specialist board is own-lane only");
  assert.ok(!ownBoard.entries.some((e) => e.appointment_id === otherTurn.id));
  await assert.rejects(
    rpc(`select public.set_queue_state($1,$2,'arrived') as result`,
      [salonId, otherTurn.id]),
    /SALON_ROLE_REQUIRED/);
  await setUid(owner);

  // Rescheduling clears queue stamps (trigger).
  await setUid(owner);
  await q(`update public.appointments
           set starts_at = starts_at + interval '3 hours',
               ends_at = ends_at + interval '3 hours'
           where id=$1`, [waiting.id]);
  const cleared = await one(
    `select arrived_at, called_at from public.appointments where id=$1`,
    [waiting.id]);
  assert.equal(cleared.arrived_at, null);
  assert.equal(cleared.called_at, null);
});

test("queue display modes: server display_name survives, label honours mode", async () => {
  const q = await import("../lib/queue-display.mjs");
  // Exact shape private.get_queue_display returns (display_name, no
  // customer_name): the 2027-01-01 defect dropped it in sanitizing.
  const serverEntry = {
    entry_key: "e9", code: "F3FD", display_name: "أحمد",
    state: "upcoming", position: 1, position_ahead: 0, party_size: 1,
    service_names_ar: ["باقة العريس"], specialist_names: ["خالد"],
    starts_at: "2027-01-01T17:30:00Z", estimated_wait_minutes: 90,
  };
  for (const mode of q.DISPLAY_MODES) {
    const payload = q.sanitizeQueueDisplayPayload({
      ok: true, settings: { display_mode: mode },
      salon: { name_ar: "أتيليه 09", slug: "atelier-09" },
      lanes: [{ barber_id: "b1", barber_name: "خالد", entries: [serverEntry] }],
    });
    const out = payload.lanes[0].entries[0];
    if (mode === "code") {
      assert.equal(out.display_name, null, "code mode hides name");
      assert.equal(q.displayLabel(out, mode), "F3FD");
    } else {
      assert.equal(out.display_name, "أحمد", `${mode}: name preserved`);
    }
    if (mode === "first_name") assert.equal(q.displayLabel(out, mode), "أحمد");
    if (mode === "code_first_name") {
      assert.equal(q.displayLabel(out, mode), "أحمد · F3FD");
    }
  }
  // Full name in display_name is still cut to first name; missing name
  // falls back to code, never blank.
  assert.equal(q.displayLabel(
    { display_name: "أحمد محمد علي", code: "F3FD" }, "code_first_name"),
    "أحمد · F3FD");
  assert.equal(q.displayLabel({ display_name: null, code: "F3FD" }, "first_name"), "F3FD");
});

test("queue board order: lanes by earliest turn, summary counts + next", async () => {
  const q = await import("../lib/queue-display.mjs");
  const lanes = q.sortDisplayLanes([
    { barber_id: "k", barber_name: "خالد", entries: [
      { entry_key: "k1", state: "upcoming", position: 1, starts_at: "2027-01-01T17:30:00Z" },
    ] },
    { barber_id: "s", barber_name: "سمير", entries: [
      { entry_key: "s2", state: "upcoming", position: 2, starts_at: "2027-01-01T16:00:00Z" },
      { entry_key: "s1", state: "waiting", position: 1, starts_at: "2027-01-01T15:30:00Z" },
    ] },
  ]);
  assert.equal(lanes[0].barber_name, "سمير", "earlier lane first, not alphabetical");
  assert.deepEqual(lanes[0].entries.map((e) => e.entry_key), ["s1", "s2"]);
  const summary = q.queueSummary(lanes);
  assert.equal(summary.waitingCount, 1);
  assert.equal(summary.upcomingCount, 2);
  assert.equal(summary.next.entry.entry_key, "s1");
});
