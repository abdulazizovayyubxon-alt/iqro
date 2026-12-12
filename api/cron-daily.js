/**
 * ════════════════════════════════════════════════════════════
 *  Vercel Cron Job — Kundalik avtomatik tekshiruvlar
 *  api/cron-daily.js
 * ════════════════════════════════════════════════════════════
 *
 *  Har kuni 1 marta ishga tushadi (Vercel Cron yoki tashqi trigger):
 *
 *  ⚠️ JADVAL — 09:00 UTC (Toshkent 14:00). BU VAQT TASODIFIY EMAS.
 *
 *  Firestore bepul (Spark) rejada kunlik yozuv kvotasi TINCH OKEANI yarim
 *  kechasida yangilanadi — UTC yarim tunida EMAS. Cron ilgari 06:00 UTC da
 *  ishlardi, ya'ni tiklanishdan oldin, tugab bo'lgan kvotaning dumida.
 *  Kunduzi kvota tugagan bo'lsa cron HAR KUNI bloklanardi: 2026-08-21..23
 *  oralig'ida `metrics` hujjatlari umuman yozilmadi va `meta/cronHealth`
 *  yaratilmadi.
 *
 *  ⚠️ AUDIT 2026-09-02, K-1 — TIKLANISH VAQTI YIL DAVOMIDA SURILADI.
 *  Bu yerda avval «tiklanish = 07:00 UTC» deb yozilgan edi va jadval 08:00
 *  UTC ga qo'yilgandi. 07:00 faqat AQSh YOZGI vaqtida to'g'ri:
 *
 *      yozgi vaqt (PDT, UTC−7):  tiklanish 07:00 UTC
 *      qishki vaqt (PST, UTC−8): tiklanish 08:00 UTC   ← 2026-11-01 dan
 *
 *  Ya'ni 08:00 lik jadval qishda tiklanish daqiqasiga AYNAN tushardi va
 *  yuqoridagi nosozlik ikki oy kechikib qaytardi. Firebase hujjati ham
 *  aniq vaqt bermaydi: "reset AROUND midnight Pacific time".
 *
 *  Shuning uchun 09:00 UTC — IKKALA vaqtdan ham keyin, bir soat zaxira bilan.
 *  Vaqtni o'zgartirsangiz, 08:00 UTC dan KEYIN qoldiring (07:00 emas).
 *
 *  1. Premium muddat tekshiruvi:
 *     - premiumExpire o'tgan → isPremium = false (to'lov/promo/admin — bir xil)
 *     - premiumExpire = null (muddatsiz "Cheksiz Pro") → tegilmaydi
 *
 *  2. Eslatma yuborish:
 *     - Bepul oy (referral) tugashiga 3 kun qolganlar → notification
 *     - Trial tugashiga 1 kun qolganlar → notification
 *
 *  3. Chegirma muddati tugaganlarni tozalash:
 *     - referralDiscount > 0 va muddat tugagan → referralDiscount = 0
 *
 *  4. Obuna xabarlari — uchta lahza:
 *     - welcome   : ro'yxatdan o'tgandan 1-2 kun keyin
 *     - trialEnd  : sinov muddati ertaga tugaydi
 *     - expired   : Pro obuna tugadi (win-back)
 *
 *     KANAL: PUSH birlamchi (bepul), SMS esa faqat ZAXIRA.
 *     Har foydalanuvchiga ko'pi bilan BITTA xabar: push tokeni bo'lsa push,
 *     bo'lmasa — SMS (u ham `SMS_ENABLED=1` bo'lsagina; default O'CHIQ, ya'ni
 *     hozir tizim sof push rejimida ishlaydi va pul sarflamaydi).
 *
 *     ⚠️ PUSH MATNIDA TELEGRAM MANZILI — FAQAT SAYT FOYDALANUVCHISIGA.
 *     Push ilova orqali yetkaziladi, ya'ni Play build uchun u anti-steering
 *     qoidasi nuqtai nazaridan ilova ICHIDAGI xabarga yaqin turadi. Shuning
 *     uchun `users/{uid}.pushIsPlay` bayrog'i bo'lsa manzil matndan olib
 *     tashlanadi va push faqat ilovadagi /premium ekraniga olib boradi.
 *     Bayroqni `src/services/push.js` token ro'yxatdan o'tkazishda yozadi.
 *     SMS'da esa bunday cheklov YO'Q — u Google yurisdiksiyasidan tashqarida.
 *
 *     Sinash: `?secret=...&dry=1` — butun cron faqat O'QIYDI.
 *
 *  XAVFSIZLIK: CRON_SECRET env variable orqali himoyalangan
 * ════════════════════════════════════════════════════════════
 */

import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import {
  verifySecret,
  extractSecret,
  extractBearer,
  PLATFORM_ADMIN_EMAILS,
  ensureShortIdAdmin,
  ensureReferralCodeAdmin,
  getWeekId,
  getMonthId,
  cronHeartbeat,
} from './_shared.js';
import { TEXT as SMS_TEXT, normalizePhone, sendQueue, activeProvider, segments, isSmsEnabled } from './_sms.js';
import { effectiveReferralDiscount, REFERRAL_DISCOUNT_DAYS, isAsciiReferralCode } from './_referralDiscount.js';
import { buildLeaderboardSnapshot } from './_leaderboardBuild.js';
import { resolveAuthBotToken, sendTelegramBotNotification } from './_tgAuth.js';

const FREE_TRIAL_DAYS = 7;

// Bir ishga tushishda yuboriladigan xabarlar YUQORI CHEGARASI (push + SMS).
// Ikki sabab: (1) Vercel funksiyasining vaqti cheklangan, (2) sozlamadagi
// xato (masalan bayroq yozilmay qolishi) bir kechada butun SMS balansini yeb
// qo'ymasligi kerak. Chegaradan oshgani ertangi ishga tushishda yuboriladi —
// bayroqlar qo'yilmagani uchun ular navbatda qoladi.
const NOTIFY_MAX_PER_RUN = Number(process.env.NOTIFY_MAX_PER_RUN || 300);

// Ro'yxatdan o'tgandan keyin xush kelibsiz xabari yuboriladigan oyna (kun).
// Bir kunlik emas, IKKI kunlik: cron bir marta o'tkazib yuborilsa ham
// (deploy, Vercel nosozligi) foydalanuvchi tushib qolmaydi. Takror yuborishni
// `notifyWelcomeSent` bayrog'i to'xtatadi.
const WELCOME_WINDOW = [1, 2];

// Push chaqiruvidagi token chegarasi (FCM sendEachForMulticast)
const FCM_BATCH = 500;
const CONCURRENCY = 15;

async function runInChunks(items, chunkSize, worker) {
  for (let i = 0; i < items.length; i += chunkSize) {
    await Promise.allSettled(items.slice(i, i + chunkSize).map(worker));
  }
}

// ── Push matnlari ────────────────────────────────────────────────────────
//
// `body(contact)` — `contact` SAYT foydalanuvchisida Telegram manzili,
// Play ilovasida esa BO'SH satr. Ya'ni bir xil matn ikki xil auditoriyaga
// mos keladi va Play build'ga hech qachon tashqi to'lov kanali yuborilmaydi.
// Til `users/{uid}.pushLang` dan (push yoqilganda yoziladi) — cron-reminder.js
// bilan bir xil manba.
const PUSH_TEXT = {
  uz: {
    welcome: {
      title: 'Zehin — xush kelibsiz',
      body: (c) => `Tayyorgarlik rejangiz tayyor. Pro obuna imkoniyatlari${c ? `: ${c}` : ' bilan tanishing.'}`,
    },
    trialEnd: {
      title: 'Sinov muddati ertaga tugaydi',
      body: (c) => `Barcha savollar va tahlil ochiq qolishi uchun Pro obunani rasmiylashtiring${c ? `: ${c}` : '.'}`,
    },
    expired: {
      title: 'Pro obunangiz tugadi',
      body: (c) => `Uzaytirsangiz to'liq baza va tahlil qaytadi${c ? `. Aloqa: ${c}` : '.'}`,
    },
    referralEnd: {
      title: "⏳ -50% do'st chegirmangiz ertaga tugaydi!",
      body: (c) => `Do'stingiz sovg'a qilgan chegirma kuyib ketmasdan Pro obunani faollashtiring${c ? `: ${c}` : '.'}`,
    },
  },
  ru: {
    welcome: {
      title: 'Zehin — добро пожаловать',
      body: (c) => `Ваш план подготовки готов. Узнайте о подписке Pro${c ? `: ${c}` : '.'}`,
    },
    trialEnd: {
      title: 'Пробный период заканчивается завтра',
      body: (c) => `Оформите подписку Pro, чтобы сохранить доступ ко всем вопросам и разбору${c ? `: ${c}` : '.'}`,
    },
    expired: {
      title: 'Подписка Pro закончилась',
      body: (c) => `Продлите, чтобы вернуть полную базу и разбор${c ? `. Связь: ${c}` : '.'}`,
    },
    referralEnd: {
      title: '⏳ Ваша скидка -50% сгорает завтра!',
      body: (c) => `Успейте активировать подписку Pro со скидкой друга${c ? `: ${c}` : '.'}`,
    },
  },
  en: {
    welcome: {
      title: 'Welcome to Zehin',
      body: (c) => `Your study plan is ready. Learn about Pro${c ? `: ${c}` : '.'}`,
    },
    trialEnd: {
      title: 'Your trial ends tomorrow',
      body: (c) => `Get Pro to keep access to every question and the analysis${c ? `: ${c}` : '.'}`,
    },
    expired: {
      title: 'Your Pro subscription ended',
      body: (c) => `Renew to bring back the full question base and analysis${c ? `. Contact: ${c}` : '.'}`,
    },
    referralEnd: {
      title: '⏳ Your -50% friend discount expires tomorrow!',
      body: (c) => `Activate Pro before your friend referral discount expires${c ? `: ${c}` : '.'}`,
    },
  },
};

// Push matnidagi aloqa manzili — SMS qatlami bilan BITTA manba (SMS_CONTACT)
const CONTACT = process.env.SMS_CONTACT || 't.me/zehinuz';

let dbInstance = null;

function getDb() {
  if (!dbInstance) {
    if (getApps().length === 0) {
      let serviceAccountStr = process.env.FIREBASE_SERVICE_ACCOUNT || '{}';
      let serviceAccount;
      try {
        serviceAccount = JSON.parse(serviceAccountStr);
      } catch (e) {
        serviceAccount = JSON.parse(Buffer.from(serviceAccountStr, 'base64').toString());
      }
      initializeApp({ credential: cert(serviceAccount) });
    }
    dbInstance = getFirestore();
  }
  return dbInstance;
}

export default async function handler(req, res) {
  const db = getDb();

  // ── Xavfsizlik tekshiruvi — DENY BY DEFAULT ──
  // 1) Vercel Cron yoki qo'lda CRON_SECRET bilan chaqiruv
  // 2) Platforma adminining tasdiqlangan Firebase ID tokeni (AdminPage dan qo'lda ishga tushirish uchun)
  let authorized = verifySecret(extractSecret(req), process.env.CRON_SECRET);
  if (!authorized) {
    const bearer = extractBearer(req);
    if (bearer && bearer.includes('.')) {
      try {
        const decoded = await getAuth().verifyIdToken(bearer);
        if (decoded?.email && PLATFORM_ADMIN_EMAILS.includes(decoded.email)) {
          authorized = true;
        } else if (decoded?.uid) {
          const uSnap = await db.collection('users').doc(decoded.uid).get();
          if (uSnap.exists && uSnap.data()?.role === 'admin') authorized = true;
        }
      } catch {
        authorized = false;
      }
    }
  }
  if (!authorized) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const dryRun = req.query?.dry === '1';
  const now = new Date();
  const results = {
    premiumExpired: 0,
    remindersSent: 0,
    // Bepul oy eslatmasi to'lagan odamga yuborilmadi (pastdagi A bloki)
    remindersSkippedPaid: 0,
    discountsCleared: 0,
    shortIdsAssigned: 0,
    // Push kanalining kesimi — `granted`/`denied`/`default` mijoz yozadigan
    // `users/{uid}.pushPerm` dan, `tokens` esa haqiqatan token bor hisoblardan.
    push: { granted: 0, denied: 0, default: 0, unknown: 0, tokens: 0, errored: 0 },
    notify: {
      queued: { welcome: 0, trialEnd: 0, expired: 0, referralEnd: 0 },
      // Kanal bo'yicha taqsimot — push va telegram bepul, sms pullik
      channel: { push: 0, telegram: 0, sms: 0 },
      skipped: { noChannel: 0, optOut: 0, alreadySent: 0, capped: 0 },
      pushSent: 0,
      telegramSent: 0,
      smsSent: 0,
      failed: 0,
      smsProvider: activeProvider(),
      smsParts: 0,       // taxminiy SMS bo'laklari — YAGONA pullik ko'rsatkich
    },
    errors: [],
  };

  // Navbat skanerlash davomida yig'iladi, yuborish esa OXIRIDA bo'ladi:
  // shunda Firestore o'qishi FCM/provayder javobini kutib turmaydi va butun
  // navbat bitta joyda cheklanadi/hisoblanadi.
  /** @type {Array<{uid:string, kind:string, flag:object, channel:'push'|'sms', tokens?:string[], title?:string, body?:string, phone?:string, text?:string}>} */
  const queue = [];
  // Bir ishga tushishda bitta odam KO'PI BILAN BITTA xabar oladi. Chegara holat:
  // 1-2 kunlik promo bilan Pro olgan yangi foydalanuvchining obunasi aynan
  // xush kelibsiz oynasida tugaydi — o'shanda ikkala shart ham bajarilib,
  // ikkita xabar ketardi.
  const queuedUids = new Set();

  // Yurish BOSHLANGANI izi — asosiy ishdan OLDIN yoziladi. Cron yarim yo'lda
  // uzilsa (60s limiti) hujjatda `startedAt` bor, `finishedAt` esa eski
  // bo'lib qoladi: panel aynan shundan "uzilib qolgan" holatni taniydi.
  // Quruq rejim hech narsa yozmaydi — uning shartnomasi "faqat O'QIYDI".
  if (!dryRun) await cronHeartbeat(db, 'daily', { startedAt: now.toISOString() });
  const tgBotToken = await resolveAuthBotToken(db).catch(() => '');

  /**
   * Navbatga qo'shish — kanal tanlash va barcha umumiy tekshiruvlar shu yerda.
   *
   * KANAL TARTIBI: push (bepul) → SMS (pullik, faqat token bo'lmasa va
   * SMS_ENABLED=1 bo'lsa). Ikkalasi ham yo'q bo'lsa `noChannel` deb sanaladi
   * va bayroq QO'YILMAYDI — odam keyinroq push yoqsa, xabarni o'shanda oladi.
   *
   * `flag` — xabar haqiqatan ketgandan KEYIN `users/{uid}` ga yoziladigan
   * takrorlanmaslik bayrog'i (oldindan emas: yozib qo'yib yubormaslikdan
   * ko'ra, yuborib yozolmaslik afzal — birinchisida odam xabarni umuman
   * olmaydi va buni hech kim sezmaydi).
   */
  const queueNotify = (uid, data, kind, flag) => {
    if (queuedUids.has(uid)) { results.notify.skipped.alreadySent++; return; }
    // Yagona opt-out — kanaldan QAT'I NAZAR. Foydalanuvchi "obuna xabarlarini
    // istamayman" deydi, "SMS emas, push bo'lsin" demaydi.
    if (data.billingNotifyOptOut === true) { results.notify.skipped.optOut++; return; }
    if (queue.length >= NOTIFY_MAX_PER_RUN) { results.notify.skipped.capped++; return; }

    const tokens = Array.isArray(data.fcmTokens) ? data.fcmTokens.filter(Boolean) : [];
    const tgChatId = (tgBotToken && !data.telegramBotBlocked && data.telegramId) ? String(data.telegramId) : null;
    const lang = PUSH_TEXT[data.pushLang] ? data.pushLang : 'uz';
    const tpl = PUSH_TEXT[lang][kind];

    if (tokens.length > 0) {
      // Play ilovasidan ro'yxatdan o'tgan tokenga tashqi to'lov kanalini
      // YUBORMAYMIZ — matn ilova ichidagi /premium ekraniga yo'naltiradi.
      const contact = data.pushIsPlay === true ? '' : CONTACT;
      queue.push({ uid, kind, flag, channel: 'push', tokens, tgChatId, title: tpl.title, body: tpl.body(contact) });
      results.notify.channel.push++;
    } else if (tgChatId) {
      // Web-Push yo'q qurilmalarda (iOS, Telegram/Instagram brauzeri) 100% bepul Telegram Bot kanali!
      queue.push({ uid, kind, flag, channel: 'telegram', tgChatId, title: tpl.title, body: tpl.body(CONTACT) });
      results.notify.channel.telegram++;
    } else if (isSmsEnabled() && typeof SMS_TEXT[kind] === 'function') {
      const phone = normalizePhone(data.phone);
      if (!phone) { results.notify.skipped.noChannel++; return; }
      const text = SMS_TEXT[kind]();
      queue.push({ uid, kind, flag, channel: 'sms', phone, text });
      results.notify.channel.sms++;
      results.notify.smsParts += segments(text);
    } else {
      // Push va Telegram yo'q, SMS esa o'chiq — hozircha yetkazib bo'lmaydi.
      results.notify.skipped.noChannel++;
      return;
    }

    queuedUids.add(uid);
    results.notify.queued[kind]++;
  };

  try {

    // ═══ 1. PREMIUM MUDDATI TEKSHIRUVI ═══
    //
    // ⚠️ AUDIT 2026-08-06, T-1 BAND — bu yerda `premiumPlan === 'paid'` bo'lgan
    // obunalar ATAYLAB o'tkazib yuborilardi ("to'langan premium — tegmaymiz").
    // Natijada to'langan obuna SERVERDA hech qachon tugamasdi, mijoz esa uni
    // o'zi tugata olmasdi: AuthContext.jsx:241 `{isPremium:false}` yozishga
    // urinadi, lekin `isPremium`/`premiumPlan` firestore.rules'dagi
    // protectedUserFields() ro'yxatida (audit 2026-08-05, 1-band) → yozuv rad
    // etiladi va `.catch(console.warn)` bilan jimgina yutiladi.
    //
    // Oqibati: `users/{uid}.isPremium` abadiy `true` qolardi →
    // firestore.rules `hasContentAccess()` va api/get-questions.js ikkalasi ham
    // ruxsat berardi → bir oy to'lagan odam ~45k savollik bazani MANGU olardi.
    //
    // Endi muddat manbai bitta: `premiumExpire`. To'lov, promo va admin — uchalasi
    // ham bir xil qoidaga bo'ysunadi (AuthContext.jsx:235 dagi izoh shuni aytadi).
    // MUDDATSIZ obuna (`durationMonths: 999` → `premiumExpire: null`) quyidagi
    // `if (data.premiumExpire)` guard'i tufayli TEGILMAYDI — mavjud "Cheksiz Pro"
    // egalari buzilmaydi.
    const premiumUsers = await db.collection('users')
      .where('isPremium', '==', true)
      .get();

    // Yozuvlar PARTIYALAB bajariladi: istisno olib tashlangach birinchi ishga
    // tushishda ancha yig'ilib qolgan muddati o'tgan obunalar bir vaqtda
    // tuzatiladi — ketma-ket `await` bo'lsa Vercel funksiyasi timeout'ga tushardi.
    //
    // commit XATOSI butun cron'ni to'xtatmaydi: u ushlanadi va `results.errors`ga
    // yoziladi, keyingi partiya davom etadi. Aks holda bitta o'chirilgan hujjat
    // 2- va 3-bosqichni (eslatmalar, chegirma tozalash) ham yiqitardi.
    // Hisoblagich FAQAT muvaffaqiyatli commit'dan keyin oshadi.
    let batch = db.batch();
    let pendingIds = [];
    const flush = async () => {
      if (pendingIds.length === 0) return;
      const count = pendingIds.length;
      const firstId = pendingIds[0];
      // ?dry=1 — butun cron FAQAT O'QIYDI. SMS navbatini xavfsiz ko'rish uchun
      // shart: aks holda oldindan ko'rish paytida obunalar tugatilib, keyingi
      // HAQIQIY ishga tushishda bu odamlar `isPremium == true` so'roviga
      // tushmasdi va win-back SMS'i butunlay yo'qolardi.
      if (dryRun) { batch = db.batch(); pendingIds = []; return; }
      try {
        await batch.commit();
        results.premiumExpired += count;
      } catch (e) {
        results.errors.push(`Expire partiyasi (${count} ta, ${firstId}...): ${e.message}`);
      }
      batch = db.batch();
      pendingIds = [];
    };

    for (const userDoc of premiumUsers.docs) {
      const data = userDoc.data();

      // premiumExpire bormi va o'tganmi? (null = muddatsiz → tegilmaydi)
      if (!data.premiumExpire) continue;

      const expDate = new Date(data.premiumExpire);
      // Buzilgan sana satri → Invalid Date → taqqoslash false → o'tkazib yuboriladi.
      // Noaniq holatda obunani O'CHIRMAYMIZ (to'lagan odamni jazolamaslik).
      if (!(expDate < now)) continue;

      batch.update(userDoc.ref, {
        isPremium: false,
        premiumPlan: 'expired',
      });
      pendingIds.push(userDoc.id);

      // ── Win-back SMS ──
      // Aynan shu lahza — obuna tugagan kun. Bu so'rov `isPremium == true`
      // bo'yicha, ya'ni hujjat bir marta tushadi va keyin bayroq almashadi;
      // shunga qaramay `notifyExpiredFor` ni saqlaymiz, chunki foydalanuvchi
      // qayta obuna bo'lib yana tugatsa YANGI muddat bo'yicha yana bir marta
      // yuborilishi kerak (bir xil sanaga ikki marta emas).
      if (data.notifyExpiredFor === data.premiumExpire) {
        results.notify.skipped.alreadySent++;
      } else {
        queueNotify(userDoc.id, data, 'expired', { notifyExpiredFor: data.premiumExpire });
      }

      if (pendingIds.length >= 400) await flush();
    }
    await flush();

    // ═══ 2. ESLATMA YUBORISH ═══
    // Masshtab: barcha foydalanuvchini bir vaqtda xotiraga YUKLAMAYMIZ — 500 tadan
    // sahifalab o'qiymiz (aks holda o'n minglab user'da Vercel funksiyasi OOM/timeout bo'lardi).
    // Har foydalanuvchi bo'yicha mantiq aynan o'zgarishsiz.
    const USER_PAGE = 500;
    let lastUserDoc = null;
    while (true) {
      let uq = db.collection('users').orderBy('__name__').limit(USER_PAGE);
      if (lastUserDoc) uq = uq.startAfter(lastUserDoc);
      const usersBatch = await uq.get();
      if (usersBatch.empty) break;

      const pendingReminders = [];
      for (const userDoc of usersBatch.docs) {
        const data = userDoc.data();
        const userId = userDoc.id;

        // ── 0. Qisqa ID xavfsizlik to'ri ──
        // ID birlamchi ravishda ro'yxatdan o'tishda beriladi
        // (api/notify-admin.js?action=register). Agar o'sha lahzada tarmoq
        // uzilgan yoki endpoint yiqilgan bo'lsa, hisob ID'siz qolardi va
        // ilgari buni FAQAT foydalanuvchining qaytishi tuzatardi — qaytmagan
        // 17 kishi ID'siz qolgani shundan (2026-08-14 tekshiruvi).
        // Endi kechasi shu yerda to'ldiriladi. Hujjatlar baribir o'qilyapti,
        // ya'ni qo'shimcha o'qish YO'Q; yozuv esa faqat ID yo'qlarda.
        // Serverless 10-15 soniyalik limitga urilmaslik uchun bir yurishda ko'pi bilan 25 ta hisob.
        if ((!data.shortId || !isAsciiReferralCode(data.referralCode)) && results.shortIdsAssigned < 25) {
          try {
            if (!dryRun) {
              if (!data.shortId) await ensureShortIdAdmin(db, userId);
              if (!isAsciiReferralCode(data.referralCode)) await ensureReferralCodeAdmin(db, userId, data.displayName || '');
            }
            results.shortIdsAssigned++;
          } catch (e) {
            results.errors.push(`shortId/refCode ${userId}: ${e.message}`);
          }
        }

        // ── 0b. Push kanalining HOLATI (2026-08-19) ──
        // NEGA: 357 hisobning hech birida `fcmTokens` yo'q edi va sababni
        // aytadigan raqam yo'q edi. Mijoz endi ruxsat holatini hujjatga
        // yozadi (src/services/push.js `recordPushState`), bu yerda esa u
        // sanaladi — hujjatlar baribir o'qilyapti, ya'ni QO'SHIMCHA O'QISH
        // YO'Q. Panelda ko'rinadi: "so'ralmagan" ko'p bo'lsa oyna chiqmayapti,
        // "bloklangan" ko'p bo'lsa ruxsat berilmayapti (TWA sozlamasi).
        const perm = data.pushPerm || 'unknown';
        if (results.push[perm] != null) results.push[perm]++;
        else results.push.unknown++;
        if (Array.isArray(data.fcmTokens) && data.fcmTokens.length) results.push.tokens++;
        if (data.pushLastError) results.push.errored++;

        // Ro'yxatdan o'tgandan beri o'tgan kunlar — quyidagi uchta blok ham
        // shundan foydalanadi, shuning uchun bir marta hisoblanadi.
        const createdAt = data.createdAt
          ? (data.createdAt?.toDate ? data.createdAt.toDate() : new Date(data.createdAt))
          : null;
        const daysSinceReg = createdAt && !isNaN(createdAt.getTime())
          ? Math.floor((now - createdAt) / 86400000)
          : null;

        // A. Referral bepul oyi tugashiga 3 kun qolganlar
        if (data.freeMonthExpire && !data.reminderSent) {
          const freeEnd = new Date(data.freeMonthExpire);
          const daysToExpire = Math.ceil((freeEnd - now) / 86400000);

          // ⚠️ 2026-09-04: shart faqat `freeMonthExpire` ga qarardi, obunaga
          // EMAS. Bepul oyi tugashidan oldin PULLIK Pro olgan odam ham
          // "obunani yangilang" xabarini olardi — u allaqachon to'lagan va
          // bepul oy tugashi unga hech narsani yopmaydi.
          //
          // Bayroq ATAYLAB qo'yilmaydi (`reminderSent` tegilmaydi): obunasi
          // shu uch kun ichida bekor bo'lsa, eslatma o'shanda O'RINLI bo'lib
          // qoladi va odam navbatdan tushib ketmaydi — win-back navbatidagi
          // bilan bir xil naqsh.
          const coveredAfterFreeMonth = data.isPremium === true
            && (!data.premiumExpire || new Date(data.premiumExpire) > freeEnd);

          const inWindow = daysToExpire <= 3 && daysToExpire > 0;

          if (inWindow && coveredAfterFreeMonth) {
            results.remindersSkippedPaid++;
          } else if (inWindow) {
            pendingReminders.push({
              label: 'Reminder',
              userId,
              userRef: userDoc.ref,
              flag: { reminderSent: true },
              notif: {
                type: 'premium_expiring',
                title: '⏰ Bepul Premium tugamoqda!',
                message: `Sizning bepul Premium muddatingiz ${daysToExpire} kunda tugaydi. Cheksiz davom etish uchun obunani yangilang!`,
                read: false,
                date: now.toISOString(),
                createdAt: now.toISOString(),
              },
            });
          }
        }

        // B. Trial tugashiga 1 kun qolganlar
        if (daysSinceReg !== null && !data.isPremium && !data.trialReminderSent) {
          if (daysSinceReg === FREE_TRIAL_DAYS - 1) {
            const hasRefDisc = effectiveReferralDiscount(data, now) > 0;
            pendingReminders.push({
              label: 'Trial reminder',
              userId,
              userRef: userDoc.ref,
              flag: { trialReminderSent: true },
              notif: {
                type: 'trial_expiring',
                title: '⚡ Sinov muddati ertaga tugaydi!',
                message: hasRefDisc
                  ? "Ertaga sinov muddatingiz tugaydi. Sizda do'stingiz sovg'a qilgan -50% (30 000 so'mgacha) maxsus chegirma ham bor — Pro obunani chegirma bilan faollashtiring!"
                  : 'Ertaga sinov muddatingiz tugaydi. Premium obunani faollashtiring — barcha funksiyalar cheksiz!',
                read: false,
                date: now.toISOString(),
                createdAt: now.toISOString(),
              },
            });
          }
        }

        // B2. 9-kun: Do'st sovg'a qilgan 10 kunlik -50% chegirma ertaga kuyishidan ogohlantirish!
        if (
          daysSinceReg !== null
          && !data.isPremium
          && daysSinceReg === REFERRAL_DISCOUNT_DAYS - 1
          && effectiveReferralDiscount(data, now) > 0
        ) {
          if (!data.referralExpiryReminderSent) {
            pendingReminders.push({
              label: 'Referral discount expiry reminder',
              userId,
              userRef: userDoc.ref,
              flag: { referralExpiryReminderSent: true },
              notif: {
                type: 'referral_discount_expiring',
                title: "⏳ -50% do'st chegirmangiz ertaga tugaydi!",
                message: "Do'stingiz sovg'a qilgan 1 oylikda -50% (yirik paketlarda -30 000 so'm) chegirma ertaga kuyadi. Ulgurib Pro obunani faollashtiring!",
                read: false,
                date: now.toISOString(),
                createdAt: now.toISOString(),
              },
            });
          }
          if (!data.notifyReferralEndSent) {
            queueNotify(userId, data, 'referralEnd', { notifyReferralEndSent: true });
          }
        }

        // ── C. Xush kelibsiz SMS (ro'yxatdan 1-2 kun keyin) ──
        // Ro'yxatdan o'tgan ZAHOTI emas: birinchi kun odam ilovani ko'rib
        // chiqadi, sotuv xabari o'sha payt bezovta qiladi. Ikkinchi kuni esa
        // qiziqish saqlanib, kanal kerak bo'ladi. Pro'si borlarga
        // yuborilmaydi — ular uchun bu shunchaki shovqin.
        if (
          daysSinceReg !== null
          && !data.isPremium
          && daysSinceReg >= WELCOME_WINDOW[0]
          && daysSinceReg <= WELCOME_WINDOW[1]
        ) {
          if (data.notifyWelcomeSent) results.notify.skipped.alreadySent++;
          else queueNotify(userId, data, 'welcome', { notifyWelcomeSent: true });
        }

        // ── D. Sinov muddati ertaga tugaydi (SMS) ──
        // Ilova ichidagi B bloki bilan bir lahza, lekin ALOHIDA bayroq bilan:
        // biri yozilmay qolsa ikkinchisi baribir ishlashi kerak.
        if (
          daysSinceReg !== null
          && !data.isPremium
          && daysSinceReg === FREE_TRIAL_DAYS - 1
        ) {
          if (data.notifyTrialSent) results.notify.skipped.alreadySent++;
          else queueNotify(userId, data, 'trialEnd', { notifyTrialSent: true });
        }
      }

      if (pendingReminders.length > 0) {
        if (dryRun) {
          results.remindersSent += pendingReminders.length;
        } else {
          await runInChunks(pendingReminders, CONCURRENCY, async (r) => {
            try {
              await Promise.all([
                db.collection('users').doc(r.userId).collection('notifications').add(r.notif),
                r.userRef.update(r.flag),
              ]);
              results.remindersSent++;
            } catch (e) {
              results.errors.push(`${r.label} ${r.userId}: ${e.message}`);
            }
          });
        }
      }

      lastUserDoc = usersBatch.docs[usersBatch.docs.length - 1];
      if (usersBatch.size < USER_PAGE) break;
    }

    // ═══ 3. CHEGIRMA MUDDATI TOZALASH ═══
    const discountUsers = await db.collection('users')
      .where('referralDiscount', '>', 0)
      .get();

    let discountBatch = db.batch();
    let discountPendingCount = 0;
    const flushDiscounts = async () => {
      if (discountPendingCount === 0) return;
      const count = discountPendingCount;
      if (dryRun) {
        results.discountsCleared += count;
        discountBatch = db.batch();
        discountPendingCount = 0;
        return;
      }
      try {
        await discountBatch.commit();
        results.discountsCleared += count;
      } catch (e) {
        results.errors.push(`Discount batch (${count}): ${e.message}`);
      }
      discountBatch = db.batch();
      discountPendingCount = 0;
    };

    for (const userDoc of discountUsers.docs) {
      const data = userDoc.data();

      // Muddat qoidasi YAGONA joyda — api/_referralDiscount.js. Narx
      // hisoblashda (PremiumModal, payment-webhook) muddat o'sha yerda
      // tekshiriladi, ya'ni bu blok faqat bazani tartibga keltiradi.
      // ⚠️ Eski shart (`daysSinceReg >= 10`) muddatsiz ESKI hisoblarni ham
      // o'chirardi — cron tiklangan kuni va'da qilingan chegirmalar birdaniga
      // yo'qolardi. `createdAt` siz hujjatga avvalgidek tegilmaydi.
      if (effectiveReferralDiscount(data, now) === 0) {
        discountBatch.update(userDoc.ref, {
          referralDiscount: 0,
          discountExpired: true,
          discountExpiredAt: now.toISOString(),
        });
        discountPendingCount++;
        if (discountPendingCount >= 400) await flushDiscounts();
      }
    }
    await flushDiscounts();

    // ═══ 4. NAVBATNI YUBORISH ═══
    // Skanerlash tugagach — bitta joyda. Bayroq FAQAT xabar qabul qilingandan
    // keyin yoziladi: aks holda FCM/provayder ishlamay turgan kuni hamma
    // bayroq qo'yilib, odamlar xabarni umuman olmasdi.
    if (queue.length > 0 && !dryRun) {
      const pushItems = queue.filter(q => q.channel === 'push');
      const tgItems = queue.filter(q => q.channel === 'telegram');
      const smsItems = queue.filter(q => q.channel === 'sms');

      const sendViaTelegramHelper = async (item) => {
        const isWelcome = item.kind === 'welcome';
        const tgRes = await sendTelegramBotNotification(tgBotToken, item.tgChatId, {
          title: item.title,
          body: item.body,
          buttonText: isWelcome ? '🚀 Shaxsiy rejani ochish →' : "💎 Pro obunani ko'rish →",
          path: isWelcome ? '/dashboard' : '/premium',
          includeOptOutHint: true,
        });
        if (tgRes.ok) {
          results.notify.telegramSent++;
          await db.collection('users').doc(item.uid).update(item.flag);
          return true;
        }
        if (tgRes.blocked) {
          await db.collection('users').doc(item.uid).update({ telegramBotBlocked: true }).catch(() => {});
        }
        return false;
      };

      // ── Push (token rad etilsa va tgChatId bo'lsa — avtomatik Telegram zaxirasi!) ──
      if (pushItems.length > 0) {
        const messaging = getMessaging();
        await runInChunks(pushItems, CONCURRENCY, async (item) => {
          try {
            let ok = 0;
            for (let i = 0; i < item.tokens.length; i += FCM_BATCH) {
              const resp = await messaging.sendEachForMulticast({
                tokens: item.tokens.slice(i, i + FCM_BATCH),
                notification: { title: item.title, body: item.body },
                data: { link: '/premium' },
                webpush: { fcmOptions: { link: '/premium' } },
              });
              ok += resp.successCount;
            }
            if (ok > 0) {
              results.notify.pushSent++;
              await db.collection('users').doc(item.uid).update(item.flag);
            } else if (item.tgChatId && tgBotToken) {
              const sentTg = await sendViaTelegramHelper(item);
              if (!sentTg) results.notify.failed++;
            } else {
              results.notify.failed++;
            }
          } catch (e) {
            results.notify.failed++;
            if (results.errors.length < 40) results.errors.push(`Push ${item.uid}: ${e.message}`);
          }
        });
      }

      // ── Telegram Bot (bepul, iOS/WebView uchun 100% yetib boruvchi kanal) ──
      if (tgItems.length > 0 && tgBotToken) {
        await runInChunks(tgItems, 10, async (item) => {
          try {
            const sentTg = await sendViaTelegramHelper(item);
            if (!sentTg) results.notify.failed++;
          } catch (e) {
            results.notify.failed++;
            if (results.errors.length < 40) results.errors.push(`TG ${item.uid}: ${e.message}`);
          }
        });
      }

      // ── SMS (pullik zaxira — faqat Push va Telegram yo'qlar uchun) ──
      if (smsItems.length > 0) {
        const r = await sendQueue(smsItems, {
          onSent: (item) => db.collection('users').doc(item.uid).update(item.flag),
        });
        results.notify.smsSent = r.sent;
        results.notify.failed += r.failed;
        results.notify.smsProvider = r.provider;
        if (r.errors.length) results.errors.push(...r.errors.map(e => `SMS ${e}`));
      }
    }

    // ═══ 5. KUNLIK METRIKA (o'sish tarixi) ═══
    //
    // NEGA: shu paytgacha platformada "kecha nechta odam kirdi?" degan savolga
    // javob beradigan JOY YO'Q edi. Cron har kuni hamma narsani hisoblardi,
    // lekin natijani faqat HTTP javobida qaytarib yuborardi — u esa hech
    // qayerda saqlanmasdi. Admin paneli faqat "hozirgi jami"ni ko'rsatadi,
    // ya'ni o'sish ham, pasayish ham ko'rinmasdi.
    //
    // NARXI: 10 ta agregatsiya so'rovi = ~10 O'QISH/kun. Hujjatlarning o'zi
    // yuklanmaydi. Bir yillik tarix ham 365 ta kichik hujjat — bepul rejaning
    // 1 GiB xotirasida sezilmaydi.
    //
    // MANBA: faollik `userStats.lastActiveAt` da (mijoz test yakunlaganda
    // yozadi). `users.lastActiveAt` ham bor, lekin u kuniga bir marta
    // yangilanadi va faqat admin ro'yxati uchun — o'lchov uchun asosiy manba
    // shu yerdagisi.
    try {
      const dayKey = new Date(now.getTime() + 5 * 3600000).toISOString().slice(0, 10); // Toshkent kuni
      const since = (d) => new Date(now.getTime() - d * 86400000).toISOString();
      const users = db.collection('users');
      const stats = db.collection('userStats');

      const num = (p) => p.then(s => s.data().count).catch(() => null);
      const [
        total, premium, dau, wau, newToday, newWeek,
        activated, paidActive, paymentsTotal, paymentsToday,
      ] = await Promise.all([
        num(users.count().get()),
        num(users.where('isPremium', '==', true).count().get()),
        num(stats.where('lastActiveAt', '>=', since(1)).count().get()),
        num(stats.where('lastActiveAt', '>=', since(7)).count().get()),
        num(users.where('createdAt', '>=', new Date(now.getTime() - 86400000)).count().get()),
        num(users.where('createdAt', '>=', new Date(now.getTime() - 7 * 86400000)).count().get()),
        // ── Voronka ──
        // `activated` — kamida bir marta test yechganlar. `userStats/{uid}`
        // hujjati AYNAN shunda yaratiladi (AppContext birinchi saqlashda),
        // ya'ni bu "ro'yxatdan o'tib, lekin hech narsa qilmagan" hisoblarni
        // ajratadigan eng arzon ko'rsatkich: 1 ta so'rov.
        num(stats.count().get()),
        // Haqiqiy PUL to'lagan obunalar (promo/admin bergan Pro emas).
        num(users.where('premiumPlan', '==', 'paid').count().get()),
        num(db.collection('payments').count().get()),
        // payments.createdAt — ISO satr (api/payment-webhook.js:308)
        num(db.collection('payments').where('createdAt', '>=', since(1)).count().get()),
      ]);

      // ── TUSHUM, SO'MDA (ADMIN UX AUDIT 2026-08-18, A-2) ──────────────
      //
      // Yuqoridagi ikki ko'rsatkich `.count()` — ya'ni TRANZAKSIYALAR SONI.
      // Panelda "bugun necha so'm tushdi?" degan savolga javob beradigan
      // birorta raqam YO'Q edi: 12 ta to'lov 12 x 29 000 ham, 12 x 199 000
      // ham bo'lishi mumkin — farqi ko'rinmasdi.
      //
      // Summani agregatsiya so'rovi bilan olib bo'lmaydi (Firestore `sum()`
      // faqat ba'zi muhitlarda), shuning uchun 30 kunlik muvaffaqiyatli
      // to'lovlar O'QILADI va yig'iladi. Narxi = shu davrdagi to'lovlar soni,
      // ya'ni o'nlab o'qish — kunlik kvota oldida sezilmaydi.
      //
      // Bugungi summa SHU TO'PLAMDAN hisoblanadi — qo'shimcha so'rov yo'q.
      let paymentsSumToday = null;
      let paymentsSum30d = null;
      let paymentsCount30d = null;
      try {
        const since30 = since(30);
        const since1 = since(1);
        const paidSnap = await db.collection('payments')
          .where('createdAt', '>=', since30)
          .get();
        let s30 = 0, s1 = 0, c30 = 0;
        paidSnap.forEach(d => {
          const p = d.data();
          if (p.status !== 'success') return;
          const amt = Number(p.paidAmount);
          if (!Number.isFinite(amt) || amt <= 0) return;
          s30 += amt;
          c30 += 1;
          if (p.createdAt >= since1) s1 += amt;
        });
        paymentsSum30d = s30;
        paymentsSumToday = s1;
        paymentsCount30d = c30;
      } catch (e) {
        // Indeks yo'q bo'lsa ham qolgan metrika yozilaveradi.
        results.errors.push(`Tushum yig'indisi: ${e.message}`);
      }

      results.metrics = {
        date: dayKey,
        total, premium, dau, wau, newToday, newWeek,
        activated, paidActive, paymentsTotal, paymentsToday,
        paymentsSumToday, paymentsSum30d, paymentsCount30d,
        // Push kanali — yuqoridagi foydalanuvchi siklida sanalgan
        // (qo'shimcha so'rov yo'q).
        pushTokens: results.push.tokens,
        pushGranted: results.push.granted,
        pushDenied: results.push.denied,
        pushUnasked: results.push.default,
        pushUnknown: results.push.unknown,
      };

      if (!dryRun) {
        // `merge: true` — bir kunda ikki marta ishga tushsa (qayta urinish)
        // hujjat qayta yozilmasin, to'ldirilsin.
        await db.collection('metrics').doc(dayKey).set({
          ...results.metrics,
          premiumExpired: results.premiumExpired,
          notifyPush: results.notify.pushSent,
          notifySms: results.notify.smsSent,
          updatedAt: now.toISOString(),
        }, { merge: true });

        // Asosiy vazifalar (obunalar, ID'lar va kunlik metrika) muvaffaqiyatli saqlandi.
        // Serverless timeout xavfini oldini olish uchun yurish tugaganini darhol qayd etamiz.
        await cronHeartbeat(db, 'daily', {
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - now.getTime(),
          ok: results.errors.length === 0,
          errors: results.errors.length,
          shortIdsAssigned: results.shortIdsAssigned,
          premiumExpired: results.premiumExpired,
          notifySent: results.notify.pushSent + results.notify.smsSent,
        });
      }
    } catch (e) {
      // Metrika — ikkinchi darajali. Yiqilsa cron'ning asosiy ishi (obuna
      // muddati, eslatmalar) allaqachon bajarilgan bo'ladi.
      results.errors.push(`Metrika: ${e.message}`);
    }

    // ═══ 5b. SAVOL STATISTIKASI (ADMIN UX AUDIT 2026-08-18, A-1) ═══
    //
    // NEGA: shu paytgacha "qaysi savolda ko'p xato qilinyapti?" degan savolga
    // javob beradigan ma'lumot YO'Q edi. Buzuq savol faqat kimdir shikoyat
    // qilsagina topilardi — ya'ni moderatsiya sof reaktiv edi.
    //
    // MANBA: `answerEvents` — mijoz test yakunida yozadigan bitta hujjat
    // (src/context/AppContext.jsx). Bu yerda ular savol bo'yicha yig'iladi va
    // XOM YOZUV O'CHIRILADI: kolleksiya doim kichik qoladi, shaxsiy ma'lumot
    // to'planib qolmaydi.
    //
    // O'QISHSIZ YANGILASH: mavjud `questionStats` hujjatlari O'QILMAYDI —
    // `FieldValue.increment()` ishlatiladi. Ya'ni narx = faqat yozuv.
    // Xotirada avval yig'iladi, shuning uchun bitta savol bir necha testda
    // uchrasa ham unga BITTA yozuv ketadi.
    //
    // CHEGARA: bir yugurishda ko'pi bilan EVENT_LIMIT hujjat. Qolgani keyingi
    // kuni ishlanadi — yozuv kvotasi (bepul: 20 000/kun) portlab ketmasin.
    try {
      const EVENT_LIMIT = 150;
      const evSnap = await db.collection('answerEvents').limit(EVENT_LIMIT).get();

      if (!evSnap.empty) {
        // qid -> { shown, correct, wrong, msSum, msCount, picks: {idx: n} }
        const agg = new Map();
        for (const d of evSnap.docs) {
          const log = d.data().log;
          if (!Array.isArray(log)) continue;
          for (const e of log) {
            const qid = e && e.qid;
            if (typeof qid !== 'string' || !qid) continue;
            let a = agg.get(qid);
            if (!a) { a = { shown: 0, correct: 0, wrong: 0, msSum: 0, msCount: 0, picks: {} }; agg.set(qid, a); }
            a.shown++;
            if (e.ok) a.correct++; else a.wrong++;
            const ms = Number(e.ms);
            if (Number.isFinite(ms) && ms > 0) { a.msSum += ms; a.msCount++; }
            const pick = Number(e.pick);
            if (Number.isInteger(pick) && pick >= 0 && pick < 10) {
              a.picks[pick] = (a.picks[pick] || 0) + 1;
            }
          }
        }

        if (!dryRun && agg.size > 0) {
          // Firestore batch chegarasi 500 amal.
          const entries = [...agg.entries()];
          for (let i = 0; i < entries.length; i += 400) {
            const batch = db.batch();
            for (const [qid, a] of entries.slice(i, i + 400)) {
              const upd = {
                shown: FieldValue.increment(a.shown),
                correct: FieldValue.increment(a.correct),
                wrong: FieldValue.increment(a.wrong),
                msSum: FieldValue.increment(a.msSum),
                msCount: FieldValue.increment(a.msCount),
                lastComputedAt: now.toISOString(),
              };
              // Nuqtali yo'l — massiv emas, map: `increment` massiv elementiga
              // ishlamaydi, map kalitiga esa ishlaydi.
              for (const [idx, n] of Object.entries(a.picks)) {
                upd[`picks.${idx}`] = FieldValue.increment(n);
              }
              batch.set(db.collection('questionStats').doc(qid), upd, { merge: true });
            }
            await batch.commit();
          }

          // Xom yozuvlarni o'chirish — faqat AGREGATLANGANLARINI.
          for (let i = 0; i < evSnap.docs.length; i += 400) {
            const batch = db.batch();
            evSnap.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
            await batch.commit();
          }
        }

        results.questionStats = {
          events: evSnap.size,
          questions: agg.size,
          truncated: evSnap.size === EVENT_LIMIT,
        };
      }
    } catch (e) {
      results.errors.push(`Savol statistikasi: ${e.message}`);
    }

    // ═══ 6. REYTING SNAPSHOT'I (o'qish byudjeti) ═══
    //
    // NEGA: `LeaderboardPage` har foydalanuvchi uchun `orderBy+limit(50)`
    // bajaradi — ya'ni sahifani ochgan HAR KIM 50 ta o'qish sarflaydi. Bu
    // butun ilovadagi eng qimmat amal (qolgan hammasi birgalikda ~8 ta).
    //   400 foydalanuvchi  →   20 000 o'qish/kun
    //  50 000 foydalanuvchi → 2 500 000 o'qish/kun  (~$1.50/kun, eng katta modda)
    //
    // Bu yerda ro'yxat BIR MARTA hisoblanadi va bitta hujjatga yoziladi.
    // Mijoz uni 1 O'QISHDA oladi — 50× arzon.
    //
    // ⚠️ 2026-08-22 GACHA BU TEJASH ISHLAMAGAN. Mijozdagi yaroqlilik oynasi
    // (`LeaderboardPage` → `SNAPSHOT_MAX_AGE`) 30 DAQIQA edi, cron esa kuniga
    // bir marta ishlaydi — ya'ni surat kunning 23.5 soatida «eskirgan» deb
    // tashlanardi va har kim baribir 50 ta hujjat o'qirdi.
    //
    // ENDI oyna 26 SOAT: surat kun bo'yi ishlatiladi. Eskiligi mijozda
    // OCHIQ yoziladi («Yangilangan: 14:00»), ya'ni «reyting qotib qolgandek»
    // muammosi yashirish bilan emas, rostini aytish bilan yechilgan.
    //
    // ⚠️ SHUNING UCHUN BU BLOK ENDI KRITIK: u ishlamay qolsa (yoki `updatedAt`
    // 26 soatdan eskirsa) har foydalanuvchi yana 50 ta o'qishga tushadi.
    // `meta/cronHealth` ni kuzatib turing.
    //
    // Narxi: 3 taxta × 50 hujjat = 150 o'qish/kun. Mijoz tomonda tejaladigan
    // raqam bilan solishtirganda hech narsa.
    try {
      const weekId = getWeekId(now);
      const monthId = getMonthId(now);
      const snapshot = await buildLeaderboardSnapshot(db, { now, weekId, monthId });

      if (!dryRun) {
        await db.collection('settings').doc('leaderboard').set(snapshot);
      }
      results.leaderboard = {
        all: snapshot.boards.all.length,
        weekly: snapshot.boards.weekly.length,
        monthly: snapshot.boards.monthly.length,
        subjects: Object.keys(snapshot.bySubject || {}).length,
      };
    } catch (e) {
      // Reyting — ikkinchi darajali. Yiqilsa mijoz jonli so'rovga tushadi
      // (bugungi xatti-harakat), ya'ni foydalanuvchi hech narsa sezmaydi.
      results.errors.push(`Reyting snapshot: ${e.message}`);
    }

  } catch (err) {
    console.error('Cron job error:', err);
    results.errors.push(`Global: ${err.message}`);
  }

  console.log('Cron daily results:', JSON.stringify(results));

  // Yurish TUGAGANI izi. `errors` — SONI, matni emas: hujjatni admin o'qiydi
  // va xato matnlarida uid/telefon uchrashi mumkin (batafsili Vercel logida).
  if (!dryRun) {
    await cronHeartbeat(db, 'daily', {
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - now.getTime(),
      ok: results.errors.length === 0,
      errors: results.errors.length,
      shortIdsAssigned: results.shortIdsAssigned,
      premiumExpired: results.premiumExpired,
      notifySent: results.notify.pushSent + results.notify.smsSent,
    });
  }

  return res.status(200).json({
    ok: true,
    dryRun,
    timestamp: now.toISOString(),
    ...results,
    // Quruq rejimda navbatning namunasi — kanal, matn va raqam to'g'riligini
    // yuborishdan OLDIN ko'rish uchun.
    ...(dryRun ? {
      notifySample: queue.slice(0, 10).map(q => ({
        kind: q.kind,
        channel: q.channel,
        ...(q.channel === 'push' ? { title: q.title, body: q.body } : { phone: q.phone, text: q.text }),
      })),
    } : {}),
  });
}

