/**
 * ════════════════════════════════════════════════════════════
 *  Taklif (referral) chegirmasi, unit-ekonomika va xavfsiz kod generatori
 *  api/_referralDiscount.js
 * ════════════════════════════════════════════════════════════
 *
 *  Mijoz (PremiumModal, ReferralPage, Dashboard, AuthContext) ham,
 *  server (payment-webhook, find-referral, notify-admin, cron-daily) ham
 *  aynan shu yagona manbadan foydalanadi. Fayl `_` bilan boshlangani uchun
 *  Vercel uni alohida serverless funksiya sifatida sanamaydi.
 * ════════════════════════════════════════════════════════════
 */

/** Chegirma amal qiladigan kunlar: FREE_TRIAL_DAYS (7) + URGENCY_DAYS (3). */
export const REFERRAL_DISCOUNT_DAYS = 10;

/** Shu lahzadan OLDIN yaratilgan hisoblar muddatsiz va cheklovsiz (Toshkent, 2026-09-12 00:00). */
export const LEGACY_CUTOFF = '2026-09-12T00:00:00+05:00';

/**
 * Unit-ekonomika konstantalari:
 *  - 1 oylik (50 000 so'm) tarifda -50% = -25 000 so'm chegirma;
 *  - 3 va 6 oylik (allaqachon -20% / -40% chegirmali) yirik paketlarda
 *    referral chegirmasi maksimal 30 000 so'm bilan chegaralanadi;
 *  - Taklif qiluvchiga +25 000 so'm bonus FAQAT haqiqiy to'lov >= 25 000 so'm
 *    bo'lgandagina yoziladi (0 so'mlik bonus-arbitraj yopiladi).
 */
export const MAX_REFERRAL_DISCOUNT_SUM = 30000;
export const REFERRAL_BONUS_SUM = 25000;
export const MIN_PAID_FOR_REFERRAL_BONUS = 25000;

/** Yig'ilgan referral bonusini 1 bosishda Pro kunlariga aylantirish tariflari */
export const BONUS_TO_PRO_TIERS = {
  '15d': { id: '15d', cost: 25000, days: 15 },
  '30d': { id: '30d', cost: 50000, days: 30 },
};

const DAY_MS = 86400000;
const LEGACY_CUTOFF_MS = new Date(LEGACY_CUTOFF).getTime();

// O'zbek/rus kirill harflaridan toza ASCII lotin harflariga transliteratsiya
const CYR_TO_LAT = {
  А: 'A', Б: 'B', В: 'V', Г: 'G', Ғ: 'G', Д: 'D', Е: 'E', Ё: 'YO',
  Ж: 'J', З: 'Z', И: 'I', Й: 'Y', К: 'K', Қ: 'Q', Л: 'L', М: 'M',
  Н: 'N', О: 'O', П: 'P', Р: 'R', С: 'S', Т: 'T', У: 'U', Ў: 'O',
  Ф: 'F', Х: 'X', Ҳ: 'H', Ц: 'S', Ч: 'CH', Ш: 'SH', Щ: 'SH', Ъ: '',
  Ы: 'I', Ь: '', Э: 'E', Ю: 'YU', Я: 'YA',
};

/**
 * Kirill yoki maxsus belgili ismni faqat ASCII `[A-Z]` harflariga o'giradi.
 * Ilgari Kirill ismdan `АЙЮБ7K2M` yasalib, `/^[A-Z0-9]{6,16}$/` tekshiruvida
 * 100% rad etilardi (`invalid_code_format`).
 */
export function transliterateToAsciiUpper(input = '') {
  const upper = String(input || '').toUpperCase();
  let out = '';
  for (const ch of upper) {
    if (ch >= 'A' && ch <= 'Z') {
      out += ch;
    } else if (CYR_TO_LAT[ch] !== undefined) {
      out += CYR_TO_LAT[ch];
    }
  }
  return out;
}

export function isAsciiReferralCode(code) {
  return typeof code === 'string' && /^[A-Z0-9]{6,16}$/.test(code.trim());
}

/**
 * Har qanday (Lotin, Kirill, raqamli yoki bo'sh) ismdan toza 8 belgili
 * ASCII `[A-Z0-9]` referral kod yasaydi (0/O va 1/I chalkashmasligi uchun olib tashlangan).
 */
export function generateSafeReferralCode(displayName = '') {
  const clean = transliterateToAsciiUpper(displayName);
  const base = (clean.length >= 2 ? clean : `ZEHIN${clean}`).slice(0, 4).padEnd(4, 'X');
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return base + suffix;
}

// `createdAt` bazada har xil ko'rinishda keladi: mijoz va Admin SDK
// Timestamp'i, JSON'dan tiklangan `{seconds}` / `{_seconds}`, ISO satr, Date.
export function toMillis(v) {
  if (!v) return null;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.toDate === 'function') return v.toDate().getTime();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  if (typeof v._seconds === 'number') return v._seconds * 1000;
  const ms = new Date(v).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Referral chegirmasining hozir qo'llanadigan foizi.
 */
export function effectiveReferralDiscount(userData, now = Date.now()) {
  const pct = Number(userData?.referralDiscount) || 0;
  if (pct <= 0) return 0;

  const createdMs = toMillis(userData?.createdAt);
  if (createdMs === null) return pct;
  if (createdMs < LEGACY_CUTOFF_MS) return pct;

  const nowMs = typeof now === 'number' ? now : new Date(now).getTime();
  return nowMs - createdMs < REFERRAL_DISCOUNT_DAYS * DAY_MS ? pct : 0;
}

/**
 * Do'st (B) yoki taklif qiluvchi (A) uchun 10 kunlik chegirma taymeri holati.
 */
export function getReferralDiscountCountdown(userData, now = Date.now()) {
  const rawPct = Number(userData?.referralDiscount) || 0;
  const nowMs = typeof now === 'number' ? now : new Date(now).getTime();
  if (rawPct <= 0) {
    return { active: false, isLegacy: false, percent: 0, daysLeft: 0, hoursLeft: 0, expiresAtMs: null, phase: 'none' };
  }

  const createdMs = toMillis(userData?.createdAt);
  if (createdMs === null || createdMs < LEGACY_CUTOFF_MS) {
    return { active: true, isLegacy: true, percent: rawPct, daysLeft: null, hoursLeft: null, expiresAtMs: null, phase: 'legacy' };
  }

  const expiresAtMs = createdMs + REFERRAL_DISCOUNT_DAYS * DAY_MS;
  const remMs = expiresAtMs - nowMs;
  if (remMs <= 0) {
    return { active: false, isLegacy: false, percent: 0, daysLeft: 0, hoursLeft: 0, expiresAtMs, phase: 'expired' };
  }

  const elapsedDays = (nowMs - createdMs) / DAY_MS;
  const daysLeft = Math.max(1, Math.ceil(remMs / DAY_MS));
  const hoursLeft = Math.max(1, Math.ceil(remMs / 3600000));
  const phase = elapsedDays < 7 ? 'trial' : 'urgency';
  return { active: true, isLegacy: false, percent: rawPct, daysLeft, hoursLeft, expiresAtMs, phase };
}

/**
 * To'lov summasidan chegirma va bonusni hisoblash — yagona manba.
 *  - 1 oylik (<= 60 000 so'm) tariflarda -50% to'liq ishlaydi (masalan 50 000 -> 25 000 so'm).
 *  - Yirik paketlarda (120 000 / 180 000 / 350 000 so'm) referral chegirmasi
 *    maksimal `MAX_REFERRAL_DISCOUNT_SUM` (30 000 so'm) bilan chegaralanadi
 *    (LEGACY_CUTOFF dan oldingi eski hisoblardan tashqari).
 *  - Ortib qolgan `referralBonus` kuymaydi: faqat to'lovga yetgan qismi ayiriladi.
 */
export function computeBonusUsage(planPrice, userData = {}, now = Date.now()) {
  const referralPct = Math.min(100, Math.max(0, effectiveReferralDiscount(userData, now)));
  const promoObj = userData?.promoDiscount;
  const promoExpMs = promoObj?.expiresAt ? toMillis(promoObj.expiresAt) : null;
  const nowMs = typeof now === 'number' ? now : new Date(now).getTime();
  const promoAlive = promoExpMs === null || promoExpMs > nowMs;
  const promoPct = Math.min(100, Math.max(0, promoAlive ? (Number(promoObj?.percent) || 0) : 0));
  const bonus = Math.max(0, Number(userData?.referralBonus) || 0);

  const createdMs = toMillis(userData?.createdAt);
  const isLegacyUncapped = createdMs !== null && createdMs < LEGACY_CUTOFF_MS;

  const base = Number(planPrice);
  if (!Number.isFinite(base)) {
    const discountPct = Math.max(referralPct, promoPct);
    return {
      discountPct,
      discountAmount: 0,
      referralDiscountAmount: 0,
      promoDiscountAmount: 0,
      isCappedReferral: false,
      discountSource: promoPct > referralPct ? 'promo' : (referralPct > 0 ? 'referral' : null),
      discountedPrice: null,
      usedBonus: 0,
      remainingBonus: bonus,
      finalPrice: null,
    };
  }

  const rawReferralAmt = referralPct > 0 ? Math.round((base * referralPct) / 100) : 0;
  const referralDiscountAmount = isLegacyUncapped
    ? rawReferralAmt
    : Math.min(MAX_REFERRAL_DISCOUNT_SUM, rawReferralAmt);
  const promoDiscountAmount = promoPct > 0 ? Math.round((base * promoPct) / 100) : 0;

  const usePromo = promoDiscountAmount > referralDiscountAmount;
  const discountAmount = Math.min(Math.max(0, Math.round(base)), Math.max(referralDiscountAmount, promoDiscountAmount));
  const isCappedReferral = !usePromo && !isLegacyUncapped && rawReferralAmt > MAX_REFERRAL_DISCOUNT_SUM;
  const discountPct = usePromo
    ? promoPct
    : (isCappedReferral && base > 0 ? Math.round((referralDiscountAmount / base) * 100) : referralPct);
  const discountSource = discountAmount <= 0 ? null : (usePromo ? 'promo' : 'referral');

  const discountedPrice = Math.max(0, Math.round(base - discountAmount));
  const usedBonus = Math.min(bonus, discountedPrice);
  const remainingBonus = Math.max(0, Math.round(bonus - usedBonus));
  const finalPrice = Math.max(0, Math.round(discountedPrice - usedBonus));

  return {
    discountPct,
    discountAmount,
    referralDiscountAmount,
    promoDiscountAmount,
    isCappedReferral,
    discountSource,
    discountedPrice,
    usedBonus,
    remainingBonus,
    finalPrice,
  };
}

/**
 * Amaldagi faol Pro obuna ustiga yangi muddat (oy) qo'shish.
 */
export function computeStackedExpire(currentExpire, durationMonths, now = new Date()) {
  if (!durationMonths || Number(durationMonths) === 999) return null;
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const currMs = toMillis(currentExpire);
  const base = (currMs !== null && currMs > nowMs) ? new Date(currMs) : new Date(nowMs);
  base.setMonth(base.getMonth() + Number(durationMonths));
  return base.toISOString();
}

/**
 * Amaldagi faol Pro obuna ustiga N kun qo'shish (kun oxiri 23:59:59).
 */
export function computeStackedDaysExpire(currentExpire, days, now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const currMs = toMillis(currentExpire);
  const base = (currMs !== null && currMs > nowMs) ? new Date(currMs) : new Date(nowMs);
  base.setDate(base.getDate() + Number(days));
  base.setHours(23, 59, 59, 0);
  return base.toISOString();
}
