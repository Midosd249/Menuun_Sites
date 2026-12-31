// Publish-panel notices are stored bilingually and localized at render
// time, so switching the studio language never leaves a stale notice in
// the previous language (and the panel is keyed by salon, so a notice
// never leaks into another salon's panel).

export const PUBLISH_NOTICES = {
  published: {
    ar: "تم نشر صفحة صالونك. الرابط ورمز QR جاهزان للمشاركة.",
    en: "Your salon page is now published.",
  },
  unpublished: {
    ar: "تم إلغاء نشر صفحة الصالون.",
    en: "The salon page is unpublished.",
  },
  // Shown only when the cache invalidation after unpublishing could
  // not be confirmed: the salon is unpublished in the database, but a
  // cached copy may keep serving visitors until it expires (300s).
  unpublishedCacheWarning: {
    ar: "تم إلغاء النشر، لكن تعذر تأكيد مسح النسخة المخزنة مؤقتاً؛ قد تبقى الصفحة ظاهرة للزوار حتى ٥ دقائق ثم تختفي.",
    en: "Unpublished, but clearing the cached copy could not be confirmed; the page may stay visible to visitors for up to 5 minutes, then disappear.",
  },
  publishedCacheWarning: {
    ar: "تم النشر، لكن تعذر تأكيد مسح النسخة المخزنة مؤقتاً؛ قد يتأخر ظهور الصفحة للزوار حتى ٥ دقائق.",
    en: "Published, but clearing the cached copy could not be confirmed; the page may take up to 5 minutes to appear for visitors.",
  },
};

export function publishErrorNotice(message) {
  const text = String(message || "");
  if (/PUBLISH_NOT_READY/.test(text)) {
    return {
      ar: "الصالون غير جاهز للنشر بعد. أكمل قائمة الجاهزية أدناه.",
      en: "The salon is not ready to publish yet. Complete the checklist below.",
    };
  }
  if (/MEDIA_CONSENT_OWNER_REQUIRED/.test(text)) {
    return {
      ar: "موافقة نشر الصور والفيديو يمنحها مالك الصالون فقط. اطلب من المالك النشر أو منح الموافقة أولاً.",
      en: "Only the salon owner can grant photo/video publishing consent. Ask the owner to publish or consent first.",
    };
  }
  if (/MEDIA_CONSENT_REQUIRED/.test(text)) {
    return {
      ar: "أكّد أولاً أن لديك حق نشر الصور المرفوعة.",
      en: "Confirm you have the right to publish the uploaded photos first.",
    };
  }
  if (/publish_salon_site|unpublish_salon_site|PGRST202|Could not find the function|p_media_consent/i.test(text)) {
    return {
      ar: "النشر يحتاج تطبيق migration الدفعة 1 على قاعدة البيانات، ولم تُطبق بعد. لم يُنشر شيء.",
      en: "Publishing needs the batch-1 database migration, which has not been applied yet. Nothing was published.",
    };
  }
  if (/SALON_MANAGER_REQUIRED/.test(text)) {
    return {
      ar: "النشر متاح لمالك الصالون أو مديره فقط.",
      en: "Only the salon owner or manager can publish.",
    };
  }
  return {
    ar: "تعذر إكمال العملية. حاول مرة أخرى.",
    en: "Could not complete the operation. Try again.",
  };
}

export function localizeNotice(notice, lang) {
  if (!notice) return "";
  return lang === "en" ? notice.en : notice.ar;
}
