/**
 * ════════════════════════════════════════════════════════════
 *  Vercel Serverless Function — Telefon tekshiruvi, Telegram Bot
 *  tasdig'i va 2-qurilma sessiya boshqaruvi
 *  api/check-user.js
 * ════════════════════════════════════════════════════════════
 *
 *  Vercel Hobby 12 funksiya chegarasi sababli yordamchi amallar
 *  `?action=` parametri orqali shu endpointga birlashtirilgan
 *  (mantiq `api/_tgAuth.js` ichida).
 */

import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { rateLimit, clientIp } from './_shared.js';
import { cleanUzPhone } from '../src/utils/phone.js';
import {
  isTelegramAuthEnabledAsync,
  handleTgStart,
  handleTgWebhook,
  handleTgStatus,
  handleCompleteAuth,
  handleCompleteRegister,
  handleCompleteReset,
  handleRegisterDevice,
  handleRemoveDevice,
  handleSetupWebhook,
  handleSaveBotToken,
} from './_tgAuth.js';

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

function getAuthAdmin() {
  if (getApps().length === 0) {
    getDb();
  }
  return getAuth();
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const action = String(req.query?.action || req.body?.action || '').trim();

  try {
    if (action) {
      const db = getDb();
      const authAdmin = getAuthAdmin();

      if (action === 'tg-webhook') return await handleTgWebhook(db, req, res);
      if (action === 'tg-start') return await handleTgStart(db, authAdmin, req, res);
      if (action === 'tg-status') return await handleTgStatus(db, req, res);
      if (action === 'complete-auth') return await handleCompleteAuth(db, authAdmin, req, res);
      if (action === 'complete-register') return await handleCompleteRegister(db, authAdmin, req, res);
      if (action === 'complete-reset') return await handleCompleteReset(db, authAdmin, req, res);
      if (action === 'register-device') return await handleRegisterDevice(db, authAdmin, req, res);
      if (action === 'remove-device') return await handleRemoveDevice(db, authAdmin, req, res);
      if (action === 'tg-setup-webhook') return await handleSetupWebhook(db, authAdmin, req, res);
      if (action === 'tg-save-token') return await handleSaveBotToken(db, authAdmin, req, res);

      return res.status(400).json({ ok: false, error: 'unknown_action' });
    }

    // ── Standart rejim: raqam ro'yxatdan o'tganmi tekshirish ──
    if (rateLimit(`chk:${clientIp(req)}`, 15).limited) {
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }

    const cleanPhone = cleanUzPhone(req.body?.phone);
    if (!cleanPhone) {
      return res.status(400).json({ error: 'Invalid phone number' });
    }

    const email = `${cleanPhone}@iqro.uz`;
    const db = getDb();
    const tgEnabled = await isTelegramAuthEnabledAsync(db);

    try {
      const authAdmin = getAuthAdmin();
      await authAdmin.getUserByEmail(email);
      return res.status(200).json({ exists: true, tgEnabled });
    } catch (err) {
      if (err.code === 'auth/user-not-found') {
        return res.status(200).json({ exists: false, tgEnabled });
      }
      throw err;
    }
  } catch (err) {
    console.error('Check user error:', err);
    return res.status(500).json({ error: 'server_error' });
  }
}
