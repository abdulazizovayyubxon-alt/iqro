/**
 * ════════════════════════════════════════════════════════════
 *  phone.js — O'zbekiston mobil raqamlari va qurilma identifikatori
 * ════════════════════════════════════════════════════════════
 *
 *  Sof modul (brauzerda ham, Node serverless funksiyalarida ham
 *  xavfsiz import qilinadi — global `window`/`localStorage` faqat
 *  funksiya chaqirilganda tekshiriladi).
 * ════════════════════════════════════════════════════════════
 */

export const UZ_MOBILE_PREFIXES = [
  '20', // OQ (Beeline)
  '33', // Humans
  '50', // Ucell
  '55', // Ucell
  '77', // Uztelecom
  '88', // Mobiuz
  '90', // Beeline
  '91', // Beeline
  '93', // Ucell
  '94', // Ucell
  '95', // Uztelecom
  '97', // Mobiuz
  '98', // Perfectum
  '99', // Uztelecom
];

export const UZ_MOBILE_RE = /^998(20|33|50|55|77|88|90|91|93|94|95|97|98|99)\d{7}$/;

export const MAX_ACTIVE_DEVICES = 2;
export const DEVICE_ID_KEY = 'zehin_device_id';

/**
 * Xom telefon satrini `998XXXXXXXXX` (12 xonali) shaklga keltiradi.
 * Faqat haqiqiy O'zbekiston mobil operator prefikslarini qabul qiladi.
 *
 * @param {string|number|null|undefined} raw
 * @returns {string|null}
 */
export function cleanUzPhone(raw) {
  if (raw == null) return null;
  const str = String(raw).trim();
  if (!str || str.includes('@')) return null;

  let d = str.replace(/\D/g, '');
  // `+998` ustiga `+998901234567` paste qilingan holat
  if (d.startsWith('998998') && d.length === 15) {
    d = d.slice(3);
  }
  // 9 xonali mahalliy format: `90 123 45 67` -> `998901234567`
  if (d.length === 9) {
    d = `998${d}`;
  }
  if (!UZ_MOBILE_RE.test(d)) return null;
  return d;
}

/**
 * O'zbekiston mobil raqami yaroqli ekanini tekshiradi.
 * Soxta prefikslarni (masalan, `998123121231`, `998000000000`) rad etadi.
 */
export function isValidUzPhone(raw) {
  return cleanUzPhone(raw) !== null;
}

/**
 * Ism/familiya spam yoki reklama havolasi emasligini tekshiradi.
 * Reytingda `t.me/...`, `https://...` yoki `@kanal` chiqib qolmasligi uchun.
 */
export function isValidDisplayName(raw) {
  if (typeof raw !== 'string') return false;
  const s = raw.trim();
  if (s.length < 3 || s.length > 60) return false;
  if (/https?:\/\/|t\.me\/|telegram\.me\/|www\.|@[a-zA-Z0-9_]{3,}/i.test(s)) {
    return false;
  }
  return true;
}

let memoryDeviceId = null;

function generateRandomDeviceId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `dev_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(12);
      crypto.getRandomValues(bytes);
      return 'dev_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fallback below
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Joriy brauzer/qurilma uchun doimiy identifikatorni qaytaradi.
 */
export function getOrCreateDeviceId() {
  if (typeof window === 'undefined') return 'dev_server';
  try {
    const existing = window.localStorage?.getItem(DEVICE_ID_KEY);
    if (existing && /^dev_[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      memoryDeviceId = existing;
      return existing;
    }
    const created = memoryDeviceId || generateRandomDeviceId();
    memoryDeviceId = created;
    window.localStorage?.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    if (!memoryDeviceId) memoryDeviceId = generateRandomDeviceId();
    return memoryDeviceId;
  }
}

/**
 * User-Agent satridan ixcham qurilma nomini yasaydi (masalan: "Android · Chrome").
 */
export function getDeviceLabel(uaString) {
  const ua = typeof uaString === 'string'
    ? uaString
    : (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  if (!ua) return 'Qurilma';

  let os = 'Qurilma';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Macintosh|Mac OS X/i.test(ua)) os = 'Mac';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = '';
  if (/Telegram/i.test(ua)) browser = 'Telegram';
  else if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/YaBrowser/i.test(ua)) browser = 'Yandex';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  return browser ? `${os} · ${browser}` : os;
}

/**
 * Faol qurilmalar ro'yxatiga yangi qurilmani qo'shadi va eng ko'pi bilan
 * `maxDevices` (standart 2 ta) qurilmani qoldiradi (eng eskisi chiqarib yuboriladi).
 *
 * @param {Array<{id:string, label?:string, lastSeenAt?:string}>} existing
 * @param {{id:string, label?:string, lastSeenAt?:string}} incoming
 * @param {number} maxDevices
 */
export function upsertActiveDevice(existing, incoming, maxDevices = MAX_ACTIVE_DEVICES) {
  if (!incoming || typeof incoming.id !== 'string' || !incoming.id.trim()) {
    return Array.isArray(existing) ? existing.slice(-maxDevices) : [];
  }
  const cleanId = incoming.id.trim().slice(0, 64);
  const cleanLabel = String(incoming.label || 'Qurilma').trim().slice(0, 64);
  const nowIso = incoming.lastSeenAt || new Date().toISOString();

  const list = Array.isArray(existing)
    ? existing.filter((d) => d && typeof d.id === 'string' && d.id !== cleanId)
    : [];

  list.push({
    id: cleanId,
    label: cleanLabel,
    lastSeenAt: nowIso,
  });

  return list.slice(-maxDevices);
}
