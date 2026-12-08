/**
 * ════════════════════════════════════════════════════════════
 *  api/_tgAuth.js — Telegram Bot orqali raqamni tasdiqlash,
 *  xavfsiz ro'yxatdan o'tish, parolni tiklash va 2-qurilma limiti
 * ════════════════════════════════════════════════════════════
 *
 *  DIQQAT: fayl nomi `_` bilan boshlanadi — Vercel Hobby rejasidagi
 *  12 serverless funksiya limitiga KIRMAYDI (`api/check-user.js` orqali
 *  chaqiriladi).
 * ════════════════════════════════════════════════════════════
 */

import crypto from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import {
  safeEqual,
  rateLimit,
  clientIp,
  extractBearer,
  clip,
  ensureShortIdAdmin,
  ensureReferralCodeAdmin,
  PLATFORM_ADMIN_EMAILS,
} from './_shared.js';
import {
  cleanUzPhone,
  isValidDisplayName,
  upsertActiveDevice,
  MAX_ACTIVE_DEVICES,
} from '../src/utils/phone.js';
import { validatePassword } from '../src/utils/passwordPolicy.js';
import { buildUserSearchTokens } from '../src/utils/userSearch.js';

const VERIF_TTL_MS = 10 * 60 * 1000;        // 10 daqiqa — botda tasdiqlash oynasi
const COMPLETE_GRACE_MS = 15 * 60 * 1000;   // Tasdiqlangach formani yakunlash uchun 15 daqiqa
const CHAT_BIND_TTL_MS = 15 * 60 * 1000;

let cachedBotInfo = { token: '', username: '', fetchedAt: 0 };
const BOT_CACHE_TTL_MS = 60 * 60 * 1000;

let cachedVaultToken = { loaded: false, token: '', fetchedAt: 0 };
const VAULT_CACHE_TTL_MS = 30 * 60 * 1000;

export function getAuthBotToken() {
  return (process.env.TELEGRAM_AUTH_BOT_TOKEN || '').trim();
}

/**
 * Env'da `TELEGRAM_AUTH_BOT_TOKEN` bo'lsa o'shani, aks holda `meta/telegramAuthSecret`
 * (faqat Admin SDK o'qiy oladigan yopiq hujjat) ichidagi tokenni xotira keshi bilan qaytaradi.
 * Eski `TELEGRAM_BOT_TOKEN` ga tayanmaydi (u buzilgan bo'lsa tasdiqlash oqimini to'sib qo'ymasligi uchun).
 */
export async function resolveAuthBotToken(db) {
  const envTok = getAuthBotToken();
  if (envTok) return envTok;
  if (cachedVaultToken.loaded && Date.now() - cachedVaultToken.fetchedAt < VAULT_CACHE_TTL_MS) {
    return cachedVaultToken.token;
  }
  if (!db) return '';
  try {
    const snap = await db.collection('meta').doc('telegramAuthSecret').get();
    const tok = snap.exists ? String(snap.data()?.botToken || '').trim() : '';
    cachedVaultToken = { loaded: true, token: tok, fetchedAt: Date.now() };
    return tok;
  } catch (e) {
    console.warn('telegramAuthSecret read error:', e?.message);
    return '';
  }
}

export async function isTelegramAuthEnabledAsync(db) {
  return Boolean(await resolveAuthBotToken(db));
}

export function isTelegramAuthEnabled() {
  return Boolean(getAuthBotToken());
}

export function deriveWebhookSecret(botToken) {
  const explicit = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (explicit.length >= 12 && /^[A-Za-z0-9_-]{12,256}$/.test(explicit)) {
    return explicit;
  }
  if (!botToken) return '';
  return crypto
    .createHmac('sha256', botToken)
    .update('zehin-tg-auth-webhook-v1')
    .digest('hex')
    .slice(0, 48);
}

export function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

export function formatPrettyPhone(cleanPhone) {
  const d = String(cleanPhone || '').replace(/\D/g, '');
  if (d.length !== 12) return `+${d}`;
  return `+${d.slice(0, 3)} ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8, 10)} ${d.slice(10, 12)}`;
}

const escapeHtml = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

async function tgApiCall(botToken, method, payload) {
  const r = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok && data?.ok === true, status: r.status, data };
}

export async function getBotUsername(botToken) {
  const fallback = (
    process.env.TELEGRAM_AUTH_BOT_USERNAME ||
    process.env.VITE_TELEGRAM_AUTH_BOT ||
    ''
  ).replace(/^@/, '').trim();

  if (!botToken) return fallback || null;

  if (
    cachedBotInfo.token === botToken &&
    cachedBotInfo.username &&
    Date.now() - cachedBotInfo.fetchedAt < BOT_CACHE_TTL_MS
  ) {
    return cachedBotInfo.username;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/getMe`);
    const json = await res.json().catch(() => ({}));
    const uname = json?.result?.username;
    if (json?.ok && typeof uname === 'string' && uname) {
      cachedBotInfo = { token: botToken, username: uname, fetchedAt: Date.now() };
      return uname;
    }
  } catch (e) {
    console.warn('Telegram getMe xatosi:', e?.message);
  }
  return fallback || null;
}

async function notifyAdminNewUser(db, { displayName, phone, shortId, uid }) {
  const vaultTok = await resolveAuthBotToken(db);
  const adminBotToken = (vaultTok || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!adminBotToken) return;
  try {
    const adminSnap = await db.collection('settings').doc('admin').get();
    const adminChatId = adminSnap.exists ? adminSnap.data()?.telegramChatId : null;
    if (!adminChatId) return;

    const text = '👤 <b>Yangi foydalanuvchi!</b> (✅ Telegram tasdiqlangan)\n\n'
      + `Ism: ${escapeHtml(displayName || '—')}\n`
      + `Telefon: ${escapeHtml(phone || '—')}\n`
      + `ID: ${escapeHtml(shortId || uid)}`;

    await tgApiCall(adminBotToken, 'sendMessage', {
      chat_id: adminChatId,
      text,
      parse_mode: 'HTML',
    });
  } catch (e) {
    console.warn('Admin Telegram xabari yuborilmadi:', e?.message);
  }
}

async function verifyAdminToken(req, db, authAdmin) {
  const idToken = extractBearer(req);
  if (!idToken) return null;
  const decoded = await authAdmin.verifyIdToken(idToken);
  if (PLATFORM_ADMIN_EMAILS.includes(decoded.email)) return decoded;
  const u = await db.collection('users').doc(decoded.uid).get();
  if (u.exists && u.data()?.role === 'admin') return decoded;
  return null;
}

// ── 1. Tasdiqlash jarayonini boshlash (`action=tg-start`) ────────────────
export async function handleTgStart(db, authAdmin, req, res) {
  const ip = clientIp(req);
  if (rateLimit(`tgstart:${ip}`, 12, 10 * 60_000).limited) {
    return res.status(429).json({ ok: false, error: 'too_many_requests' });
  }

  const botToken = await resolveAuthBotToken(db);
  if (!botToken) {
    return res.status(503).json({ ok: false, error: 'tg_not_configured' });
  }

  const cleanPhone = cleanUzPhone(req.body?.phone);
  if (!cleanPhone) {
    return res.status(400).json({ ok: false, error: 'invalid_phone' });
  }

  const rawPurpose = req.body?.purpose;
  const purpose = rawPurpose === 'reset' ? 'reset' : (rawPurpose === 'auth' ? 'auth' : 'register');
  if (rateLimit(`tgstart_ph:${cleanPhone}`, 10, 10 * 60_000).limited) {
    return res.status(429).json({ ok: false, error: 'too_many_requests' });
  }

  const email = `${cleanPhone}@iqro.uz`;
  let existingUser = null;
  try {
    existingUser = await authAdmin.getUserByEmail(email);
  } catch (err) {
    if (err?.code !== 'auth/user-not-found') {
      throw err;
    }
  }

  if (purpose === 'register' && existingUser) {
    return res.status(409).json({ ok: false, error: 'already_registered' });
  }

  if (purpose === 'reset') {
    if (!existingUser) {
      return res.status(404).json({ ok: false, error: 'user_not_found' });
    }
    if (PLATFORM_ADMIN_EMAILS.includes(email)) {
      return res.status(403).json({ ok: false, error: 'cannot_reset_admin' });
    }
    const uDoc = await db.collection('users').doc(existingUser.uid).get();
    if (uDoc.exists && uDoc.data()?.role === 'admin') {
      return res.status(403).json({ ok: false, error: 'cannot_reset_admin' });
    }
  }

  const botUsername = await getBotUsername(botToken);
  if (!botUsername) {
    return res.status(502).json({ ok: false, error: 'bot_unreachable' });
  }

  const token = crypto.randomBytes(16).toString('hex');
  const nowMs = Date.now();
  const hintName = clip(req.body?.name, 60)?.trim() || '';

  await db.collection('phoneVerifications').doc(token).set({
    phone: cleanPhone,
    purpose,
    ...(hintName ? { name: hintName } : {}),
    status: 'pending',
    consumed: false,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + VERIF_TTL_MS,
  });

  return res.status(200).json({
    ok: true,
    token,
    isNewUser: !existingUser,
    botUsername,
    botUrl: `https://t.me/${botUsername}?start=v_${token}`,
    expiresInSec: Math.floor(VERIF_TTL_MS / 1000),
  });
}

// ── 2. Telegram Webhook xabarlarini qayta ishlash (`action=tg-webhook`) ──
/**
 * Sof ishlovchi — unit testlarda mock `db` va `sendMsg` bilan bevosita
 * tekshirish uchun ajratilgan.
 */
export async function processTelegramUpdate(db, update, sendMsg, nowMs = Date.now()) {
  const msg = update?.message;
  if (!msg || !msg.chat?.id) return { handled: false, reason: 'no_message' };

  const chatId = String(msg.chat.id);
  const fromId = msg.from?.id;

  // ── A) `/start v_<token>` ──
  if (typeof msg.text === 'string' && msg.text.trim().startsWith('/start')) {
    const parts = msg.text.trim().split(/\s+/);
    const payload = parts[1] || '';

    if (!/^v_[a-f0-9]{24,40}$/.test(payload)) {
      await sendMsg({
        chat_id: chatId,
        text: 'Assalomu alaykum! 👋\n\nBu <b>Zehin</b> platformasining rasmiy tasdiqlash boti.\n\nIlovada telefon raqamingizni kiritib, <b>«Telegram orqali tasdiqlash»</b> tugmasini bosing.',
        parse_mode: 'HTML',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'welcome' };
    }

    const token = payload.slice(2);
    const vRef = db.collection('phoneVerifications').doc(token);
    const vSnap = await vRef.get();

    if (!vSnap.exists) {
      await sendMsg({
        chat_id: chatId,
        text: '⏱ Tasdiqlash havolasi topilmadi yoki eskirgan. Ilovaga qaytib, qaytadan urinib ko\'ring.',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'token_not_found' };
    }

    const vData = vSnap.data();
    if (vData.consumed || vData.status === 'verified' || nowMs > Number(vData.expiresAtMs || 0)) {
      await sendMsg({
        chat_id: chatId,
        text: '⏱ Tasdiqlash havolasining muddati tugagan yoki u allaqachon ishlatilgan. Ilovaga qaytib, qaytadan bosing.',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'token_expired' };
    }

    await db.collection('phoneVerificationChats').doc(chatId).set({
      token,
      phone: vData.phone,
      purpose: vData.purpose,
      updatedAtMs: nowMs,
    });

    const purposeLabel = vData.purpose === 'reset'
      ? 'Parolni tiklash uchun raqamingizni tasdiqlang'
      : vData.purpose === 'auth'
        ? 'Tizimga kirish uchun raqamingizni tasdiqlang'
        : "Ro'yxatdan o'tish uchun raqamingizni tasdiqlang";

    await sendMsg({
      chat_id: chatId,
      text: `🔐 <b>Zehin — ${purposeLabel}</b>\n\nIlovada kiritilgan raqam: <b>${escapeHtml(formatPrettyPhone(vData.phone))}</b>\n\nTasdiqlash uchun pastdagi <b>«📱 Telefon raqamni tasdiqlash»</b> tugmasini bosing.`,
      parse_mode: 'HTML',
      reply_markup: {
        keyboard: [[{ text: '📱 Telefon raqamni tasdiqlash', request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
    return { handled: true, action: 'requested_contact', token };
  }

  // ── B) Kontakt yuborilganda (`msg.contact`) ──
  if (msg.contact) {
    // KRITIK XAVFSIZLIK: begona kontakt kartochkasini forward qilishni bloklash!
    if (!fromId || !msg.contact.user_id || Number(msg.contact.user_id) !== Number(fromId)) {
      await sendMsg({
        chat_id: chatId,
        text: '⚠️ Faqat o\'zingizning Telegram hisobingizga biriktirilgan raqamni pastdagi tugma orqali ulashishingiz mumkin (boshqa kontaktni yuborish qabul qilinmaydi).',
      });
      return { handled: true, action: 'spoofed_contact_rejected' };
    }

    const chatRef = db.collection('phoneVerificationChats').doc(chatId);
    const chatSnap = await chatRef.get();
    if (!chatSnap.exists) {
      await sendMsg({
        chat_id: chatId,
        text: '⏱ Faol tasdiqlash so\'rovi topilmadi. Ilovaga qaytib, «Telegram orqali tasdiqlash» tugmasini qaytadan bosing.',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'no_active_chat_session' };
    }

    const chatData = chatSnap.data();
    if (nowMs - Number(chatData.updatedAtMs || 0) > CHAT_BIND_TTL_MS) {
      await chatRef.delete().catch(() => {});
      await sendMsg({
        chat_id: chatId,
        text: '⏱ Tasdiqlash vaqti tugadi. Ilovaga qaytib, qaytadan urinib ko\'ring.',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'chat_session_expired' };
    }

    const vRef = db.collection('phoneVerifications').doc(chatData.token);
    const vSnap = await vRef.get();
    if (!vSnap.exists) {
      await chatRef.delete().catch(() => {});
      await sendMsg({
        chat_id: chatId,
        text: '⏱ Tasdiqlash so\'rovi topilmadi. Ilovadan qaytadan urinib ko\'ring.',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'token_missing' };
    }

    const vData = vSnap.data();
    if (vData.consumed || nowMs > Number(vData.expiresAtMs || 0)) {
      await chatRef.delete().catch(() => {});
      await sendMsg({
        chat_id: chatId,
        text: '⏱ Tasdiqlash vaqti tugadi. Ilovadan qaytadan urinib ko\'ring.',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'token_expired_on_contact' };
    }

    const sharedPhone = cleanUzPhone(msg.contact.phone_number);
    if (!sharedPhone || sharedPhone !== vData.phone) {
      const rawDigits = String(msg.contact.phone_number || '').replace(/\D/g, '');
      await chatRef.delete().catch(() => {});
      await sendMsg({
        chat_id: chatId,
        text: `❌ <b>Raqamlar mos kelmadi!</b>\n\nIlovada kiritilgan: <b>${escapeHtml(formatPrettyPhone(vData.phone))}</b>\nTelegram raqamingiz: <b>+${escapeHtml(rawDigits || '—')}</b>\n\nIltimos, ilovaga qaytib aynan Telegram ochilgan telefon raqamingizni kiriting.`,
        parse_mode: 'HTML',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'phone_mismatch' };
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    await vRef.set({
      status: 'verified',
      verifiedAtMs: nowMs,
      telegramId: Number(fromId),
      telegramUsername: msg.from?.username ? String(msg.from.username).slice(0, 64) : null,
      otpHash: sha256Hex(otpCode),
    }, { merge: true });

    await chatRef.delete().catch(() => {});

    const confirmText = vData.purpose === 'auth'
      ? '✅ <b>Raqamingiz tasdiqlandi!</b>\n\nEndi <b>Zehin</b> ilovasiga (yoki brauzerga) qayting — hisobingiz avtomatik ochiladi.'
      : `✅ <b>Raqamingiz muvaffaqiyatli tasdiqlandi!</b>\n\nEndi <b>Zehin</b> ilovasiga (yoki brauzerga) qayting — keyingi bosqich avtomatik ochiladi.\n\n🔑 Zaxira kod: <code>${otpCode}</code>`;

    await sendMsg({
      chat_id: chatId,
      text: confirmText,
      parse_mode: 'HTML',
      reply_markup: { remove_keyboard: true },
    });

    return { handled: true, action: 'verified', token: chatData.token, otpCode };
  }

  return { handled: false, reason: 'ignored_message_type' };
}

export async function handleTgWebhook(db, req, res) {
  const botToken = await resolveAuthBotToken(db);
  if (!botToken) return res.status(503).json({ ok: false });

  const expectedSecret = deriveWebhookSecret(botToken);
  const providedSecret = String(req.headers?.['x-telegram-bot-api-secret-token'] || '');
  if (!expectedSecret || !providedSecret || !safeEqual(providedSecret, expectedSecret)) {
    return res.status(401).json({ ok: false, error: 'invalid_webhook_secret' });
  }

  try {
    await processTelegramUpdate(
      db,
      req.body || {},
      (payload) => tgApiCall(botToken, 'sendMessage', payload),
      Date.now()
    );
  } catch (e) {
    console.error('Telegram webhook xatosi:', e);
  }

  // Telegram qayta-qayta urinmasligi uchun har doim 200 qaytariladi
  return res.status(200).json({ ok: true });
}

// ── 3. Tasdiqlash holatini tekshirish (`action=tg-status`) ───────────────
export async function handleTgStatus(db, req, res) {
  if (rateLimit(`tgstat:${clientIp(req)}`, 45, 60_000).limited) {
    return res.status(429).json({ ok: false, error: 'too_many_requests' });
  }

  const token = String(req.body?.token || '').trim();
  if (!/^[a-f0-9]{24,40}$/.test(token)) {
    return res.status(400).json({ ok: false, error: 'invalid_token' });
  }

  const snap = await db.collection('phoneVerifications').doc(token).get();
  if (!snap.exists) {
    return res.status(200).json({ ok: true, status: 'expired' });
  }

  const data = snap.data();
  const nowMs = Date.now();
  if (data.consumed) {
    return res.status(200).json({ ok: true, status: 'consumed' });
  }
  if (data.status === 'verified') {
    const expiredAfterVerify = nowMs > Number(data.verifiedAtMs || data.expiresAtMs || 0) + COMPLETE_GRACE_MS;
    return res.status(200).json({ ok: true, status: expiredAfterVerify ? 'expired' : 'verified' });
  }
  if (nowMs > Number(data.expiresAtMs || 0)) {
    return res.status(200).json({ ok: true, status: 'expired' });
  }
  return res.status(200).json({ ok: true, status: 'pending' });
}

// ── 4. Tasdiqlangan raqam bilan ro'yxatdan o'tish (`action=complete-register`)
export async function handleCompleteRegister(db, authAdmin, req, res) {
  if (rateLimit(`tgreg:${clientIp(req)}`, 8, 10 * 60_000).limited) {
    return res.status(429).json({ ok: false, error: 'too_many_requests' });
  }

  const token = String(req.body?.token || '').trim();
  const rawName = String(req.body?.name || '').trim();
  const password = String(req.body?.password || '');
  const deviceId = clip(req.body?.deviceId, 64)?.trim() || '';
  const deviceLabel = clip(req.body?.deviceLabel, 64)?.trim() || 'Qurilma';

  if (!/^[a-f0-9]{24,40}$/.test(token)) {
    return res.status(400).json({ ok: false, error: 'invalid_token' });
  }
  if (!isValidDisplayName(rawName)) {
    return res.status(400).json({ ok: false, error: 'invalid_name' });
  }
  const pwError = validatePassword(password);
  if (pwError) {
    return res.status(400).json({ ok: false, error: 'weak_password', message: pwError });
  }

  const vRef = db.collection('phoneVerifications').doc(token);
  const nowMs = Date.now();

  let verifInfo;
  try {
    verifInfo = await db.runTransaction(async (tx) => {
      const snap = await tx.get(vRef);
      if (!snap.exists) {
        const err = new Error('verif_not_found');
        err.code = 'VERIF_INVALID';
        throw err;
      }
      const d = snap.data();
      if (d.purpose !== 'register' || d.status !== 'verified' || d.consumed) {
        const err = new Error('verif_not_verified');
        err.code = 'VERIF_INVALID';
        throw err;
      }
      if (nowMs > Number(d.verifiedAtMs || d.expiresAtMs || 0) + COMPLETE_GRACE_MS) {
        const err = new Error('verif_expired');
        err.code = 'VERIF_EXPIRED';
        throw err;
      }
      tx.update(vRef, { consumed: true, consumedAtMs: nowMs });
      return {
        phone: d.phone,
        telegramId: d.telegramId || null,
        telegramUsername: d.telegramUsername || null,
      };
    });
  } catch (err) {
    if (err?.code === 'VERIF_EXPIRED') {
      return res.status(410).json({ ok: false, error: 'verification_expired' });
    }
    if (err?.code === 'VERIF_INVALID') {
      return res.status(400).json({ ok: false, error: 'verification_invalid' });
    }
    throw err;
  }

  const internalEmail = `${verifInfo.phone}@iqro.uz`;
  const nowIso = new Date().toISOString();

  let userRecord;
  try {
    userRecord = await authAdmin.createUser({
      email: internalEmail,
      password,
      displayName: rawName,
      emailVerified: true,
    });
  } catch (err) {
    if (err?.code === 'auth/email-already-in-use') {
      return res.status(409).json({ ok: false, error: 'already_registered' });
    }
    throw err;
  }

  const activeDevices = deviceId
    ? upsertActiveDevice([], { id: deviceId, label: deviceLabel, lastSeenAt: nowIso }, MAX_ACTIVE_DEVICES)
    : [];

  try {
    await db.collection('users').doc(userRecord.uid).set({
      uid: userRecord.uid,
      email: internalEmail,
      phone: verifInfo.phone,
      phoneVerified: true,
      ...(verifInfo.telegramId ? { telegramId: verifInfo.telegramId } : {}),
      ...(verifInfo.telegramUsername ? { telegramUsername: verifInfo.telegramUsername } : {}),
      displayName: rawName,
      role: 'user',
      isPremium: false,
      activeDevices,
      registerNotified: true,
      createdAt: FieldValue.serverTimestamp(),
      searchTokens: buildUserSearchTokens({ displayName: rawName, email: internalEmail }),
    }, { merge: true });
  } catch (writeErr) {
    // Atomik rollback: Firestore yozuvi yiqilsa, Auth hisobi darhol o'chiriladi (yetim profil qolmaydi)
    await authAdmin.deleteUser(userRecord.uid).catch(() => {});
    throw writeErr;
  }

  const [shortId] = await Promise.all([
    ensureShortIdAdmin(db, userRecord.uid).catch(() => null),
    ensureReferralCodeAdmin(db, userRecord.uid, rawName).catch(() => null),
  ]);
  await notifyAdminNewUser(db, {
    displayName: rawName,
    phone: verifInfo.phone,
    shortId,
    uid: userRecord.uid,
  });

  return res.status(200).json({
    ok: true,
    uid: userRecord.uid,
    shortId,
    phone: verifInfo.phone,
  });
}

// ── 4b. Parolsiz yagona kirish va ro'yxatdan o'tish (`action=complete-auth`) ──
// Mavjud foydalanuvchi bo'lsa — Custom Token orqali to'g'ridan-to'g'ri kiritadi;
// Yangi foydalanuvchi bo'lsa — Ism bilan hisob yaratib, Custom Token qaytaradi.
export async function handleCompleteAuth(db, authAdmin, req, res) {
  if (rateLimit(`tgauth:${clientIp(req)}`, 12, 10 * 60_000).limited) {
    return res.status(429).json({ ok: false, error: 'too_many_requests' });
  }

  const token = String(req.body?.token || '').trim();
  const bodyName = String(req.body?.name || '').trim();
  const deviceId = clip(req.body?.deviceId, 64)?.trim() || '';
  const deviceLabel = clip(req.body?.deviceLabel, 64)?.trim() || 'Qurilma';

  if (!/^[a-f0-9]{24,40}$/.test(token)) {
    return res.status(400).json({ ok: false, error: 'invalid_token' });
  }

  const vRef = db.collection('phoneVerifications').doc(token);
  const preSnap = await vRef.get();
  if (!preSnap.exists) {
    return res.status(400).json({ ok: false, error: 'verification_invalid' });
  }
  const preData = preSnap.data() || {};
  const nowMs = Date.now();
  if (preData.consumed || preData.status !== 'verified' || (preData.purpose !== 'auth' && preData.purpose !== 'register')) {
    return res.status(400).json({ ok: false, error: 'verification_invalid' });
  }
  if (nowMs > Number(preData.verifiedAtMs || preData.expiresAtMs || 0) + COMPLETE_GRACE_MS) {
    return res.status(410).json({ ok: false, error: 'verification_expired' });
  }

  const internalEmail = `${preData.phone}@iqro.uz`;
  let existingUser = null;
  try {
    existingUser = await authAdmin.getUserByEmail(internalEmail);
  } catch (err) {
    if (err?.code !== 'auth/user-not-found') throw err;
  }

  const rawName = bodyName || String(preData.name || '').trim();
  // MUHIM: Yangi foydalanuvchi ismini hali yozmagan bo'lsa, tokenni KUydirmaymiz (`consumed` qilinmaydi),
  // shunda u ismini yozib "Davom etish"ni bosganda qayta Telegramga o'tmasdan 0.2s da kiradi!
  if (!existingUser && !isValidDisplayName(rawName)) {
    return res.status(400).json({ ok: false, error: 'name_required' });
  }

  let verifInfo;
  try {
    verifInfo = await db.runTransaction(async (tx) => {
      const snap = await tx.get(vRef);
      if (!snap.exists) {
        const err = new Error('verif_not_found');
        err.code = 'VERIF_INVALID';
        throw err;
      }
      const d = snap.data();
      if ((d.purpose !== 'auth' && d.purpose !== 'register') || d.status !== 'verified' || d.consumed) {
        const err = new Error('verif_not_verified');
        err.code = 'VERIF_INVALID';
        throw err;
      }
      if (nowMs > Number(d.verifiedAtMs || d.expiresAtMs || 0) + COMPLETE_GRACE_MS) {
        const err = new Error('verif_expired');
        err.code = 'VERIF_EXPIRED';
        throw err;
      }
      tx.update(vRef, { consumed: true, consumedAtMs: nowMs });
      return {
        phone: d.phone,
        telegramId: d.telegramId || null,
        telegramUsername: d.telegramUsername || null,
      };
    });
  } catch (err) {
    if (err?.code === 'VERIF_EXPIRED') {
      return res.status(410).json({ ok: false, error: 'verification_expired' });
    }
    if (err?.code === 'VERIF_INVALID') {
      return res.status(400).json({ ok: false, error: 'verification_invalid' });
    }
    throw err;
  }

  const nowIso = new Date().toISOString();

  // ── A) MAVJUD FOYDALANUVCHI: Parolsiz Custom Token bilan kirish ──
  if (existingUser) {
    const userRef = db.collection('users').doc(existingUser.uid);
    const uSnap = await userRef.get();
    const uData = uSnap.exists ? uSnap.data() : null;

    if (uData?.isBanned === true) {
      return res.status(403).json({ ok: false, error: 'account_banned' });
    }

    const isExemptAdmin = PLATFORM_ADMIN_EMAILS.includes(internalEmail) || uData?.role === 'admin';
    const prevDevices = Array.isArray(uData?.activeDevices) ? uData.activeDevices : [];
    const nextDevices = (!isExemptAdmin && deviceId)
      ? upsertActiveDevice(prevDevices, { id: deviceId, label: deviceLabel, lastSeenAt: nowIso }, MAX_ACTIVE_DEVICES)
      : prevDevices;

    if (uSnap.exists) {
      await userRef.set({
        phoneVerified: true,
        ...(verifInfo.telegramId ? { telegramId: verifInfo.telegramId } : {}),
        ...(verifInfo.telegramUsername ? { telegramUsername: verifInfo.telegramUsername } : {}),
        ...(!isExemptAdmin && deviceId ? { activeDevices: nextDevices } : {}),
      }, { merge: true });
    } else {
      const healedName = existingUser.displayName || rawName || verifInfo.phone;
      await userRef.set({
        uid: existingUser.uid,
        email: internalEmail,
        phone: verifInfo.phone,
        phoneVerified: true,
        ...(verifInfo.telegramId ? { telegramId: verifInfo.telegramId } : {}),
        ...(verifInfo.telegramUsername ? { telegramUsername: verifInfo.telegramUsername } : {}),
        displayName: healedName,
        role: 'user',
        isPremium: false,
        activeDevices: nextDevices,
        createdAt: FieldValue.serverTimestamp(),
        searchTokens: buildUserSearchTokens({ displayName: healedName, email: internalEmail }),
      }, { merge: true });
    }

    await Promise.all([
      ensureShortIdAdmin(db, existingUser.uid).catch(() => null),
      ensureReferralCodeAdmin(db, existingUser.uid, uData?.displayName || existingUser.displayName || '').catch(() => null),
    ]);

    const customToken = await authAdmin.createCustomToken(existingUser.uid);
    return res.status(200).json({
      ok: true,
      isNewUser: false,
      uid: existingUser.uid,
      phone: verifInfo.phone,
      customToken,
    });
  }

  // ── B) YANGI FOYDALANUVCHI: Parolsiz hisob yaratish + Custom Token ──
  const randomInternalPassword = `${crypto.randomBytes(18).toString('base64url')}Az9!`;
  let userRecord;
  try {
    userRecord = await authAdmin.createUser({
      email: internalEmail,
      password: randomInternalPassword,
      displayName: rawName,
      emailVerified: true,
    });
  } catch (err) {
    if (err?.code === 'auth/email-already-in-use') {
      const racedUser = await authAdmin.getUserByEmail(internalEmail);
      const customToken = await authAdmin.createCustomToken(racedUser.uid);
      return res.status(200).json({
        ok: true,
        isNewUser: false,
        uid: racedUser.uid,
        phone: verifInfo.phone,
        customToken,
      });
    }
    throw err;
  }

  const activeDevices = deviceId
    ? upsertActiveDevice([], { id: deviceId, label: deviceLabel, lastSeenAt: nowIso }, MAX_ACTIVE_DEVICES)
    : [];

  try {
    await db.collection('users').doc(userRecord.uid).set({
      uid: userRecord.uid,
      email: internalEmail,
      phone: verifInfo.phone,
      phoneVerified: true,
      authMethod: 'telegram',
      ...(verifInfo.telegramId ? { telegramId: verifInfo.telegramId } : {}),
      ...(verifInfo.telegramUsername ? { telegramUsername: verifInfo.telegramUsername } : {}),
      displayName: rawName,
      role: 'user',
      isPremium: false,
      activeDevices,
      registerNotified: true,
      createdAt: FieldValue.serverTimestamp(),
      searchTokens: buildUserSearchTokens({ displayName: rawName, email: internalEmail }),
    }, { merge: true });
  } catch (writeErr) {
    await authAdmin.deleteUser(userRecord.uid).catch(() => {});
    throw writeErr;
  }

  const [shortId] = await Promise.all([
    ensureShortIdAdmin(db, userRecord.uid).catch(() => null),
    ensureReferralCodeAdmin(db, userRecord.uid, rawName).catch(() => null),
  ]);
  await notifyAdminNewUser(db, {
    displayName: rawName,
    phone: verifInfo.phone,
    shortId,
    uid: userRecord.uid,
  });

  const customToken = await authAdmin.createCustomToken(userRecord.uid);
  return res.status(200).json({
    ok: true,
    isNewUser: true,
    uid: userRecord.uid,
    shortId,
    phone: verifInfo.phone,
    customToken,
  });
}

// ── 5. Parolni o'zi tiklash (`action=complete-reset`) ────────────────────
export async function handleCompleteReset(db, authAdmin, req, res) {
  if (rateLimit(`tgrst:${clientIp(req)}`, 8, 10 * 60_000).limited) {
    return res.status(429).json({ ok: false, error: 'too_many_requests' });
  }

  const token = String(req.body?.token || '').trim();
  const newPassword = String(req.body?.newPassword || '');
  const deviceId = clip(req.body?.deviceId, 64)?.trim() || '';
  const deviceLabel = clip(req.body?.deviceLabel, 64)?.trim() || 'Qurilma';

  if (!/^[a-f0-9]{24,40}$/.test(token)) {
    return res.status(400).json({ ok: false, error: 'invalid_token' });
  }
  const pwError = validatePassword(newPassword);
  if (pwError) {
    return res.status(400).json({ ok: false, error: 'weak_password', message: pwError });
  }

  const vRef = db.collection('phoneVerifications').doc(token);
  const nowMs = Date.now();

  let verifInfo;
  try {
    verifInfo = await db.runTransaction(async (tx) => {
      const snap = await tx.get(vRef);
      if (!snap.exists) {
        const err = new Error('verif_not_found');
        err.code = 'VERIF_INVALID';
        throw err;
      }
      const d = snap.data();
      if (d.purpose !== 'reset' || d.status !== 'verified' || d.consumed) {
        const err = new Error('verif_not_verified');
        err.code = 'VERIF_INVALID';
        throw err;
      }
      if (nowMs > Number(d.verifiedAtMs || d.expiresAtMs || 0) + COMPLETE_GRACE_MS) {
        const err = new Error('verif_expired');
        err.code = 'VERIF_EXPIRED';
        throw err;
      }
      tx.update(vRef, { consumed: true, consumedAtMs: nowMs });
      return {
        phone: d.phone,
        telegramId: d.telegramId || null,
        telegramUsername: d.telegramUsername || null,
      };
    });
  } catch (err) {
    if (err?.code === 'VERIF_EXPIRED') {
      return res.status(410).json({ ok: false, error: 'verification_expired' });
    }
    if (err?.code === 'VERIF_INVALID') {
      return res.status(400).json({ ok: false, error: 'verification_invalid' });
    }
    throw err;
  }

  const email = `${verifInfo.phone}@iqro.uz`;
  if (PLATFORM_ADMIN_EMAILS.includes(email)) {
    return res.status(403).json({ ok: false, error: 'cannot_reset_admin' });
  }

  let targetUser;
  try {
    targetUser = await authAdmin.getUserByEmail(email);
  } catch (err) {
    if (err?.code === 'auth/user-not-found') {
      return res.status(404).json({ ok: false, error: 'user_not_found' });
    }
    throw err;
  }

  const userRef = db.collection('users').doc(targetUser.uid);
  const userSnap = await userRef.get();
  if (userSnap.exists && userSnap.data()?.role === 'admin') {
    return res.status(403).json({ ok: false, error: 'cannot_reset_admin' });
  }

  await authAdmin.updateUser(targetUser.uid, { password: newPassword });
  await authAdmin.revokeRefreshTokens(targetUser.uid).catch(() => {});

  const nowIso = new Date().toISOString();
  const activeDevices = deviceId
    ? upsertActiveDevice([], { id: deviceId, label: deviceLabel, lastSeenAt: nowIso }, MAX_ACTIVE_DEVICES)
    : [];

  if (userSnap.exists) {
    await userRef.set({
      phoneVerified: true,
      ...(verifInfo.telegramId ? { telegramId: verifInfo.telegramId } : {}),
      ...(verifInfo.telegramUsername ? { telegramUsername: verifInfo.telegramUsername } : {}),
      activeDevices,
    }, { merge: true });
  }

  return res.status(200).json({ ok: true, phone: verifInfo.phone });
}

// ── 6. Qurilmani ro'yxatga olish — maks 2 ta qurilma (`action=register-device`)
export async function handleRegisterDevice(db, authAdmin, req, res) {
  const idToken = extractBearer(req);
  if (!idToken) return res.status(401).json({ ok: false, error: 'unauthorized' });

  let decoded;
  try {
    decoded = await authAdmin.verifyIdToken(idToken);
  } catch {
    return res.status(401).json({ ok: false, error: 'invalid_token' });
  }

  if (rateLimit(`devreg:${decoded.uid}`, 15, 60_000).limited) {
    return res.status(429).json({ ok: false, error: 'too_many_requests' });
  }

  const deviceId = clip(req.body?.deviceId, 64)?.trim() || '';
  const deviceLabel = clip(req.body?.deviceLabel, 64)?.trim() || 'Qurilma';
  if (!deviceId || !/^dev_[a-zA-Z0-9_-]{6,60}$/.test(deviceId)) {
    return res.status(400).json({ ok: false, error: 'invalid_device_id' });
  }

  const userRef = db.collection('users').doc(decoded.uid);
  const nowIso = new Date().toISOString();

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists) {
      return { skipped: 'no_profile', activeDevices: [] };
    }
    const u = snap.data();
    if (PLATFORM_ADMIN_EMAILS.includes(decoded.email) || u.role === 'admin') {
      return { exempt: true, activeDevices: u.activeDevices || [] };
    }

    const prev = Array.isArray(u.activeDevices) ? u.activeDevices : [];
    const existingEntry = prev.find((d) => d && d.id === deviceId);
    // Agar shu qurilma oxirgi o'rinda bo'lsa va 10 daqiqa ichida yozilgan bo'lsa — ortiqcha yozuv qilmaymiz
    if (
      existingEntry &&
      prev[prev.length - 1]?.id === deviceId &&
      prev.length <= MAX_ACTIVE_DEVICES &&
      existingEntry.lastSeenAt &&
      Date.now() - new Date(existingEntry.lastSeenAt).getTime() < 10 * 60_000
    ) {
      return { unchanged: true, activeDevices: prev };
    }

    const nextDevices = upsertActiveDevice(
      prev,
      { id: deviceId, label: deviceLabel, lastSeenAt: nowIso },
      MAX_ACTIVE_DEVICES
    );
    tx.set(userRef, { activeDevices: nextDevices }, { merge: true });
    return { activeDevices: nextDevices };
  });

  return res.status(200).json({ ok: true, ...result });
}

// ── 7. Chiqishda qurilma joyini bo'shatish (`action=remove-device`) ──────
export async function handleRemoveDevice(db, authAdmin, req, res) {
  const idToken = extractBearer(req);
  if (!idToken) return res.status(401).json({ ok: false, error: 'unauthorized' });

  let decoded;
  try {
    decoded = await authAdmin.verifyIdToken(idToken);
  } catch {
    return res.status(401).json({ ok: false, error: 'invalid_token' });
  }

  const deviceId = clip(req.body?.deviceId, 64)?.trim() || '';
  if (!deviceId) return res.status(400).json({ ok: false, error: 'invalid_device_id' });

  const userRef = db.collection('users').doc(decoded.uid);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists) return;
    const prev = Array.isArray(snap.data()?.activeDevices) ? snap.data().activeDevices : [];
    const next = prev.filter((d) => d && d.id !== deviceId);
    if (next.length !== prev.length) {
      tx.set(userRef, { activeDevices: next }, { merge: true });
    }
  });

  return res.status(200).json({ ok: true });
}

// ── 8. Admin: Telegram Webhookni 1-bosishda ulash (`action=tg-setup-webhook`)
export async function handleSetupWebhook(db, authAdmin, req, res) {
  let admin = null;
  try {
    admin = await verifyAdminToken(req, db, authAdmin);
  } catch {
    return res.status(401).json({ ok: false, error: 'invalid_token' });
  }
  if (!admin) return res.status(403).json({ ok: false, error: 'forbidden' });

  const botToken = await resolveAuthBotToken(db);
  if (!botToken) {
    return res.status(200).json({
      ok: false,
      configured: false,
      error: 'missing_bot_token',
      message: "Telegram tasdiqlash boti tokeni hali kiritilmagan.",
    });
  }

  const botUsername = await getBotUsername(botToken);
  if (!botUsername) {
    return res.status(502).json({
      ok: false,
      configured: false,
      error: 'invalid_bot_token',
      message: "Bot tokeni yaroqsiz yoki Telegram API javob bermadi.",
    });
  }

  if (req.body?.checkOnly === true) {
    const info = await tgApiCall(botToken, 'getWebhookInfo', {});
    return res.status(200).json({
      ok: true,
      configured: true,
      botUsername,
      webhookUrl: info.data?.result?.url || null,
      pendingUpdateCount: info.data?.result?.pending_update_count || 0,
      lastErrorMessage: info.data?.result?.last_error_message || null,
    });
  }

  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();
  const proto = String(req.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const baseOrigin = (process.env.PUBLIC_APP_URL || (host ? `${proto}://${host}` : '')).replace(/\/+$/, '');
  if (!baseOrigin.startsWith('https://')) {
    return res.status(400).json({
      ok: false,
      error: 'https_required',
      message: 'Telegram webhook faqat HTTPS domenida ulanadi (production saytda bosing).',
    });
  }

  const webhookUrl = `${baseOrigin}/api/check-user?action=tg-webhook`;
  const secretToken = deriveWebhookSecret(botToken);

  const setRes = await tgApiCall(botToken, 'setWebhook', {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ['message'],
    drop_pending_updates: false,
  });

  if (!setRes.ok) {
    return res.status(502).json({
      ok: false,
      error: 'telegram_set_webhook_failed',
      message: setRes.data?.description || 'Webhook ulashda xatolik',
    });
  }

  const nowIso = new Date().toISOString();
  await db.collection('meta').doc('telegramAuth').set({
    botUsername,
    webhookUrl,
    updatedAt: nowIso,
    updatedBy: admin.email || admin.uid,
  }, { merge: true }).catch(() => {});

  return res.status(200).json({
    ok: true,
    configured: true,
    botUsername,
    webhookUrl,
  });
}

// ── 9. Admin: Bot tokenini yopiq server omboriga saqlash va webhookni ulash (`action=tg-save-token`)
export async function handleSaveBotToken(db, authAdmin, req, res) {
  let admin = null;
  try {
    admin = await verifyAdminToken(req, db, authAdmin);
  } catch {
    return res.status(401).json({ ok: false, error: 'invalid_token' });
  }
  if (!admin) return res.status(403).json({ ok: false, error: 'forbidden' });

  const newToken = String(req.body?.botToken || '').trim();
  if (!/^\d{6,15}:[A-Za-z0-9_-]{25,64}$/.test(newToken)) {
    return res.status(400).json({ ok: false, error: 'invalid_token_format' });
  }

  const botUsername = await getBotUsername(newToken);
  if (!botUsername) {
    return res.status(400).json({ ok: false, error: 'bot_token_rejected_by_telegram' });
  }

  const nowIso = new Date().toISOString();
  await db.collection('meta').doc('telegramAuthSecret').set({
    botToken: newToken,
    botUsername,
    updatedAt: nowIso,
    updatedBy: admin.email || admin.uid,
  });
  cachedVaultToken = { loaded: true, token: newToken, fetchedAt: Date.now() };

  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();
  const proto = String(req.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const baseOrigin = (process.env.PUBLIC_APP_URL || (host ? `${proto}://${host}` : 'https://zehin.uz')).replace(/\/+$/, '');
  const webhookUrl = `${baseOrigin}/api/check-user?action=tg-webhook`;
  const secretToken = deriveWebhookSecret(newToken);

  const setRes = await tgApiCall(newToken, 'setWebhook', {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ['message'],
    drop_pending_updates: false,
  });

  await db.collection('meta').doc('telegramAuth').set({
    botUsername,
    webhookUrl,
    updatedAt: nowIso,
    updatedBy: admin.email || admin.uid,
  }, { merge: true }).catch(() => {});

  return res.status(200).json({
    ok: setRes.ok,
    botUsername,
    webhookUrl,
    telegramDescription: setRes.data?.description || null,
  });
}
