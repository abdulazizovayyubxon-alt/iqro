/**
 * ════════════════════════════════════════════════════════════
 *  Vercel Serverless Function — Referral operatsiyalari
 *  api/find-referral.js
 * ════════════════════════════════════════════════════════════
 *
 *  POST { action, ... }
 *
 *    action = 'preview' { code }       → { ok, code, referrerFirstName } (Public, IP rate-limited)
 *    action = 'my-code'                → { ok, code } (Auth)
 *    action = 'link' { code }          → { ok, referrerName, discount, maxDiscountSum } (Auth)
 *    action = 'redeem-bonus' { tier }  → { ok, daysAdded, usedBonus, remainingBonus, premiumExpire } (Auth)
 *
 *  Nega bitta fayl: Vercel Hobby rejasida serverless funksiyalar soni 12 ta.
 * ════════════════════════════════════════════════════════════
 */

import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { rateLimit, clientIp, extractBearer, ensureReferralCodeAdmin } from './_shared.js';
import {
  MAX_REFERRAL_DISCOUNT_SUM,
  BONUS_TO_PRO_TIERS,
  computeStackedDaysExpire,
  isAsciiReferralCode,
} from './_referralDiscount.js';

const REFERRAL_DISCOUNT = 50;   // B uchun 1 oylikda -50% (yirik paketlarda 30 000 so'mgacha)
const LINK_WINDOW_DAYS  = 7;    // hisob shu muddatdan yosh bo'lsa ulash mumkin
const MAX_ACTIVE_PENDING = 35;  // 10 kun ichida bot-spamga qarshi aktiv pending chegarasi

let dbInstance = null;

function getDb() {
  if (!dbInstance) {
    if (getApps().length === 0) {
      const serviceAccountStr = process.env.FIREBASE_SERVICE_ACCOUNT || '{}';
      let serviceAccount;
      try {
        serviceAccount = JSON.parse(serviceAccountStr);
      } catch {
        serviceAccount = JSON.parse(Buffer.from(serviceAccountStr, 'base64').toString());
      }
      initializeApp({ credential: cert(serviceAccount) });
    }
    dbInstance = getFirestore();
  }
  return dbInstance;
}

function cleanFirstName(displayName = '') {
  const first = String(displayName || '')
    .replace(/[<>]/g, '')
    .trim()
    .split(/\s+/)[0] || '';
  return first ? first.slice(0, 24) : null;
}

async function findReferrerByCodeQuery(db, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code || code.length < 4 || code.length > 16) return null;

  if (isAsciiReferralCode(code)) {
    const snap = await db.collection('users').where('referralCode', '==', code).limit(1).get();
    if (!snap.empty) return snap.docs[0];
  }
  // Eski Kirill harfli kod ulashilgan bo'lsa ham bog'lanish uzilmasin
  if (/^[A-ZА-ЯЁЎҚҒҲ0-9]{6,16}$/i.test(code)) {
    const byCurrent = await db.collection('users').where('referralCode', '==', code).limit(1).get();
    if (!byCurrent.empty) return byCurrent.docs[0];
    const byLegacy = await db.collection('users').where('legacyReferralCode', '==', code).limit(1).get();
    if (!byLegacy.empty) return byLegacy.docs[0];
  }
  return null;
}

// ── action: preview (Public — LoginPage Social Proof banneri uchun) ─────────
async function handlePreview(db, req, body) {
  if (rateLimit(`refprev:ip:${clientIp(req)}`, 20, 10 * 60_000).limited) {
    return { ok: false, error: 'too_many_requests' };
  }
  const code = String(body?.code || '').trim().toUpperCase();
  if (!/^[A-ZА-ЯЁЎҚҒҲ0-9]{6,16}$/i.test(code)) {
    return { ok: false, error: 'invalid_code_format' };
  }
  const referrerDoc = await findReferrerByCodeQuery(db, code);
  if (!referrerDoc) return { ok: false, error: 'code_not_found' };

  return {
    ok: true,
    code: referrerDoc.data().referralCode || code,
    referrerFirstName: cleanFirstName(referrerDoc.data().displayName),
    discount: REFERRAL_DISCOUNT,
    maxDiscountSum: MAX_REFERRAL_DISCOUNT_SUM,
  };
}

// ── action: my-code ────────────────────────────────────────────────────────
async function handleMyCode(db, uid) {
  const code = await ensureReferralCodeAdmin(db, uid);
  if (!code) return { ok: false, error: 'user_not_found' };
  return { ok: true, code };
}

// ── action: link ───────────────────────────────────────────────────────────
async function handleLink(db, uid, body) {
  const code = String(body?.code || '').trim().toUpperCase();
  if (!/^[A-ZА-ЯЁЎҚҒҲ0-9]{6,16}$/i.test(code)) {
    return { ok: false, error: 'invalid_code_format' };
  }

  const referrerCandidate = await findReferrerByCodeQuery(db, code);
  if (!referrerCandidate) return { ok: false, error: 'code_not_found' };
  const referrerRef = referrerCandidate.ref;
  const referrerId = referrerCandidate.id;

  if (referrerId === uid) return { ok: false, error: 'self_referral' };

  const userRef = db.collection('users').doc(uid);
  const preUserSnap = await userRef.get();
  if (!preUserSnap.exists) return { ok: false, error: 'user_not_found' };
  const preUser = preUserSnap.data() || {};

  // Hisobni o'chirib qayta ochish (`delete-me` + bir xil telefon/Telegram) orqali
  // cheksiz 50% chegirma va +25 000 so'm bonus farming qilishga qarshi himoya:
  if (preUser.phone) {
    const samePhone = await db.collection('referrals')
      .where('referredPhone', '==', preUser.phone)
      .limit(2)
      .get();
    if (samePhone.docs.some((d) => d.data().referredId !== uid)) {
      return { ok: false, error: 'phone_already_referred' };
    }
  }
  if (preUser.telegramId) {
    const sameTg = await db.collection('referrals')
      .where('referredTelegramId', '==', preUser.telegramId)
      .limit(2)
      .get();
    if (sameTg.docs.some((d) => d.data().referredId !== uid)) {
      return { ok: false, error: 'phone_already_referred' };
    }
  }

  return db.runTransaction(async (tx) => {
    const invitesQuery = db.collection('referrals').where('referrerId', '==', referrerId);
    const [referrerSnap, userSnap, invitesSnap] = await Promise.all([
      tx.get(referrerRef),
      tx.get(userRef),
      tx.get(invitesQuery),
    ]);

    if (!referrerSnap.exists) return { ok: false, error: 'code_not_found' };
    if (!userSnap.exists) return { ok: false, error: 'user_not_found' };

    const userData = userSnap.data();
    if (userData.referredBy) return { ok: false, error: 'already_referred' };

    const createdAtRaw = userData.createdAt;
    const createdAt = createdAtRaw?.toDate ? createdAtRaw.toDate() : (createdAtRaw ? new Date(createdAtRaw) : null);
    if (!createdAt || Number.isNaN(createdAt.getTime())) {
      return { ok: false, error: 'account_age_unknown' };
    }
    const ageDays = (Date.now() - createdAt.getTime()) / 86400000;
    if (ageDays > LINK_WINDOW_DAYS) return { ok: false, error: 'account_too_old' };

    if (userData.premiumTransId || userData.premiumPlan === 'paid') {
      return { ok: false, error: 'already_paid' };
    }

    // Faqat bot-spam himoyasi (oxirgi 10 kunda 35+ javobsiz pending bo'lmasin).
    // Faol elchi ustozlar 7 tadan ko'p do'st olib kelganda YANGI do'stlar chegirmadan mahrum bo'lmaydi!
    const activePendingCutoff = Date.now() - 10 * 86400000;
    const activePending = invitesSnap.docs.filter((d) => {
      const r = d.data();
      if (r.status === 'paid') return false;
      const ts = r.createdAt ? new Date(r.createdAt).getTime() : 0;
      return Number.isFinite(ts) && ts >= activePendingCutoff;
    }).length;
    if (activePending >= MAX_ACTIVE_PENDING) {
      return { ok: false, error: 'referrer_limit_reached' };
    }

    const referrerData = referrerSnap.data();
    const nowIso = new Date().toISOString();
    const referrerFirstName = cleanFirstName(referrerData.displayName);

    tx.set(userRef, {
      referredBy: referrerId,
      referredByName: referrerFirstName || null,
      referralDiscount: REFERRAL_DISCOUNT,
    }, { merge: true });

    const refDocRef = db.collection('referrals').doc(`${referrerId}_${uid}`);
    tx.set(refDocRef, {
      referrerId,
      referredId: uid,
      referredName: userData.displayName || '',
      referrerName: referrerData.displayName || '',
      referredCreatedAt: createdAt.toISOString(),
      referredPhone: userData.phone || null,
      referredTelegramId: userData.telegramId || null,
      status: 'pending',
      bonusPaid: false,
      bonusAmount: 0,
      discountPercent: REFERRAL_DISCOUNT,
      maxDiscountSum: MAX_REFERRAL_DISCOUNT_SUM,
      createdAt: nowIso,
      paidAt: null,
    }, { merge: true });

    return {
      ok: true,
      referrerName: referrerData.displayName || '',
      referrerFirstName,
      discount: REFERRAL_DISCOUNT,
      maxDiscountSum: MAX_REFERRAL_DISCOUNT_SUM,
    };
  });
}

// ── action: redeem-bonus (Yig'ilgan bonusni 1 bosishda Pro kuniga almashtirish) ──
async function handleRedeemBonus(db, uid, body) {
  const tierKey = String(body?.tier || '').trim();
  const tier = BONUS_TO_PRO_TIERS[tierKey];
  if (!tier) return { ok: false, error: 'invalid_tier' };

  const userRef = db.collection('users').doc(uid);
  const now = new Date();
  const nowIso = now.toISOString();

  const out = await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists) return { ok: false, error: 'user_not_found' };

    const u = snap.data() || {};
    const curBonus = Math.max(0, Number(u.referralBonus) || 0);
    if (curBonus < tier.cost) {
      return { ok: false, error: 'insufficient_bonus', currentBonus: curBonus, requiredBonus: tier.cost };
    }

    const remainingBonus = Math.max(0, Math.round(curBonus - tier.cost));
    const newExpire = computeStackedDaysExpire(u.premiumExpire, tier.days, now);

    // Amaldagi pullik ('paid') status bo'lsa saqlanadi, faqat muddat ustiga +15/+30 kun qo'shiladi
    const currExpDate = u.premiumExpire ? new Date(u.premiumExpire) : null;
    const hasActivePaid = u.isPremium === true && u.premiumPlan === 'paid' && (!currExpDate || currExpDate > now);

    tx.update(userRef, {
      isPremium: true,
      premiumSince: u.premiumSince || nowIso,
      premiumExpire: newExpire,
      premiumPlan: hasActivePaid ? 'paid' : 'referral_bonus',
      premiumMethod: hasActivePaid ? (u.premiumMethod || 'referral_bonus') : 'referral_bonus',
      referralBonus: remainingBonus,
      reminderSent: false,
    });

    return {
      ok: true,
      daysAdded: tier.days,
      usedBonus: tier.cost,
      remainingBonus,
      premiumExpire: newExpire,
    };
  });

  if (out.ok) {
    await db.collection('users').doc(uid).collection('notifications').add({
      type: 'referral_bonus_redeemed',
      title: `⚡ +${out.daysAdded} kun Pro faollashtirildi!`,
      message: `Yig'ilgan referral bonusingizdan ${out.usedBonus.toLocaleString('uz-UZ')} so'm evaziga Pro obunangiz +${out.daysAdded} kunga uzaytirildi. Qoldiq bonus: ${out.remainingBonus.toLocaleString('uz-UZ')} so'm.`,
      read: false,
      date: nowIso,
      createdAt: nowIso,
    }).catch(() => {});
  }

  return out;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }

  const action = (req.body?.action || '').toString();

  // `preview` ro'yxatdan o'tishdan OLDIN LoginPage'da ishlaydi (auth talab qilmaydi)
  if (action === 'preview') {
    try {
      const db = getDb();
      const preview = await handlePreview(db, req, req.body);
      return res.status(200).json(preview);
    } catch (err) {
      console.error('api/find-referral preview error:', err);
      return res.status(500).json({ ok: false, error: 'server_error' });
    }
  }

  // ── Qolgan barcha amallar uchun Auth MAJBURIY ──
  const idToken = extractBearer(req);
  if (!idToken) return res.status(401).json({ ok: false, error: 'unauthorized' });

  if (rateLimit(`ref:ip:${clientIp(req)}`, 30).limited) {
    return res.status(429).json({ ok: false, error: 'too_many_requests' });
  }

  try {
    const db = getDb();
    const decoded = await getAuth().verifyIdToken(idToken);
    const uid = decoded.uid;

    if (rateLimit(`ref:uid:${uid}`, 12).limited) {
      return res.status(429).json({ ok: false, error: 'too_many_requests' });
    }

    let result;
    if (action === 'my-code') result = await handleMyCode(db, uid);
    else if (action === 'link') result = await handleLink(db, uid, req.body);
    else if (action === 'redeem-bonus') result = await handleRedeemBonus(db, uid, req.body);
    else result = { ok: false, error: 'unknown_action' };

    return res.status(200).json(result);
  } catch (err) {
    console.error('api/find-referral error:', err);
    if (err?.code === 'auth/id-token-expired' || err?.code === 'auth/argument-error') {
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    return res.status(500).json({ ok: false, error: 'server_error' });
  }
}
