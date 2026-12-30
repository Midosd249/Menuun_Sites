// Honest call-to-action resolution for the public salon page.
// A salon with no bookable services and no contact channel must not show
// "Book an appointment" / "Contact the salon" promises it cannot fulfil;
// the booking section already says booking is unavailable in that state.

export function resolvePublicSalonCtas({ serviceCount = 0, hasWhatsapp = false, hasPhone = false } = {}) {
  const hasServices = Number(serviceCount) > 0;
  const hasContact = Boolean(hasWhatsapp || hasPhone);
  return {
    // Where the primary "Book an appointment" button may point, if anywhere.
    bookTarget: hasServices ? "booking" : hasWhatsapp ? "whatsapp" : null,
    canBook: hasServices || hasWhatsapp,
    showExploreServices: hasServices,
    hasContact,
  };
}

// Empty-state copy that only invites contact when a contact channel exists.
export function emptyStateMessage(kind, english, hasContact) {
  if (kind === "services") {
    if (english) return hasContact
      ? "Services will be published here soon. Contact the salon for details."
      : "Services will be published here soon.";
    return hasContact
      ? "ستُنشر الخدمات هنا قريباً. تواصل مع الصالون لمعرفة التفاصيل."
      : "ستُنشر الخدمات هنا قريباً.";
  }
  if (kind === "booking") {
    if (english) return hasContact
      ? "No services are available for online booking. Contact the salon for assistance."
      : "No services are available for online booking yet.";
    return hasContact
      ? "لا توجد خدمات متاحة للحجز حاليًا. تواصل مع الصالون للاستفسار."
      : "لا توجد خدمات متاحة للحجز حاليًا.";
  }
  if (kind === "hours") {
    if (english) return hasContact
      ? "Contact us for current opening hours."
      : "Opening hours have not been published yet.";
    return hasContact
      ? "تواصل معنا لمعرفة أوقات العمل."
      : "لم تُنشر أوقات العمل بعد.";
  }
  return "";
}
