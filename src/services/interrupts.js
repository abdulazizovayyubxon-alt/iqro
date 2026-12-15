/**
 * interrupts.js — "kechiktirsa bo'ladigan e'tibor" oynalari uchun jimlik hisobi.
 *
 * NEGA YAGONA JOYDA: bu naqsh bir nechta joyda ishlatiladi (obuna, yangilanish,
 * zanjir, push, o'rnatish). Agar har biri o'z hisobini yuritsa, foydalanuvchi bir
 * ochilishda ketma-ket 3 ta oyna ko'radi va refleks bilan ✕ bosadigan bo'lib
 * qoladi — natijada HAMMASINING kuchi yo'qoladi, jumladan eng muhimlarining ham.
 *
 * Uch qatlamli tiyilish:
 *   1. jimlik  — "keyinroq" bosilsa shu oyna N vaqtga o'chadi (localStorage);
 *   2. limit   — ba'zilari umuman N martadan ortiq so'ralmaydi (masalan push);
 *   3. sessiya — bir ochilishda FAQAT BITTA oyna chiqadi (sessionStorage).
 *
 * Hisobga bog'lash (`uid`): umumiy telefonda A foydalanuvchi oynani yopsa,
 * B foydalanuvchiga ta'sir qilmasligi uchun kalitlar ixtiyoriy `uid` bilan ajratiladi.
 */

const PREFIX = 'zehin_intr_';
const SESSION_SHOWN = `${PREFIX}session_shown`;

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

const scoped = (key, uid) => (uid ? `${key}_${uid}` : key);

// localStorage private rejim / ichki brauzerlarda otilishi mumkin — hech qachon
// qulash sababi bo'lmasligi kerak, jimlik yo'qolsa ham ilova ishlayveradi.
const read = (key) => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, value); } catch { /* bloklangan saqlash */ }
};
const drop = (key) => {
  try { localStorage.removeItem(key); } catch { /* bloklangan saqlash */ }
};

// ── Jimlik ────────────────────────────────────────────────────────────────────

export function isSnoozed(id, uid = null) {
  const until = Number(read(scoped(`${PREFIX}${id}_until`, uid))) || 0;
  return Date.now() < until;
}

export function snooze(id, ms, uid = null) {
  write(scoped(`${PREFIX}${id}_until`, uid), String(Date.now() + ms));
}

export function clearSnooze(id, uid = null) {
  drop(scoped(`${PREFIX}${id}_until`, uid));
}

// ── Butunlay yopish (foydalanuvchi "Kerak emas" desa yoki amalni bajarsa) ─────

export function isDismissedForever(id, uid = null) {
  return read(scoped(`${PREFIX}${id}_done`, uid)) === '1';
}

export function dismissForever(id, uid = null) {
  write(scoped(`${PREFIX}${id}_done`, uid), '1');
}

// ── So'rov soni ───────────────────────────────────────────────────────────────

export function askCount(id, uid = null) {
  return Number(read(scoped(`${PREFIX}${id}_asks`, uid))) || 0;
}

export function bumpAsk(id, uid = null) {
  write(scoped(`${PREFIX}${id}_asks`, uid), String(askCount(id, uid) + 1));
}

// ── Sessiya chegarasi ─────────────────────────────────────────────────────────
// sessionStorage ATAYLAB: "sessiya" = ilovaning bitta ochilishi. localStorage
// bo'lsa chegara kunlab saqlanib, hech qachon oyna chiqmay qolardi.

export function shownThisSession(uid = null) {
  try { return window.sessionStorage.getItem(scoped(SESSION_SHOWN, uid)) === '1'; } catch { return false; }
}

export function markShownThisSession(uid = null) {
  try { window.sessionStorage.setItem(scoped(SESSION_SHOWN, uid), '1'); } catch { /* bloklangan */ }
}

/** Kechgacha emas, ertagacha jim bo'lish — zanjir kabi kunlik holatlar uchun. */
export function msUntilTomorrow() {
  const t = new Date();
  t.setHours(24, 0, 0, 0); // keyingi yarim tun
  return Math.max(HOUR, t.getTime() - Date.now());
}
