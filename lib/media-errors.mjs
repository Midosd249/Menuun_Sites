// Arabic-first media error copy. Raw storage/Postgres messages never
// reach the owner: HEIC photos, the 24-photo gallery cap and size
// limits each get a plain explanation and a next step.

export const GALLERY_LIMIT = 24;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

export function isHeicFile(file) {
  const type = typeof file?.type === "string" ? file.type.toLowerCase() : "";
  const name = typeof file?.name === "string" ? file.name.toLowerCase() : "";
  return type === "image/heic" || type === "image/heif" ||
    /\.(heic|heif)$/.test(name);
}

/** Validate an image pick; returns an Arabic message or null. */
export function validateImagePick(file, lang = "ar") {
  const ar = lang !== "en";
  if (!file) return null;
  if (isHeicFile(file)) {
    return ar
      ? "هذه الصورة بصيغة HEIC من آيفون ولا تظهر في المتصفحات. حوّلها أولاً: افتحها في «الصور» ثم شاركها بصيغة JPG، أو غيّر إعداد الكاميرا إلى «الأكثر توافقاً» والتقطها من جديد."
      : "This is an iPhone HEIC photo, which browsers cannot show. Convert it first: share it as JPG from Photos, or set the camera to Most Compatible and retake it.";
  }
  if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type)) {
    return ar
      ? "استخدم صورة بصيغة JPG أو PNG أو WebP أو AVIF."
      : "Use a JPG, PNG, WebP or AVIF image.";
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return ar
      ? "الصورة أكبر من ١٠ ميجابايت. صغّرها أو اضغطها ثم أعد المحاولة."
      : "The image is larger than 10 MB. Resize or compress it and retry.";
  }
  return null;
}

/** Validate a hero-video pick; returns an Arabic message or null. */
export function validateVideoPick(file, lang = "ar") {
  const ar = lang !== "en";
  if (!file) return null;
  if (!["video/mp4", "video/webm", "video/quicktime"].includes(file.type)) {
    return ar
      ? "استخدم فيديو بصيغة MP4 أو WebM أو MOV."
      : "Use an MP4, WebM or MOV video.";
  }
  if (file.size > MAX_VIDEO_BYTES) {
    return ar
      ? "الفيديو أكبر من ٢٥ ميجابايت. قصّره إلى ١٠–٢٠ ثانية أو اختر جودة ٧٢٠p ثم أعد المحاولة؛ الفيديو القصير يفتح أسرع عند عملائك أيضاً."
      : "The video is larger than 25 MB. Trim it to 10–20 seconds or export at 720p and retry; a short video also loads faster for clients.";
  }
  return null;
}

/** Translate any upload/storage error into owner copy. */
export function mediaErrorMessage(error, lang = "ar") {
  const ar = lang !== "en";
  const raw = String(error?.message || error || "");
  if (/gallery.*(24|limit|cap)|24.*gallery|GALLERY_LIMIT/i.test(raw)) {
    return ar
      ? `وصل معرض الصور إلى الحد الأقصى (${GALLERY_LIMIT} صورة). احذف صورة قديمة أولاً ثم أضف الجديدة.`
      : `The gallery is at its limit (${GALLERY_LIMIT} photos). Delete an old photo first, then add the new one.`;
  }
  if (/heic|heif/i.test(raw)) return validateImagePick({ type: "image/heic", name: "x.heic" }, lang);
  if (/payload too large|entity too large|file size|exceeded.*size|413/i.test(raw)) {
    return ar
      ? "الملف أكبر من الحد المسموح به. صغّره ثم أعد المحاولة."
      : "The file is larger than the allowed limit. Make it smaller and retry.";
  }
  if (/mime|content.?type|invalid.*type|not supported/i.test(raw)) {
    return ar
      ? "صيغة الملف غير مدعومة هنا. للصور: JPG أو PNG أو WebP. للفيديو: MP4 أو WebM."
      : "That file type is not supported here. Images: JPG, PNG or WebP. Video: MP4 or WebM.";
  }
  if (/permission|policy|row-level|42501|not authorized|unauthorized/i.test(raw)) {
    return ar
      ? "لا توجد صلاحية لهذا الإجراء بحسابك الحالي. اطلب من مالك الصالون منحك دور مدير."
      : "Your current role cannot do this. Ask the salon owner for a manager role.";
  }
  if (/network|fetch|timeout|offline/i.test(raw)) {
    return ar
      ? "انقطع الاتصال أثناء الرفع. تحقق من الإنترنت وأعد المحاولة؛ لم يُحفظ شيء ناقص."
      : "The connection dropped during upload. Check your internet and retry; nothing partial was saved.";
  }
  if (/duplicate|already exists/i.test(raw)) {
    return ar ? "هذا الملف موجود مسبقاً." : "That file already exists.";
  }
  // Already-Arabic owner copy from our own code passes through.
  if (/[\u0600-\u06FF]/.test(raw) && raw.length <= 300) return raw;
  return ar
    ? "تعذر إتمام العملية. أعد المحاولة، وإن تكرر الخطأ تواصل مع دعم Menuun."
    : "That did not go through. Retry, and contact Menuun support if it repeats.";
}
