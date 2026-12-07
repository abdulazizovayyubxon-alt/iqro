/**
 * ════════════════════════════════════════════════════════════
 *  ZEHIN PLATFORMA — DO'STLARNI TAKLIF QILISH TIZIMI
 *  Referral Service (Frontend + Serverless API)
 * ════════════════════════════════════════════════════════════
 *
 *  QOIDALAR (Sog'lom Unit-Ekonomika + Elchi Zinapoyasi):
 *  ┌──────────────────────────────────────────────────────────────┐
 *  │  A → B ni taklif qiladi (5 → 7 → 20 ta bosqichli zinapoya)   │
 *  │  B ga 1 oylikda -50% (-25 000 so'm), 3/6 oylik yirik         │
 *  │      paketlarda esa -30 000 so'm chegirma (10 kun muddatli)  │
 *  │  B haqiqiy to'lov (>= 25 000 so'm) qilganda → A ga +25 000   │
 *  │  A yig'gan bonusini to'lovdan ayiradi YOKI 1 tugma bilan     │
 *  │      Pro kunlariga aylantiradi (25k = +15 kun, 50k = +30 kun)│
 *  └──────────────────────────────────────────────────────────────┘
 * ════════════════════════════════════════════════════════════
 */

import {
  doc, getDoc,
  collection, query, where, getDocs,
} from 'firebase/firestore';
import { db, auth } from '../firebase';
import { APP_URL } from '../config';
import {
  MAX_REFERRAL_DISCOUNT_SUM,
  BONUS_TO_PRO_TIERS,
  generateSafeReferralCode,
  isAsciiReferralCode,
  getReferralDiscountCountdown,
} from '../../api/_referralDiscount.js';

export {
  MAX_REFERRAL_DISCOUNT_SUM,
  BONUS_TO_PRO_TIERS,
  isAsciiReferralCode,
  getReferralDiscountCountdown,
};

// ── Konstantalar ──
export const MAX_REFERRALS        = 5;           // 1-bosqich (5 ta to'lagach +2 ta ochiladi)
export const BONUS_MAX_REFERRALS  = 7;           // 2-bosqich (7 ta to'lagach 20 talik Elchi bosqichi ochiladi)
export const ELITE_MAX_REFERRALS  = 20;          // 3-bosqich (Maksimal Elchi — 500 000 so'mgacha bonus)
export const REFERRAL_DISCOUNT    = 50;          // 1 oylikda 50% (yirik paketlarda 30 000 so'mgacha)
export const FREE_TRIAL_DAYS      = 7;           // Ro'yxatdan o'tgandan 7 kun bepul sinov
export const URGENCY_DAYS         = 3;           // Trial tugagandan keyin 3 kun (jami 10 kun) chegirma
export const FREE_MONTH_DAYS      = 30;          // Legacy compat
export const MONTHLY_PRICE        = 50000;       // 1 oylik tarif narxi (so'm)
export const DISCOUNT_AMOUNT      = Math.round(MONTHLY_PRICE * REFERRAL_DISCOUNT / 100); // 25,000 so'm
export const REFERRAL_BONUS       = DISCOUNT_AMOUNT; // 25,000 so'm
export const MAX_TOTAL_BONUS      = REFERRAL_BONUS * ELITE_MAX_REFERRALS; // 500,000 so'm

export const getDynamicMaxReferrals = (paid = 0) => {
  if (paid >= BONUS_MAX_REFERRALS) return ELITE_MAX_REFERRALS;
  if (paid >= MAX_REFERRALS) return BONUS_MAX_REFERRALS;
  return MAX_REFERRALS;
};

// ── Referral kod generatori (100% ASCII Lotin, Kirill xatosiz) ──
export function generateReferralCode(displayName = '') {
  return generateSafeReferralCode(displayName);
}

// ── Serverga autentifikatsiyalangan so'rov (ID token bilan) ──
async function callReferralApi(action, payload = {}) {
  const current = auth.currentUser;
  if (!current) return { ok: false, error: 'not_signed_in' };
  try {
    const token = await current.getIdToken();
    const res = await fetch('/api/find-referral', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action, ...payload }),
    });
    if (!res.ok) return { ok: false, error: `http_${res.status}` };
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { ok: false, error: 'api_unavailable' };
    return await res.json();
  } catch (err) {
    console.error(`Referral API (${action}) xatosi:`, err);
    return { ok: false, error: 'network' };
  }
}

/**
 * Public (auth'siz) referral preview — LoginPage'da "Hamkasbingiz Ayyubxon sizga
 * chegirma sovg'a qildi" Social Proof kartasini ko'rsatish uchun.
 */
export async function previewReferralCode(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean || clean.length < 4 || clean.length > 16) return { ok: false, error: 'invalid_code_format' };
  try {
    const res = await fetch('/api/find-referral', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'preview', code: clean }),
    });
    if (!res.ok) return { ok: false, error: `http_${res.status}` };
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { ok: false, error: 'api_unavailable' };
    return await res.json();
  } catch {
    return { ok: false, error: 'network' };
  }
}

/**
 * Yig'ilgan bonus balansini 1 bosishda Pro kunlariga aylantirish (`'15d'` = 25k, `'30d'` = 50k).
 */
export async function redeemReferralBonusForPro(tier) {
  return callReferralApi('redeem-bonus', { tier });
}

/**
 * Do'stning referral kodini qo'lda ulash (ro'yxatdan o'tgandan keyin 7 kun ichida).
 */
export async function linkReferralCodeManual(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return { ok: false, error: 'invalid_code_format' };
  const res = await callReferralApi('link', { code: clean });
  if (res.ok) {
    clearPendingReferralCode();
  }
  return res;
}

// ── Foydalanuvchi referral kodini olish/yaratish ──
export async function getUserReferralCode(uid, displayName) {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    const existing = snap.exists() ? snap.data().referralCode : null;
    // Faqat toza ASCII kod bo'lsa qaytaramiz; Kirill bo'lsa server uni migratsiya qiladi
    if (isAsciiReferralCode(existing)) return existing;
  } catch { /* server javob beradi */ }

  const res = await callReferralApi('my-code');
  if (res.ok && res.code) return res.code;

  return generateReferralCode(displayName);
}

// ── Referral havolasini yaratish ──
export function buildReferralLink(code) {
  let base = typeof window !== 'undefined' && window.location ? window.location.origin : APP_URL;
  if (base.includes('localhost') || base.includes('127.0.0.1')) {
    base = APP_URL;
  }
  return `${base}/?ref=${code}`;
}

// ── URL dan referral kodni olish ──
export function getReferralCodeFromUrl() {
  if (typeof window === 'undefined' || !window.location) return null;
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('ref');
  return raw ? raw.trim().toUpperCase() : null;
}

// ── localStorage kuryeri (7 kunlik TTL bilan — eski hisoblarda abadiy osilib qolmaydi) ──
const REF_KEY = 'zehin_pending_ref';
const LEGACY_REF_KEY = 'iqro_pending_ref';
const REF_COURIER_TTL_MS = 7 * 86400000;

export function savePendingReferralCode(code) {
  try {
    if (typeof localStorage === 'undefined' || !code) return;
    const clean = String(code).trim().toUpperCase();
    if (!/^[A-ZА-ЯЁЎҚҒҲ0-9]{4,16}$/i.test(clean)) return;
    localStorage.setItem(REF_KEY, JSON.stringify({ code: clean, at: Date.now() }));
  } catch { /* private mode */ }
}

export function getPendingReferralCode() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(REF_KEY) || localStorage.getItem(LEGACY_REF_KEY);
    if (!raw) return null;
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      if (!parsed?.code) {
        clearPendingReferralCode();
        return null;
      }
      if (parsed.at && Date.now() - Number(parsed.at) > REF_COURIER_TTL_MS) {
        clearPendingReferralCode();
        return null;
      }
      return String(parsed.code).trim().toUpperCase();
    }
    // Eski oddiy satr formati bilan moslik
    return String(raw).trim().toUpperCase() || null;
  } catch {
    return null;
  }
}

export function clearPendingReferralCode() {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(REF_KEY);
    localStorage.removeItem(LEGACY_REF_KEY);
  } catch { /* ignore */ }
}

const TERMINAL_LINK_ERRORS = new Set([
  'code_not_found',
  'invalid_code_format',
  'self_referral',
  'already_referred',
  'account_too_old',
  'already_paid',
  'phone_already_referred',
  'referrer_limit_reached',
]);

export async function applyReferralAfterRegister(_newUserId, _newUserName) {
  const code = getPendingReferralCode();
  if (!code) return false;

  const res = await callReferralApi('link', { code: code.toUpperCase() });

  if (res.ok) {
    clearPendingReferralCode();
    return true;
  }

  if (TERMINAL_LINK_ERRORS.has(res.error)) {
    clearPendingReferralCode();
  }

  return false;
}

// ── A ning referral statistikasini olish ──
export async function getReferralStats(uid) {
  try {
    const q = query(collection(db, 'referrals'), where('referrerId', '==', uid));
    const snap = await getDocs(q);

    const referrals = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    const total = referrals.length;
    const paid = referrals.filter(r => r.status === 'paid').length;
    const pending = referrals.filter(r => r.status !== 'paid').length;
    const totalBonus = referrals.reduce((sum, r) => {
      if (r.status !== 'paid' || r.bonusPaid === false) return sum;
      return sum + (Number(r.bonusAmount) || REFERRAL_BONUS);
    }, 0);

    const dynamicMax = getDynamicMaxReferrals(paid);
    const canInviteMore = paid < ELITE_MAX_REFERRALS;
    const remainingSlots = Math.max(0, dynamicMax - paid);

    return {
      referrals,
      total,
      paid,
      pending,
      totalBonus,
      dynamicMax,
      canInviteMore,
      remainingSlots,
    };
  } catch (err) {
    console.error('Referral stats olishda xato:', err);
    return {
      referrals: [],
      total: 0,
      paid: 0,
      pending: 0,
      totalBonus: 0,
      dynamicMax: MAX_REFERRALS,
      canInviteMore: true,
      remainingSlots: MAX_REFERRALS,
    };
  }
}

export async function getReferralBonusBalance(uid) {
  const userRef = doc(db, 'users', uid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) return 0;
  return snap.data().referralBonus || 0;
}

export async function checkFreeMonthExpiry(uid) {
  const userRef = doc(db, 'users', uid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) return null;

  const data = snap.data();
  if (!data.freeMonthExpire || !data.referredBy) return null;

  const expireDate = new Date(data.freeMonthExpire);
  const now = new Date();
  const daysLeft = Math.ceil((expireDate - now) / (1000 * 60 * 60 * 24));

  return { daysLeft, expireDate, reminderSent: data.reminderSent || false };
}
