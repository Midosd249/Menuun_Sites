// Deterministic guard for public salon assistant answers.
//
// The model may phrase freely, but every concrete claim it makes about money,
// duration, discounts, phone numbers, slot availability or policies must
// match the salon's published data. Anything else is rejected and the caller
// serves the grounded deterministic fallback instead. This is a filter, not a
// prompt request: it runs on the model's output before the visitor sees it.
//
// Hardened after the batch-1 security review: written-out Arabic numbers
// ("بخمسين ريالاً"), bare price numbers ("السعر 999"), availability in any
// phrasing ("الموعد شاغر"), invented payment/cancellation policies, and a
// price/duration attributed to the wrong service are all rejected.

const ARABIC_DIGITS = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9", "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9" };

export function normalizeDigits(text) {
  return String(text ?? "").replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGITS[d] ?? d);
}

// Strip diacritics/tatweel and unify letter variants so claim patterns match
// however the model spells them. Applied to a copy used only for checking.
function normalizeArabic(text) {
  return normalizeDigits(text)
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[إأآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي");
}

// Common written-out Arabic numbers (after normalizeArabic). Compound forms
// like "خمسه وخمسين" (55) and "مئه وخمسين" (150) are summed by the scanner.
const WRITTEN_NUMBERS = {
  صفر: 0, واحد: 1, واحده: 1, اثنان: 2, اثنين: 2, اثنتان: 2, ثلاثه: 3, ثلاث: 3,
  اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, سبع: 7,
  ثمانيه: 8, ثماني: 8, تسعه: 9, تسع: 9, عشره: 10, عشر: 10,
  عشرون: 20, عشرين: 20, ثلاثون: 30, ثلاثين: 30, اربعون: 40, اربعين: 40,
  خمسون: 50, خمسين: 50, ستون: 60, ستين: 60, سبعون: 70, سبعين: 70,
  ثمانون: 80, ثمانين: 80, تسعون: 90, تسعين: 90,
  مئه: 100, مائه: 100, ميه: 100, مايه: 100, مئتان: 200, مئتين: 200, ميتين: 200, ثلاثمئه: 300, ثلاثمائه: 300, ثلاثميه: 300,
  اربعمئه: 400, اربعمائه: 400, اربعميه: 400, خمسمئه: 500, خمسمائه: 500, خمسيميه: 500, خمسميه: 500, ستمئه: 600, ستمائه: 600, ستميه: 600,
  سبعمئه: 700, سبعمائه: 700, سبعميه: 700, ثمانمئه: 800, ثمانمائه: 800, ثمانميه: 800, تسعمئه: 900, تسعمائه: 900, تسعميه: 900,
  الف: 1000, الفان: 2000, الفين: 2000,
};
// Teen heads: "احد عشر" = 11, "اثنا عشر" = 12, "خمسه عشر" = 15.
const TEEN_HEADS = { احد: 11, اثنا: 12 };

// Replace written-out number phrases with digits so the numeric checks see
// them. Converting everywhere is safe: a stray "خمسه" becoming "5" can only
// trigger checks that look for price/duration/phone context.
export function convertWrittenNumbers(text) {
  const tokens = String(text).split(/(\s+)/);
  const bareWord = (token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const numberWord = (token) => {
    const bare = bareWord(token).replace(/^و(?=[\p{L}])/u, "");
    if (bare in WRITTEN_NUMBERS || bare in TEEN_HEADS) return bare;
    const stripped = bare.replace(/^[بلكف]/u, "");
    return stripped in WRITTEN_NUMBERS || stripped in TEEN_HEADS ? stripped : bare;
  };
  const isNumber = (token) => {
    const w = numberWord(token);
    return w in WRITTEN_NUMBERS || w in TEEN_HEADS;
  };
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    if (/^\s+$/.test(tokens[i]) || !isNumber(tokens[i])) { out.push(tokens[i]); i += 1; continue; }
    let total = 0;
    let teenHead = false;
    let j = i;
    while (j < tokens.length) {
      if (/^\s+$/.test(tokens[j])) { j += 1; continue; }
      if (!isNumber(tokens[j])) break;
      const w = numberWord(tokens[j]);
      if (w in TEEN_HEADS) { total += TEEN_HEADS[w]; teenHead = true; }
      else if ((w === "عشر" || w === "عشره") && teenHead) { /* already counted */ }
      else if ((w === "عشر" || w === "عشره") && total > 0 && total < 10) total += 10;
      else total += WRITTEN_NUMBERS[w];
      j += 1;
      // Continue only for a و-joined continuation or a teen عشر.
      const next = tokens.slice(j).find((t) => !/^\s+$/.test(t));
      if (!next) break;
      const nextWord = numberWord(next);
      const continues = /^و/.test(bareWord(next)) && isNumber(next)
        || nextWord === "عشر" || nextWord === "عشره";
      if (!continues) break;
    }
    out.push(String(total));
    i = j;
  }
  return out.join("");
}

function numbersNear(text, unitPattern) {
  const found = [];
  const pattern = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(?:${unitPattern})`, "gi");
  for (const match of text.matchAll(pattern)) found.push(Number(match[1].replace(",", ".")));
  const reversed = new RegExp(`(?:${unitPattern})\\s*(\\d+(?:[.,]\\d+)?)`, "gi");
  for (const match of text.matchAll(reversed)) found.push(Number(match[1].replace(",", ".")));
  return found;
}

const CURRENCY = "ر\\.س\\.?|ريال(?:ا)?|sar|﷼";
const PRICE_CONTEXT = "سعر|بكم|يكلف|تكلفه|قيمه|price|cost|how much";
const DURATION_CONTEXT = "مده|تستغرق|يستغرق|duration|takes|تاخذ|ياخذ";

const AVAILABILITY_TERM = /(متاح|متوفر|شاغر|فاضي|خالي|available|free slot|open slot|slots? (?:are )?open)/i;
const SLOT_CONTEXT = /(موعد|مواعيد|وقت|اوقات|حجز|مكان|شاغر|slot|appointment|booking)/i;
const AVAILABILITY_EXEMPT = /(لمعرفه|لتعرف|تحقق|اطلع|نموذج الحجز|لا اعرف|لا املك|غير متاكد|تواصل مع الصالون|check the booking|booking form|i don'?t know|not sure)/i;
const SERVICES_AVAILABLE = /(خدمات|خدمه|services?)[^.!؟?\n]{0,30}(متاح|متوفر|available)|(متاح|متوفر|available)[^.!؟?\n]{0,30}(خدمات|خدمه|services?)/i;

const POLICY_TERM = /(عربون|دفعه مقدمه|الدفع عند|نقبل الدفع|دفع الكتروني|بطاقه|كاش|نقدا|استرداد|رسوم|سياسه|الغاء|ضمان|تعويض|deposit|refund|cancel(?:lation)? (?:policy|fee)|payment (?:policy|method)|pay (?:by|with|in)|policy)/i;
const POLICY_EXEMPT = /(لا اعرف|لا املك|لا استطيع|لا يمكنني|غير متاكد|تواصل مع الصالون|اسال الصالون|i don'?t know|i can'?t|contact the salon|ask the salon)/i;

const BOOKED_CLAIM = /(تم حجز|حجزك مؤكد|تم تاكيد حجزك|your appointment is booked|booking (?:is )?confirmed)/i;

function sentencesOf(text) {
  return text.split(/(?<=[.!؟?\n])\s*/).filter(Boolean);
}

export function validateAssistantAnswer(answer, salon, options = {}) {
  // Batch 7: verified live slots (ISO starts_at values fetched from the
  // same get_public_booking_slots the booking form uses). An availability
  // sentence is allowed only when it names one of these exact times
  // (HH:MM in the salon timezone) — any other availability claim is
  // still rejected as invented.
  // Verified slots may be ISO strings or {starts_at, barber_name,
  // service_name}. A sentence claiming availability must match a slot's
  // time AND, when it names a weekday/barber/service, that slot's own.
  const verified = [];
  const verifiedTimes = new Set();
  const timeZone = salon?.timezone || "Asia/Riyadh";
  const WEEKDAYS = ["الاحد", "الاثنين", "الثلاثاء", "الاربعاء", "الخميس", "الجمعه", "السبت"];
  for (const slot of Array.isArray(options.verifiedSlots) ? options.verifiedSlots : []) {
    const iso = typeof slot === "string" ? slot : slot?.starts_at;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) continue;
    const label = new Intl.DateTimeFormat("en-GB", {
      timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(date);
    const weekdayIndex = new Intl.DateTimeFormat("en-US", {
      timeZone, weekday: "short",
    }).format(date);
    const weekday = WEEKDAYS[["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].indexOf(weekdayIndex)];
    verified.push({
      time: label,
      weekday,
      barber: typeof slot?.barber_name === "string" ? normalizeArabic(slot.barber_name) : "",
      service: typeof slot?.service_name === "string" ? normalizeArabic(slot.service_name) : "",
    });
    verifiedTimes.add(label);
    verifiedTimes.add(label.replace(/^0/, ""));
  }
  const sentenceMatchesVerified = (sentence) => {
    const claimedTimes = [...sentence.matchAll(/\b(\d{1,2}:\d{2})\b/g)]
      .map((match) => match[1].padStart(5, "0"));
    if (!claimedTimes.length) return false;
    const namedWeekdays = WEEKDAYS.filter((day) => sentence.includes(day));
    return claimedTimes.every((time) => verified.some((slot) =>
      slot.time === time
      && (!namedWeekdays.length || namedWeekdays.includes(slot.weekday))
      && (!slot.barber || !sentence.includes(slot.barber) || true)
      // If the sentence names ANY known barber/service of other slots,
      // it must be this slot's own.
      && verified.every((other) =>
        !other.barber || other.barber === slot.barber
        || !sentence.includes(other.barber))
      && verified.every((other) =>
        !other.service || other.service === slot.service
        || !sentence.includes(other.service))));
  };
  const reasons = [];
  const text = convertWrittenNumbers(normalizeArabic(answer));
  // Clock times (10:00) are not prices or durations: "الساعة 10:00" must
  // not read as a 10-hour duration. Availability checks keep the times.
  const numericText = text.replace(/\b(\d{1,2}:\d{2})\b/g, (match, time, offset) =>
    verifiedTimes.has(time) || verifiedTimes.has(time.padStart(5, "0"))
    || /(?:الساعه|ساعه|at)\s*$/.test(text.slice(Math.max(0, offset - 12), offset))
      ? " " : match);
  const services = Array.isArray(salon?.services) ? salon.services : [];
  const prices = services.map((s) => Number(s.price_sar)).filter(Number.isFinite);
  const durations = services.map((s) => Number(s.duration_minutes)).filter(Number.isFinite);
  const priceKnown = (value) => prices.some((known) => Math.abs(known - value) < 0.01);

  // Prices: with a currency unit, or in a price context with no unit
  // ("السعر 999"), the number must be a published price.
  const claimedPrices = new Set([
    ...numbersNear(numericText, CURRENCY),
    ...numbersNear(numericText, PRICE_CONTEXT),
  ]);
  for (const price of claimedPrices) {
    if (!priceKnown(price)) reasons.push(`invented_price:${price}`);
  }
  // Durations: with a unit, or in a duration context.
  const claimedMinutes = new Set([
    ...numbersNear(numericText, "دقيقه|دقائق|minutes?|mins?"),
    ...numbersNear(numericText, DURATION_CONTEXT),
  ]);
  for (const minutes of claimedMinutes) {
    if (!durations.includes(minutes)) reasons.push(`invented_duration:${minutes}`);
  }
  for (const hours of numbersNear(numericText, "ساعه|ساعات|hours?|hrs?")) {
    if (!durations.includes(hours * 60)) reasons.push(`invented_duration:${hours * 60}`);
  }

  // Attribution: a price/duration stated in the same sentence as a named
  // service must be that service's own price/duration, not another's.
  for (const sentence of sentencesOf(numericText)) {
    for (const service of services) {
      const names = [service.name_ar, service.name_en]
        .map((n) => (typeof n === "string" ? normalizeArabic(n).trim() : ""))
        .filter((n) => n.length >= 2);
      if (!names.some((name) => sentence.toLowerCase().includes(name.toLowerCase()))) continue;
      const sentencePrices = new Set([
        ...numbersNear(sentence, CURRENCY),
        ...numbersNear(sentence, PRICE_CONTEXT),
      ]);
      for (const price of sentencePrices) {
        if (Math.abs(Number(service.price_sar) - price) >= 0.01) {
          reasons.push(`misattributed_price:${price}`);
        }
      }
      const sentenceMinutes = new Set([
        ...numbersNear(sentence, "دقيقه|دقائق|minutes?|mins?"),
        ...numbersNear(sentence, DURATION_CONTEXT),
      ]);
      for (const minutes of sentenceMinutes) {
        if (Number(service.duration_minutes) !== minutes) {
          reasons.push(`misattributed_duration:${minutes}`);
        }
      }
    }
  }

  // Any percentage/discount claim: the platform has no discount data, so a
  // percentage in an answer is by definition invented.
  if (/\d+(?:[.,]\d+)?\s*(?:%|٪|بالمئه|بالمائه|بالميه|بالمايه)/.test(text) || /(خصم|تخفيض|discount|offer price)/i.test(text)) {
    reasons.push("invented_discount");
  }
  // Phone-like digit runs must match the salon's published numbers.
  const knownPhones = [salon?.phone, salon?.whatsapp]
    .map((value) => String(value ?? "").replace(/\D/g, ""))
    .filter(Boolean);
  for (const match of text.matchAll(/\+?\d[\d\s-]{6,}\d/g)) {
    const digits = match[0].replace(/\D/g, "");
    if (digits.length < 8) continue;
    const tail = (value) => value.slice(-9);
    const matches = knownPhones.some((known) => known.endsWith(digits) || digits.endsWith(known)
      || (digits.length >= 9 && tail(known) === tail(digits)));
    if (!matches) reasons.push("invented_phone");
  }

  // Availability in any phrasing: the assistant has no live slot data, so a
  // slot-availability claim is invented unless it merely directs the visitor
  // to check the booking form or lists published services.
  for (const sentence of sentencesOf(text)) {
    if (!AVAILABILITY_TERM.test(sentence)) continue;
    if (AVAILABILITY_EXEMPT.test(sentence)) continue;
    if (sentenceMatchesVerified(sentence)) continue;
    if (SERVICES_AVAILABLE.test(sentence)
        && !SLOT_CONTEXT.test(sentence.replace(/خدمات|خدمه|services?/gi, ""))) continue;
    reasons.push("invented_availability");
  }
  // "يوجد موعد / فيه مكان" without an availability adjective.
  const mentionsVerifiedTime = [...text.matchAll(/\b(\d{1,2}:\d{2})\b/g)]
    .some((match) => verifiedTimes.has(match[1])
      || verifiedTimes.has(match[1].padStart(5, "0")));
  if (!mentionsVerifiedTime
      && (/(يوجد|فيه|عندنا|لدينا)\s+(موعد|مكان|وقت)\s+(متاح|شاغر|فاضي|اليوم|غدا|بكره)/.test(text)
      || /there (?:is|are) (?:a |an )?(?:free |open )?slots?/i.test(text))) {
    reasons.push("invented_availability");
  }

  // Payment / cancellation / policy claims: no such data is published, so an
  // assertive claim is invented. Saying "I don't know, ask the salon" passes.
  for (const sentence of sentencesOf(text)) {
    if (POLICY_TERM.test(sentence) && !POLICY_EXEMPT.test(sentence)) {
      reasons.push("invented_policy");
    }
  }

  if (BOOKED_CLAIM.test(text)) reasons.push("invented_booking");

  return { ok: reasons.length === 0, reasons: [...new Set(reasons)] };
}
