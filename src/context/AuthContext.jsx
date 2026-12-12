import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import localforage from 'localforage';
import { auth, db } from '../firebase';
import {
  signOut,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithCustomToken,
  createUserWithEmailAndPassword,
  deleteUser,
  updateProfile,
  updatePassword,
  setPersistence,
  browserLocalPersistence
} from 'firebase/auth';
import { doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import {
  savePendingReferralCode,
  getReferralCodeFromUrl,
  getPendingReferralCode,
  clearPendingReferralCode,
  applyReferralAfterRegister,
  isAsciiReferralCode,
  FREE_TRIAL_DAYS,
  URGENCY_DAYS,
} from '../services/referral';
import { effectiveReferralDiscount } from '../../api/_referralDiscount.js';
import { getPromoCodeFromUrl, savePendingPromoCode, settlePendingPromoForAccount, clearPendingPromoCode } from '../services/promo';
import { AnalyticsEvents } from '../services/analytics';
import { ensureShortId } from '../utils/shortId';
// Admin panelidagi qidiruv `users/{uid}.searchTokens` massiviga tayanadi
// (utils/userSearch.js). U ISM YOZILADIGAN HAR JOYDA yangilanishi shart —
// aks holda odam ismini o'zgartirgach admin uni topa olmay qoladi.
import { buildUserSearchTokens } from '../utils/userSearch';
import { validatePassword, calculatePasswordStrength } from '../utils/passwordPolicy';
import { disablePushTokenOnLogout } from '../services/push';
import { ADMIN_EMAILS } from '../config';
import {
  cleanUzPhone,
  isValidDisplayName,
  getOrCreateDeviceId,
  getDeviceLabel,
  MAX_ACTIVE_DEVICES,
} from '../utils/phone';

// Synchronously capture and save the referral code on script load
const referralRetryAttemptedUids = new Set();
const referralCodeEnsuredUids = new Set();

try {
  const initialCode = getReferralCodeFromUrl();
  if (initialCode) {
    savePendingReferralCode(initialCode);
    const url = new URL(window.location.href);
    url.searchParams.delete('ref');
    window.history.replaceState({}, '', url.toString());
  }
} catch (e) {
  console.warn("Failed to capture referral code synchronously:", e);
}

// Hamkor havolasi (`?promo=KOD`) — kod shu yerda ilib olinadi, chunki
// foydalanuvchi ro'yxatdan o'tguncha URL yo'qoladi (login → onboarding →
// `/test`). Ilgari havola hech qayerda o'qilmagani uchun hamkor guruhiga
// faqat kodni QO'LDA yozganlar tushardi.
// Kod bu yerda QO'LLANMAYDI — sababi services/promo.js izohida.
try {
  const initialPromo = getPromoCodeFromUrl();
  if (initialPromo) {
    savePendingPromoCode(initialPromo);
    const url = new URL(window.location.href);
    url.searchParams.delete('promo');
    window.history.replaceState({}, '', url.toString());
  }
} catch (e) {
  console.warn("Failed to capture promo code synchronously:", e);
}

// ── Trial status hisoblash funksiyasi ──
//
// EKSPORT (2026-08-31): admin paneli ham shu funksiyadan foydalanadi —
// «So'rovlar» tabida so'rov egasining obuna holati ko'rsatiladi. Nusxa
// mantiq yozilsa, admin ko'rgan holat foydalanuvchi ko'rgan holatdan
// jimgina ajralib ketardi (masalan `premiumPlan === 'paid'` sharti).
export function computeTrialStatus(data) {
  if (!data || typeof data !== 'object') {
    return { status: 'expired', daysLeft: 0, urgencyMs: 0 };
  }
  const now = new Date();
  if (data.isPremium) {
    if (data.premiumExpire) {
      const exp = data.premiumExpire.toDate ? data.premiumExpire.toDate() : new Date(data.premiumExpire);
      if (!Number.isNaN(exp.getTime()) && exp > now) {
        return { status: 'premium', daysLeft: Math.ceil((exp - now) / 86400000), urgencyMs: 0 };
      }
      // premiumExpire muddati tugagan bo'lsa ('paid' bo'lsa ham) pastdagi trial/expired ga o'tadi
    } else {
      // premiumExpire yo'q (null/undefined) — admin / muddatsiz Cheksiz Pro
      return { status: 'premium', daysLeft: 0, urgencyMs: 0 };
    }
  }

  // Referral orqali kelgan (B) — bepul oyi tugamagan bo'lsa cheksiz (legacy holat)
  if (data.referredBy && data.freeMonthExpire) {
    const freeEnd = data.freeMonthExpire.toDate ? data.freeMonthExpire.toDate() : new Date(data.freeMonthExpire);
    if (!Number.isNaN(freeEnd.getTime()) && freeEnd > now) {
      return { status: 'premium', daysLeft: Math.ceil((freeEnd - now) / 86400000), urgencyMs: 0 };
    }
  }

  // createdAt yo'q — eski foydalanuvchi. Unga yangidan trial bermaymiz ('expired').
  if (!data.createdAt) {
    return { status: 'expired', daysLeft: 0, urgencyMs: 0 };
  }

  // createdAt asosida hisoblash
  const createdAt = data.createdAt.toDate ? data.createdAt.toDate() : new Date(data.createdAt);
  const daysSinceReg = Math.floor((now - createdAt) / 86400000);

  const effDiscount = effectiveReferralDiscount(data, now);

  if (daysSinceReg < FREE_TRIAL_DAYS) {
    // 1-7 kun: Free Trial
    return {
      status: 'trial',
      daysLeft: FREE_TRIAL_DAYS - daysSinceReg,
      urgencyMs: 0,
      hasReferralDiscount: effDiscount > 0,
      discountPercent: effDiscount,
    };
  }

  if (daysSinceReg < FREE_TRIAL_DAYS + URGENCY_DAYS) {
    // 8-10 kun: Urgency — 72 soatlik countdown
    const urgencyEnd = new Date(createdAt);
    urgencyEnd.setDate(urgencyEnd.getDate() + FREE_TRIAL_DAYS + URGENCY_DAYS);
    const msLeft = urgencyEnd - now;
    return {
      status: 'urgency',
      daysLeft: 0,
      urgencyMs: Math.max(0, msLeft),
      hasReferralDiscount: effDiscount > 0,
      discountPercent: effDiscount,
    };
  }

  // 11+ kun: Normal (legacy hisoblar uchun birinchi to'lovgacha chegirma saqlanishi mumkin)
  return {
    status: 'expired',
    daysLeft: 0,
    urgencyMs: 0,
    hasReferralDiscount: effDiscount > 0,
    discountPercent: effDiscount,
  };
}

export const AuthContext = createContext();

export const useAuth = () => useContext(AuthContext);

// ────────────────────────────────────────────────────────
// Telefon raqamidan internal email generatsiya qilish
// Bu faqat Firebase Auth uchun ichki identifikator —
// foydalanuvchi bu emailni ko'rmaydi
// ────────────────────────────────────────────────────────
const phoneToEmail = (phone) => {
  const clean = phone.replace(/\D/g, '');
  return `${clean}@iqro.uz`;
};

// Ichki email'dan telefon raqamni QAYTARIB olish. Auth yozuvi har doim
// `998XXXXXXXXX@iqro.uz` ko'rinishida, ya'ni hujjatda `phone` yo'qolib qolsa
// ham uni tiklash mumkin — admin qidiruvi shu maydonga tayanadi.
const emailToPhone = (email) => {
  const local = String(email || '').split('@')[0];
  return /^998\d{9}$/.test(local) ? local : null;
};

// ────────────────────────────────────────────────────────
// TARMOQ KUTISH CHEGARASI — `withTimeout`
//
// ⚠️ 2026-08-29 TASHXISI — nega bu kerak:
//   `src/firebase.js` da kesh XOTIRADA (`memoryLocalCache`). Bunday sozlamada
//   `setDoc`/`getDoc` promise'i FAQAT server tasdig'idan keyin yopiladi. Aloqa
//   bir soniyaga uzilsa yoki kunlik yozuv kvotasi tugasa, promise **xato ham
//   bermaydi, tugamaydi ham** — abadiy osilib qoladi.
//
//   Oqibati foydalanuvchiga ko'rinardi: ro'yxatdan o'tishda Auth hisobi
//   ALLAQACHON yaratilgan bo'lardi, tugma esa «Iltimos, kuting...» holatida
//   qotib qolardi. Odam ilovani yopib qayta urinsa —
//   `auth/email-already-in-use` → «Bu raqam allaqachon ro'yxatdan o'tgan,
//   parolingizni kiriting». Ro'yxatdan o'tib ulgurmagan odamdan parol
//   so'ralardi; 502 hisobning 35 tasi (7%, oxirgi kunlarda 27-40%) aynan shu
//   yo'l bilan yarim yaratilgan edi.
//
//   Shuning uchun auth oqimidagi HAR BIR Firestore chaqiruvi shu qobiq bilan
//   o'raladi: cheksiz kutish o'rniga aniq xato → tushunarli xabar → qayta urinish.
// ────────────────────────────────────────────────────────
// O'QISH uchun chegara. O'qish yiqilsa hech narsa buzilmaydi — standart
// qiymatlar bilan davom etamiz, shuning uchun qisqaroq.
const NET_TIMEOUT_MS = 12000;

// RO'YXATDAN O'TISHDAGI YOZUV uchun chegara — ataylab UZUNROQ.
// Bu yerda chegaraning oshib ketishi hisobni O'CHIRISHGA olib keladi, ya'ni
// xato "ijobiy" bo'lsa (yozuv aslida serverga yetgan-u, tasdiq kechikkan
// bo'lsa) odam ro'yxatdan o'tolmay qoladi. Sekin 3G'da ham yetsin deb 20 s.
const WRITE_TIMEOUT_MS = 20000;

const withTimeout = (promise, ms = NET_TIMEOUT_MS) => {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error('network-timeout');
        err.code = 'app/network-timeout';
        reject(err);
      }, ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

// Ro'yxatdan o'tish JARAYONDA ekanini bildiruvchi bayroq.
//
// `createUserWithEmailAndPassword` darhol `onAuthStateChanged`ni uyg'otadi va
// u hujjat yo'qligini ko'rib O'ZI yarim profil yaratardi (telefon, jinsi,
// tug'ilgan sana YO'Q) — ro'yxat oqimi to'liq hujjatni yozib ulgurmasdan.
// Bayroq shu poygani to'xtatadi: registratsiya tugaguncha tinglovchi hujjat
// yaratmaydi.
let registrationInFlight = false;

// ────────────────────────────────────────────────────────
// Parol validatsiyasi — entropiya asosida
// ────────────────────────────────────────────────────────

// Parol siyosati src/utils/passwordPolicy.js ga AJRATILDI — bu fayl
// `../firebase`ni import qilgani uchun sof mantiqni unit test bilan qoplash
// imkonsiz edi (audit 2026-08-05, 23-band). Mantiq o'zgarmadi, faqat ko'chdi.

// ────────────────────────────────────────────────────────
// Brute-force himoyasi — MIJOZ TOMONIDAGI to'sib turish
//
// ⚠️ AUDIT 2026-08-05, 12-BAND — bu himoyaning HAQIQIY kuchi:
// Hisoblagich localStorage'da turadi, ya'ni uni tozalash, incognito oynasi yoki
// to'g'ridan-to'g'ri Firebase Auth REST API bilan CHETLAB O'TISH mumkin.
// Bu — foydalanuvchini tasodifiy takror urinishdan qaytaruvchi UX to'sig'i,
// xavfsizlik chegarasi EMAS.
//
// HAQIQIY himoya — Firebase Auth'ning o'z tomonidagi cheklovi
// (`auth/too-many-requests`, IP va hisob bo'yicha). Shu sababli xabar matni ham
// halol: "akkaunt bloklandi" deb aytmaymiz (aytilsa, bu yolg'on bo'lardi va
// foydalanuvchini ham chalg'itardi).
//
// Server tomonida qattiq chegara kerak bo'lsa: Firebase App Check + Identity
// Platform'ning parol siyosati/bloklash funksiyalarini yoqish kerak.
// ────────────────────────────────────────────────────────
const LOGIN_ATTEMPTS_KEY = 'iqro_login_attempts';
const MAX_ATTEMPTS = 5;
const LOCKOUT_DURATION = 15 * 60 * 1000; // 15 daqiqa

const getLoginAttempts = () => {
  try {
    const data = JSON.parse(localStorage.getItem(LOGIN_ATTEMPTS_KEY) || '{}');
    return data;
  } catch { return {}; }
};

const recordFailedAttempt = () => {
  const data = getLoginAttempts();
  const now = Date.now();
  data.attempts = (data.attempts || 0) + 1;
  data.lastAttempt = now;
  if (data.attempts >= MAX_ATTEMPTS) {
    data.lockedUntil = now + LOCKOUT_DURATION;
  }
  localStorage.setItem(LOGIN_ATTEMPTS_KEY, JSON.stringify(data));
  return data;
};

const resetLoginAttempts = () => {
  localStorage.removeItem(LOGIN_ATTEMPTS_KEY);
};

const checkLockout = () => {
  const data = getLoginAttempts();
  if (data.lockedUntil && Date.now() < data.lockedUntil) {
    const remainingMs = data.lockedUntil - Date.now();
    const minutes = Math.ceil(remainingMs / 60000);
    return {
      locked: true,
      // "Akkaunt bloklangan" DEB AYTILMAYDI — hisob aslida bloklanmagan
      // (yuqoridagi izoh, 12-band). Foydalanuvchini chalg'itmaydigan matn.
      message: `Ketma-ket noto'g'ri urinishlar. ${minutes} daqiqadan so'ng qayta urinib ko'ring yoki parolni tiklang.`,
      remainingMs
    };
  }
  // Muddat o'tgan bo'lsa, tozalaymiz
  if (data.lockedUntil && Date.now() >= data.lockedUntil) {
    resetLoginAttempts();
  }
  return { locked: false, attempts: data.attempts || 0 };
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    const cached = localStorage.getItem('iqro_cached_user');
    if (cached) {
      try { return JSON.parse(cached); } catch (e) { console.warn("Cache parse error:", e); }
    }
    return null;
  });
  const [loading, setLoading] = useState(() => {
    return !localStorage.getItem('iqro_cached_user');
  });
  const [authError, setAuthError] = useState('');
  const [tgAuthEnabled, setTgAuthEnabled] = useState(false);
  const deviceRegisteringRef = useRef(false);
  const deviceAutoSyncAttemptedRef = useRef(new Set());
  // ── users/{uid} hujjatining JONLI nusxasi ────────────────────────────────
  //
  // NEGA BOR — O'QISH BYUDJETI. Bu kontekst quyida shu hujjatni `onSnapshot`
  // bilan tinglaydi, ya'ni uning eng yangi nusxasi ALLAQACHON xotirada turadi.
  // Shunga qaramay Header (imtihon sanasi), ProfileDrawer, SettingsPage (ikki
  // joyda), PremiumModal va SchoolPage har biri o'sha hujjatni QAYTADAN
  // `getDoc` bilan o'qirdi — seansiga bir necha ortiqcha o'qish, ProfileDrawer
  // holatida esa hujjat har o'zgarganda yana bittadan.
  //
  // `user` obyektidan FARQI: `user` — tanlangan maydonlar ro'yxati (premium,
  // rol, unvon…). Bu yerda esa XOM hujjat: `examDate`, `dailyReminder`,
  // `firstName`, `teacherCategory`, `referralBonus` kabi maydonlar faqat shu
  // yerda bor.
  //
  // `null` = hali yuklanmagan (yoki tizimga kirilmagan) — «maydon yo'q» EMAS.
  // Iste'molchilar shuni farqlashi kerak.
  const [userDoc, setUserDoc] = useState(null);
  // `userDoc === null` ikki xil holatni bildiradi: «hali yuklanmagan» va
  // «hujjat yo'q». Ularni farqlash uchun alohida bayroq — boshlang'ich
  // `onAuthStateChanged` tugagach (muvaffaqiyatli YOKI xato bilan) true
  // bo'ladi. Busiz iste'molchi oflayn holatda cheksiz «yuklanmoqda» ko'rsatardi.
  const [userDocLoaded, setUserDocLoaded] = useState(false);
  // Qaytgan foydalanuvchida `user` localStorage'dan sinxron tiklanadi va pastdagi
  // `onSnapshot(users/{uid})` darhol ishga tushadi. Agar `onSnapshot` javobi
  // `onAuthStateChanged` dan oldin kelsa, aynan shu hujjatni `getDoc` bilan
  // ikkinchi marta o'qimaymiz (−1 Firestore o'qishi).
  const latestUserDocRef = useRef(null);


  useEffect(() => {
    // Tizimda uzoq vaqt (kamida 30 kun) qolishi uchun persistence ni o'rnatamiz
    setPersistence(auth, browserLocalPersistence).catch(err => {
      console.warn("Persistence rejimini o'rnatishda xato:", err);
    });

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      let role = 'user';
      let isPremium = false;
      // isTruePremium — faqat HAQIQIY (to'langan/referral) premium. isPremium
      // trial/urgency davrida ham true bo'ladi (funksiyalarni ochish uchun),
      // lekin "Premium" nishonini ko'rsatishda shu xom holatdan foydalanamiz.
      let isTruePremium = false;
      let avatarId = null;
      let docDisplayName = null;
      let docPhotoURL = null;
      let premiumExpire = null; // ISO sana yoki null (muddatsiz)
      let shortId = null;
      // Maktab a'zoligi — menyuda "Maktab" bo'limini ko'rsatish sharti
      let schoolId = null;
      // O'qituvchilik fani (profildan) — fan tanlagichda "Sizning faningiz" uchun
      let subject = null;
      // Hamkorlik promokodi (partnerCode) — hamkor ustoz portali uchun
      let partnerCode = null;
      // Foydalanuvchi QO'SHILGAN guruh kodi — `partnerCode` dan farqli: u
      // kodning EGASI (ustoz) uchun, bu esa kodni ISHLATGAN a'zo uchun.
      // Haftalik diagnostika to'plamlari shu kod bo'yicha topiladi.
      let groupCode = null;

      try {
        let trialInfo = { status: 'expired', daysLeft: 0, urgencyMs: 0 };
        // Profil o'qilmay qolgani (tarmoq/kvota) — quyida keshga qaytish sharti
        let profileLoadFailed = false;
        if (firebaseUser) {
          try {
            const userRef = doc(db, 'users', firebaseUser.uid);
            let existingData = latestUserDocRef.current?.uid === firebaseUser.uid
              ? latestUserDocRef.current.data
              : null;
            if (!existingData) {
              const userSnap = await withTimeout(getDoc(userRef));
              if (userSnap.exists()) {
                existingData = userSnap.data();
                latestUserDocRef.current = { uid: firebaseUser.uid, data: existingData };
              }
            }
            if (existingData) {
              const data = existingData;
              setUserDoc(data);
              isPremium = data.isPremium || false;
              role = data.role || 'user';
              avatarId = data.avatarId || null;
              docDisplayName = data.displayName || null;
              docPhotoURL = data.photoURL || null;
              premiumExpire = data.premiumExpire || null;
              shortId = data.shortId || null;
              schoolId = data.schoolId || null;
              subject = data.subject || null;
              partnerCode = data.partnerCode || null;
              // `promoRedeemed` — days/team turidagi kod ishlatilganda yoziladi
              // (api/redeem-promo.js). Hamkor kodlari shu turda bo'ladi.
              // `promoDiscount` — percent kod uchun; to'lovdan keyin webhook uni
              // tozalaydi, shuning uchun u faqat zaxira manba.
              groupCode = data.promoRedeemed?.code || data.promoDiscount?.code || null;

              // ═══ Premium muddati tekshiruvi ═══
              // premiumExpire (sana) — obuna tugash vaqtining yagona manbasi.
              // Sana o'tgan bo'lsa obuna tugaydi (to'lov, promo va admin — barchasi
              // uchun bir xil). premiumExpire yo'q bo'lsa — muddatsiz, tugamaydi.
              // ⚠️ MIJOZ TOMONIDAN `updateDoc` QILINMAYDI: `isPremium` va `premiumPlan`
              // maydonlari `firestore.rules` (protectedUserFields) da mijoz uchun
              // bloklangan — ularni mijozdan yozish PERMISSION_DENIED qaytaradi va
              // `isAdmin()` zaxira sharti tufayli har safar 1 ta ortiqcha `get()`
              // o'qish kvotasini sarflaydi. Muddat o'tganini `premiumExpire` sanasi
              // orqali xotirada aniqlash yetarli (cron-daily va server ham shunga tayanadi).
              if (isPremium && data.premiumExpire) {
                const expDate = data.premiumExpire.toDate ? data.premiumExpire.toDate() : new Date(data.premiumExpire);
                if (!Number.isNaN(expDate.getTime()) && expDate < new Date()) {
                  isPremium = false;
                }
              }

              // Shu nuqtada isPremium = xom (muddati tekshirilgan) Firestore qiymati —
              // trial users'da u false, faqat to'langan/referral premiumda true.
              isTruePremium = isPremium;

              // ═══ TRIAL STATUS HISOBLASH ═══
              trialInfo = computeTrialStatus({ ...data, isPremium });

              // Trial davomida premium funksiyalar ochiq
              if (trialInfo.status === 'trial' || trialInfo.status === 'urgency') {
                isPremium = true;
              }

              // Muddat tugagach referral chegirmasi bekor qilinadi — LEKIN buni
              // mijoz YOZMAYDI. `referralDiscount` to'lov summasini belgilaydi,
              // shuning uchun u firestore.rules'da mijoz uchun bloklangan
              // (audit 2026-08-05, 1-band). Narxdagi AMALDAGI foiz bu yerdan
              // emas, api/_referralDiscount.js dan olinadi (PremiumModal ham,
              // payment-webhook ham) — muddat va eski hisoblar istisnosi o'sha
              // yerda. Quyidagi maydonlar narx uchun ishlatilmaydi.
              if (trialInfo.status === 'expired' && data.referralDiscount > 0) {
                trialInfo.hasReferralDiscount = false;
                trialInfo.discountPercent = 0;
              }

              // ── Ro'yxatdan o'tishda tarmoq uzilgan bo'lsa pending referral'ni 1 marta qayta ulash,
              //    eski hisobda osilib qolgan bo'lsa tozalash ──
              const pendingRef = getPendingReferralCode();
              if (pendingRef && !registrationInFlight) {
                if (data.referredBy || data.premiumTransId || data.premiumPlan === 'paid') {
                  clearPendingReferralCode();
                } else {
                  const createdRaw = data.createdAt;
                  const createdDate = createdRaw?.toDate ? createdRaw.toDate() : (createdRaw ? new Date(createdRaw) : null);
                  const ageDays = createdDate && !Number.isNaN(createdDate.getTime())
                    ? (Date.now() - createdDate.getTime()) / 86400000
                    : 999;
                  if (ageDays > 7) {
                    clearPendingReferralCode();
                  } else if (!referralRetryAttemptedUids.has(firebaseUser.uid)) {
                    referralRetryAttemptedUids.add(firebaseUser.uid);
                    applyReferralAfterRegister(firebaseUser.uid, data.displayName || '')
                      .then((ok) => {
                        if (ok) {
                          localStorage.setItem(`zehin_referral_welcome_${firebaseUser.uid}`, 'true');
                        }
                      })
                      .catch(() => {});
                  }
                }
              }
            } else if (registrationInFlight) {
              // Ro'yxatdan o'tish AYNI SHU DAQIQADA to'liq hujjatni yozmoqda —
              // bu yerda yarim nusxa yaratilsa, u to'liq yozuv bilan poygaga
              // kirib telefon/jinsi/tug'ilgan sanasiz hujjat qoldirardi.
              trialInfo = { status: 'trial', daysLeft: FREE_TRIAL_DAYS, urgencyMs: 0 };
              isPremium = true;
            } else {
              // ── Zaxira profil ──
              // Bu yo'lga tushish O'ZI nosozlik belgisi: hisob Auth'da bor,
              // hujjat esa yo'q (ro'yxat oqimidagi yozuv yiqilgan). Shuning
              // uchun `phone` EMAILDAN tiklanadi — busiz admin bu odamni
              // raqami bo'yicha topa olmasdi (35 ta yarim hisob shunday edi).
              const healedName = firebaseUser.displayName || firebaseUser.email?.split('@')[0];
              const healedPhone = emailToPhone(firebaseUser.email);
              await setDoc(userRef, {
                uid: firebaseUser.uid,
                email: firebaseUser.email,
                displayName: healedName,
                ...(healedPhone ? { phone: healedPhone } : {}),
                photoURL: firebaseUser.photoURL || null,
                role: 'user',
                isPremium: false,
                createdAt: new Date(),
                searchTokens: buildUserSearchTokens({
                  displayName: healedName,
                  email: firebaseUser.email,
                }),
              }, { merge: true }).catch(e => console.warn('Yangi profil yaratishda xato:', e));

              const refApplied = await applyReferralAfterRegister(
                firebaseUser.uid,
                healedName
              ).catch(e => { console.warn('Referral ulashda xato:', e); return false; });
              if (refApplied) {
                // Referral orqali kelgan B ga "Tabriklaymiz!" ko'rsatish uchun flag
                localStorage.setItem(`zehin_referral_welcome_${firebaseUser.uid}`, 'true');
                localStorage.removeItem('iqro_referral_welcome');
              }
              // Yangi foydalanuvchi — trial boshlandi
              trialInfo = { status: 'trial', daysLeft: FREE_TRIAL_DAYS, urgencyMs: 0 };
              isPremium = true;
            }

            // ── Qisqa ID (A0001…) ──
            // ID SERVERDA beriladi (api/_shared.js ensureShortIdAdmin) — mijoz
            // `meta/counters` ga tegmaydi, sababi src/utils/shortId.js izohida.
            // Bu chaqiruv faqat ID'siz qolgan hisoblar uchun; idempotent.
            // Ro'yxatdan o'tish jarayonida (`registrationInFlight === true`)
            // chaqirilmaydi, chunki `signInWithPhone` o'zi `action=register`
            // orqali ID oladi — poyga va takroriy so'rovlarning oldini oladi.
            const needsReferralCode = existingData && !isAsciiReferralCode(existingData.referralCode);
            if ((!shortId || needsReferralCode) && !registrationInFlight && !referralCodeEnsuredUids.has(firebaseUser.uid)) {
              referralCodeEnsuredUids.add(firebaseUser.uid);
              const ensuredId = await ensureShortId(firebaseUser)
                .catch(e => { console.warn('ShortId/referralCode berishda xato:', e); return null; });
              if (!shortId && ensuredId) shortId = ensuredId;
            }
          } catch (firestoreErr) {
            console.warn('Firestore profil yuklashda xato:', firestoreErr.message);
            profileLoadFailed = true;
            // Tarmoq/kvota yiqilganda odam PREMIUMDAN AYRILMASIN va roli
            // yo'qolmasin: oxirgi muvaffaqiyatli seansdagi qiymatlarni olamiz.
            // (Avval bu holatda hammasi standart qiymatga tushib, keshga ham
            // shu holda yozilardi — ya'ni nosozlik keyingi ochilishlarga ham
            // ko'chib o'tardi.)
            try {
              const cached = JSON.parse(localStorage.getItem('iqro_cached_user') || 'null');
              if (cached && cached.uid === firebaseUser.uid) {
                isPremium = cached.isPremium || false;
                isTruePremium = cached.isTruePremium || false;
                role = cached.role || 'user';
                avatarId = cached.avatarId ?? null;
                docDisplayName = cached.displayName || null;
                docPhotoURL = cached.photoURL || null;
                shortId = cached.shortId ?? null;
                schoolId = cached.schoolId ?? null;
                subject = cached.subject ?? null;
                partnerCode = cached.partnerCode ?? null;
                groupCode = cached.groupCode ?? null;
                premiumExpire = cached.premiumExpire ?? null;
                trialInfo = {
                  status: cached.trialStatus || 'expired',
                  daysLeft: cached.trialDaysLeft || 0,
                  urgencyMs: cached.urgencyMs || 0,
                  hasReferralDiscount: cached.hasReferralDiscount || false,
                  discountPercent: cached.discountPercent || 0,
                };
              }
            } catch (e) { console.warn('Keshdan tiklashda xato:', e); }
          }

          const enhancedUser = {
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: docDisplayName || firebaseUser.displayName,
            photoURL: docPhotoURL || firebaseUser.photoURL,
            avatarId,
            shortId,
            schoolId,
            subject,
            isPremium,
            isTruePremium,
            premiumExpire,
            role,
            partnerCode,
            groupCode,
            trialStatus: trialInfo.status,
            trialDaysLeft: trialInfo.daysLeft,
            urgencyMs: trialInfo.urgencyMs,
            hasReferralDiscount: trialInfo.hasReferralDiscount || false,
            discountPercent: trialInfo.discountPercent || 0,
            _firebaseUser: firebaseUser
          };

          // Cache for instant load next time.
          // Profil O'QILMAY qolgan bo'lsa keshga TEGMAYMIZ: aks holda
          // bir martalik tarmoq uzilishi eski to'g'ri nusxani ham buzardi.
          if (!profileLoadFailed) localStorage.setItem('iqro_cached_user', JSON.stringify({
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: enhancedUser.displayName,
            photoURL: enhancedUser.photoURL,
            avatarId,
            shortId,
            schoolId,
            subject,
            partnerCode,
            groupCode,
            isPremium,
            isTruePremium,
            premiumExpire,
            role,
            trialStatus: trialInfo.status,
            trialDaysLeft: trialInfo.daysLeft,
            urgencyMs: trialInfo.urgencyMs,
            hasReferralDiscount: trialInfo.hasReferralDiscount || false,
            discountPercent: trialInfo.discountPercent || 0,
          }));

          setUser(enhancedUser);
        } else {
          localStorage.removeItem('iqro_cached_user');
          setUser(null);
          setUserDoc(null);
        }
      } catch (err) {
        console.error('onAuthStateChanged umumiy xatosi:', err);
        localStorage.removeItem('iqro_cached_user');
        setUser(null);
        setUserDoc(null);
      } finally {
        setLoading(false);
        setUserDocLoaded(true);
      }
    });
    return () => unsubscribe();
  }, []);

  const registerCurrentDevice = async (fbUser) => {
    if (!fbUser || import.meta.env.DEV) return;
    const deviceId = getOrCreateDeviceId();
    const regKey = `zehin_dev_reg_${fbUser.uid}_${deviceId}`;
    deviceRegisteringRef.current = true;
    try {
      const idToken = await fbUser.getIdToken();
      const res = await fetch('/api/check-user?action=register-device', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          deviceId,
          deviceLabel: getDeviceLabel(),
        }),
      });
      if (res.ok) {
        localStorage.setItem(regKey, '1');
      }
    } catch (e) {
      console.warn('Qurilmani qayd etishda xato:', e?.message);
    } finally {
      deviceRegisteringRef.current = false;
    }
  };

  // ─── Email / Parol bilan kirish ───
  const signInWithEmail = async (email, password) => {
    setAuthError('');
    deviceRegisteringRef.current = true;
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      await registerCurrentDevice(cred.user);
      return true;
    } catch (err) {
      deviceRegisteringRef.current = false;
      if (err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found') {
        setAuthError("Email yoki parol noto'g'ri.");
      } else if (err.code === 'auth/invalid-email') {
        setAuthError("Email manzil noto'g'ri formatda.");
      } else {
        setAuthError("Kirishda xatolik yuz berdi.");
      }
      return false;
    }
  };

  // ─── Ro'yxatdan o'tish ───
  const registerWithEmail = async (email, password, displayName) => {
    setAuthError('');
    try {
      const userCred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(userCred.user, { displayName });
      AnalyticsEvents.register('email');
      return true;
    } catch (err) {
      if (err.code === 'auth/email-already-in-use') {
        setAuthError("Bu email allaqachon ro'yxatdan o'tgan.");
      } else if (err.code === 'auth/weak-password') {
        setAuthError("Parol kamida 6 ta belgidan iborat bo'lishi kerak.");
      } else {
        setAuthError("Ro'yxatdan o'tishda xatolik.");
      }
      return false;
    }
  };

  // ────────────────────────────────────────────────────────
  // XAVFSIZ Telefon + Parol bilan kirish
  //
  // OLDINGI (XAVFLI) usul:
  //   parol = "iqro" + telefon_raqam  ← har kim boshqaning akkauntiga kirishi mumkin edi!
  //
  // YANGI (XAVFSIZ) usul:
  //   - Foydalanuvchi o'zi parol kiritadi
  //   - Parol kamida 6 ta belgidan iborat
  //   - Telefon raqam ichki email sifatida ishlatiladi (foydalanuvchi ko'rmaydi)
  // ────────────────────────────────────────────────────────
  // Foydalanuvchi mavjudligini tekshirish (telefon raqam bo'yicha)
  // ASOSIY: /api/check-user — Firebase Admin SDK orqali (getUserByEmail).
  // Bu Email Enumeration Protection'ni chetlab o'tadi va ishonchli javob beradi.
  // ZAXIRA: API ishlamasa (mas. lokal `vite dev`da serverless yo'q), mijoz
  // tomon fetchSignInMethodsForEmail — enumeration himoyasi yoqilgan bo'lsa
  // ishonchsiz (false qaytishi mumkin), shunda yangi deb hisoblanadi va
  // ro'yxat oqimi o'zini email-already-in-use orqali tuzatadi.
  const checkUserInfo = async (phone) => {
    const cleanPhone = cleanUzPhone(phone);
    if (!cleanPhone) {
      return { exists: false, tgEnabled: tgAuthEnabled, invalidPhone: true };
    }

    // DEV: lokal `vite dev`da serverless funksiyalar yo'q → /api/check-user 404 beradi
    if (import.meta.env.DEV) {
      await new Promise(r => setTimeout(r, 400));
      return { exists: cleanPhone.includes('77'), tgEnabled: false };
    }

    try {
      const res = await fetch('/api/check-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: cleanPhone }),
      });
      if (res.ok) {
        const data = await res.json();
        const enabled = Boolean(data.tgEnabled);
        setTgAuthEnabled(enabled);
        return { exists: Boolean(data.exists), tgEnabled: enabled };
      }
    } catch (e) {
      console.warn("check-user API ishlamadi, zaxira usulga o'tildi:", e);
    }
    // Zaxira usul
    try {
      const { fetchSignInMethodsForEmail } = await import('firebase/auth');
      const internalEmail = phoneToEmail(cleanPhone);
      const methods = await fetchSignInMethodsForEmail(auth, internalEmail);
      return { exists: methods.length > 0, tgEnabled: false };
    } catch (e) {
      return { exists: false, tgEnabled: false };
    }
  };

  const checkUserExists = async (phone) => {
    const info = await checkUserInfo(phone);
    return info.exists;
  };

  // ── Telegram Bot orqali telefon raqamni tasdiqlash, parolsiz kirish va parol tiklash ──
  const startTelegramVerification = async (phone, purpose = 'auth', name = '') => {
    const cleanPhone = cleanUzPhone(phone);
    if (!cleanPhone) {
      return { ok: false, error: 'invalid_phone' };
    }
    const cleanName = String(name || '').trim();
    try {
      const res = await fetch('/api/check-user?action=tg-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: cleanPhone,
          purpose,
          ...(cleanName ? { name: cleanName } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'server_error', status: res.status };
      }
      return data;
    } catch {
      return { ok: false, error: 'network_error' };
    }
  };

  const pollTelegramVerification = async (token) => {
    if (!token) return { ok: false, status: 'expired' };
    try {
      const res = await fetch('/api/check-user?action=tg-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) return { ok: false, status: 'pending' };
      return {
        ok: true,
        status: data.status,
        suggestedName: data.suggestedName ? String(data.suggestedName).trim() : '',
      };
    } catch {
      return { ok: false, status: 'pending' };
    }
  };

  const completeTelegramPasswordlessAuth = async ({ token, name = '' }) => {
    setAuthError('');
    const cleanName = String(name || '').trim();
    const deviceId = getOrCreateDeviceId();
    const deviceLabel = getDeviceLabel();
    registrationInFlight = true;
    deviceRegisteringRef.current = true;

    try {
      const res = await fetch('/api/check-user?action=complete-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          name: cleanName,
          deviceId,
          deviceLabel,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        registrationInFlight = false;
        deviceRegisteringRef.current = false;
        if (data.error === 'name_required') {
          setAuthError("Ism va familiyangizni kiriting.");
          return { success: false, nameRequired: true };
        }
        if (data.error === 'verification_expired' || data.error === 'verification_invalid') {
          setAuthError("Tasdiqlash muddati tugagan. Telegram orqali qaytadan bosing.");
          return { success: false, verificationExpired: true };
        }
        if (data.error === 'account_banned') {
          setAuthError("Hisobingiz bloklangan. Yordam uchun @zehinuz ga murojaat qiling.");
          return { success: false };
        }
        setAuthError("Tizimga kirishda xatolik yuz berdi. Qaytadan urinib ko'ring.");
        return { success: false };
      }

      localStorage.setItem(`zehin_dev_reg_${data.uid}_${deviceId}`, '1');
      resetLoginAttempts();

      const userCred = await signInWithCustomToken(auth, data.customToken);

      if (data.isNewUser) {
        const resolvedName = String(data.displayName || cleanName || '').trim();
        const referralApplied = await applyReferralAfterRegister(userCred.user.uid, resolvedName)
          .catch(e => { console.warn('Referral ulashda xato:', e); return false; });
        if (referralApplied) {
          localStorage.setItem(`zehin_referral_welcome_${userCred.user.uid}`, 'true');
          localStorage.removeItem('iqro_referral_welcome');
        }
        AnalyticsEvents.register('telegram_phone');
      }

      registrationInFlight = false;
      deviceRegisteringRef.current = false;
      return { success: true, isNewUser: Boolean(data.isNewUser) };
    } catch (e) {
      console.error('completeTelegramPasswordlessAuth xatosi:', e);
      registrationInFlight = false;
      deviceRegisteringRef.current = false;
      setAuthError("Internet aloqasi sekin yoki uzildi. Qaytadan urinib ko'ring.");
      return { success: false, retryable: true };
    }
  };

  const completeVerifiedRegistration = async ({ token, name, password }) => {
    setAuthError('');
    const cleanName = String(name || '').trim();
    if (!isValidDisplayName(cleanName)) {
      setAuthError("Ism va familiyangizni to'g'ri kiriting (kamida 3 belgi, havolasiz).");
      return { success: false };
    }
    const pwError = validatePassword(password);
    if (pwError) {
      setAuthError(pwError);
      return { success: false };
    }

    const deviceId = getOrCreateDeviceId();
    const deviceLabel = getDeviceLabel();
    registrationInFlight = true;
    deviceRegisteringRef.current = true;

    try {
      const res = await fetch('/api/check-user?action=complete-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          name: cleanName,
          password,
          deviceId,
          deviceLabel,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        registrationInFlight = false;
        deviceRegisteringRef.current = false;
        if (data.error === 'already_registered') {
          setAuthError("Bu raqamda hisob allaqachon mavjud.");
          return { success: false, hasCustomPassword: true };
        }
        if (data.error === 'verification_expired' || data.error === 'verification_invalid') {
          setAuthError("Tasdiqlash muddati tugagan. Iltimos, Telegram orqali qaytadan tasdiqlang.");
          return { success: false, verificationExpired: true };
        }
        if (data.error === 'weak_password' && data.message) {
          setAuthError(data.message);
          return { success: false };
        }
        if (data.error === 'invalid_name') {
          setAuthError("Ism va familiyangizni to'g'ri kiriting (havola yoki reklama mumkin emas).");
          return { success: false };
        }
        setAuthError("Ro'yxatdan o'tishda xatolik yuz berdi. Qaytadan urinib ko'ring.");
        return { success: false };
      }

      const internalEmail = `${data.phone}@iqro.uz`;
      localStorage.setItem(`zehin_dev_reg_${data.uid}_${deviceId}`, '1');

      const userCred = await signInWithEmailAndPassword(auth, internalEmail, password);

      const referralApplied = await applyReferralAfterRegister(userCred.user.uid, cleanName)
        .catch(e => { console.warn('Referral ulashda xato:', e); return false; });
      if (referralApplied) {
        localStorage.setItem(`zehin_referral_welcome_${userCred.user.uid}`, 'true');
        localStorage.removeItem('iqro_referral_welcome');
      }

      AnalyticsEvents.register('telegram_phone');
      registrationInFlight = false;
      deviceRegisteringRef.current = false;
      return { success: true };
    } catch (e) {
      console.error('completeVerifiedRegistration xatosi:', e);
      registrationInFlight = false;
      deviceRegisteringRef.current = false;
      setAuthError("Internet aloqasi sekin yoki uzildi. Qaytadan urinib ko'ring.");
      return { success: false, retryable: true };
    }
  };

  const completeVerifiedPasswordReset = async ({ token, newPassword }) => {
    setAuthError('');
    const pwError = validatePassword(newPassword);
    if (pwError) {
      setAuthError(pwError);
      return { success: false };
    }

    const deviceId = getOrCreateDeviceId();
    const deviceLabel = getDeviceLabel();
    deviceRegisteringRef.current = true;

    try {
      const res = await fetch('/api/check-user?action=complete-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          newPassword,
          deviceId,
          deviceLabel,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        deviceRegisteringRef.current = false;
        if (data.error === 'verification_expired' || data.error === 'verification_invalid') {
          setAuthError("Tasdiqlash muddati tugagan. Telegram orqali qaytadan tasdiqlang.");
          return { success: false, verificationExpired: true };
        }
        if (data.error === 'weak_password' && data.message) {
          setAuthError(data.message);
          return { success: false };
        }
        if (data.error === 'cannot_reset_admin') {
          setAuthError("Administrator hisobi parolini bu yo'l bilan tiklab bo'lmaydi.");
          return { success: false };
        }
        setAuthError("Parolni yangilashda xatolik yuz berdi.");
        return { success: false };
      }

      resetLoginAttempts();
      const internalEmail = `${data.phone}@iqro.uz`;
      const cred = await signInWithEmailAndPassword(auth, internalEmail, newPassword);
      localStorage.setItem(`zehin_dev_reg_${cred.user.uid}_${deviceId}`, '1');
      deviceRegisteringRef.current = false;
      return { success: true };
    } catch (e) {
      console.error('completeVerifiedPasswordReset xatosi:', e);
      deviceRegisteringRef.current = false;
      setAuthError("Parol o'zgardi, lekin tizimga avtomatik kirishda tarmoq uzildi. Yangi parolingiz bilan kiring.");
      return { success: false };
    }
  };

  const signInWithPhone = async (name, phone, password = '', isRegistering = false, gender = '', birthDate = '') => {
    setAuthError('');
    const cleanPhone = cleanUzPhone(phone);
    if (!cleanPhone) {
      setAuthError("To'g'ri O'zbekiston mobil raqamini kiriting (masalan: +998 90 123 45 67).");
      return { success: false };
    }

    if (isRegistering) {
      if (!isValidDisplayName(name)) {
        setAuthError("Ism va familiyangizni to'g'ri kiriting (kamida 3 belgi, havolasiz).");
        return { success: false };
      }
      const pwError = validatePassword(password);
      if (pwError) {
        setAuthError(pwError);
        return { success: false };
      }
    }

    const internalEmail = phoneToEmail(cleanPhone);

    try {
      if (!password && !isRegistering) {
        // PROBE MODE: Faqat foydalanuvchi bormi yo'qmi tekshiramiz. Parolsiz login qilish taqiqlanadi!
        const exists = await checkUserExists(phone);
        
        // Agar eski iqro_auto_pass_ bilan migratsiya qilingan bo'lsa,
        // foydalanuvchidan Telegram orqali kirishni so'rash kerak
        if (exists) {
          return { success: false, hasCustomPassword: true };
        } else {
          return { success: false, notRegistered: true };
        }
      }

      // Parol mavjud bo'lsa (Login holati)
      if (password && !isRegistering) {
        deviceRegisteringRef.current = true;
        const loginCred = await signInWithEmailAndPassword(auth, internalEmail, password);
        await registerCurrentDevice(loginCred.user);
      }
      
      // Yangi foydalanuvchi bo'lsa (Ro'yxatdan o'tish)
      if (isRegistering) {
        // Bayroq shu funksiyadan CHIQISHDA tozalanadi: quyidagi ikki `return`
        // va pastdagi umumiy `catch` — boshqa yo'l yo'q.
        registrationInFlight = true;
        const userCred = await createUserWithEmailAndPassword(auth, internalEmail, password);

        // ══════════════════════════════════════════════════════════════════
        //  PROFIL YOZUVI + ORQAGA QAYTARISH (rollback)
        //
        //  ⚠️ Shu qatordan boshlab telefon raqam BAND: Auth yozuvi mavjud.
        //  Ilgari keyingi `setDoc` yiqilsa (yoki `memoryLocalCache` sababli
        //  abadiy osilib qolsa) hisob o'sha bandligicha qolardi va foydalanuvchi
        //  ilovaga KIRA OLMASDAN raqamini kuydirib qo'yardi. Qayta urinsa
        //  `auth/email-already-in-use` → «Bu raqam allaqachon ro'yxatdan
        //  o'tgan, parolingizni kiriting» — hech qachon ro'yxatdan o'tmagan
        //  odamdan parol so'ralardi. Telegram'ga kelayotgan «Parol» xabarlari
        //  shundan edi (2026-08-29 tashxisi).
        //
        //  Endi profil yozilmasa, Auth hisobi SHU YERDA o'chiriladi: raqam
        //  bo'shaydi va odam oddiygina qaytadan urinadi.
        // ══════════════════════════════════════════════════════════════════
        try {
          await updateProfile(userCred.user, { displayName: name });

          await withTimeout(setDoc(doc(db, 'users', userCred.user.uid), {
            uid: userCred.user.uid,
            email: internalEmail,
            phone: cleanPhone,
            displayName: name,
            gender,
            birthDate,
            role: 'user',
            isPremium: false,
            createdAt: new Date(),
            // Admin qidiruvi indeksi. QO'SHIMCHA YOZUV EMAS — shu hujjatning
            // ichida ketadi. `shortId` bu yerda hali yo'q (u pastda beriladi),
            // lekin ID bo'yicha qidiruv tenglik so'rovi bilan ham ishlaydi.
            searchTokens: buildUserSearchTokens({ displayName: name, email: internalEmail }),
          }, { merge: true }), WRITE_TIMEOUT_MS);
        } catch (writeErr) {
          console.error('Profil yozilmadi — hisob orqaga qaytarilmoqda:', writeErr);
          const rolledBack = await deleteUser(userCred.user)
            .then(() => true)
            .catch(e => { console.warn("Hisobni o'chirib bo'lmadi:", e); return false; });
          setAuthError(rolledBack
            ? "Aloqa uzildi va hisob yaratilmadi. Internetni tekshirib, qaytadan urinib ko'ring."
            : "Aloqa uzildi. Internetni tekshiring va ilovani qayta oching — hisobingiz yaratilgan bo'lishi mumkin.");
          registrationInFlight = false;
          return { success: false, retryable: true, rolledBack };
        }

        // ── Shu nuqtadan keyingi qadamlar MAJBURIY EMAS ──
        // Hisob ham, profil ham joyida. Qolgani (referral, qisqa ID + adminga
        // xabar) yiqilsa ham foydalanuvchi ilovaga kirishi kerak — shuning
        // uchun har biri alohida `catch` bilan.
        const referralApplied = await applyReferralAfterRegister(userCred.user.uid, name)
          .catch(e => { console.warn('Referral ulashda xato:', e); return false; });
        if (referralApplied) {
          localStorage.setItem(`zehin_referral_welcome_${userCred.user.uid}`, 'true');
          localStorage.removeItem('iqro_referral_welcome');
        }

        // Qisqa ID (A0001…) + Adminga bildirishnoma — YAGONA server chaqiruvida.
        // `/api/notify-admin?action=register` ichida `ensureShortIdAdmin(uid)`
        // chaqiriladi, `searchTokens` ga shortId tokenlari qo'shiladi va
        // `{ success: true, shortId }` qaytariladi. Xabar MATNI serverda
        // Firestore ma'lumotidan yig'iladi (audit 2026-08-05, 20-band).
        let shortId = await userCred.user.getIdToken()
          .then(token => fetch('/api/notify-admin?action=register', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({}),
          }))
          .then(res => (res.ok ? res.json() : null))
          .then(data => data?.shortId || null)
          .catch(e => { console.warn('Admin notify xatosi:', e); return null; });

        if (!shortId) {
          shortId = await ensureShortId(userCred.user)
            .catch(e => { console.warn('ShortId berishda xato:', e); return null; });
        }

        setUser({
          uid: userCred.user.uid,
          shortId,
          email: internalEmail,
          displayName: name,
          photoURL: null,
          isPremium: true,  // Trial davomida premium funksiyalar ochiq
          isTruePremium: false,  // Yangi foydalanuvchi — hali to'lov yo'q
          trialStatus: 'trial',
          trialDaysLeft: FREE_TRIAL_DAYS,
          _firebaseUser: userCred.user
        });
        await registerCurrentDevice(userCred.user);
        AnalyticsEvents.register('phone');
        registrationInFlight = false;
        return { success: true };
      }
      
      // Kirish muvaffaqiyatli — brute-force hisoblagichni tozalaymiz
      resetLoginAttempts();

      // Profilni `onAuthStateChanged` yuklaydi va to'liq `enhancedUser` obyektini
      // (`computeTrialStatus`, `role`, `subject`, `shortId` va h.k.) hosil qiladi.
      // Shu yerda ikkinchi marta `getDoc(userRef)` chaqirish ortiqcha Firestore
      // o'qishini sarflardi va `onAuthStateChanged` o'rnatgan to'liq profilni
      // yarim obyekt bilan bosib ketardi. Faqat ism berilgan va o'zgargan bo'lsagina
      // profil yangilanadi.
      if (auth.currentUser && name && auth.currentUser.displayName !== name) {
        try {
          const userRef = doc(db, 'users', auth.currentUser.uid);
          const userSnap = await withTimeout(getDoc(userRef));
          await updateProfile(auth.currentUser, { displayName: name });
          const prev = userSnap.exists() ? userSnap.data() : {};
          await setDoc(userRef, {
            displayName: name,
            searchTokens: buildUserSearchTokens({
              displayName: name,
              email: prev.email || auth.currentUser.email,
              shortId: prev.shortId,
            }),
          }, { merge: true });
        } catch (e) {
          console.warn('Kirishda ismni yangilashda xato:', e.message);
        }
      }

      const currentFbUser = auth.currentUser;
      if (currentFbUser) {
        setUser(prev => {
          // Agar `onAuthStateChanged` allaqachon shu UID uchun to'liq profilni
          // o'rnatgan bo'lsa, uni yarim obyekt bilan bosib ketmaymiz.
          if (prev && prev.uid === currentFbUser.uid && prev.trialStatus) return prev;
          return {
            uid: currentFbUser.uid,
            email: currentFbUser.email,
            displayName: currentFbUser.displayName || name || phone,
            photoURL: currentFbUser.photoURL,
            isPremium: prev?.isPremium ?? true,
            isTruePremium: prev?.isTruePremium ?? false,
            trialStatus: prev?.trialStatus || 'trial',
            trialDaysLeft: prev?.trialDaysLeft ?? FREE_TRIAL_DAYS,
            _firebaseUser: currentFbUser
          };
        });
      }
      return { success: true };
    } catch (err) {
      console.warn("signInWithPhone xatosi:", err.code, err.message);
      // Ro'yxat oqimi yarim yo'lda uzilgan bo'lishi mumkin — bayroq
      // osilib qolmasin, aks holda `onAuthStateChanged` keyingi seansda ham
      // zaxira profil yaratmay qo'yardi.
      registrationInFlight = false;
      deviceRegisteringRef.current = false;

      const isAuthWrong =
        err.code === 'auth/user-not-found' ||
        err.code === 'auth/invalid-credential' ||
        err.code === 'auth/invalid-login-credentials' ||
        err.code === 'auth/wrong-password';

      if (isAuthWrong) {
        if (password) {
          const attemptData = recordFailedAttempt();
          const remaining = MAX_ATTEMPTS - attemptData.attempts;
          if (remaining > 0) {
            setAuthError(`Telefon raqam yoki parol noto'g'ri kiritildi. Yana ${remaining} ta urinish qoldi.`);
          } else {
            setAuthError(`Ketma-ket noto'g'ri urinishlar. 15 daqiqadan so'ng qayta urinib ko'ring yoki parolni tiklang.`);
          }
          return { success: false, wrongPassword: true };
        } else {
          const exists = await checkUserExists(phone);
          if (exists) {
            return { success: false, hasCustomPassword: true };
          } else {
            return { success: false, notRegistered: true };
          }
        }
      }

      // Tarmoq xatoligi
      if (err.code === 'auth/network-request-failed' || err.code === 'app/network-timeout') {
        setAuthError("Internet aloqasi yo'q yoki juda sekin. Tarmoqni tekshirib, qaytadan urinib ko'ring.");
        return { success: false, retryable: true };
      }

      // Agar email band bo'lsa (Ro'yxatdan o'tayotganda).
      // Xabar matni ATAYLAB «parolingizni kiriting» DEMAYDI: bu yerga
      // ro'yxatdan o'tishga URINAYOTGAN odam tushadi, ya'ni u o'zini yangi
      // deb biladi. Unga buyruq emas, TANLOV beriladi — parolni bilsa kiradi,
      // bilmasa tiklaydi (LoginPage'da «Parolni unutdingizmi?» ochiladi).
      if (err.code === 'auth/email-already-in-use') {
        setAuthError("Bu raqamda hisob allaqachon mavjud.");
        return { success: false, hasCustomPassword: true };
      }

      // Juda ko'p urinish
      if (err.code === 'auth/too-many-requests') {
        setAuthError("Juda ko'p urinish. Iltimos, biroz kutib qaytadan urining.");
        return { success: false };
      }

      // Boshqa xatoliklar.
      // Texnik matn (`err.message`) EKRANGA CHIQARILMAYDI: foydalanuvchi uni
      // baribir tushunmaydi, aksincha "ilova buzildi" degan taassurot beradi.
      // Tafsilot konsolda va kuzatuv jurnalida qoladi.
      recordFailedAttempt();
      console.error("Kirish xatosi:", err);
      setAuthError("Kutilmagan xatolik. Qaytadan urinib ko'ring — muammo takrorlansa, @zehinuz ga yozing.");
      return { success: false, retryable: true };
    }
  };



  // ─── Parolni o'zgartirish (joriy foydalanuvchi uchun) ───
  // Telegram orqali kirgan yoki tizimda bo'lgan foydalanuvchi yangi parol o'rnatadi.
  const changePassword = async (newPassword) => {
    if (!auth.currentUser) return { success: false, error: 'not_logged_in' };
    if (!newPassword || newPassword.length < 6) {
      return { success: false, error: 'weak_password' };
    }
    try {
      await updatePassword(auth.currentUser, newPassword);
      return { success: true };
    } catch (err) {
      if (err.code === 'auth/requires-recent-login') {
        return { success: false, error: 'requires_recent_login' };
      }
      return { success: false, error: err.code || 'unknown' };
    }
  };

  // ─── Parolni tiklash (telefon raqam uchun) ───
  // Email soxta (@iqro.uz) bo'lgani uchun email orqali tiklash ishlamaydi.
  // Yechim: foydalanuvchi Telegram orqali kiradi (parolsiz), keyin Profildan
  // yangi parol o'rnatadi. Shuning uchun bu yerda yo'naltirish xabari beramiz.
  const resetPassword = async (_phone) => {
    setAuthError('');
    setAuthError(
      "Parolingizni unutdingizmi? Rasmiy Telegram qo'llab-quvvatlashga murojaat qiling — vaqtinchalik parol beriladi, so'ng Sozlamalar → Parolni o'zgartirish bo'limidan yangi parol o'rnatasiz."
    );
    return false;
  };

  // ─── Chiqish ───
  // Xavfsizlik: logout paytida barcha mahalliy ma'lumotlarni tozalash
  // Bu "Improper Session Management" zaifligini oldini oladi
  const logout = async ({ skipServerRemove = false } = {}) => {
    const currentUid = user?.uid;
    const myDeviceId = getOrCreateDeviceId();

    // 1. Foydalanuvchiga tegishli izolyatsiyalangan ma'lumotlarni tozalash
    if (currentUid) {
      localStorage.removeItem(`zehin_dev_reg_${currentUid}_${myDeviceId}`);
      deviceAutoSyncAttemptedRef.current.delete(`${currentUid}:${myDeviceId}`);

      if (!skipServerRemove && !import.meta.env.DEV && auth.currentUser) {
        await Promise.race([
          auth.currentUser.getIdToken().then((idToken) =>
            fetch('/api/check-user?action=remove-device', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({ deviceId: myDeviceId }),
            })
          ),
          new Promise((r) => setTimeout(r, 1200)),
        ]).catch(() => {});
      }

      // Umumiy qurilmada chiqqandan keyin begona push xabarlar kelmasligi uchun
      // FCM tokenni oldingi hisobdan uzamiz (maks 1.5s kutamiz, chiqishni to'xtatmaydi).
      await Promise.race([
        disablePushTokenOnLogout(currentUid),
        new Promise((r) => setTimeout(r, 1500)),
      ]).catch(() => {});
      localStorage.removeItem(`iqro_state_${currentUid}`);
      localStorage.removeItem(`sentObjectionIds_${currentUid}`);
      localStorage.removeItem(`zehin_daily_plan_v1_${currentUid}`);
      localStorage.removeItem(`zehin_ped_audience_${currentUid}`);
      localforage.removeItem(`iqro_state_${currentUid}`).catch(() => {});
      localforage.removeItem(`test_session_${currentUid}`).catch(() => {});
      localforage.removeItem(`test_pool_${currentUid}`).catch(() => {});
      localforage.removeItem(`exam_session_${currentUid}`).catch(() => {});
      localforage.removeItem(`exam_pool_${currentUid}`).catch(() => {});
    }

    // 2. Eski format (izolyatsiyalanmagan) kalitlarni ham tozalash
    localStorage.removeItem('iqro_state');
    localStorage.removeItem('chqbt_state');
    localStorage.removeItem('sentObjectionIds');
    localStorage.removeItem('CUSTOM_EXAM_DATE');
    localStorage.removeItem('iqro_exam_date');

    // 3. Brute-force hisoblagichni tozalash
    localStorage.removeItem('iqro_login_attempts');
    localStorage.removeItem('iqro_cached_user');

    // 3b. ⚠️ AUDIT 2026-09-02 (3), B-1 — hamkor havolasidagi kod.
    // Chiqqan odamning taklifi qurilmada qolsa, keyingi kirgan hisobga
    // tegib ketardi. Kutilmagan taklifni qabul qilgan odamning ismi, ID'si
    // va natijalari o'zi tanlamagan hamkor ustozga ochiladi — va bu
    // qaytarilmaydi (redemptions yozuvi o'chirilmaydi).
    // Yo'qotilgan taklif esa qaytariladi: hamkor havolani qayta yuboradi.
    clearPendingPromoCode();

    // 3c. B-3: kunlik reja va o'quv shartnomasi ham qurilmaga bog'langan
    // (hisobga emas) — keyingi foydalanuvchi oldingisinikidan boshlamasin.
    localStorage.removeItem('zehin_daily_plan_v1');
    localStorage.removeItem('zehin_study_contract_v1');

    // 4. sessionStorage ni to'liq tozalash
    sessionStorage.clear();

    // 5. Firebase Auth dan chiqish
    return signOut(auth);
  };

  // Foydalanuvchi ma'lumotlarini context state va keshi bilan sinxron yangilash funksiyasi
  const updateUserData = (newData) => {
    setUser(prev => {
      if (!prev) return null;
      // O'zgarish yo'q bo'lsa AYNAN o'sha obyekt qaytadi (React qayta chizmaydi).
      //
      // ⚠️ 2026-09-14 — «Do'stlarni taklif qilish» sahifasi miltillardi.
      // Pastdagi `onSnapshot` users/{uid} dagi HAR QANDAY o'zgarishda
      // (pushStateAt, lastActiveAt, examDate…) shu funksiyani chaqiradi va
      // ilgari u doim YANGI obyekt yasardi — `[user]` ga bog'langan hamma
      // effekt qayta ishlardi. App.jsx dagi push effekti esa o'sha hujjatga
      // `pushStateAt` yozardi: yozuv → snapshot → yangi `user` → effekt → yozuv.
      // ReferralPage har aylanishda kod va statistikani qayta so'rab «⏳» ga
      // o'tib-qaytardi. Halqa App.jsx da ham uzildi; bu — ikkinchi to'siq.
      if (Object.keys(newData).every(k => Object.is(prev[k], newData[k]))) return prev;
      const updated = { ...prev, ...newData };
      localStorage.setItem('iqro_cached_user', JSON.stringify({
        uid: updated.uid,
        email: updated.email,
        displayName: updated.displayName,
        photoURL: updated.photoURL,
        avatarId: updated.avatarId,
        shortId: updated.shortId,
        schoolId: updated.schoolId ?? null,
        subject: updated.subject ?? null,
        partnerCode: updated.partnerCode ?? null,
        groupCode: updated.groupCode ?? null,
        isPremium: updated.isPremium,
        isTruePremium: updated.isTruePremium,
        premiumExpire: updated.premiumExpire ?? null,
        role: updated.role,
        trialStatus: updated.trialStatus,
        trialDaysLeft: updated.trialDaysLeft,
        urgencyMs: updated.urgencyMs,
        hasReferralDiscount: updated.hasReferralDiscount || false,
        discountPercent: updated.discountPercent || 0,
      }));
      return updated;
    });
  };

  // ─── Obuna holatini jonli kuzatish ───
  // To'lov saytda (Click) amalga oshadi va webhook users/{uid} hujjatini
  // yangilaydi. Ilova ochiq turgan bo'lsa ham premium darhol ochilishi uchun
  // shu hujjatni tinglaymiz — aks holda foydalanuvchi ilovani butunlay yopib
  // qayta ochishi kerak bo'lardi. Boshlang'ich yuklash onAuthStateChanged'da.
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return undefined;

    const unsub = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        latestUserDocRef.current = { uid, data };
        // Xom hujjatni ham tarqatamiz — iste'molchilar o'z `getDoc` larini
        // qilmasligi uchun (yuqoridagi `userDoc` izohiga qarang).
        setUserDoc(data);
        setUserDocLoaded(true);

        // ── Bloklangan hisob yoki 2-qurilma limiti tekshiruvi (0 qo'shimcha Firestore o'qish!) ──
        const isAdminAccount = data.role === 'admin' || ADMIN_EMAILS.includes(data.email || '');
        if (!isAdminAccount && data.isBanned === true) {
          setAuthError("Hisobingiz qoidabuzarlik sababli bloklangan. Murojaat uchun: @zehinuz");
          logout({ skipServerRemove: true });
          return;
        }

        if (!isAdminAccount && !import.meta.env.DEV && !registrationInFlight && !deviceRegisteringRef.current) {
          const myDeviceId = getOrCreateDeviceId();
          const regKey = `zehin_dev_reg_${uid}_${myDeviceId}`;
          const devices = Array.isArray(data.activeDevices) ? data.activeDevices : [];
          const isMyDeviceListed = devices.some((d) => d && d.id === myDeviceId);
          const wasRegisteredHere = localStorage.getItem(regKey) === '1';

          if (isMyDeviceListed) {
            if (!wasRegisteredHere) localStorage.setItem(regKey, '1');
          } else if (wasRegisteredHere && devices.length > 0) {
            // Shu qurilma ilgari ro'yxatda bo'lgan, lekin 3-qurilmadan kirilgach siqib chiqarilgan
            setAuthError(
              "Hisobingizga boshqa qurilmadan kirildi (maksimal 2 ta qurilma ruxsat etilgan). Shu qurilmada davom etish uchun qaytadan kiring."
            );
            logout({ skipServerRemove: true });
            return;
          } else if (!wasRegisteredHere) {
            if (devices.length >= MAX_ACTIVE_DEVICES) {
              setAuthError(
                "Ushbu hisobda allaqachon 2 ta qurilma faol. Shu qurilmada ishlash uchun parol bilan qaytadan kiring."
              );
              logout({ skipServerRemove: true });
              return;
            }
            // Yangilanishdan oldin kirgan mavjud foydalanuvchi (0 yoki 1 qurilma band) — bir marta jimgina ro'yxatga olamiz
            const syncKey = `${uid}:${myDeviceId}`;
            if (auth.currentUser && !deviceAutoSyncAttemptedRef.current.has(syncKey)) {
              deviceAutoSyncAttemptedRef.current.add(syncKey);
              registerCurrentDevice(auth.currentUser);
            }
          }
        }

        // ── Hamkor havolasidagi kod: QURILMADAN HISOBGA ──
        // Aynan shu yerda, chunki hujjat mavjudligi kafolatlangan (yuqoridagi
        // `exists()` tekshiruvi) — ro'yxatdan endi o'tgan foydalanuvchida ham
        // ishlaydi: hujjat yaratilishi shu kuzatuvchini uyg'otadi.
        // AWAIT QILINMAYDI: Firestore kvotasi tugaganda yozuv promise'i osilib
        // qolishi mumkin, obuna holatini yangilash esa kutib turmasligi kerak.
        // ⚠️ AUDIT 2026-09-02 (3), B-1 — qaror `services/promo.js` da va
        // testga olingan: hisobda taklif bo'lsa kod TOPSHIRILMAYDI, lekin
        // qurilmada ham QOLDIRILMAYDI. Ilgari u 7 kun qolib, keyingi kirgan
        // begona hisobga tegib ketardi.
        settlePendingPromoForAccount(uid, !!data.pendingPromo).catch(e =>
          console.warn("Hamkor kodini hisobga boglash xatosi:", e.message)
        );

        // premiumExpire — muddatning yagona manbasi. Sana o'tgan bo'lsa obuna
        // tugagan; xotiradagi isPremium qiymati false ga tushiriladi.
        let rawPremium = data.isPremium || false;
        if (rawPremium && data.premiumExpire) {
          const expDate = data.premiumExpire.toDate ? data.premiumExpire.toDate() : new Date(data.premiumExpire);
          if (!Number.isNaN(expDate.getTime()) && expDate < new Date()) {
            rawPremium = false;
          }
        }

        const trialInfo = computeTrialStatus({ ...data, isPremium: rawPremium });
        const isPremiumNow = rawPremium || trialInfo.status === 'trial' || trialInfo.status === 'urgency';

        updateUserData({
          ...(data.displayName ? { displayName: data.displayName } : {}),
          ...(data.photoURL !== undefined ? { photoURL: data.photoURL } : {}),
          isPremium: isPremiumNow,
          isTruePremium: rawPremium,
          premiumExpire: data.premiumExpire || null,
          role: data.role || 'user',
          avatarId: data.avatarId ?? null,
          ...(data.shortId ? { shortId: data.shortId } : {}),
          schoolId: data.schoolId || null,
          subject: data.subject || null,
          partnerCode: data.partnerCode || null,
          // Guruhga endigina qo'shilgan bo'lsa, haftalik diagnostika bo'limi
          // sahifani yangilamasdan darhol paydo bo'lishi uchun shu yerda ham.
          groupCode: data.promoRedeemed?.code || data.promoDiscount?.code || null,
          trialStatus: trialInfo.status,
          trialDaysLeft: trialInfo.daysLeft,
          urgencyMs: trialInfo.urgencyMs,
          hasReferralDiscount: trialInfo.hasReferralDiscount || false,
          discountPercent: trialInfo.discountPercent || 0,
        });
      },
      (err) => console.warn('Obuna kuzatuvchisi xatosi:', err.message)
    );

    return () => unsub();
  }, [user?.uid]);

  return (
    <AuthContext.Provider value={{
      user, userDoc, userDocLoaded, loading, authError, setAuthError,
      tgAuthEnabled,
      signInWithEmail, registerWithEmail,
      signInWithPhone,
      checkUserExists,
      checkUserInfo,
      startTelegramVerification,
      pollTelegramVerification,
      completeTelegramPasswordlessAuth,
      completeVerifiedRegistration,
      completeVerifiedPasswordReset,
      resetPassword,
      changePassword,
      logout,
      calculatePasswordStrength,
      checkLockout,
      updateUserData
    }}>
      {children}
    </AuthContext.Provider>
  );
};
