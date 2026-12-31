"use client";

// Featured ("المختارة") services: up to MAX_FEATURED services pinned to the
// top of the public salon page, in owner-chosen order.
//
// Contracts (built in parallel, do not redefine here):
// - @/lib/featured-services.mjs { MAX_FEATURED, toggleFeatured, moveFeatured,
//   orderFeatured }
// - Table salon_featured_services(salon_id, position, service_id), read
//   directly; writes go through RPC set_featured_services(p_salon_id,
//   p_service_ids) only.
// Before the batch-2 migration the table/RPC may not exist: reads degrade to
// an empty selection and saving is disabled with an honest message instead
// of crashing or pretending to save.

import { useCallback, useEffect, useMemo, useState } from "react";
import { requestSalonRevalidate } from "@/lib/revalidate-salon-client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ArrowDown, ArrowUp, Star } from "lucide-react";
import {
  MAX_FEATURED,
  moveFeatured,
  orderFeatured,
  toggleFeatured,
} from "@/lib/featured-services.mjs";

export type FeaturedServiceLike = {
  id: string;
  name_ar: string;
  name_en: string | null;
  is_active: boolean;
};

type Lang = "ar" | "en";

const copy = {
  ar: {
    title: "الخدمات المختارة",
    hint: "تظهر الخدمات المختارة أولاً في صفحة الصالون. اختر حتى 6 خدمات بالنجمة بجانب كل خدمة، ورتّبها بالأسهم، ثم احفظ.",
    empty: "لم تختر أي خدمة بعد. اضغط النجمة بجانب خدمة في القائمة أدناه لتثبيتها هنا.",
    save: "حفظ المختارة",
    saving: "جارٍ الحفظ…",
    saved: "تم حفظ الخدمات المختارة.",
    unsaved: "لديك تغييرات غير محفوظة في المختارة.",
    unavailable:
      "حفظ الخدمات المختارة غير مفعّل بعد — فعّل الدفعة 2 (تحديث قاعدة البيانات) ثم أعد المحاولة.",
    loadFailed: "تعذر تحميل الخدمات المختارة الحالية؛ يمكنك المحاولة مجدداً بتحديث الصفحة.",
    moveUp: "نقل لأعلى",
    moveDown: "نقل لأسفل",
    remove: "إزالة من المختارة",
    inactive: "غير نشطة",
    full: "اكتمل العدد (6). أزل خدمة من المختارة قبل إضافة أخرى.",
  },
  en: {
    title: "Featured services",
    hint: "Featured services appear first on the salon page. Star up to 6 services, order them with the arrows, then save.",
    empty: "No featured services yet. Use the star next to a service below to pin it here.",
    save: "Save featured",
    saving: "Saving…",
    saved: "Featured services saved.",
    unsaved: "You have unsaved featured changes.",
    unavailable:
      "Saving featured services is not enabled yet — activate batch 2 (database update), then try again.",
    loadFailed: "Could not load the current featured services; refresh the page to retry.",
    moveUp: "Move up",
    moveDown: "Move down",
    remove: "Remove from featured",
    inactive: "Inactive",
    full: "Featured is full (6). Remove one before adding another.",
  },
} as const;

// toggleFeatured/moveFeatured are expected to return the next id list; accept
// a bare array or an object carrying it, and never trust an invalid result.
function asIdList(value: unknown, fallback: string[]): string[] {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? ((value as { ids?: unknown; featured?: unknown }).ids ??
        (value as { featured?: unknown }).featured)
      : null;
  if (!Array.isArray(list)) return fallback;
  const ids = list.filter((x): x is string => typeof x === "string");
  return [...new Set(ids)].slice(0, MAX_FEATURED);
}

function isMissingBackend(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = error.message || "";
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    error.code === "42883" ||
    /does not exist|schema cache|Could not find the (table|function)/i.test(message)
  );
}

export function useFeaturedServices(db: SupabaseClient | null, salonId: string | null) {
  const [featuredIds, setFeaturedIds] = useState<string[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [available, setAvailable] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setFeaturedIds([]);
    setSavedIds([]);
    setAvailable(true);
    setLoadError(false);
    setNotice("");
    if (!db || !salonId) return;
    let live = true;
    // Separate query on purpose: a missing table (pre-migration) must not
    // break loading the rest of the studio.
    db.from("salon_featured_services")
      .select("service_id,position")
      .eq("salon_id", salonId)
      .order("position")
      .then(({ data, error }) => {
        if (!live) return;
        if (error) {
          if (isMissingBackend(error)) setAvailable(false);
          else setLoadError(true);
          return;
        }
        const ids = (data || [])
          .map((row: { service_id?: unknown }) => row.service_id)
          .filter((x): x is string => typeof x === "string")
          .slice(0, MAX_FEATURED);
        setFeaturedIds(ids);
        setSavedIds(ids);
      });
    return () => {
      live = false;
    };
  }, [db, salonId]);

  const toggle = useCallback((serviceId: string) => {
    setNotice("");
    setFeaturedIds((current) => {
      try {
        return asIdList(toggleFeatured(current, serviceId), current);
      } catch {
        return current.includes(serviceId)
          ? current.filter((id) => id !== serviceId)
          : current.length >= MAX_FEATURED
            ? current
            : [...current, serviceId];
      }
    });
  }, []);

  const move = useCallback((serviceId: string, direction: -1 | 1) => {
    setNotice("");
    setFeaturedIds((current) => {
      try {
        return asIdList(moveFeatured(current, serviceId, direction), current);
      } catch {
        const index = current.indexOf(serviceId);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= current.length) return current;
        const next = [...current];
        [next[index], next[target]] = [next[target], next[index]];
        return next;
      }
    });
  }, []);

  const dirty = useMemo(
    () =>
      featuredIds.length !== savedIds.length ||
      featuredIds.some((id, index) => id !== savedIds[index]),
    [featuredIds, savedIds],
  );

  const save = useCallback(
    async (lang: Lang) => {
      if (!db || !salonId || saving) return;
      const t = copy[lang];
      if (!available) {
        setNotice(t.unavailable);
        return;
      }
      setSaving(true);
      setNotice("");
      try {
        const { error } = await db.rpc("set_featured_services", {
          p_salon_id: salonId,
          p_service_ids: featuredIds,
        });
        if (error) {
          if (isMissingBackend(error)) {
            setAvailable(false);
            setNotice(t.unavailable);
          } else if (/FEATURED_SERVICE_INVALID/.test(error.message || "")) {
            setNotice(lang === "ar"
              ? "إحدى الخدمات المختارة غير نشطة أو لم تعد موجودة. أزلها من المختارة ثم احفظ مجدداً."
              : "One featured service is inactive or no longer exists. Remove it from featured, then save again.");
          } else {
            setNotice(error.message || t.loadFailed);
          }
          return;
        }
        requestSalonRevalidate({ salonId });
        setSavedIds(featuredIds);
        setNotice(t.saved);
      } finally {
        setSaving(false);
      }
    },
    [available, db, featuredIds, salonId, saving],
  );

  return {
    featuredIds,
    available,
    loadError,
    saving,
    notice,
    dirty,
    toggle,
    move,
    save,
    isFull: featuredIds.length >= MAX_FEATURED,
  };
}

export type FeaturedState = ReturnType<typeof useFeaturedServices>;

export default function FeaturedServicesBar({
  services,
  lang,
  canEdit,
  disabledReason,
  featured,
}: {
  services: FeaturedServiceLike[];
  lang: Lang;
  canEdit: boolean;
  disabledReason: string;
  featured: FeaturedState;
}) {
  const t = copy[lang];
  const ordered = useMemo(() => {
    // orderFeatured(services, ids) is the expected contract; fall back to a
    // local ordering if it returns anything unexpected.
    try {
      const result = orderFeatured(services, featured.featuredIds) as unknown;
      if (
        Array.isArray(result) &&
        result.every((x) => x && typeof x === "object" && "id" in (x as object))
      ) {
        const picked = (result as FeaturedServiceLike[]).filter((s) =>
          featured.featuredIds.includes(s.id),
        );
        if (picked.length === featured.featuredIds.length) return picked;
      }
    } catch {
      /* fall through to local ordering */
    }
    const byId = new Map(services.map((s) => [s.id, s]));
    return featured.featuredIds
      .map((id) => byId.get(id))
      .filter((s): s is FeaturedServiceLike => Boolean(s));
  }, [services, featured.featuredIds]);

  const name = (s: FeaturedServiceLike) =>
    lang === "ar" ? s.name_ar : s.name_en || s.name_ar;

  return (
    <section className="owner-featured-bar" aria-label={t.title}>
      <div className="owner-featured-head">
        <h3>
          <Star size={16} aria-hidden="true" /> {t.title}{" "}
          <span className="owner-featured-count" dir="ltr">
            ({featured.featuredIds.length}/{MAX_FEATURED})
          </span>
        </h3>
        <button
          type="button"
          className="owner-small-primary"
          disabled={!canEdit || !featured.available || featured.saving || !featured.dirty}
          title={!canEdit ? disabledReason : !featured.available ? t.unavailable : undefined}
          onClick={() => void featured.save(lang)}
        >
          {featured.saving ? t.saving : t.save}
        </button>
      </div>
      <p className="owner-featured-hint">{t.hint}</p>
      {!canEdit && <p className="owner-readonly-reason">{disabledReason}</p>}
      {!featured.available && (
        <p className="owner-notice" role="status">
          {t.unavailable}
        </p>
      )}
      {featured.loadError && (
        <p className="owner-notice" role="status">
          {t.loadFailed}
        </p>
      )}
      {ordered.length ? (
        <ol className="owner-featured-list">
          {ordered.map((service, index) => (
            <li key={service.id} className="owner-featured-item">
              <span className="owner-featured-position" aria-hidden="true">
                {index + 1}
              </span>
              <span className="owner-featured-name">
                {name(service)}
                {!service.is_active && <small> · {t.inactive}</small>}
              </span>
              <span className="owner-featured-actions">
                <button
                  type="button"
                  className="owner-icon-button"
                  aria-label={`${t.moveUp}: ${name(service)}`}
                  disabled={!canEdit || index === 0}
                  onClick={() => featured.move(service.id, -1)}
                >
                  <ArrowUp size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="owner-icon-button"
                  aria-label={`${t.moveDown}: ${name(service)}`}
                  disabled={!canEdit || index === ordered.length - 1}
                  onClick={() => featured.move(service.id, 1)}
                >
                  <ArrowDown size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="owner-icon-button owner-featured-remove"
                  aria-label={`${t.remove}: ${name(service)}`}
                  disabled={!canEdit}
                  onClick={() => featured.toggle(service.id)}
                >
                  <Star size={15} fill="currentColor" aria-hidden="true" />
                </button>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="owner-empty owner-featured-empty">{t.empty}</p>
      )}
      {featured.isFull && canEdit && <p className="owner-featured-hint">{t.full}</p>}
      {featured.dirty && featured.available && (
        <p className="owner-featured-dirty" role="status">
          {t.unsaved}
        </p>
      )}
      {featured.notice && (
        <p className="owner-notice" role="status">
          {featured.notice}
        </p>
      )}
    </section>
  );
}
