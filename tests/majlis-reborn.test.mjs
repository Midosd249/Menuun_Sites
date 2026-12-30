import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");

test("majlis reborn structure: masthead, visual service rail, instant language", () => {
  const view = read("app/s/[slug]/public-salon-view.tsx");
  const css = read("app/s/[slug]/public-salon.module.css");
  const booking = read("app/s/[slug]/booking-form.tsx");
  assert.match(view, /majlisMasthead/);
  assert.match(view, /majlisLogoPlate/);
  assert.match(view, /toggleLanguage/);
  assert.match(view, /history\.replaceState/);
  assert.match(view, /chooseService/);
  assert.match(css, /MAJLIS REBORN/);
  assert.match(css, /\.templateMajlis \.services\{display:flex/);
  assert.match(css, /\.templateMajlis \.serviceImage\{display:block/);
  assert.match(booking, /submittingRef/);
  assert.match(booking, /successRef/);
  assert.match(booking, /slotsCache/);
  // Language must not refetch slots.
  assert.doesNotMatch(booking, /\[slug, serviceId, date, barberId, english\]/);
});

test("terminal manage link: honest states, no internal leak (PGlite)", async (t) => {
  let loaded = null;
  const candidates = [];
  if (process.env.MENUUN_PGLITE_PATH) candidates.push(process.env.MENUUN_PGLITE_PATH);
  candidates.push("@electric-sql/pglite");
  for (const candidate of candidates) {
    try {
      const mod = await import(candidate.startsWith("/") ? pathToFileURL(candidate).href : candidate);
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
  for (const file of readdirSync(join(root, "supabase/migrations")).filter(f=>f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(join(root, "supabase/migrations", file), "utf8"));
  }
  // Idempotent re-apply.
  await db.exec(read("supabase/migrations/20270110090000_majlis_reborn_terminal_link.sql"));

  const q = async (text, params=[]) => (await db.query(text, params)).rows;
  const one = async (text, params) => (await q(text, params))[0];
  const rpc = async (text, params) => (await one(text, params)).result;
  const setUid = (uid) => q("select set_config('test.uid',$1,false)", [uid || ""]);
  const owner = "11111111-1111-1111-1111-111111111111";
  await q(`insert into auth.users(id,email) values ($1,'o@x.sa')`, [owner]);
  const salonId = (await one(
    `insert into public.salons(slug,name_ar,name_en,timezone,is_active,is_published,created_by,whatsapp)
     values ('reborn-salon','صالون','Salon','Asia/Riyadh',true,true,$1,'966551234567') returning id`, [owner])).id;
  const barberId = (await one(`insert into public.barbers(salon_id,display_name) values ($1,'سامي') returning id`, [salonId])).id;
  await q(`insert into public.salon_members(salon_id,user_id,role) values ($1,$2,'owner')`, [salonId, owner]);
  const serviceId = (await one(
    `insert into public.services(salon_id,name_ar,name_en,price_sar,duration_minutes)
     values ($1,'قص','Cut',90,45) returning id`, [salonId])).id;
  await q(`insert into public.business_hours(salon_id,weekday,opens_at,closes_at,is_closed)
           select $1,d,'08:00','22:00',false from generate_series(0,6) d`, [salonId]);

  let slot = 0;
  async function book() {
    slot += 1;
    const start = new Date(Date.now() + 3*86400_000 + slot*3600_000);
    start.setUTCHours(9+slot,0,0,0);
    const res = await rpc(
      `select public.request_salon_appointment_with_manage_link(
         'reborn-salon',$1,$2,'عميل اختبار','0551234567',$3,null) as result`,
      [serviceId, barberId, start.toISOString()]);
    assert.ok(res.manage_token, JSON.stringify(res));
    return res;
  }
  const get = (token) => rpc(`select public.get_managed_appointment($1) as result`, [token]);

  // 1) Salon cancels with internal + client-visible reason.
  const b1 = await book();
  await setUid(owner);
  await rpc(`select public.set_appointment_status($1,$2,'cancelled','سبب داخلي حساس','تغيّر جدول الصالون') as result`,
    [salonId, b1.appointment_id]);
  await setUid("");
  let view = await get(b1.manage_token);
  assert.equal(view.ok, true);
  assert.equal(view.appointment.status, "cancelled");
  assert.equal(view.appointment.cancellation_reason_client, "تغيّر جدول الصالون");
  assert.equal(view.appointment.cancellation_actor, "salon");
  assert.ok(view.appointment.cancelled_at);
  assert.ok(!JSON.stringify(view).includes("سبب داخلي حساس"), "internal reason leaked");
  assert.equal(view.appointment.can_cancel, false);
  // Terminal link cannot act.
  const act = await rpc(`select public.cancel_managed_appointment($1,'x') as result`, [b1.manage_token]);
  assert.equal(act.ok, false); assert.equal(act.error, "MANAGE_LINK_INVALID");

  // 2) Internal-only reason: client sees no reason text.
  const b2 = await book();
  await setUid(owner);
  await rpc(`select public.set_appointment_status($1,$2,'cancelled','ملاحظة داخلية فقط',null) as result`,
    [salonId, b2.appointment_id]);
  await setUid("");
  view = await get(b2.manage_token);
  assert.equal(view.appointment.status, "cancelled");
  assert.equal(view.appointment.cancellation_reason_client, null);
  assert.ok(!JSON.stringify(view).includes("ملاحظة داخلية فقط"));

  // 3) Client self-cancel: own words visible on reopen.
  const b3 = await book();
  const cancelled = await rpc(`select public.cancel_managed_appointment($1,'ظرف طارئ') as result`, [b3.manage_token]);
  assert.equal(cancelled.ok, true);
  view = await get(b3.manage_token);
  assert.equal(view.appointment.status, "cancelled");
  assert.equal(view.appointment.cancellation_reason_client, "ظرف طارئ");
  assert.equal(view.appointment.cancellation_actor, "client");

  // 4) Completed stays viewable.
  const b4 = await book();
  await setUid(owner);
  await rpc(`select public.set_appointment_status($1,$2,'confirmed',null,null) as result`, [salonId, b4.appointment_id]);
  await rpc(`select public.set_appointment_status($1,$2,'completed',null,null) as result`, [salonId, b4.appointment_id]);
  await setUid("");
  view = await get(b4.manage_token);
  assert.equal(view.appointment.status, "completed");

  // 5) True expiry + unknown token: uniform invalid, no data.
  await q(`update private.appointment_manage_tokens set expires_at=now()-interval '1 minute'
           where appointment_id=$1`, [b4.appointment_id]);
  view = await get(b4.manage_token);
  assert.deepEqual(view, { ok:false, error:"MANAGE_LINK_INVALID" });
  view = await get("Z".repeat(43));
  assert.deepEqual(view, { ok:false, error:"MANAGE_LINK_INVALID" });
});
