"use client";
import { useEffect, useRef, useState } from "react";
import { Film, Image as ImageIcon, Trash2, Upload } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { parseStoragePublicUrl } from "@/lib/media-url.mjs";
import {
  ConsentBar, ConsentSheet, ConfirmSheet, MediaToast,
  scheduleDeferredDelete, useMediaConsent, useMediaToast,
} from "./media-shared";
import { mediaErrorMessage, validateVideoPick } from "@/lib/media-errors.mjs";
import { requestSalonRevalidate } from "@/lib/revalidate-salon-client";

type HeroVideo = { id: string; public_url: string | null; storage_path: string; alt_ar: string | null; alt_en: string | null; mime_type?: string; byte_size?: number };
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
const BUCKET = "salon-public-video";

export default function HeroVideoEditor({ salonId }: { salonId: string }) {
  const [db] = useState(() => createSupabaseBrowserClient());
  const [video, setVideo] = useState<HeroVideo | null>(null);
  const [mode, setMode] = useState<"image" | "video">("image");
  const [busy, setBusy] = useState(false);
  const [notice, setNoticeState] = useState("");
  const [mediaConsent, setMediaConsent] = useMediaConsent(salonId);
  const { toasts, show: showToast, dismiss: dismissToast } = useMediaToast();
  const [consentSheet, setConsentSheet] = useState(false);
  const [deleteSheet, setDeleteSheet] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [signedVideoUrl, setSignedVideoUrl] = useState<string | null>(null);
  const setNotice = (
    text: string, undo?: (() => void) | null,
    kind: "success" | "error" = "success",
  ) => {
    setNoticeState(text);
    if (text) showToast(text, undo, kind);
  };

  useEffect(() => {
    const parsed = parseStoragePublicUrl(video?.public_url);
    if (!parsed) { setSignedVideoUrl(null); return; }
    let live = true;
    db.storage.from(parsed.bucket).createSignedUrl(parsed.path, 3600)
      .then(({ data, error }) => {
        if (live && !error && data?.signedUrl) setSignedVideoUrl(data.signedUrl);
      }).catch(() => {});
    return () => { live = false; };
  }, [db, video?.public_url]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [s, m] = await Promise.all([
        db.from("salons").select("hero_mode").eq("id", salonId).maybeSingle(),
        // Newest active hero video wins, always.
        db.from("media_assets")
          .select("id,public_url,storage_path,alt_ar,alt_en,mime_type,byte_size")
          .eq("salon_id", salonId).eq("kind", "hero_video").eq("is_active", true)
          .order("created_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (!alive) return;
      if (!s.error && s.data?.hero_mode === "video") setMode("video");
      if (!m.error && m.data) setVideo(m.data as HeroVideo);
    })();
    return () => { alive = false; };
  }, [db, salonId]);

  async function upload(file: File) {
    if (!mediaConsent) {
      setNotice("أكّد أولاً أن لديك حق نشر الفيديو.", null, "error");
      setConsentSheet(true);
      return;
    }
    const problem = validateVideoPick(file, "ar");
    if (problem) { setNotice(problem); return; }
    setBusy(true); setNotice("");
    const ext = (file.name.match(/\.[a-zA-Z0-9]{1,5}$/)?.[0] || "").toLowerCase();
    const path = salonId + "/hero/" + crypto.randomUUID() + ext;
    const previous = video;
    try {
      const { data: { user } } = await db.auth.getUser();
      const uploaded = await db.storage.from(BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (uploaded.error) throw uploaded.error;
      const publicUrl = db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      const inserted = await db.from("media_assets").insert({
        salon_id: salonId, kind: "hero_video", storage_path: path,
        public_url: publicUrl, mime_type: file.type, byte_size: file.size,
        alt_ar: "فيديو الواجهة الرئيسية", alt_en: "Hero video",
        is_public: true, is_active: true, sort_order: 0,
        created_by: user?.id || null,
      }).select("id,public_url,storage_path,alt_ar,alt_en,mime_type,byte_size").single();
      if (inserted.error) {
        await db.storage.from(BUCKET).remove([path]);
        throw inserted.error;
      }
      // Atomic-feeling replace: deactivate EVERY older hero video
      // (public page reads active+public, newest first) so the old
      // clip can never resurface, then remove its file.
      const { data: olds } = await db.from("media_assets")
        .select("id,storage_path")
        .eq("salon_id", salonId).eq("kind", "hero_video")
        .eq("is_active", true).neq("id", inserted.data.id);
      if (olds?.length) {
        await db.from("media_assets")
          .update({ is_active: false, is_public: false })
          .in("id", olds.map((row: { id: string }) => row.id));
        await db.storage.from(BUCKET)
          .remove(olds.map((row: { storage_path: string }) => row.storage_path));
        await db.from("media_assets").delete()
          .in("id", olds.map((row: { id: string }) => row.id));
      }
      const updated = await db.from("salons").update({ hero_mode: "video" })
        .eq("id", salonId).select("id").maybeSingle();
      if (updated.error || !updated.data) {
        await db.from("media_assets").update({ is_active: false, is_public: false })
          .eq("id", inserted.data.id);
        throw updated.error || new Error("No salon row returned");
      }
      setVideo(inserted.data as HeroVideo);
      setMode("video");
      requestSalonRevalidate({ salonId });
      setNotice(previous
        ? "تم استبدال فيديو الواجهة وحذف القديم. / Hero video replaced; the old clip was removed."
        : "تم حفظ فيديو الواجهة. / Hero video saved.");
    } catch (error) {
      console.error("[hero-video-editor] upload failed", { salonId, error });
      setNotice(mediaErrorMessage(error, "ar"), null, "error");
    } finally { setBusy(false); }
  }

  async function switchMode(next: "image" | "video") {
    setBusy(true); setNotice("");
    try {
      const { data, error } = await db.from("salons")
        .update({ hero_mode: next }).eq("id", salonId).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("No salon row returned");
      setMode(next);
      requestSalonRevalidate({ salonId });
      setNotice(next === "image"
        ? "سيتم عرض الصورة الرئيسية. / Hero image selected."
        : "سيتم عرض الفيديو المحفوظ. / Saved hero video selected.");
    } catch (error) {
      console.error("[hero-video-editor] mode update failed", { salonId, next, error });
      setNotice(mediaErrorMessage(error, "ar"), null, "error");
    } finally { setBusy(false); }
  }

  async function deleteVideo() {
    if (!video || busy) return;
    const snapshot = video;
    setBusy(true);
    try {
      // Deactivate + unpublish first (public page drops it at once),
      // fall back to the hero image, file removed after undo window.
      const { error } = await db.from("media_assets")
        .update({ is_active: false, is_public: false })
        .eq("id", snapshot.id).eq("salon_id", salonId);
      if (error) throw error;
      await db.from("salons").update({ hero_mode: "image" }).eq("id", salonId);
      setVideo(null);
      setMode("image");
      requestSalonRevalidate({ salonId });
      const cancelDelete = scheduleDeferredDelete(() => {
        void db.storage.from(BUCKET).remove([snapshot.storage_path]);
        void db.from("media_assets").delete()
          .eq("id", snapshot.id).eq("salon_id", salonId);
      });
      setNotice("تم حذف فيديو الواجهة والعودة إلى الصورة الرئيسية.", () => {
        cancelDelete();
        void (async () => {
          // Never overwrite a newer hero video uploaded meanwhile.
          const { data: newer } = await db.from("media_assets")
            .select("id").eq("salon_id", salonId)
            .eq("kind", "hero_video").eq("is_active", true)
            .neq("id", snapshot.id).limit(1);
          if (newer?.length) {
            setNotice("لم يُستعد: يوجد فيديو أحدث الآن.", null, "error");
            return;
          }
          await db.from("media_assets")
            .update({ is_active: true, is_public: true })
            .eq("id", snapshot.id).eq("salon_id", salonId);
          await db.from("salons").update({ hero_mode: "video" }).eq("id", salonId);
          setVideo(snapshot);
          setMode("video");
          requestSalonRevalidate({ salonId });
          setNotice("تمت استعادة فيديو الواجهة.");
        })();
      });
    } catch (error) {
      setNotice(mediaErrorMessage(error, "ar"), null, "error");
    } finally { setBusy(false); }
  }

  const guardConsent = (event: { preventDefault: () => void }) => {
    if (mediaConsent) return;
    event.preventDefault();
    setConsentSheet(true);
  };

  return (
    <section className="owner-panel">
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Film size={18} /><h2 style={{ margin: 0 }}>فيديو الواجهة الرئيسية / Hero video</h2>
      </div>
      <p style={{ fontSize: 12, lineHeight: 1.8, color: "#5f6459" }}>
        ارفع فيديو قصيراً بصيغة MP4 أو WebM أو MOV حتى ٢٥ ميجابايت — الأفضل ١٠–٢٠ ثانية بجودة ٧٢٠p ليفتح بسرعة عند عملائك. استبدال الفيديو يحذف القديم نهائياً، ويبقى اختيار الصورة متاحاً في أي وقت.
      </p>
      <ConsentBar lang="ar" consent={mediaConsent} canEdit onChange={setMediaConsent} />
      {video?.public_url && (
        <video src={signedVideoUrl || video.public_url} controls muted playsInline
          preload="metadata"
          style={{ display: "block", width: "100%", maxHeight: 260, marginBlock: 12, borderRadius: 10 }} />
      )}
      <label className="owner-small-primary menuun-upload-button" onClick={guardConsent}>
        <Upload size={14} />{busy ? "جارٍ الرفع…" : "رفع / استبدال الفيديو"}
        <input ref={fileInputRef} type="file" accept={VIDEO_TYPES.join(",")}
          disabled={busy}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file) void upload(file);
            e.currentTarget.value = "";
          }} />
      </label>
      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <button type="button" className="owner-small-primary"
          disabled={busy || mode === "image"} onClick={() => switchMode("image")}>
          <ImageIcon size={14} /> استخدام الصورة
        </button>
        <button type="button" className="owner-small-primary"
          disabled={busy || !video || mode === "video"} onClick={() => switchMode("video")}>
          <Film size={14} /> استخدام الفيديو
        </button>
        {video && (
          <button type="button" className="owner-small-danger"
            disabled={busy} onClick={() => setDeleteSheet(true)}>
            <Trash2 size={14} /> حذف الفيديو
          </button>
        )}
      </div>
      <p role="status" className="owner-notice">
        {notice || ("الوضع الحالي: " + (mode === "video" ? "فيديو" : "صورة") + " / Current mode: " + mode)}
      </p>
      <MediaToast toasts={toasts} lang="ar" onDismiss={dismissToast} />
      <ConsentSheet open={consentSheet} lang="ar"
        onClose={() => setConsentSheet(false)}
        onConfirm={() => {
          setMediaConsent(true);
          setConsentSheet(false);
          window.setTimeout(() => fileInputRef.current?.click(), 50);
        }} />
      <ConfirmSheet open={deleteSheet} lang="ar"
        title="حذف فيديو الواجهة؟"
        body="سيختفي الفيديو من صفحة صالونك فوراً وتظهر الصورة الرئيسية بدلاً منه. يمكنك التراجع خلال ٣٠ ثانية، وبعدها يُحذف الملف نهائياً."
        confirmLabel="حذف الفيديو" busy={busy} itemName="فيديو الواجهة الرئيسية"
        onClose={() => setDeleteSheet(false)}
        onConfirm={() => { setDeleteSheet(false); void deleteVideo(); }} />
    </section>
  );
}
