"use client";
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Facebook, Globe, ImagePlus, Instagram, MapPin, Trash2, Upload, Youtube } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { requestSalonRevalidate } from "@/lib/revalidate-salon-client";
import { compressImageFile } from "@/lib/image-compress";
import { IMAGE_CAPS } from "@/lib/image-size.mjs";
import { resolveMediaUrls } from "@/lib/media-url.mjs";
import { buildDirections, parseCoordinatesInput, validCoordinates } from "@/lib/maps.mjs";
import {
  ConsentBar, ConsentSheet, ConfirmSheet, MediaToast,
  scheduleDeferredDelete, useMediaConsent, useMediaToast,
} from "./media-shared";
import {
  GALLERY_LIMIT, mediaErrorMessage, validateImagePick,
} from "@/lib/media-errors.mjs";

const BUCKET = "salon-public-media";
const MAX_FILE_SIZE = 10 * 1024 * 1024;
// HEIC is pickable on purpose: the owner then gets an Arabic
// explanation + conversion steps instead of a silently greyed file.
const ACCEPTED_IMAGES = "image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif,.heic,.heif";
type MediaAsset = { id: string; kind: string; storage_path: string; public_url: string | null; alt_ar: string | null; alt_en: string | null; sort_order: number; mime_type?: string; byte_size?: number; is_active?: boolean; is_public?: boolean; created_by?: string | null };
type ServiceAsset = { id: string; name_ar: string; image_url?: string | null; price_sar: number; duration_minutes: number; is_active?: boolean };
type BarberAsset = { id: string; display_name: string; image_url?: string | null; bio_ar: string | null; is_active?: boolean };
type SocialLinks = { instagram_url: string; tiktok_url: string; snapchat_url: string; facebook_url: string; google_maps_url: string; website_url: string; x_url: string; youtube_url: string };
const EMPTY_LINKS: SocialLinks = { instagram_url: "", tiktok_url: "", snapchat_url: "", facebook_url: "", google_maps_url: "", website_url: "", x_url: "", youtube_url: "" };

function safeName(name: string) { return name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-90) || "image"; }
function validateImage(file: File) {
  const problem = validateImagePick(file, "ar");
  if (problem) throw new Error(problem);
}
function normalizeUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : "https://" + trimmed;
  let parsed: URL;
  try { parsed = new URL(candidate); } catch { throw new Error("أحد الروابط غير صالح."); }
  if (parsed.protocol !== "https:" || !parsed.hostname.includes(".")) throw new Error("استخدم روابط آمنة تبدأ بـ https://.");
  return parsed.toString();
}
function pathFromPublicUrl(url: string | null) {
  if (!url) return null;
  const marker = "/object/public/" + BUCKET + "/";
  const index = url.indexOf(marker);
  return index >= 0 ? decodeURIComponent(url.slice(index + marker.length).split("?")[0]) : null;
}

export default function SalonMediaEditor({ salonId, initialLogoUrl, lang = "ar", canEdit = true, initialServices = [], initialBarbers = [] }: {
  salonId: string; initialLogoUrl: string | null; lang?: "ar" | "en"; canEdit?: boolean;
  // Services/team already loaded by the studio shell are the single source
  // of truth: seed from them so this section never claims "add services
  // first" while the services tab shows six. The editor's own refresh
  // below only enriches image_url; a failed refresh keeps the seed.
  initialServices?: ServiceAsset[]; initialBarbers?: BarberAsset[];
}) {
  const [db] = useState(() => createSupabaseBrowserClient());
  const [logoUrl, setLogoUrl] = useState(initialLogoUrl);
  const [media, setMedia] = useState<MediaAsset[]>([]);
  const [heroMedia, setHeroMedia] = useState<MediaAsset | null>(null);
  const [locationMedia, setLocationMedia] = useState<MediaAsset | null>(null);
  const [services, setServices] = useState<ServiceAsset[]>(initialServices);
  const [barbers, setBarbers] = useState<BarberAsset[]>(initialBarbers);
  const [links, setLinks] = useState<SocialLinks>(EMPTY_LINKS);
  const [socialLinksAvailable, setSocialLinksAvailable] = useState(true);
  // x_url/youtube_url arrive with the batch-2 migration; before it the
  // legacy six links keep working and these two stay honestly disabled.
  const [extendedLinksAvailable, setExtendedLinksAvailable] = useState(true);
  // Salon coordinates (directions button): columns arrive with the
  // coordinates migration; before it the fields stay honestly disabled
  // and directions fall back to the Maps link / text address.
  const [coordsAvailable, setCoordsAvailable] = useState(true);
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [coordsPaste, setCoordsPaste] = useState("");
  const [coordsNote, setCoordsNote] = useState("");
  const [serviceImagesAvailable, setServiceImagesAvailable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // Explicit consent before any photo is uploaded for public display.
  // Shared across every editor copy + the video editor (one gate).
  const [mediaConsent, setMediaConsent] = useMediaConsent(salonId);
  const { toasts, show: showToast, dismiss: dismissToast } = useMediaToast();
  const [consentSheet, setConsentSheet] = useState(false);
  const [pendingInput, setPendingInput] = useState<HTMLInputElement | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{
    title: string; body: string; confirmLabel: string;
    thumbUrl?: string | null; itemName?: string | null;
    run: () => Promise<void>;
  } | null>(null);
  // Upload labels stay tappable without consent: the tap explains
  // itself via the consent sheet instead of doing nothing silently.
  const guardConsent = (event: { preventDefault: () => void; currentTarget: HTMLElement }) => {
    if (mediaConsent || !canEdit) return;
    event.preventDefault();
    setPendingInput(
      event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]'));
    setConsentSheet(true);
  };
  const [signedUrls, setSignedUrls] = useState<Map<string, string>>(new Map());
  const displayUrl = (url: string | null) => (url ? signedUrls.get(url) || url : url);
  useEffect(() => {
    const urls = [logoUrl, heroMedia?.public_url, locationMedia?.public_url,
      ...media.map(item => item.public_url), ...services.map(item => item.image_url),
      ...barbers.map(item => item.image_url)].filter((url): url is string => Boolean(url));
    if (!urls.length) return;
    let live = true;
    // Buckets are private since batch 1; previews use signed URLs (member
    // select policy). Falls back to stored URLs before the migration.
    resolveMediaUrls(urls, async (bucket, paths) => {
      const { data, error } = await db.storage.from(bucket).createSignedUrls(paths, 3600);
      if (error || !data) return null;
      return new Map(data.filter(item => item.signedUrl && !item.error).map(item => [item.path as string, item.signedUrl as string]));
    }).then(resolved => { if (live) setSignedUrls(resolved); }).catch(() => {});
    return () => { live = false; };
  }, [db, logoUrl, heroMedia, locationMedia, media, services, barbers]);
  const [, setNoticeState] = useState("");
  const setNotice = (
    text: string, undo?: (() => void) | null,
    kind: "success" | "error" = "success",
  ) => {
    setNoticeState(text);
    if (text) showToast(text, undo, kind);
    // Every successful media/link/coordinate save lands here:
    // bust the public page cache so visitors see it immediately.
    if (text && kind === "success") requestSalonRevalidate({ salonId });
  };

  async function load() {
    // Fault-isolated: each query settles on its own. One failing query
    // (media, social, ...) must never empty the services/team lists, and
    // inactive services/profiles stay visible here so their photos can
    // still be managed. Errors surface as a notice, not as fake emptiness.
    const [mediaResult, serviceResult, barberResult, socialResult, coordsResult] = await Promise.all([
      db.from("media_assets").select("id,kind,storage_path,public_url,alt_ar,alt_en,sort_order,mime_type,byte_size,is_active,is_public,created_by").eq("salon_id", salonId).in("kind", ["gallery", "hero_poster", "location_image"]).order("sort_order"),
      db.from("services").select("id,name_ar,image_url,price_sar,duration_minutes,is_active").eq("salon_id", salonId).order("sort_order"),
      db.from("barbers").select("id,display_name,image_url,bio_ar,is_active").eq("salon_id", salonId).order("sort_order"),
      db.from("salons").select("id,instagram_url,tiktok_url,snapchat_url,facebook_url,google_maps_url,website_url,x_url,youtube_url").eq("id", salonId).maybeSingle(),
      db.from("salons").select("latitude,longitude").eq("id", salonId).maybeSingle()
    ]);
    if (coordsResult.error) {
      // Pre-migration schema (or no grant yet): disable honestly.
      setCoordsAvailable(false);
    } else {
      setCoordsAvailable(true);
      const row = coordsResult.data as { latitude: number | string | null; longitude: number | string | null } | null;
      setLatitude(row?.latitude != null ? String(row.latitude) : "");
      setLongitude(row?.longitude != null ? String(row.longitude) : "");
    }
    const failures: string[] = [];
    if (mediaResult.error) failures.push(mediaResult.error.message || "media");
    else {
      const mediaRows = (mediaResult.data || []) as MediaAsset[];
      setMedia(mediaRows.filter(item => item.kind === "gallery"));
      setHeroMedia(mediaRows.find(item => item.kind === "hero_poster") || null);
      setLocationMedia(mediaRows.find(item => item.kind === "location_image") || null);
    }
    if (barberResult.error) failures.push(barberResult.error.message || "barbers");
    else setBarbers((barberResult.data || []) as BarberAsset[]);
    if (serviceResult.error && /image_url/.test(serviceResult.error.message || "")) {
      setServiceImagesAvailable(false);
      const legacy = await db.from("services").select("id,name_ar,price_sar,duration_minutes,is_active").eq("salon_id", salonId).order("sort_order");
      if (legacy.error) failures.push(legacy.error.message || "services");
      else
      setServices((legacy.data || []).map((row: any) => ({ ...row, image_url: null })) as ServiceAsset[]);
    } else if (serviceResult.error) {
      failures.push(serviceResult.error.message || "services");
    } else {
      setServiceImagesAvailable(true);
      setServices((serviceResult.data || []) as ServiceAsset[]);
    }
    if (socialResult.error && /x_url|youtube_url/.test(socialResult.error.message || "")) {
      // Pre-batch-2 schema: retry with the legacy columns only.
      const legacy = await db.from("salons").select("id,instagram_url,tiktok_url,snapchat_url,facebook_url,google_maps_url,website_url").eq("id", salonId).maybeSingle();
      if (legacy.error && /instagram_url|tiktok_url|snapchat_url|facebook_url|google_maps_url|website_url/.test(legacy.error.message || "")) {
        setSocialLinksAvailable(false);
        setExtendedLinksAvailable(false);
        setLinks(EMPTY_LINKS);
      } else if (legacy.error) {
        failures.push(legacy.error.message || "social");
      } else {
        setSocialLinksAvailable(true);
        setExtendedLinksAvailable(false);
        const row = legacy.data as Partial<SocialLinks> | null;
        setLinks({ instagram_url: row?.instagram_url || "", tiktok_url: row?.tiktok_url || "", snapchat_url: row?.snapchat_url || "", facebook_url: row?.facebook_url || "", google_maps_url: row?.google_maps_url || "", website_url: row?.website_url || "", x_url: "", youtube_url: "" });
      }
    } else if (socialResult.error && /instagram_url|tiktok_url|snapchat_url|facebook_url|google_maps_url|website_url/.test(socialResult.error.message || "")) {
      setSocialLinksAvailable(false);
      setExtendedLinksAvailable(false);
      setLinks(EMPTY_LINKS);
    } else if (socialResult.error) {
      failures.push(socialResult.error.message || "social");
    } else {
      setSocialLinksAvailable(true);
      setExtendedLinksAvailable(true);
      const row = socialResult.data as Partial<SocialLinks> | null;
      setLinks({ instagram_url: row?.instagram_url || "", tiktok_url: row?.tiktok_url || "", snapchat_url: row?.snapchat_url || "", facebook_url: row?.facebook_url || "", google_maps_url: row?.google_maps_url || "", website_url: row?.website_url || "", x_url: row?.x_url || "", youtube_url: row?.youtube_url || "" });
    }
    setLoaded(true);
    if (failures.length) setNotice((lang === "ar" ? "تعذر تحميل بعض بيانات الصور: " : "Some photo data failed to load: ") + failures.join(" · "));
  }

  useEffect(() => { setLogoUrl(initialLogoUrl); let live = true; load().catch(e => live && setNotice(mediaErrorMessage(e, lang), null, "error")); return () => { live = false; }; }, [salonId, initialLogoUrl]);

  async function uploadLogo(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget, file = input.files?.[0]; input.value = "";
    if (!file) return;
    if (!mediaConsent) { setNotice("أكّد أولاً أن لديك حق نشر الصور المرفوعة."); return; }
    setBusy(true); setNotice("");
    let path = "";
    try {
      validateImage(file);
      const upload = await compressImageFile(file, IMAGE_CAPS.logo);
      path = salonId + "/logo/" + crypto.randomUUID() + "-" + safeName(upload.name);
      const { error: uploadError } = await db.storage.from(BUCKET).upload(path, upload, { contentType: upload.type, cacheControl: "3600", upsert: false });
      if (uploadError) throw uploadError;
      const url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      const { data, error } = await db.from("salons").update({ logo_url: url }).eq("id", salonId).select("id").maybeSingle();
      if (error || !data) { await db.storage.from(BUCKET).remove([path]); if (error) throw error; throw new Error("لا توجد صلاحية لتعديل هذا الصالون."); }
      const oldPath = pathFromPublicUrl(logoUrl);
      setLogoUrl(url); setNotice("تم تحديث شعار الصالون.");
      if (oldPath && oldPath !== path) void db.storage.from(BUCKET).remove([oldPath]);
    } catch (e: any) { setNotice(mediaErrorMessage(e, lang), null, "error"); }
    finally { setBusy(false); }
  }

  // Deferred storage cleanup: the file survives the undo window.
  function deferStorageDelete(path: string | null) {
    if (!path) return () => {};
    // Registry flushes on pagehide so closing the tab does not
    // orphan the file (best effort; see media-shared).
    return scheduleDeferredDelete(() => {
      void db.storage.from(BUCKET).remove([path]);
    });
  }

  function removeLogo() {
    if (busy || !logoUrl) return;
    const snapshot = logoUrl;
    setPendingDelete({
      thumbUrl: displayUrl(snapshot), itemName: "شعار الصالون",
      title: "إزالة شعار الصالون؟",
      body: "سيختفي الشعار من صفحة صالونك فوراً ويظهر بديل نصي. يمكنك التراجع خلال ٣٠ ثانية بعد الإزالة.",
      confirmLabel: "إزالة الشعار",
      run: async () => {
        setBusy(true);
        try {
          const { data, error } = await db.from("salons").update({ logo_url: null }).eq("id", salonId).select("id").maybeSingle();
          if (error) throw error;
          if (!data) throw new Error("لا توجد صلاحية لتعديل هذا الصالون.");
          setLogoUrl(null);
          const cancelDelete = deferStorageDelete(pathFromPublicUrl(snapshot));
          setNotice("تمت إزالة الشعار.", () => {
            cancelDelete();
            void db.from("salons").update({ logo_url: snapshot })
              .eq("id", salonId).is("logo_url", null).select("id")
              .then(({ data }) => {
                if (data?.length) {
                  setLogoUrl(snapshot); setNotice("تمت استعادة الشعار.");
                } else {
                  setNotice("لم تُستعد: يوجد شعار أحدث الآن.", null, "error");
                }
              });
          });
        } catch (e: any) { setNotice(mediaErrorMessage(e, lang), null, "error"); }
        finally { setBusy(false); }
      },
    });
  }

  function removeTargetImage(kind: "services" | "barbers", item: ServiceAsset | BarberAsset) {
    if (busy) return;
    const snapshot = item.image_url ?? null;
    setPendingDelete({
      thumbUrl: displayUrl(snapshot),
      itemName: kind === "services"
        ? (item as ServiceAsset).name_ar
        : (item as BarberAsset).display_name,
      title: "إزالة الصورة الحالية؟",
      body: "ستختفي الصورة من صفحة صالونك فوراً ويظهر بديل مناسب. يمكنك التراجع خلال ٣٠ ثانية بعد الإزالة.",
      confirmLabel: "إزالة الصورة",
      run: async () => {
        setBusy(true);
        try {
          const table = kind === "services" ? "services" : "barbers";
          const { data, error } = await db.from(table).update({ image_url: null }).eq("id", item.id).eq("salon_id", salonId).select("id").maybeSingle();
          if (error) throw error;
          if (!data) throw new Error("لا توجد صلاحية لتعديل هذا العنصر.");
          await load();
          const cancelDelete = deferStorageDelete(pathFromPublicUrl(snapshot));
          setNotice("تمت إزالة الصورة وسيظهر بديل مناسب في الصفحة.", () => {
            cancelDelete();
            void db.from(table).update({ image_url: snapshot })
              .eq("id", item.id).eq("salon_id", salonId)
              .is("image_url", null).select("id")
              .then(async ({ data }) => {
                await load();
                setNotice(data?.length
                  ? "تمت استعادة الصورة."
                  : "لم تُستعد: توجد صورة أحدث الآن.",
                  null, data?.length ? "success" : "error");
              });
          });
        } catch (e: any) { setNotice(mediaErrorMessage(e, lang), null, "error"); }
        finally { setBusy(false); }
      },
    });
  }

  async function uploadGallery(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget, files = Array.from(input.files || []); input.value = "";
    if (!files.length) return;
    if (!mediaConsent) { setNotice("أكّد أولاً أن لديك حق نشر الصور المرفوعة."); return; }
    setBusy(true); setNotice("");
    try {
      if (media.length + files.length > GALLERY_LIMIT) {
        throw new Error(`وصل معرض الصور إلى الحد الأقصى (${GALLERY_LIMIT} صورة). احذف صورة قديمة أولاً ثم أضف الجديدة.`);
      }
      for (const file of files) validateImage(file);
      const { data: { user } } = await db.auth.getUser();
      for (const [index, file] of files.entries()) {
        const upload = await compressImageFile(file, IMAGE_CAPS.gallery);
        const path = salonId + "/gallery/" + crypto.randomUUID() + "-" + safeName(upload.name);
        const { error: uploadError } = await db.storage.from(BUCKET).upload(path, upload, { contentType: upload.type, cacheControl: "3600", upsert: false });
        if (uploadError) throw uploadError;
        const publicUrl = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
        const { error } = await db.from("media_assets").insert({ salon_id: salonId, kind: "gallery", storage_path: path, public_url: publicUrl, mime_type: upload.type, byte_size: upload.size, alt_ar: "صورة من أعمال الحلاقة والعناية", alt_en: "Men’s haircut and grooming portfolio image", sort_order: media.length + index, is_active: true, is_public: true, created_by: user?.id || null });
        if (error) { await db.storage.from(BUCKET).remove([path]); throw error; }
      }
      await load(); setNotice("تم رفع الصور وإضافتها إلى معرض الصالون.");
    } catch (e: any) { setNotice(mediaErrorMessage(e, lang), null, "error"); }
    finally { setBusy(false); }
  }

  async function uploadTargetImage(file: File, kind: "services" | "barbers", id: string, currentUrl: string | null) {
    validateImage(file);
    if (kind === "services" && !serviceImagesAvailable) throw new Error("يلزم تطبيق تحديث قاعدة البيانات لتفعيل صور الخدمات.");
    const upload = await compressImageFile(file, kind === "services" ? IMAGE_CAPS.service : IMAGE_CAPS.barber);
    const path = salonId + "/" + kind + "/" + id + "/" + crypto.randomUUID() + "-" + safeName(upload.name);
    const { error: uploadError } = await db.storage.from(BUCKET).upload(path, upload, { contentType: upload.type, cacheControl: "3600", upsert: false });
    if (uploadError) throw uploadError;
    const url = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    const table = kind === "services" ? "services" : "barbers";
    const { data, error } = await db.from(table).update({ image_url: url }).eq("id", id).eq("salon_id", salonId).select("id").maybeSingle();
    if (error || !data) {
      await db.storage.from(BUCKET).remove([path]);
      if (error) throw error;
      throw new Error("لا توجد صلاحية لتعديل هذا العنصر.");
    }
    const oldPath = pathFromPublicUrl(currentUrl);
    if (oldPath) await db.storage.from(BUCKET).remove([oldPath]);
  }

  async function uploadSpecialImage(event: ChangeEvent<HTMLInputElement>, kind: "hero_poster" | "location_image", current: MediaAsset | null) {
    const input = event.currentTarget, file = input.files?.[0]; input.value = "";
    if (!file) return;
    if (!mediaConsent) { setNotice("أكّد أولاً أن لديك حق نشر الصور المرفوعة."); return; }
    setBusy(true); setNotice("");
    let path = "";
    try {
      validateImage(file);
      const { data: { user } } = await db.auth.getUser();
      const upload = await compressImageFile(file, kind === "hero_poster" ? IMAGE_CAPS.hero : IMAGE_CAPS.location);
      path = salonId + "/" + kind + "/" + crypto.randomUUID() + "-" + safeName(upload.name);
      const { error: uploadError } = await db.storage.from(BUCKET).upload(path, upload, { contentType: upload.type, cacheControl: "3600", upsert: false });
      if (uploadError) throw uploadError;
      const publicUrl = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      const isHero = kind === "hero_poster";
      const { data, error } = await db.from("media_assets").insert({
        salon_id: salonId, kind, storage_path: path, public_url: publicUrl, mime_type: upload.type, byte_size: upload.size,
        alt_ar: isHero ? "الصورة الرئيسية لصالون فورج للعناية الرجالية" : "صورة موقع الصالون وأجوائه",
        alt_en: isHero ? "Forge Men salon hero image" : "Salon location and interior image",
        sort_order: 0, is_active: true, is_public: true, created_by: user?.id || null
      }).select("id").maybeSingle();
      if (error || !data) {
        await db.storage.from(BUCKET).remove([path]);
        if (error) throw error;
        throw new Error("لا توجد صلاحية لحفظ الصورة.");
      }
      if (current) {
        // Atomic-feeling replace: old row deactivated + unpublished
        // first (public page only reads active+public), file removed
        // after; a failure leaves the new image live, never the old.
        const { error: deactivateError } = await db.from("media_assets")
          .update({ is_active: false, is_public: false })
          .eq("id", current.id).eq("salon_id", salonId);
        if (deactivateError) throw deactivateError;
        const oldPath = pathFromPublicUrl(current.public_url);
        if (oldPath) await db.storage.from(BUCKET).remove([oldPath]);
        await db.from("media_assets").delete().eq("id", current.id).eq("salon_id", salonId);
      }
      await load();
      setNotice(isHero ? "تم تحديث الصورة الرئيسية." : "تم تحديث صورة الموقع.");
    } catch (e: any) { setNotice(mediaErrorMessage(e, lang), null, "error"); }
    finally { setBusy(false); }
  }

  async function saveAltText(item: MediaAsset, field: "alt_ar" | "alt_en", value: string) {
    const { error } = await db.from("media_assets").update({ [field]: value.trim() || null }).eq("id", item.id).eq("salon_id", salonId);
    if (error) { setNotice(mediaErrorMessage(error, lang), null, "error"); return; }
    await load();
    setNotice("تم حفظ النص البديل للصورة.");
  }

  async function uploadServiceImage(event: ChangeEvent<HTMLInputElement>, service: ServiceAsset) {
    const input = event.currentTarget, file = input.files?.[0]; input.value = "";
    if (!file) return;
    if (!mediaConsent) { setNotice("أكّد أولاً أن لديك حق نشر الصور المرفوعة."); return; }
    setBusy(true); setNotice("");
    try { await uploadTargetImage(file, "services", service.id, service.image_url ?? null); await load(); setNotice("تم تحديث صورة الخدمة: " + service.name_ar); }
    catch (e: any) { setNotice(mediaErrorMessage(e, lang), null, "error"); }
    finally { setBusy(false); }
  }

  async function uploadBarberImage(event: ChangeEvent<HTMLInputElement>, barber: BarberAsset) {
    const input = event.currentTarget, file = input.files?.[0]; input.value = "";
    if (!file) return;
    if (!mediaConsent) { setNotice("أكّد أولاً أن لديك حق نشر الصور المرفوعة."); return; }
    setBusy(true); setNotice("");
    try { await uploadTargetImage(file, "barbers", barber.id, barber.image_url ?? null); await load(); setNotice("تم تحديث صورة الحلاق: " + barber.display_name); }
    catch (e: any) { setNotice(mediaErrorMessage(e, lang), null, "error"); }
    finally { setBusy(false); }
  }

  function removeImage(item: MediaAsset) {
    if (busy) return;
    setPendingDelete({
      thumbUrl: displayUrl(item.public_url),
      itemName: item.alt_ar || item.storage_path.split("/").pop() || null,
      title: item.kind === "gallery" ? "حذف هذه الصورة من المعرض؟" : "حذف هذه الصورة؟",
      body: "ستختفي الصورة من صفحة صالونك فوراً. يمكنك التراجع خلال ٣٠ ثانية بعد الحذف، وبعدها يُحذف الملف نهائياً.",
      confirmLabel: "حذف الصورة",
      run: async () => {
        setBusy(true);
        try {
          const { data, error } = await db.from("media_assets").delete().eq("id", item.id).eq("salon_id", salonId).select("id").maybeSingle();
          if (error) throw error;
          if (!data) throw new Error("لا توجد صلاحية لحذف هذه الصورة.");
          await load();
          const cancelDelete = deferStorageDelete(pathFromPublicUrl(item.public_url));
          setNotice("تم حذف الصورة.", () => {
            cancelDelete();
            if (item.kind === "gallery" && media.length >= GALLERY_LIMIT) {
              setNotice("لم تُستعد: المعرض ممتلئ الآن.", null, "error");
              return;
            }
            void db.from("media_assets").insert({
              id: item.id, salon_id: salonId, kind: item.kind,
              storage_path: item.storage_path, public_url: item.public_url,
              mime_type: item.mime_type || "image/jpeg",
              byte_size: item.byte_size || 1,
              alt_ar: item.alt_ar, alt_en: item.alt_en,
              sort_order: item.sort_order,
              is_active: item.is_active ?? true,
              is_public: item.is_public ?? true,
              created_by: item.created_by ?? null,
            }).then(async ({ error: undoError }) => {
              await load();
              setNotice(undoError
                ? "تعذرت الاستعادة التلقائية؛ ارفع الصورة من جديد."
                : "تمت استعادة الصورة.");
            });
          });
        } catch (e: any) { setNotice(mediaErrorMessage(e, lang), null, "error"); }
        finally { setBusy(false); }
      },
    });
  }

  function extractCoordinates() {
    const source = coordsPaste.trim() || links.google_maps_url.trim();
    const coords = parseCoordinatesInput(source);
    if (!coords) {
      setCoordsNote(lang === "ar"
        ? "لم نجد إحداثيات داخل هذا النص. الروابط المختصرة (maps.app.goo.gl) لا تحمل إحداثيات: افتح الرابط في خرائط Google، انسخ الرابط الكامل من شريط العنوان، أو الصق الإحداثيات بصيغة 24.7136, 46.6753."
        : "No coordinates found in that text. Short links (maps.app.goo.gl) carry none: open the link in Google Maps and copy the full address-bar URL, or paste coordinates as 24.7136, 46.6753.");
      return;
    }
    setLatitude(String(coords.latitude));
    setLongitude(String(coords.longitude));
    setCoordsNote(lang === "ar"
      ? `استُخرجت الإحداثيات: ${coords.latitude}, ${coords.longitude} — اضغط «حفظ» لتثبيتها.`
      : `Extracted: ${coords.latitude}, ${coords.longitude} — press Save to store them.`);
  }

  async function saveSocialLinks(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setNotice("");
    try {
      if (!socialLinksAvailable) throw new Error("يلزم تطبيق تحديث قاعدة البيانات لتفعيل روابط التواصل.");
      const payload: Record<string, string | number | null> = {
        instagram_url: normalizeUrl(links.instagram_url),
        tiktok_url: normalizeUrl(links.tiktok_url),
        snapchat_url: normalizeUrl(links.snapchat_url),
        facebook_url: normalizeUrl(links.facebook_url),
        google_maps_url: normalizeUrl(links.google_maps_url),
        website_url: normalizeUrl(links.website_url)
      };
      if (extendedLinksAvailable) {
        payload.x_url = normalizeUrl(links.x_url);
        payload.youtube_url = normalizeUrl(links.youtube_url);
      }
      let coordsDropped = false;
      if (coordsAvailable) {
        const latText = latitude.trim(), lngText = longitude.trim();
        if (!latText && !lngText) {
          payload.latitude = null;
          payload.longitude = null;
        } else {
          const coords = validCoordinates(latText, lngText);
          if (!coords) throw new Error(lang === "ar"
            ? "الإحداثيات غير صالحة: أدخل خط عرض بين ‎-90 و90 وخط طول بين ‎-180 و180، أو الصق رابط خرائط Google واضغط «استخراج الإحداثيات»."
            : "Invalid coordinates: latitude must be -90..90 and longitude -180..180, or paste a Google Maps link and press “Extract coordinates”.");
          payload.latitude = coords.latitude;
          payload.longitude = coords.longitude;
        }
      }
      let { data, error } = await db.from("salons").update(payload).eq("id", salonId).select("id").maybeSingle();
      if (error && coordsAvailable && /latitude|longitude/.test(error.message || "")) {
        const { latitude: _lat, longitude: _lng, ...noCoords } = payload;
        ({ data, error } = await db.from("salons").update(noCoords).eq("id", salonId).select("id").maybeSingle());
        coordsDropped = !error;
        if (coordsDropped) setCoordsAvailable(false);
      }
      let extendedDropped = false;
      if (error && extendedLinksAvailable && /x_url|youtube_url/.test(error.message || "")) {
        // Columns/grants vanished (pre-migration): save the legacy links
        // and say plainly that X/YouTube were not saved.
        const { x_url: _x, youtube_url: _y, ...legacyPayload } = payload;
        ({ data, error } = await db.from("salons").update(legacyPayload).eq("id", salonId).select("id").maybeSingle());
        extendedDropped = !error;
        if (extendedDropped) setExtendedLinksAvailable(false);
      }
      if (error) throw error;
      if (!data) throw new Error("لا توجد صلاحية لتعديل روابط هذا الصالون.");
      await load();
      setNotice(coordsDropped
        ? (lang === "ar" ? "حُفظت الروابط، لكن الإحداثيات لم تُحفظ بعد: تُفعَّل مع تحديث قاعدة البيانات الخاص بالإحداثيات. زر الاتجاهات يعمل حالياً بالرابط أو العنوان النصي." : "Links saved, but coordinates were not saved yet: they activate with the coordinates database update. Directions currently use the link or text address.")
        : extendedDropped
        ? (lang === "ar" ? "حُفظت الروابط، عدا X وYouTube: فعّل الدفعة 2 (تحديث قاعدة البيانات) لحفظهما." : "Links saved except X and YouTube: activate batch 2 (database update) to save those.")
        : (lang === "ar" ? "تم حفظ روابط التواصل والموقع والإحداثيات." : "Social links, location and coordinates saved."));
    } catch (e: any) { setNotice(mediaErrorMessage(e, lang), null, "error"); }
    finally { setBusy(false); }
  }

  return <section className="owner-panel">
    <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:12}}><ImagePlus size={19}/><h2 style={{margin:0}}>صور وهوية الصالون</h2></div>
    <p style={{fontSize:12,color:"#5f6459",lineHeight:1.9,marginTop:0}}>أدر صور الهوية والخدمات والفريق ومعرض الأعمال وصورة الموقع من هنا. الصور لا تظهر للزوار إلا بعد نشر الصفحة، وعند إلغاء النشر تتوقف روابطها عن العمل.</p>
    {!canEdit && <p className="owner-readonly-reason" role="status">{lang === "ar" ? "دورك الحالي للاطّلاع على الصور والروابط فقط؛ تحرير المحتوى للمالك أو المدير." : "Your current role can view photos and links only; content editing is for the owner or manager."}</p>}
    <ConsentBar lang={lang} consent={mediaConsent} canEdit={canEdit} onChange={setMediaConsent} />
    <div className="menuun-media-logo">{logoUrl?<img src={displayUrl(logoUrl) || undefined} alt="شعار الصالون الحالي" width={640} height={240} loading="lazy" decoding="async"/>:<div className="menuun-media-placeholder">لا يوجد شعار بعد</div>}<div><strong>شعار الصالون — يملأ أعلى صفحتك بالكامل</strong><small>JPG أو PNG أو WebP أو AVIF — حتى 10 ميجابايت</small><small style={{lineHeight:1.9}}>إرشادات الشعار: المقاس المثالي أفقي عريض 1600×600 بكسل على الأقل (أو مربع 1200×1200)، ويفضّل PNG بخلفية شفافة لشعار نصي. صورتك ستملأ لوحة الهوية كاملة في كل القوالب وتُقصّ من الأطراف عند اختلاف المقاس، فضع الشعار/الوجه في المنتصف واترك هامشاً حوله. المعاينة بجانبها تُظهر كيف ستملأ اللوحة فعلياً. / Logo guide: wide 1600×600px or square 1200×1200, transparent PNG preferred; it always fills the identity plate and is cropped at the edges, so keep the subject centred.</small><label className="owner-small-primary menuun-upload-button" onClick={guardConsent}><Upload size={14}/>{busy?"جارٍ العمل…":"رفع / استبدال الشعار"}<input type="file" accept={ACCEPTED_IMAGES} disabled={busy||!canEdit} onChange={uploadLogo}/></label>{logoUrl&&<button type="button" className="owner-small-danger" disabled={busy||!canEdit} onClick={removeLogo}><Trash2 size={14}/> إزالة الشعار</button>}</div></div>

    <div className="menuun-owner-media-grid" style={{marginTop:20}}>
      {([{kind:"hero_poster",title:"الصورة الرئيسية",item:heroMedia},{kind:"location_image",title:"صورة الموقع",item:locationMedia}] as const).map(slot=><article className="menuun-owner-media-card" key={slot.kind}>
        {slot.item?.public_url?<img src={displayUrl(slot.item.public_url) || undefined} alt={slot.item.alt_ar||slot.title} width={800} height={600} loading="lazy" decoding="async"/>:<div className="menuun-media-placeholder">{slot.title}</div>}
        <div><strong>{slot.title}</strong><small>{slot.kind==="hero_poster"?"تظهر في واجهة الصالون الرئيسية.":"تظهر في نهاية الصفحة بجوار معلومات الموقع."}</small>
          <label className="owner-small-primary menuun-upload-button" onClick={guardConsent}><Upload size={14}/>{slot.item?"استبدال الصورة":"إضافة صورة"}<input type="file" accept={ACCEPTED_IMAGES} disabled={busy||!canEdit} onChange={e=>uploadSpecialImage(e,slot.kind,slot.item)}/></label>
          {slot.item&&<button type="button" className="owner-small-danger" disabled={busy||!canEdit} onClick={()=>removeImage(slot.item!)}><Trash2 size={14}/> حذف الصورة</button>}
          {slot.item&&<><label>النص البديل بالعربية<input defaultValue={slot.item.alt_ar||""} maxLength={250} disabled={!canEdit} onBlur={e=>saveAltText(slot.item!,"alt_ar",e.currentTarget.value)}/></label><label>Alt text in English<input defaultValue={slot.item.alt_en||""} maxLength={250} disabled={!canEdit} onBlur={e=>saveAltText(slot.item!,"alt_en",e.currentTarget.value)}/></label></>}
        </div>
      </article>)}
    </div>

    <div style={{marginTop:26}}>
      <h3 style={{fontSize:15,margin:"0 0 12px"}}>صور الخدمات</h3>
      {!serviceImagesAvailable && <p role="status" className="owner-notice">تحديث قاعدة البيانات مطلوب لحفظ صور الخدمات. الصور الاسترشادية ستبقى ظاهرة إلى حين تطبيق التحديث.</p>}
      <div className="menuun-owner-media-grid">{services.map(service=><article className="menuun-owner-media-card" key={service.id}>{service.image_url?<img src={displayUrl(service.image_url) || undefined} alt={service.name_ar} width={400} height={300} loading="lazy" decoding="async"/>:<div className="menuun-media-placeholder">صورة الخدمة<br/>{service.name_ar}</div>}<div><strong>{service.name_ar}</strong><small>{service.duration_minutes} دقيقة · {service.price_sar} ر.س{service.is_active === false ? " · غير نشطة" : ""}</small><label className="owner-small-primary menuun-upload-button" onClick={guardConsent}><Upload size={14}/>{service.image_url?"تغيير الصورة":"رفع صورة الخدمة"}<input type="file" accept={ACCEPTED_IMAGES} disabled={busy||!serviceImagesAvailable||!canEdit} onChange={e=>uploadServiceImage(e,service)}/></label>{service.image_url&&<button type="button" className="owner-small-danger" disabled={busy||!canEdit} onClick={()=>removeTargetImage("services",service)}><Trash2 size={14}/> إزالة الصورة</button>}</div></article>)}</div>
      {!loaded && services.length===0 && <p className="empty" role="status">جارٍ تحميل الخدمات…</p>}
      {loaded && services.length===0 && <p className="empty">أضف الخدمات أولًا، ثم ارفع صورة لكل خدمة.</p>}
    </div>

    <div style={{marginTop:26}}>
      <h3 style={{fontSize:15,margin:"0 0 12px"}}>صور الحلاقين وفريق العمل</h3>
      <div className="menuun-owner-media-grid">{barbers.map(barber=><article className="menuun-owner-media-card" key={barber.id}>{barber.image_url?<img src={displayUrl(barber.image_url) || undefined} alt={barber.display_name} width={400} height={400} loading="lazy" decoding="async"/>:<div className="menuun-media-placeholder">صورة الفريق<br/>{barber.display_name}</div>}<div><strong>{barber.display_name}</strong><small>{barber.bio_ar||"أضف نبذة عن خبرة الحلاق من إعدادات الفريق."}{barber.is_active === false ? " · غير نشط" : ""}</small><label className="owner-small-primary menuun-upload-button" onClick={guardConsent}><Upload size={14}/>{barber.image_url?"تغيير الصورة":"رفع صورة الحلاق"}<input type="file" accept={ACCEPTED_IMAGES} disabled={busy||!canEdit} onChange={e=>uploadBarberImage(e,barber)}/></label>{barber.image_url&&<button type="button" className="owner-small-danger" disabled={busy||!canEdit} onClick={()=>removeTargetImage("barbers",barber)}><Trash2 size={14}/> إزالة الصورة</button>}</div></article>)}</div>
      {!loaded && barbers.length===0 && <p className="empty" role="status">جارٍ تحميل فريق العمل…</p>}
      {loaded && barbers.length===0 && <p className="empty">أضف أعضاء الفريق من تبويب «فريق العمل» ثم ارفع صورهم من هنا.</p>}
    </div>

    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,marginTop:28,marginBottom:12,flexWrap:"wrap"}}><h3 style={{margin:0,fontSize:15}}>معرض الصور ({media.length})</h3><label className="owner-primary menuun-upload-button" onClick={guardConsent}><ImagePlus size={15}/>إضافة صور<input type="file" multiple accept={ACCEPTED_IMAGES} disabled={busy||!canEdit} onChange={uploadGallery}/></label></div>
    <div className="menuun-gallery-grid">{media.map(item=><article className="menuun-gallery-item" key={item.id}>{item.public_url&&<img src={displayUrl(item.public_url) || undefined} alt={item.alt_ar||"صورة من الصالون"} width={600} height={750} loading="lazy" decoding="async"/>}<span>{item.alt_ar||"صورة الصالون"}</span><label>النص البديل بالعربية<input defaultValue={item.alt_ar||""} maxLength={250} disabled={!canEdit} onBlur={e=>saveAltText(item,"alt_ar",e.currentTarget.value)}/></label><label>Alt text in English<input defaultValue={item.alt_en||""} maxLength={250} disabled={!canEdit} onBlur={e=>saveAltText(item,"alt_en",e.currentTarget.value)}/></label><button type="button" className="owner-small-danger" disabled={busy||!canEdit} onClick={()=>removeImage(item)} aria-label="حذف الصورة"><Trash2 size={14}/> حذف</button></article>)}</div>

    <form onSubmit={saveSocialLinks} className="menuun-social-form" id="owner-focus-social">
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}><Globe size={18}/><h3 style={{margin:0,fontSize:15}}>{lang === "ar" ? "الموقع ووسائل التواصل الاجتماعي" : "Website & social media"}</h3></div>
      <p style={{fontSize:12,color:"#697469",lineHeight:1.9,marginTop:0}}>أدخل الروابط الكاملة التي تريد عرضها للزوار. لا نعرض إلا الروابط الآمنة التي تبدأ بـ HTTPS.</p>
      {!socialLinksAvailable && <p role="status" className="owner-notice">تحديث قاعدة البيانات مطلوب لتفعيل روابط التواصل والموقع.</p>}
      <div className="menuun-social-grid">
        <label><span><Instagram size={15}/> Instagram</span><input type="url" name="instagram_url" dir="ltr" placeholder="https://instagram.com/..." value={links.instagram_url} disabled={busy||!socialLinksAvailable||!canEdit} onChange={e=>setLinks(v=>({...v,instagram_url:e.target.value}))}/></label>
        <label><span><span style={{fontWeight:800}}>♪</span> TikTok</span><input type="url" name="tiktok_url" dir="ltr" placeholder="https://tiktok.com/@..." value={links.tiktok_url} disabled={busy||!socialLinksAvailable||!canEdit} onChange={e=>setLinks(v=>({...v,tiktok_url:e.target.value}))}/></label>
        <label><span><span style={{fontWeight:800}}>S</span> Snapchat</span><input type="url" name="snapchat_url" dir="ltr" placeholder="https://snapchat.com/add/..." value={links.snapchat_url} disabled={busy||!socialLinksAvailable||!canEdit} onChange={e=>setLinks(v=>({...v,snapchat_url:e.target.value}))}/></label>
        <label><span><Facebook size={15}/> Facebook</span><input type="url" name="facebook_url" dir="ltr" placeholder="https://facebook.com/..." value={links.facebook_url} disabled={busy||!socialLinksAvailable||!canEdit} onChange={e=>setLinks(v=>({...v,facebook_url:e.target.value}))}/></label>
        <label><span><MapPin size={15}/> رابط خرائط Google</span><input type="url" name="google_maps_url" dir="ltr" placeholder="https://maps.google.com/..." value={links.google_maps_url} disabled={busy||!socialLinksAvailable||!canEdit} onChange={e=>setLinks(v=>({...v,google_maps_url:e.target.value}))}/></label>
        <label><span><Globe size={15}/> الموقع الإلكتروني</span><input type="url" name="website_url" dir="ltr" placeholder="https://your-salon.com" value={links.website_url} disabled={busy||!socialLinksAvailable||!canEdit} onChange={e=>setLinks(v=>({...v,website_url:e.target.value}))}/></label>
        <label><span><span style={{fontWeight:800}}>X</span> X</span><input type="url" name="x_url" id="owner-focus-x_url" dir="ltr" placeholder="https://x.com/..." value={links.x_url} disabled={busy||!socialLinksAvailable||!extendedLinksAvailable||!canEdit} onChange={e=>setLinks(v=>({...v,x_url:e.target.value}))}/></label>
        <label><span><Youtube size={15}/> YouTube</span><input type="url" name="youtube_url" id="owner-focus-youtube_url" dir="ltr" placeholder="https://youtube.com/@..." value={links.youtube_url} disabled={busy||!socialLinksAvailable||!extendedLinksAvailable||!canEdit} onChange={e=>setLinks(v=>({...v,youtube_url:e.target.value}))}/></label>
      </div>
      <div style={{display:"grid",gap:10,marginTop:16}}>
        <h4 style={{margin:0,fontSize:14}}>{lang === "ar" ? "إحداثيات الموقع (زر الاتجاهات)" : "Location coordinates (directions button)"}</h4>
        <p style={{margin:0,fontSize:12,color:"#697469",lineHeight:1.9}}>
          {lang === "ar"
            ? "الصق رابط خرائط Google الكامل أو الإحداثيات، وسنستخرج الموقع الدقيق ليفتح زر «الاتجاهات» المسار من موقع العميل الحالي إلى صالونك. بلا إحداثيات يعمل الزر بالعنوان النصي."
            : "Paste the full Google Maps link or coordinates; we extract the exact spot so the Directions button routes from the client's current location to your salon. Without coordinates it uses the text address."}
        </p>
        {!coordsAvailable && <p role="status" className="owner-notice">{lang === "ar" ? "حفظ الإحداثيات يُفعَّل مع تحديث قاعدة البيانات الخاص بها؛ حتى ذلك الحين يعمل زر الاتجاهات برابط الخرائط أو العنوان النصي." : "Saving coordinates activates with its database update; until then Directions uses the Maps link or text address."}</p>}
        <label style={{display:"grid",gap:6,fontSize:13}}>
          <span>{lang === "ar" ? "الصق رابط خرائط Google أو الإحداثيات" : "Paste a Google Maps link or coordinates"}</span>
          <input type="text" dir="ltr" placeholder="https://www.google.com/maps/place/.../@24.7136,46.6753  ·  24.7136, 46.6753"
            value={coordsPaste} disabled={busy || !canEdit}
            onChange={e => setCoordsPaste(e.target.value)} />
        </label>
        <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
          <button type="button" className="owner-small-primary" disabled={busy || !canEdit} onClick={extractCoordinates}>
            {lang === "ar" ? "استخراج الإحداثيات" : "Extract coordinates"}
          </button>
          {(latitude || longitude) && (
            <button type="button" className="owner-small-primary" disabled={busy || !canEdit}
              onClick={() => { setLatitude(""); setLongitude(""); setCoordsNote(""); }}>
              {lang === "ar" ? "مسح الإحداثيات" : "Clear coordinates"}
            </button>
          )}
          {(() => {
            const preview = buildDirections({ latitude, longitude, googleMapsUrl: links.google_maps_url || null });
            return preview ? (
              <a className="owner-small-primary" href={preview.href} target="_blank" rel="noopener noreferrer">
                {lang === "ar" ? "معاينة الاتجاهات ↗" : "Preview directions ↗"}
              </a>
            ) : null;
          })()}
        </div>
        <div className="menuun-social-grid">
          <label><span>{lang === "ar" ? "خط العرض (Latitude)" : "Latitude"}</span>
            <input type="text" inputMode="decimal" dir="ltr" placeholder="24.713600" value={latitude}
              disabled={busy || !coordsAvailable || !canEdit}
              onChange={e => setLatitude(e.target.value)} /></label>
          <label><span>{lang === "ar" ? "خط الطول (Longitude)" : "Longitude"}</span>
            <input type="text" inputMode="decimal" dir="ltr" placeholder="46.675300" value={longitude}
              disabled={busy || !coordsAvailable || !canEdit}
              onChange={e => setLongitude(e.target.value)} /></label>
        </div>
        {coordsNote && <p role="status" className="owner-notice">{coordsNote}</p>}
      </div>
      {socialLinksAvailable && !extendedLinksAvailable && <p role="status" className="owner-notice">{lang === "ar" ? "روابط X وYouTube تُفعَّل مع الدفعة 2 (تحديث قاعدة البيانات)." : "X and YouTube links activate with batch 2 (database update)."}</p>}
      <button type="submit" className="owner-primary" disabled={busy||!socialLinksAvailable||!canEdit}>{busy?(lang === "ar" ? "جارٍ الحفظ…" : "Saving…"):(lang === "ar" ? "حفظ روابط التواصل" : "Save social links")}</button>
    </form>
    <MediaToast toasts={toasts} lang={lang} onDismiss={dismissToast} />
    <ConsentSheet open={consentSheet} lang={lang}
      onClose={() => { setConsentSheet(false); setPendingInput(null); }}
      onConfirm={() => {
        setMediaConsent(true);
        setConsentSheet(false);
        const input = pendingInput;
        setPendingInput(null);
        window.setTimeout(() => input?.click(), 50);
      }} />
    <ConfirmSheet open={Boolean(pendingDelete)} lang={lang}
      title={pendingDelete?.title || ""} body={pendingDelete?.body || ""}
      confirmLabel={pendingDelete?.confirmLabel || ""} busy={busy}
      thumbUrl={pendingDelete?.thumbUrl} itemName={pendingDelete?.itemName}
      onClose={() => setPendingDelete(null)}
      onConfirm={() => {
        const action = pendingDelete;
        setPendingDelete(null);
        if (action) void action.run();
      }} />
  </section>;
}
