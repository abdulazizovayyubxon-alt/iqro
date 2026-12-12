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

export function resolvePublicAppUrl() {
  const raw = (process.env.PUBLIC_APP_URL || 'https://zehin.uz').trim().replace(/\/+$/, '');
  return raw.startsWith('http://') || raw.startsWith('https://') ? raw : 'https://zehin.uz';
}

/**
 * Telegram profilidan xavfsiz ism-familiyani ajratib oladi.
 * Reklama/URL/@handle bo'lsa yoki isValidDisplayName dan o'tmasa '' qaytaradi.
 */
export function extractSafeTelegramName(from, contact = null) {
  const rawParts = [
    from?.first_name || contact?.first_name || '',
    from?.last_name || contact?.last_name || '',
  ]
    .map((p) => String(p || '').trim())
    .filter(Boolean);

  if (rawParts.length === 0) return '';

  const cleaned = rawParts
    .join(' ')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/t\.me\/\S+/gi, '')
    .replace(/@\S+/g, '')
    .replace(/[^\p{L}\p{M}\s'`‘’ʻʼ.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

  return isValidDisplayName(cleaned) ? cleaned : '';
}

export const BOT_MENU_BTN = {
  LOGIN: '🚀 Platformaga kirish',
  ACCOUNT: '📊 Mening hisobim',
  DEVICES: '📱 Qurilmalarni tozalash',
  HELP: '💬 Yordam',
  CONFIRM_CLEAR_DEVICES: '🧹 Ha, qurilmalarni tozalash (0/2)',
  CANCEL_MENU: '⬅️ Orqaga (Menyu)',
};

export function buildHelperMenuKeyboard() {
  return {
    keyboard: [
      [{ text: BOT_MENU_BTN.LOGIN }, { text: BOT_MENU_BTN.ACCOUNT }],
      [{ text: BOT_MENU_BTN.DEVICES }, { text: BOT_MENU_BTN.HELP }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

const SUBJECT_NAMES_UZ = {
  chqbt: 'CHQBT',
  art: "Tasviriy san'at va chizmachilik",
  tarix: 'Tarix',
  sport: 'Jismoniy tarbiya',
  boshlangich: "Boshlang'ich ta'lim",
  info: 'Informatika va AT',
  mtt: 'MTT tarbiyachisi',
  mtt_rahbar: "MTT direktor o'rinbosari",
  til: 'Ona tili va adabiyot',
  biologiya: 'Biologiya',
  geografiya: 'Geografiya',
  mtt_logoped: 'MTT logopedi',
  mtt_psixolog: 'MTT psixologi',
  kimyo: 'Kimyo',
  rus_tili: 'Rus tili',
  ingliz: 'Ingliz tili',
  mtt_jismoniy: "MTT jismoniy tarbiya yo'riqchisi",
  matematika: 'Matematika',
  tarbiya: 'Tarbiya',
  pedmahorat: 'Pedagogik mahorat',
  fizika: 'Fizika',
  texnologiya_dizayn: 'Texnologiya (Dizayn)',
  texnologiya_servis: 'Texnologiya (Servis)',
  huquq: 'Davlat va huquq asoslari',
  musiqa: 'Musiqa madaniyati',
  iqtisod: 'Iqtisodiy bilim asoslari',
  maktab_logoped: 'Maktab logopedi',
  defektologiya: 'Defektologiya',
  mtt_musiqa: 'MTT musiqa rahbari',
  maktab_psixolog: 'Maktab psixologi',
};

async function findUserByTelegramId(db, telegramId) {
  const numId = Number(telegramId);
  if (!db || !Number.isFinite(numId) || numId <= 0) return null;
  const usersCol = db.collection('users');
  if (typeof usersCol.where !== 'function') return null;
  const snap = await usersCol.where('telegramId', '==', numId).limit(1).get();
  if (!snap || snap.empty || !snap.docs?.length) return null;
  const docSnap = snap.docs[0];
  return { uid: docSnap.id, ref: docSnap.ref, data: docSnap.data() || {} };
}

async function createInstantBrowserLoginUrl(db, { phone, telegramId, telegramUsername, telegramName, refCode = null }, nowMs = Date.now()) {
  const token = crypto.randomBytes(16).toString('hex');
  await db.collection('phoneVerifications').doc(token).set({
    phone,
    purpose: 'auth',
    status: 'verified',
    consumed: false,
    createdAtMs: nowMs,
    verifiedAtMs: nowMs,
    expiresAtMs: nowMs + VERIF_TTL_MS,
    telegramId: Number(telegramId),
    telegramUsername: telegramUsername ? String(telegramUsername).slice(0, 64) : null,
    ...(telegramName ? { telegramName } : {}),
    ...(refCode ? { refCode } : {}),
  });
  const base = resolvePublicAppUrl();
  const refSuffix = refCode ? `&ref=${encodeURIComponent(refCode)}` : '';
  return {
    token,
    url: `${base}/login?tg_token=${token}${refSuffix}`,
  };
}

/**
 * Cron vazifalari (`cron-reminder.js` va `cron-daily.js`) uchun bepul Telegram bildirishnoma yuboruvchi.
 * Web-Push ishlamaydigan qurilmalarda (iOS, Telegram/Instagram brauzeri) 100% yetib boradi.
 */
export async function sendTelegramBotNotification(botToken, telegramId, { title, body, buttonText = "🌐 Zehin'ni ochish →", path = '/dashboard', includeOptOutHint = true }) {
  const chatId = String(telegramId || '').trim();
  if (!botToken || !chatId) return { ok: false, reason: 'missing_params' };

  const base = resolvePublicAppUrl();
  const cleanPath = String(path || '/dashboard').startsWith('/') ? path : `/${path}`;
  const targetUrl = `${base}${cleanPath}`;

  let html = `<b>${escapeHtml(title)}</b>\n\n${escapeHtml(body)}`;
  if (includeOptOutHint) {
    html += '\n\n<i>🔕 Eslatmalarni o\'chirish: /eslatma_off</i>';
  }

  const resp = await tgApiCall(botToken, 'sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [[{ text: buttonText, url: targetUrl }]],
    },
  });

  const errCode = Number(resp.data?.error_code || resp.status || 0);
  const desc = String(resp.data?.description || '').toLowerCase();
  const blocked = errCode === 403 || desc.includes('blocked') || desc.includes('chat not found') || desc.includes('deactivated');

  return {
    ok: resp.ok,
    blocked,
    status: errCode,
    description: resp.data?.description || null,
  };
}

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
  // ── 0) Inline callback_query (qurilmalarni tozalash / eslatmani boshqarish) ──
  if (update?.callback_query) {
    const cq = update.callback_query;
    const cqChatId = cq.message?.chat?.id ? String(cq.message.chat.id) : null;
    const cqFromId = cq.from?.id;
    const cqData = String(cq.data || '').trim();
    if (!cqChatId || !cqFromId) return { handled: false, reason: 'invalid_callback' };

    if (cqData === 'tg_clear_devices_confirm') {
      if (rateLimit(`tgclr:${cqFromId}`, 4, 60 * 60_000).limited) {
        await sendMsg({ chat_id: cqChatId, text: '⏱ Juda ko\'p urinish. Birozdan so\'ng qaytadan urinib ko\'ring.' });
        return { handled: true, action: 'clear_devices_rate_limited' };
      }
      const found = await findUserByTelegramId(db, cqFromId);
      if (!found) {
        await sendMsg({ chat_id: cqChatId, text: '⚠️ Bog\'langan hisob topilmadi. /start buyrug\'ini bosing.' });
        return { handled: true, action: 'user_not_found' };
      }
      await found.ref.set({ activeDevices: [] }, { merge: true });
      await sendMsg({
        chat_id: cqChatId,
        text: '✅ <b>Faol qurilmalar ro\'yxati tozalandi (0/2)!</b>\n\nEndi xohlagan telefon yoki kompyuteringizdan to\'siqsiz kirishingiz mumkin.',
        parse_mode: 'HTML',
        reply_markup: buildHelperMenuKeyboard(),
      });
      return { handled: true, action: 'devices_cleared', uid: found.uid };
    }
    return { handled: false, reason: 'unknown_callback' };
  }

  const msg = update?.message;
  if (!msg || !msg.chat?.id) return { handled: false, reason: 'no_message' };

  const chatId = String(msg.chat.id);
  const fromId = msg.from?.id;
  const appOrigin = resolvePublicAppUrl();
  const textTrimmed = typeof msg.text === 'string' ? msg.text.trim() : '';

  // ── A) `/start` (`v_<token>`, `ref_<CODE>` yoki to'g'ridan-to'g'ri Bot-First kirish) ──
  if (textTrimmed.startsWith('/start')) {
    const parts = textTrimmed.split(/\s+/);
    const payload = parts[1] || '';

    // A1) Saytdan kelgan `/start v_<token>` tasdiqlash oqimi
    if (/^v_[a-f0-9]{24,40}$/.test(payload)) {
      const token = payload.slice(2);
      const vRef = db.collection('phoneVerifications').doc(token);
      const vSnap = await vRef.get();

      if (!vSnap.exists) {
        await sendMsg({
          chat_id: chatId,
          text: '⏱ Tasdiqlash havolasi topilmadi yoki eskirgan. Pastdagi tugma orqali to\'g\'ridan-to\'g\'ri kirishingiz mumkin:',
          reply_markup: {
            keyboard: [[{ text: '📱 Raqamni ulashib boshlash', request_contact: true }]],
            resize_keyboard: true,
            one_time_keyboard: true,
          },
        });
        await db.collection('phoneVerificationChats').doc(chatId).set({
          mode: 'bot_direct',
          refCode: null,
          updatedAtMs: nowMs,
        });
        return { handled: true, action: 'token_not_found' };
      }

      const vData = vSnap.data();
      if (vData.consumed || vData.status === 'verified' || nowMs > Number(vData.expiresAtMs || 0)) {
        await sendMsg({
          chat_id: chatId,
          text: '⏱ Tasdiqlash havolasining muddati tugagan yoki u allaqachon ishlatilgan. Pastdagi tugmani bosib yangidan tasdiqlang:',
          reply_markup: {
            keyboard: [[{ text: '📱 Raqamni ulashib boshlash', request_contact: true }]],
            resize_keyboard: true,
            one_time_keyboard: true,
          },
        });
        await db.collection('phoneVerificationChats').doc(chatId).set({
          mode: 'bot_direct',
          refCode: null,
          updatedAtMs: nowMs,
        });
        return { handled: true, action: 'token_expired' };
      }

      await db.collection('phoneVerificationChats').doc(chatId).set({
        mode: 'web_token',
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

    // A2) Botning o'ziga to'g'ridan-to'g'ri `/start` yoki `/start ref_KOD` bosilganda (Bot-First Signup!)
    const rawRef = payload.startsWith('ref_') ? payload.slice(4) : '';
    const refCode = /^[A-Za-z0-9_-]{3,32}$/.test(rawRef) ? rawRef : null;

    const existingLinked = fromId ? await findUserByTelegramId(db, fromId) : null;
    if (existingLinked && existingLinked.data?.phone && existingLinked.data?.isBanned !== true) {
      const uName = existingLinked.data.displayName || extractSafeTelegramName(msg.from) || 'Ustoz';
      const magic = await createInstantBrowserLoginUrl(db, {
        phone: existingLinked.data.phone,
        telegramId: fromId,
        telegramUsername: msg.from?.username || null,
        telegramName: uName,
      }, nowMs);

      await sendMsg({
        chat_id: chatId,
        text: `Assalomu alaykum, <b>${escapeHtml(uName)}</b>! 👋\n\n<b>Zehin</b> hisobingiz tayyor. Brauzerda bir bosishda kirish uchun quyidagi tugmani bosing:`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: "🌐 Brauzerda Zehin'ga kirish →", url: magic.url }]],
        },
      });
      await sendMsg({
        chat_id: chatId,
        text: '👇 Pastdagi yordamchi menyu orqali istalgan payt hisobingiz va qurilmalaringizni boshqarishingiz mumkin:',
        reply_markup: buildHelperMenuKeyboard(),
      });
      return { handled: true, action: 'returning_user_magic_link', uid: existingLinked.uid };
    }

    await db.collection('phoneVerificationChats').doc(chatId).set({
      mode: 'bot_direct',
      refCode,
      updatedAtMs: nowMs,
    });

    const refLine = refCode
      ? '\n🎁 <b>Do\'st taklifi faollashdi (-50% chegirma)!</b>\n'
      : '';

    await sendMsg({
      chat_id: chatId,
      text: `Assalomu alaykum! 👋\n\n<b>Zehin</b> — Attestatsiya va Milliy sertifikatga aqlli tayyorgarlik platformasiga xush kelibsiz!\n📚 30 ta fan · 115 000+ savollar · <b>7 kun bepul sinov</b>${refLine}\n\n10 soniyada ro'yxatdan o'tish (yoki kirish) uchun pastdagi <b>«📱 Raqamni ulashib boshlash»</b> tugmasini bosing:`,
      parse_mode: 'HTML',
      reply_markup: {
        keyboard: [[{ text: '📱 Raqamni ulashib boshlash', request_contact: true }]],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
    return { handled: true, action: 'bot_direct_welcome', refCode };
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

    const sharedPhone = cleanUzPhone(msg.contact.phone_number);
    const safeTgName = extractSafeTelegramName(msg.from, msg.contact);

    const chatRef = db.collection('phoneVerificationChats').doc(chatId);
    const chatSnap = await chatRef.get();
    const chatData = chatSnap.exists ? chatSnap.data() : null;

    // B1) Bot-First Signup (yoki chat sessiyasi bo'lmaganda ham o'z kontaktini ulashsa — yo'qotmasdan to'g'ri kiritamiz!)
    if (!chatData || chatData.mode === 'bot_direct') {
      if (!sharedPhone) {
        await sendMsg({
          chat_id: chatId,
          text: '⚠️ Hozircha faqat O\'zbekiston (+998) mobil raqamlari qo\'llab-quvvatlanadi. Yordam uchun: @zehinuz',
          reply_markup: { remove_keyboard: true },
        });
        return { handled: true, action: 'invalid_uz_phone' };
      }

      if (chatSnap.exists) await chatRef.delete().catch(() => {});

      const magic = await createInstantBrowserLoginUrl(db, {
        phone: sharedPhone,
        telegramId: fromId,
        telegramUsername: msg.from?.username || null,
        telegramName: safeTgName,
        refCode: chatData?.refCode || null,
      }, nowMs);

      await sendMsg({
        chat_id: chatId,
        text: `✅ <b>Raqamingiz tasdiqlandi!</b> (${escapeHtml(formatPrettyPhone(sharedPhone))})\n\nQuyidagi tugmani bosing — <b>Zehin</b> brauzerda darhol ochiladi va hisobingizga avtomatik kirasiz:`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: "🌐 Brauzerda Zehin'ni ochish →", url: magic.url }]],
        },
      });
      await sendMsg({
        chat_id: chatId,
        text: '👇 Shaxsiy yordamchi menyu faollashdi:',
        reply_markup: buildHelperMenuKeyboard(),
      });
      return { handled: true, action: 'bot_direct_verified', token: magic.token, phone: sharedPhone };
    }

    // B2) Saytdan boshlangan `v_<token>` sessiyasi
    if (nowMs - Number(chatData.updatedAtMs || 0) > CHAT_BIND_TTL_MS) {
      await chatRef.delete().catch(() => {});
      await sendMsg({
        chat_id: chatId,
        text: '⏱ Tasdiqlash vaqti tugadi. Ilovaga qaytib qaytadan urinib ko\'ring yoki /start ni bosing.',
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
        text: '⏱ Tasdiqlash so\'rovi topilmadi. /start buyrug\'ini bosib qaytadan kiring.',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'token_missing' };
    }

    const vData = vSnap.data();
    if (vData.consumed || nowMs > Number(vData.expiresAtMs || 0)) {
      await chatRef.delete().catch(() => {});
      await sendMsg({
        chat_id: chatId,
        text: '⏱ Tasdiqlash vaqti tugadi. /start buyrug\'ini bosib qaytadan kiring.',
        reply_markup: { remove_keyboard: true },
      });
      return { handled: true, action: 'token_expired_on_contact' };
    }

    if (!sharedPhone || sharedPhone !== vData.phone) {
      const rawDigits = String(msg.contact.phone_number || '').replace(/\D/g, '');
      await chatRef.delete().catch(() => {});
      await sendMsg({
        chat_id: chatId,
        text: `❌ <b>Raqamlar mos kelmadi!</b>\n\nIlovada kiritilgan: <b>${escapeHtml(formatPrettyPhone(vData.phone))}</b>\nTelegram raqamingiz: <b>+${escapeHtml(rawDigits || '—')}</b>\n\nIltimos, ilovaga qaytib aynan Telegram ochilgan telefon raqamingizni kiriting (yoki /start ni bosib shu raqam bilan kiring).`,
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
      ...(safeTgName ? { telegramName: safeTgName } : {}),
      otpHash: sha256Hex(otpCode),
    }, { merge: true });

    await chatRef.delete().catch(() => {});

    if (vData.purpose === 'auth') {
      const magicBrowserUrl = `${appOrigin}/login?tg_token=${chatData.token}`;
      await sendMsg({
        chat_id: chatId,
        text: '✅ <b>Raqamingiz tasdiqlandi!</b>\n\nQuyidagi tugmani bosing (yoki ochiq brauzeringizga qayting) — <b>Zehin</b> hisobingiz avtomatik ochiladi:',
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: "🌐 Brauzerda Zehin'ga o'tish →", url: magicBrowserUrl }]],
        },
      });
      await sendMsg({
        chat_id: chatId,
        text: '👇 Shaxsiy yordamchi menyu orqali istalgan vaqt hisobingiz va qurilmalaringizni boshqarishingiz mumkin:',
        reply_markup: buildHelperMenuKeyboard(),
      });
    } else {
      const confirmText = `✅ <b>Raqamingiz muvaffaqiyatli tasdiqlandi!</b>\n\nEndi <b>Zehin</b> ilovasiga (yoki brauzerga) qayting — keyingi bosqich avtomatik ochiladi.\n\n🔑 Zaxira kod: <code>${otpCode}</code>`;
      await sendMsg({
        chat_id: chatId,
        text: confirmText,
        parse_mode: 'HTML',
        reply_markup: { remove_keyboard: true },
      });
    }

    return { handled: true, action: 'verified', token: chatData.token, otpCode };
  }

  // ── C) Shaxsiy yordamchi menyu va tezkor buyruqlar ──
  if (textTrimmed && fromId) {
    // C1) Platformaga 1-bosishda kirish (Brauzerda)
    if (textTrimmed === BOT_MENU_BTN.LOGIN || textTrimmed === '/kirish' || textTrimmed === '/login') {
      if (rateLimit(`tgmenu_l:${fromId}`, 10, 10 * 60_000).limited) {
        await sendMsg({ chat_id: chatId, text: '⏱ Biroz kutib qaytadan urinib ko\'ring.' });
        return { handled: true, action: 'rate_limited' };
      }
      const found = await findUserByTelegramId(db, fromId);
      if (!found || !found.data?.phone) {
        await db.collection('phoneVerificationChats').doc(chatId).set({
          mode: 'bot_direct',
          refCode: null,
          updatedAtMs: nowMs,
        });
        await sendMsg({
          chat_id: chatId,
          text: '📱 Hisobga kirish uchun avval telefon raqamingizni tasdiqlang:',
          reply_markup: {
            keyboard: [[{ text: '📱 Raqamni ulashib boshlash', request_contact: true }]],
            resize_keyboard: true,
            one_time_keyboard: true,
          },
        });
        return { handled: true, action: 'prompt_link_phone' };
      }
      if (found.data.isBanned === true) {
        await sendMsg({ chat_id: chatId, text: '⛔ Hisobingiz bloklangan. Yordam uchun @zehinuz ga murojaat qiling.' });
        return { handled: true, action: 'banned' };
      }
      const magic = await createInstantBrowserLoginUrl(db, {
        phone: found.data.phone,
        telegramId: fromId,
        telegramUsername: msg.from?.username || null,
        telegramName: found.data.displayName || extractSafeTelegramName(msg.from),
      }, nowMs);
      await sendMsg({
        chat_id: chatId,
        text: '🚀 <b>Bir martalik kirish havolasi tayyor!</b>\n\nQuyidagi tugmani bossangiz, brauzerda parolsiz to\'g\'ri hisobingizga kirasiz (10 daqiqa amal qiladi):',
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: "🌐 Brauzerda Zehin'ga kirish →", url: magic.url }]],
        },
      });
      return { handled: true, action: 'menu_login_link', uid: found.uid };
    }

    // C2) Mening hisobim (ID, Fan, Pro muddati, Natijalar)
    if (textTrimmed === BOT_MENU_BTN.ACCOUNT || textTrimmed === '/hisobim' || textTrimmed === '/me') {
      if (rateLimit(`tgmenu_a:${fromId}`, 12, 10 * 60_000).limited) {
        await sendMsg({ chat_id: chatId, text: '⏱ Biroz kutib qaytadan urinib ko\'ring.' });
        return { handled: true, action: 'rate_limited' };
      }
      const found = await findUserByTelegramId(db, fromId);
      if (!found) {
        await sendMsg({
          chat_id: chatId,
          text: '⚠️ Siz hali raqamingizni ulamagansiz. Boshlash uchun /start buyrug\'ini bosing.',
        });
        return { handled: true, action: 'account_not_linked' };
      }
      const u = found.data;
      const statsSnap = await db.collection('userStats').doc(found.uid).get().catch(() => null);
      const st = statsSnap?.exists ? (statsSnap.data() || {}) : {};

      const subjKey = st.activeCategory || u.subject || '';
      const subjLabel = SUBJECT_NAMES_UZ[subjKey] || subjKey || 'Tanlanmagan';
      const devCount = Array.isArray(u.activeDevices) ? u.activeDevices.length : 0;
      const answered = Number(st.totalAnswered) || 0;
      const streak = Number(st.dailyStreak) || 0;

      // Obuna holati
      let planLine = 'Bepul rejim';
      if (u.isPremium === true) {
        if (!u.premiumExpire) {
          planLine = '💎 Cheksiz Pro faol';
        } else {
          const expMs = new Date(u.premiumExpire).getTime();
          if (Number.isFinite(expMs) && expMs > nowMs) {
            const dStr = new Date(expMs).toLocaleDateString('uz-UZ');
            planLine = `💎 Pro faol (${dStr} gacha)`;
          }
        }
      } else if (u.createdAt) {
        const cDate = u.createdAt?.toDate ? u.createdAt.toDate() : new Date(u.createdAt);
        if (Number.isFinite(cDate.getTime())) {
          const left = 7 - Math.floor((nowMs - cDate.getTime()) / 86400000);
          if (left > 0) planLine = `🎁 Bepul sinov (${left} kun qoldi)`;
        }
      }

      const summary = `📊 <b>Sizning Zehin hisobingiz</b>\n\n`
        + `👤 <b>Ism:</b> ${escapeHtml(u.displayName || '—')}\n`
        + `🆔 <b>Shaxsiy ID:</b> <code>${escapeHtml(u.shortId || found.uid.slice(0, 8))}</code>\n`
        + `📞 <b>Telefon:</b> ${escapeHtml(formatPrettyPhone(u.phone || ''))}\n`
        + `📚 <b>Fan:</b> ${escapeHtml(subjLabel)}\n`
        + `💳 <b>Holat:</b> ${escapeHtml(planLine)}\n`
        + `✅ <b>Yechilgan savollar:</b> ${answered} ta\n`
        + `🔥 <b>Kunlik zanjir:</b> ${streak} kun\n`
        + `📱 <b>Faol qurilmalar:</b> ${devCount} / ${MAX_ACTIVE_DEVICES}`;

      await sendMsg({
        chat_id: chatId,
        text: summary,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: "🌐 Zehin'ni brauzerda ochish →", url: `${appOrigin}/dashboard` }]],
        },
      });
      return { handled: true, action: 'menu_account', uid: found.uid };
    }

    // C3) Qurilmalarni ko'rish va tozalash (0/2)
    if (textTrimmed === BOT_MENU_BTN.DEVICES || textTrimmed === '/qurilmalar' || textTrimmed === '/devices') {
      const found = await findUserByTelegramId(db, fromId);
      if (!found) {
        await sendMsg({ chat_id: chatId, text: '⚠️ Avval /start buyrug\'i orqali hisobingizni ulang.' });
        return { handled: true, action: 'account_not_linked' };
      }
      const devs = Array.isArray(found.data?.activeDevices) ? found.data.activeDevices : [];
      if (devs.length === 0) {
        await sendMsg({
          chat_id: chatId,
          text: `📱 <b>Faol qurilmalar: 0 / ${MAX_ACTIVE_DEVICES}</b>\n\nHisobingizda band qilingan qurilma yo'q — bemalol kirishingiz mumkin!`,
          parse_mode: 'HTML',
          reply_markup: buildHelperMenuKeyboard(),
        });
        return { handled: true, action: 'devices_already_empty', uid: found.uid };
      }

      const devLines = devs
        .map((d, i) => `${i + 1}. ${escapeHtml(d?.label || 'Qurilma')}`)
        .join('\n');

      await sendMsg({
        chat_id: chatId,
        text: `📱 <b>Faol qurilmalar (${devs.length} / ${MAX_ACTIVE_DEVICES}):</b>\n${devLines}\n\nAgar yangi qurilmadan kirishda limitga urilgan bo'lsangiz, pastdagi tugma orqali eski qurilmalarni tozalab <b>0/${MAX_ACTIVE_DEVICES}</b> qilishingiz mumkin:`,
        parse_mode: 'HTML',
        reply_markup: {
          keyboard: [
            [{ text: BOT_MENU_BTN.CONFIRM_CLEAR_DEVICES }],
            [{ text: BOT_MENU_BTN.CANCEL_MENU }],
          ],
          resize_keyboard: true,
          one_time_keyboard: true,
        },
      });
      return { handled: true, action: 'devices_prompt_confirm', uid: found.uid };
    }

    if (textTrimmed === BOT_MENU_BTN.CONFIRM_CLEAR_DEVICES || textTrimmed === '/tozala') {
      if (rateLimit(`tgclr:${fromId}`, 4, 60 * 60_000).limited) {
        await sendMsg({
          chat_id: chatId,
          text: '⏱ Qurilmalar yaqinda tozalangan. Birozdan so\'ng qaytadan urinib ko\'ring.',
          reply_markup: buildHelperMenuKeyboard(),
        });
        return { handled: true, action: 'clear_devices_rate_limited' };
      }
      const found = await findUserByTelegramId(db, fromId);
      if (!found) {
        await sendMsg({ chat_id: chatId, text: '⚠️ Avval /start orqali hisobingizni ulang.' });
        return { handled: true, action: 'account_not_linked' };
      }
      await found.ref.set({ activeDevices: [] }, { merge: true });
      await sendMsg({
        chat_id: chatId,
        text: `✅ <b>Barcha eski qurilmalar tozalandi (0 / ${MAX_ACTIVE_DEVICES})!</b>\n\nEndi telefon yoki kompyuteringizdan bemalol kirishingiz mumkin.`,
        parse_mode: 'HTML',
        reply_markup: buildHelperMenuKeyboard(),
      });
      return { handled: true, action: 'devices_cleared', uid: found.uid };
    }

    if (textTrimmed === BOT_MENU_BTN.CANCEL_MENU || textTrimmed === '/menyu') {
      await sendMsg({
        chat_id: chatId,
        text: '👇 Kerakli bo\'limni tanlang:',
        reply_markup: buildHelperMenuKeyboard(),
      });
      return { handled: true, action: 'menu_restored' };
    }

    // C4) Eslatmalarni o'chirish / yoqish
    if (textTrimmed === '/eslatma_off' || textTrimmed === '/eslatma_on') {
      const turnOn = textTrimmed === '/eslatma_on';
      const found = await findUserByTelegramId(db, fromId);
      if (!found) {
        await sendMsg({ chat_id: chatId, text: '⚠️ Avval /start orqali hisobingizni ulang.' });
        return { handled: true, action: 'account_not_linked' };
      }
      await found.ref.set({
        dailyReminder: turnOn,
        billingNotifyOptOut: !turnOn,
        telegramBotBlocked: false,
      }, { merge: true });
      await sendMsg({
        chat_id: chatId,
        text: turnOn
          ? '🔔 <b>Kunlik o\'quv eslatmalari qayta yoqildi!</b>'
          : '🔕 <b>Telegram eslatmalari o\'chirildi.</b> Qayta yoqish uchun istalgan vaqt /eslatma_on buyrug\'ini bosing.',
        parse_mode: 'HTML',
        reply_markup: buildHelperMenuKeyboard(),
      });
      return { handled: true, action: turnOn ? 'reminders_enabled' : 'reminders_disabled', uid: found.uid };
    }

    // C5) Yordam va Qo'llab-quvvatlash (0 Firestore read!)
    if (textTrimmed === BOT_MENU_BTN.HELP || textTrimmed === '/yordam' || textTrimmed === '/help') {
      await sendMsg({
        chat_id: chatId,
        text: '💬 <b>Zehin — Tezkor yordam</b>\n\n'
          + '• <b>Tizimga kirish:</b> «🚀 Platformaga kirish» tugmasini bossangiz, parolsiz to\'g\'ri brauzerda ochiladi.\n'
          + '• <b>Qurilma to\'lib qolsa:</b> «📱 Qurilmalarni tozalash» orqali 1 bosishda 0/2 qilasiz.\n'
          + '• <b>Pro obuna va to\'lov masalalari:</b> Rasmiy admin @zehinuz ga yozing.',
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{ text: '✉️ Admin bilan bog\'lanish (@zehinuz)', url: 'https://t.me/zehinuz' }],
            [{ text: "🌐 zehin.uz saytiga o'tish", url: appOrigin }],
          ],
        },
      });
      return { handled: true, action: 'menu_help' };
    }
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
    const suggestedName = String(data.name || data.telegramName || '').trim();
    return res.status(200).json({
      ok: true,
      status: expiredAfterVerify ? 'expired' : 'verified',
      ...(suggestedName ? { suggestedName } : {}),
    });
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

  const rawName = bodyName || String(preData.name || preData.telegramName || '').trim();
  // MUHIM: Yangi foydalanuvchi ismini hali yozmagan bo'lsa va Telegram profilidan ham yaroqli ism olinmagan bo'lsa,
  // tokenni KUydirmaymiz (`consumed` qilinmaydi), shunda u ismini yozib "Davom etish"ni bosganda 0.2s da kiradi!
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
    displayName: rawName,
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
    allowed_updates: ['message', 'callback_query'],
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
    allowed_updates: ['message', 'callback_query'],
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
