import React, { useContext, useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ToastContext } from '../context/ToastContext';
import { useAuth, computeTrialStatus } from '../context/AuthContext';
import { useAdmin } from '../hooks/useAdmin';
import { db, auth } from '../firebase';
import { getSettings, invalidateSettings } from '../utils/settingsCache';
import { buildAnnouncementItems, publishAnnouncements, describeAudience } from '../utils/announcements';
import {
  collection, query, orderBy, onSnapshot, where, getCountFromServer,
  updateDoc, deleteDoc, doc, getDoc, getDocs, addDoc, writeBatch, increment, setDoc, limit, documentId,
  runTransaction, startAfter, Timestamp
} from 'firebase/firestore';
import { getStorage, ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Shield, MessageCircle, Users, BarChart3,
  CheckCircle, Trash2, AlertTriangle,
  ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Search, Plus, Edit3, FileText, Zap,
  Bell, Send, CheckCircle2, AlertCircle, Info, ArrowLeft, UploadCloud,
  Download, Crown, Database, RefreshCw, Inbox, School, CreditCard, Ticket, X,
  Activity, Layers, Sparkles, MoreVertical, KeyRound, CalendarDays, Copy, Check, Flame, Trophy, Smartphone
} from 'lucide-react';

import './AdminPage.css';
import PromoTab from '../components/admin/PromoTab';
import SchoolsTab from '../components/admin/SchoolsTab';
import PartnerSetsTab from '../components/admin/PartnerSetsTab';
import LeadsTab from '../components/admin/LeadsTab';
import FixQuestionModal, { REASON_LABELS } from '../components/admin/FixQuestionModal';
import ResetPasswordModal from '../components/admin/ResetPasswordModal';
import { TOPICS, SUBJECTS } from '../data/mockData';
import { normalizeText, trigrams, jaccard } from '../utils/textSimilarity';
// A-1: shubhali savol diagnozi. AdminPage test qilib bo'lmaydigan hajmda,
// shuning uchun mantiq alohida, testlanadigan modulda turadi.
import {
  diagnoseQuestion, SUSP_MIN_SHOWN, SUSP_MIN_WRONG_RATE, SUSP_SCAN_LIMIT, SUSP_TOP,
} from '../utils/questionDiagnosis';
// K-3: dublikatni 47 000 o'qishsiz topish uchun.
import { qHashOf, normalizeQuestion } from '../utils/qHash';
// K-5: yuklashdan oldin siqish — 4 MB lik skrinshot butun bazaga tarqalmasin.
import { compressImage } from '../utils/compressImage';
import {
  logAdminAction, describeAdminAction, formatActionMeta, ADMIN_ACTION_GROUPS,
} from '../services/adminLog';
// Taklif chegirmasining AMALDAGI foizi va bonus hisobi — narx hisoblanadigan joylar bilan bir manba
import {
  effectiveReferralDiscount,
  computeBonusUsage,
  getReferralDiscountCountdown,
  MIN_PAID_FOR_REFERRAL_BONUS,
} from '../../api/_referralDiscount.js';
import { parseFirestoreDate } from '../utils/dailyGoal';
import { useModalA11y } from '../hooks/useModalA11y';
// Foydalanuvchi qidiruvi ALOHIDA modulda va testga olingan (utils/userSearch.js):
// aynan bu mantiq jimgina buzilib, mavjud odamni "bazada yo'q" ko'rsatgan edi.
import { matchesUserSearch, serverSearchKey } from '../utils/userSearch';
// 2026-08-20: «Xatolik yuz berdi» xabari sababni yashirib, adminni bir necha
// soat noto'g'ri joyda qidirishga majbur qildi (haqiqiy sabab — kvota tugashi).
import { describeFirebaseError, withWriteTimeout } from '../utils/firebaseError';
// 2026-09-05: Pro berilganini foydalanuvchi BILMASDI (to'lov va muddat tugashi
// yo'llarida xabar bor edi, admin yo'lida yo'q). Matn mantiqi testga olingan
// modulda — ism har doim ism emasligi aynan shu yerda hal qilinadi.
import { buildGrantMessage, buildGrantPush, GRANT_TITLE } from '../utils/premiumMessage';
import { asPromise } from '../utils/firestoreSafe';
import ConfirmDialog from '../components/shared/ConfirmDialog';

// Ro'yxatlar uchun yagona chegara. `users`/`referrals` ilgari CHEGARASIZ
// o'qilardi (A-15): panelga bir kirish = kolleksiyadagi hujjat soni qadar
// o'qish. Spark kunlik limiti 50 000 — 5 000 foydalanuvchida bu bir seansda
// kvotaning 10% i. Aniq odamni topish uchun sahifalash emas, SERVER tomonda
// qidiruv ishlatiladi (`searchUsersOnServer`).
const LIST_PAGE_SIZE = 200;

// ── Foydalanuvchilar ro'yxati uchun ALOHIDA chegara ──────────────────────
//
// TARIX:
//   2026-08-20: 200 → 500. Sabab — bazadagi ~390 hisobning ~190 tasi
//   ro'yxatga tushmasdi, qidiruv esa FAQAT yuklangan ro'yxat ichida
//   ishlardi, ya'ni "topilmadi" javobi yolg'on bo'lishi mumkin edi.
//   O'sha paytda chegarani ko'tarish yagona tez yechim edi.
//
//   2026-08-29: 500 → 100. Baza 502 ga yetdi va "chegarani ko'tarish"
//   strategiyasi tugadi: 3 000 hisobda ro'yxatni to'liq yuklash panelning
//   HAR ochilishida 3 000 o'qish degani. Qidiruv o'rniga endi server
//   indeksi javob beradi (`searchTokens` + `array-contains`, utils/
//   userSearch.js), ya'ni qidiruvning ishonchliligi ARTIQ shu chegaraga
//   bog'liq emas. Chegara shundan keyin faqat bitta ish qiladi — "oxirgi
//   ro'yxatdan o'tganlar" ko'rinishini beradi, va 100 ta buning uchun yetadi.
//
// NARXI (bepul Spark reja — kuniga 50 000 o'qish):
//   · panelni ochish: 500 o'qish → 100 o'qish (5 barobar arzon);
//   · qidiruv: ro'yxat hajmidan QAT'I NAZAR eng ko'pi ~30 o'qish;
//   · sessiya keshi (`readUserCache`) o'z o'rnida qoladi — bir sessiya
//     ichida qayta ochish umuman o'qimaydi.
//
// ⚠️ 100 ni ko'tarishdan OLDIN o'ylang: bu son endi qidiruvga ta'sir
// qilmaydi, faqat o'qish narxini oshiradi.
const USER_PAGE_SIZE = 100;

// Bitta server qidiruvi eng ko'pi shuncha hujjat o'qiydi (`array-contains`).
// Bu SON QIDIRUVNING BUTUN NARXI: baza 500 ta ham, 50 000 ta ham bo'lsa
// o'zgarmaydi — chunki filtrlash Firestore tomonda kechadi.
//
// Nega 30: bitta prefiks («abdulaziz») odatda 1-5 kishini beradi; 30 esa
// «ali» kabi keng prefiksda ham ma'noli ro'yxat qoldiradi. Kattaroq son
// foydali natija qo'shmaydi — admin baribir aniqroq yozadi — lekin har
// qidiruvni qimmatlashtiradi.
const USER_SEARCH_LIMIT = 30;

// Avtomatik qidiruv kutish vaqti. Admin yozib tugatgunicha so'rov
// YUBORILMAYDI — aks holda «abdulaziz» so'zi 9 ta so'rov bo'lardi.
const USER_SEARCH_DEBOUNCE = 700;

// Avtomatik qidiruv shundan qisqa matnda ishlamaydi. 3 harf — «ali», «zuh»
// kabi ma'noli eng qisqa bo'lak; undan qisqasi bazadan tasodifiy odam
// keltirardi va kvotani behuda yeyardi. Tugma bilan qo'lda qidirish esa
// 2 harfdan boshlab ishlaydi (serverSearchKey chegarasi).
const USER_AUTOSEARCH_MIN = 3;

// Foydalanuvchi ro'yxatining sessiya keshi. `sessionStorage` ATAYLAB
// (`localStorage` emas): ro'yxatda shaxsiy ma'lumot bor — u diskda uzoq
// yashamasligi, tab yopilishi bilan o'chishi kerak.
const USER_CACHE_KEY = 'iqro_admin_users_cache';
const USER_CACHE_TTL = 10 * 60 * 1000; // 10 daqiqa — yangi ro'yxatdan o'tganlar juda kechikmasin

// Jurnal bir bosqichda shuncha yozuv o'qiydi. Kichik saqlanadi: jurnalga kirish
// odatiy hol bo'lishi kerak, lekin har kirish 200 ta o'qish bo'lsa, kuzatuvning
// o'zi kvota muammosiga aylanadi. Davomi «Ko'proq» tugmasi bilan keladi.
const JOURNAL_PAGE_SIZE = 60;

// ── Sessiya keshi (kvotani tejash) ──────────────────────────────────────
// Panelni qayta ochish/yangilash har safar butun ro'yxatni o'qimasligi uchun
// ro'yxat 10 daqiqa `sessionStorage`da yashaydi. Kesh buzilgan/eskirgan
// bo'lsa jimgina tashlab yuboriladi — kesh HECH QACHON ma'lumotni
// ko'rsatmaslikka sabab bo'lmasligi kerak.
//
// ⚠️ JSON keshning nozik joyi: Firestore `Timestamp` obyekti `JSON.stringify`
// dan `{seconds, nanoseconds}` bo'lib chiqadi, ya'ni `.toDate()` metodini
// YO'QOTADI. Keshdan kelgan ro'yxat tirik ro'yxatdan farq qilib qolmasligi
// uchun bunday obyektlar qayta `Timestamp`ga aylantiriladi — aks holda
// `createdAt.toDate()` chaqirilgan joyda sana «—» bo'lib ko'rinardi.
const reviveTimestamps = (obj) => {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(reviveTimestamps);
  if (typeof obj.seconds === 'number' && typeof obj.nanoseconds === 'number'
      && Object.keys(obj).every(k => ['seconds', 'nanoseconds', 'type'].includes(k))) {
    return new Timestamp(obj.seconds, obj.nanoseconds);
  }
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = reviveTimestamps(v);
  return out;
};

const readUserCache = () => {
  try {
    const raw = sessionStorage.getItem(USER_CACHE_KEY);
    if (!raw) return null;
    const { at, list } = JSON.parse(raw);
    if (!Array.isArray(list) || !at || Date.now() - at > USER_CACHE_TTL) return null;
    return list.map(reviveTimestamps);
  } catch { return null; }
};

const writeUserCache = (list) => {
  // sessionStorage kvotasi to'lib qolishi (yoki private rejim) yuklashni
  // BUZMASLIGI kerak — shuning uchun xato jimgina yutiladi.
  try {
    sessionStorage.setItem(USER_CACHE_KEY, JSON.stringify({ at: Date.now(), list }));
  } catch { /* kesh — qulaylik, majburiyat emas */ }
};

const clearUserCache = () => {
  try { sessionStorage.removeItem(USER_CACHE_KEY); } catch { /* ahamiyatsiz */ }
};

// Yaqin-dublikat chegarasi (0..1). Yuqori = faqat juda o'xshashlar (matching/sequence soxta-ijobiyni kamaytiradi).
const DUP_SIM_THRESHOLD = 0.87;

// Bir marta tahlil qilinadigan maksimal savol soni (T-19). Bundan katta hajmda
// trigram indeksi xotirani portlatadi — admin avval fan filtrini tanlashi kerak.
const DUP_MAX_POOL = 8000;

// User-Agent satridan qisqa o'qiladigan nom chiqaradi ("Samsung Internet 30 · Android").
// Xatolarni tahlil qilishda eng kerakli ma'lumot — bu brauzer/OS: xatolarning
// ko'pchiligi aynan bitta muhitga bog'liq bo'lib chiqadi.
const prettyUA = (ua) => {
  if (!ua) return null;
  const ver = (re) => { const m = ua.match(re); return m ? m[1].split('.')[0] : ''; };
  let browser = 'Noma\'lum brauzer';
  if (/SamsungBrowser/.test(ua))            browser = `Samsung Internet ${ver(/SamsungBrowser\/([\d.]+)/)}`;
  else if (/Edg\//.test(ua))                browser = `Edge ${ver(/Edg\/([\d.]+)/)}`;
  else if (/OPR\/|Opera/.test(ua))          browser = `Opera ${ver(/OPR\/([\d.]+)/)}`;
  else if (/Firefox\//.test(ua))            browser = `Firefox ${ver(/Firefox\/([\d.]+)/)}`;
  else if (/Chrome\//.test(ua))             browser = `Chrome ${ver(/Chrome\/([\d.]+)/)}`;
  else if (/Version\/.*Safari/.test(ua))    browser = `Safari ${ver(/Version\/([\d.]+)/)}`;

  let os = '';
  if (/iPhone|iPad/.test(ua))      os = `iOS ${(ua.match(/OS (\d+)[_\d]*/) || [])[1] || ''}`.trim();
  else if (/Android/.test(ua))     os = 'Android';
  else if (/Windows/.test(ua))     os = 'Windows';
  else if (/Mac OS X/.test(ua))    os = 'macOS';
  return os ? `${browser.trim()} · ${os}` : browser.trim();
};

// Xato kartasida uid o'rniga o'qiladigan identifikator chiqaramiz.
// Login modeli telefon+parol (email — soxta `<telefon>@iqro.uz`), shuning uchun
// telefon eng foydali belgi; soxta email'dan telefon qismini ajratib olamiz.
const userLabel = (u) => {
  if (!u) return null;
  const phone = u.phoneNumber || u.phone
    || (typeof u.email === 'string' && u.email.endsWith('@iqro.uz') ? u.email.split('@')[0] : '');
  const email = typeof u.email === 'string' && !u.email.endsWith('@iqro.uz') ? u.email : '';
  const parts = [u.displayName, phone || email].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
};

// ⚠️ ADMIN AUDIT 2026-08-06, A-14 BAND — tahrirlash formasi ilgari `{...q}`
// bilan to'ldirilardi. Firestore hujjatlari `{ id: d.id, ...d.data() }`
// ko'rinishida yuklanadi, ya'ni `id` ham formaga tushardi va saqlashda
// `updateDoc(..., { id: '<docId>' })` sifatida HUJJAT ICHIGA qaytib yozilardi.
// Zarar cheklangan (rules faqat topicId/category ni tekshiradi), lekin har
// tahrirlangan savol ortiqcha maydon olardi va bu zaxira JSON hamda import
// formatiga oqib o'tardi. Endi faqat tahrirlanadigan maydonlar ko'chiriladi.
const toEditableQuestion = (q) => ({
  q: q.q || '',
  opts: Array.isArray(q.opts) && q.opts.length ? [...q.opts] : ['', '', '', ''],
  correct: Number.isInteger(q.correct) ? q.correct : 0,
  topicId: q.topicId ?? 0,
  explanation: q.explanation || '',
  mnemonic: q.mnemonic || '',
  image: q.image || '',
});

const getCategoryFromTopicId = (topicId) => {
  const raw = Array.isArray(topicId) ? topicId[0] : topicId;
  const idNum = parseInt(raw, 10);
  const topicObj = TOPICS.find(t => t.id === idNum);
  return topicObj ? topicObj.category : 'chqbt';
};

// `users/{uid}.subject` DOIM fan `id` sini saqlaydi (nomini emas) — yozuvchi
// ikkita joy bor va ikkalasi ham `SUBJECTS[].id` beradi:
// OnboardingPage.jsx:366 va EditProfileModal.jsx:82. Shu sabab aggregatsiya
// so'rovlarini to'g'ridan-to'g'ri `id` bo'yicha yuritsa bo'ladi.
const SUBJECT_NAMES = Object.fromEntries(SUBJECTS.map(s => [s.id, s.name]));
const SUBJECT_MAP = Object.fromEntries(SUBJECTS.map(s => [s.id, s]));
const subjectName = (id) => (id ? (SUBJECT_NAMES[id] || id) : null);

const formatAdminUserIdentity = (u) => {
  if (!u) return "Identifikator yo'q";
  const iqroMatch = typeof u.email === 'string' ? /^(\d{9,15})@iqro\.uz$/i.exec(u.email.trim()) : null;
  const rawDigits = String(u.phone || u.phoneNumber || iqroMatch?.[1] || '').replace(/\D/g, '');
  if (/^998\d{9}$/.test(rawDigits)) {
    return `+998 ${rawDigits.slice(3, 5)} ${rawDigits.slice(5, 8)} ${rawDigits.slice(8, 10)} ${rawDigits.slice(10, 12)}`;
  }
  if (rawDigits.length >= 9) return `+${rawDigits}`;
  if (u.email && !iqroMatch) return u.email;
  return u.email || "Identifikator yo'q";
};

// EditProfileModal.jsx:16 dagi TOIFALAR bilan bir xil lug'at. ATAYLAB nusxa:
// o'sha fayldan import qilish butun profil modalini (DateInput, i18n va h.k.)
// admin bandliga tortib kelardi — bu yerda kerak bo'lgani atigi 5 ta yorliq.
const TOIFA_NAMES = {
  mutaxassis: 'Mutaxassis',
  ikkinchi: 'Ikkinchi toifa',
  birinchi: 'Birinchi toifa',
  oliy: 'Oliy toifa',
  milliy: 'Milliy sertifikat',
  kasbiy: 'Kasbiy sertifikat',
  sertifikat: 'Milliy sertifikat',
};

const AdminPage = () => {
  const { isAdmin } = useAdmin();
  const { user } = useAuth();
  const { showToast } = useContext(ToastContext);
  const navigate = useNavigate();

  const [tab, setTab] = useState('objections'); // objections | requests | questions | users | stats | tariffs | notifications | referrals | promos | errors

  // ── Kuzatuv: client xatolari (errorLogs) ──
  const [errorLogs, setErrorLogs] = useState([]);
  const [errorsLoading, setErrorsLoading] = useState(false);
  const [errorsShowResolved, setErrorsShowResolved] = useState(false); // hal qilinganlarni ko'rsatish
  const [errorUsers, setErrorUsers] = useState({}); // uid -> users/{uid} hujjati
  const [errorsError, setErrorsError] = useState(null);
  const loadErrorLogs = () => {
    setErrorsLoading(true);
    setErrorsError(null);
    getDocs(query(collection(db, 'errorLogs'), orderBy('ts', 'desc'), limit(100)))
      .then(async snap => {
        const logs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        setErrorLogs(logs);

        // uid'larni ismga aylantirish uchun users hujjatlarini olamiz.
        // FAQAT noyob uid'lar va 30 talik bo'laklarda (`in` filtri chegarasi) —
        // 100 ta log bo'lsa ham bu ko'pi bilan bir nechta so'rov, o'qish kvotasi
        // behuda sarflanmaydi.
        const uids = [...new Set(logs.map(l => l.uid).filter(Boolean))];
        if (!uids.length) { setErrorUsers({}); return; }
        const map = {};
        for (let i = 0; i < uids.length; i += 30) {
          const chunk = uids.slice(i, i + 30);
          const us = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', chunk)));
          us.docs.forEach(d => { map[d.id] = d.data(); });
        }
        setErrorUsers(map);
      })
      .catch(e => {
        // Ilgari xato faqat `console.error` ga tushardi — admin bo'sh ro'yxatni
        // ko'rib "xato yo'q" deb o'ylardi (A-3/D-5).
        console.error('errorLogs load:', e);
        setErrorsError(e?.message || 'Yuklashda xatolik');
      })
      .finally(() => setErrorsLoading(false));
  };
  // ⚠️ JURNAL AUDITI 2026-08-15: bu tugma yagona QAYTARILMAS amal edi, lekin
  // (a) tasdiq so'ramasdi — telefonda ✅ va 🗑 yonma-yon, xato bosish oson;
  // (b) hech qayerda qayd etilmasdi — ya'ni kuzatuv yozuvini bir bosishda
  // izsiz yo'q qilish mumkin edi. Jurnalning o'zini tozalash ham jurnalga
  // tushishi kerak, aks holda audit izi ishonchsiz.
  const deleteErrorLog = (id) => {
    const target = errorLogs.find(e => e.id === id);
    confirmAction("Bu xato yozuvini butunlay o'chirasizmi? (Odatda «hal qilindi» belgilash yetarli)", async () => {
      try {
        await deleteDoc(doc(db, 'errorLogs', id));
        setErrorLogs(prev => prev.filter(e => e.id !== id));
        logAdminAction('log.delete', id, { xabar: (target?.message || '').slice(0, 80) });
      } catch (e) {
        showToast("O'chirishda xato", 'error');
      }
    });
  };
  // `resolved` maydoni /api/log-error tomonidan false bilan yoziladi — shu
  // yergacha hech qayerda ishlatilmasdi. Endi "hal qilindi" belgisi bilan
  // bog'landi: bir marta ko'rib chiqilgan xato ro'yxatdan yashiriladi,
  // lekin o'chirilmaydi (takrorlanishini kuzatish uchun kerak).
  const toggleErrorResolved = async (id, next) => {
    try {
      await updateDoc(doc(db, 'errorLogs', id), { resolved: next });
      setErrorLogs(prev => prev.map(e => (e.id === id ? { ...e, resolved: next } : e)));
    } catch (e) {
      showToast('Belgilashda xato', 'error');
    }
  };
  // A-16: ilgari kesh guard'i yo'q edi — tablar orasida har almashishda 100 ta
  // log + uid'lar bo'yicha `in` so'rovlari qayta o'qilardi. Yangilash tugmasi
  // allaqachon bor, demak avtomatik qayta o'qishning ma'nosi yo'q.
  useEffect(() => {
    if (!isAdmin || tab !== 'journal') return;
    if (errorLogs.length > 0 || errorsError) return;
    loadErrorLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAdmin]);

  const visibleErrorLogs = errorsShowResolved ? errorLogs : errorLogs.filter(e => !e.resolved);
  const unresolvedErrorCount = errorLogs.filter(e => !e.resolved).length;

  // ── Xatolarni GURUHLASH ─────────────────────────────────────────────
  //
  // ⚠️ JURNAL TAHLILI 2026-08-28 — nega kerak bo'ldi:
  //   Jurnalda 198 yozuv bor edi, ularning 164 tasi (83%) BITTA xato.
  //   Ro'yxat esa tekis, 100 talik: admin ekranni to'ldirgan bir xil
  //   yozuvlarni ko'rib «ko'p xato bor» deb o'ylardi, qolgan 6 xil xato
  //   (jumladan ikkita ishlab chiqarish crash’i) esa ko’rinmay ketdi.
  //   Guruhlangan ko'rinishda «1 ta xato × 164 marta» va «164 ta xato»
  //   farqi darrov ajraladi — jurnalning butun ma’nosi shunda.
  //
  // Imzo: xabar boshidagi `Uncaught` / `...Error:` prefiksi olib tashlanadi —
  // ayni nosozlik brauzerga qarab uch xil prefiks bilan kelardi va tekis
  // ro'yxatda uch alohida xato bo'lib ko'rinardi.
  /** Domensiz yo'l: `https://zehin.uz/exam` -> `/exam` */
  const shortUrl = (u) => String(u || '').replace(/^https?:\/\/[^/]+/, '');

  const errorSignature = (msg) =>
    String(msg || '(xabarsiz)').replace(/^(Uncaught +)?(\w*Error: *)?/i, '').slice(0, 140);

  const [errorsGrouped, setErrorsGrouped] = useState(true);
  const [openErrorGroup, setOpenErrorGroup] = useState(null);

  const errorGroups = useMemo(() => {
    const map = new Map();
    for (const log of visibleErrorLogs) {
      const sig = errorSignature(log.message);
      if (!map.has(sig)) map.set(sig, { sig, logs: [], uids: new Set(), urls: new Set() });
      const g = map.get(sig);
      g.logs.push(log);
      if (log.uid) g.uids.add(log.uid);
      if (log.url) g.urls.add(shortUrl(log.url));
    }
    // Eng ko’p takrorlangani tepada: jurnal ochilganda birinchi ko’rinadigan
    // narsa eng qimmat muammo bo’lishi kerak.
    return [...map.values()].sort((a, b) => b.logs.length - a.logs.length);
  }, [visibleErrorLogs]);

  // Tekis ko'rinishda ham AYNI shakl ishlatiladi (bitta yozuvli guruh) —
  // shunda render mantiqi ikkiga bo’linmaydi.
  const errorItems = useMemo(() => (errorsGrouped
    ? errorGroups
    : visibleErrorLogs.map(l => ({
        sig: l.id,
        logs: [l],
        uids: new Set(l.uid ? [l.uid] : []),
        urls: new Set(l.url ? [shortUrl(l.url)] : []),
      }))
  ), [errorsGrouped, errorGroups, visibleErrorLogs]);

  // Butun guruhni bir yozuvda hal qilindi deb belgilash.
  // `writeBatch` ATAYLAB: 164 ta alohida `updateDoc` kunlik yozuv kvotasining
  // (bepul rejada 20 000) sezilarli qismini yeb qo’yardi.
  const resolveErrorGroup = async (group, next) => {
    const target = group.logs.filter(l => !!l.resolved !== next);
    if (target.length === 0) return;
    try {
      for (let i = 0; i < target.length; i += 400) {
        const batch = writeBatch(db);
        target.slice(i, i + 400).forEach(l => batch.update(doc(db, 'errorLogs', l.id), { resolved: next }));
        await batch.commit();
      }
      const ids = new Set(target.map(l => l.id));
      setErrorLogs(prev => prev.map(e => (ids.has(e.id) ? { ...e, resolved: next } : e)));
      logAdminAction('log.resolve_group', group.sig || null, { soni: target.length, holat: next ? 'hal' : 'ochiq' });
      showToast(`${target.length} ta yozuv belgilandi`, 'success');
    } catch (e) {
      showToast('Belgilashda xato', 'error');
    }
  };

  // ── Admin harakatlari jurnali (B-5) ──
  // «Jurnal» tabi ichida ikkinchi ko'rinish: client xatolari va admin amallari
  // bir xil turdagi ma'lumot (kuzatuv), shuning uchun 12-tab ochilmadi —
  // telefonda tab qatori allaqachon siqiq.
  const [journalView, setJournalView] = useState('errors'); // errors | actions
  const [adminActions, setAdminActions] = useState([]);
  const [actionsLoading, setActionsLoading] = useState(false);
  const [actionsError, setActionsError] = useState(null);
  const [actionsCursor, setActionsCursor] = useState(null);   // oxirgi hujjat (startAfter uchun)
  const [actionsDone, setActionsDone] = useState(false);      // oxiriga yetdikmi
  const [actionsMoreLoading, setActionsMoreLoading] = useState(false);
  const [actionFilter, setActionFilter] = useState('all');    // all | danger | guruh kaliti
  const [actionSearch, setActionSearch] = useState('');
  const loadAdminActions = () => {
    setActionsLoading(true);
    setActionsError(null);
    // ⚠️ JURNAL AUDITI 2026-08-15 — tartiblash HAMON `createdAt` (mijoz vaqti).
    // `ts` (serverTimestamp) yangi qo'shildi, lekin unga o'tib bo'lmaydi:
    // Firestore `orderBy` maydoni YO'Q hujjatlarni natijadan butunlay tashlab
    // yuboradi — eski yozuvlar jurnaldan g'oyib bo'lardi. `ts` faqat mijoz
    // soati bilan nomuvofiqlikni fosh qilish uchun ishlatiladi (pastda ⚠️).
    getDocs(query(collection(db, 'adminActions'), orderBy('createdAt', 'desc'), limit(JOURNAL_PAGE_SIZE)))
      .then(snap => {
        setAdminActions(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setActionsCursor(snap.docs[snap.docs.length - 1] || null);
        setActionsDone(snap.docs.length < JOURNAL_PAGE_SIZE);
      })
      .catch(e => {
        console.error('adminActions load:', e);
        // Eng ehtimoliy sabab — firestore.rules hali deploy qilinmagan
        setActionsError(e?.code === 'permission-denied'
          ? "Ruxsat yo'q — `firebase deploy --only firestore:rules` bajarilganmi?"
          : (e?.message || 'Yuklashda xatolik'));
      })
      .finally(() => setActionsLoading(false));
  };
  // Sahifalash: ilgari jurnal eng yangi 100 tada TUGARDI va bundan oldingiga
  // yo'l yo'q edi — "o'tgan oyda kim o'chirgan?" degan savolga javob berib
  // bo'lmasdi, ya'ni audit izi amalda 100 ta amaldan iborat edi.
  const loadMoreAdminActions = () => {
    if (!actionsCursor || actionsMoreLoading) return;
    setActionsMoreLoading(true);
    getDocs(query(
      collection(db, 'adminActions'), orderBy('createdAt', 'desc'),
      startAfter(actionsCursor), limit(JOURNAL_PAGE_SIZE),
    ))
      .then(snap => {
        setAdminActions(prev => [...prev, ...snap.docs.map(d => ({ id: d.id, ...d.data() }))]);
        setActionsCursor(snap.docs[snap.docs.length - 1] || null);
        setActionsDone(snap.docs.length < JOURNAL_PAGE_SIZE);
      })
      .catch(e => showToast(e?.message || 'Yuklashda xatolik', 'error'))
      .finally(() => setActionsMoreLoading(false));
  };
  useEffect(() => {
    if (!isAdmin || tab !== 'journal' || journalView !== 'actions') return;
    if (adminActions.length > 0 || actionsError) return;
    loadAdminActions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, journalView, isAdmin]);

  // ── Jurnal filtri ──
  // 30 dan ortiq amal turi bor: filtrsiz ro'yxat "kim savolni o'chirdi?"
  // savoliga javob bermaydi — ko'z bilan qidirish kerak bo'ladi. Filtr
  // YUKLANGAN yozuvlar ustida ishlaydi (server tomonda `where` + `orderBy`
  // kompozit indeks talab qiladi, u esa har filtr uchun alohida indeks).
  const filteredActions = adminActions.filter(a => {
    const info = describeAdminAction(a.type);
    if (actionFilter === 'danger' && !info.danger) return false;
    if (actionFilter !== 'all' && actionFilter !== 'danger' && info.group !== actionFilter) return false;
    if (!actionSearch.trim()) return true;
    const needle = actionSearch.trim().toLowerCase();
    return [info.label, a.type, a.actorEmail, a.target, formatActionMeta(a.meta)]
      .filter(Boolean).join(' ').toLowerCase().includes(needle);
  });

  // ── Tab qatorini boshqarish va surish (Desktop & Mobile) ──
  const activeTabRef = useRef(null);
  const tabsContainerRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollButtons = useCallback(() => {
    const el = tabsContainerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 10);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 10);
  }, []);

  useEffect(() => {
    const el = tabsContainerRef.current;
    if (!el) return;
    updateScrollButtons();
    el.addEventListener('scroll', updateScrollButtons, { passive: true });
    window.addEventListener('resize', updateScrollButtons);
    return () => {
      el.removeEventListener('scroll', updateScrollButtons);
      window.removeEventListener('resize', updateScrollButtons);
    };
  }, [updateScrollButtons]);

  useEffect(() => {
    activeTabRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    updateScrollButtons();
  }, [tab, updateScrollButtons]);

  const scrollTabs = (direction) => {
    const el = tabsContainerRef.current;
    if (!el) return;
    const scrollAmount = 280;
    el.scrollBy({ left: direction === 'left' ? -scrollAmount : scrollAmount, behavior: 'smooth' });
  };

  const handleTabsWheel = (e) => {
    const el = tabsContainerRef.current;
    if (!el) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
      updateScrollButtons();
    }
  };

  // ── To'lovlar (B-1) ──
  // ⚠️ ADMIN AUDIT 2026-08-06, B-1 BAND: `firestore.rules:197` da
  // `payments` admin uchun ochiq va izohida "faqat admin ko'radi
  // ('to'ladim, premium yo'q' murojaatlarini tekshirish uchun)" deb yozilgan.
  // Bunday UI umuman YO'Q edi — admin bu ma'lumotni faqat Firebase konsolidan
  // ko'ra olardi. `AMOUNT_MISMATCH` bilan rad etilgan to'lovlar ham ko'rinmasdi.
  const [payments, setPayments] = useState([]);
  const [paymentUsers, setPaymentUsers] = useState({}); // uid -> users/{uid}
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('all'); // all | success | issues
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState(null);
  const loadPayments = ({ force = false } = {}) => {
    if (!force && payments.length > 0) return;
    setPaymentsLoading(true);
    setPaymentsError(null);
    getDocs(query(collection(db, 'payments'), orderBy('createdAt', 'desc'), limit(LIST_PAGE_SIZE)))
      .then(async snap => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        setPayments(list);
        const uids = [...new Set(list.map(p => p.uid).filter(Boolean))];
        if (!uids.length) return;
        const map = {};
        for (let i = 0; i < uids.length; i += 30) {
          const chunk = uids.slice(i, i + 30);
          const us = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', chunk))).catch(() => null);
          us?.docs.forEach(d => { map[d.id] = { id: d.id, ...d.data() }; });
        }
        setPaymentUsers(prev => ({ ...prev, ...map }));
      })
      .catch(e => {
        console.error('payments load:', e);
        setPaymentsError(e?.message || 'Yuklashda xatolik');
      })
      .finally(() => setPaymentsLoading(false));
  };
  useEffect(() => {
    if (!isAdmin || tab !== 'payments') return;
    loadPayments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAdmin]);

  // ── Hisobni o'chirish arizalari (B-2) ──
  // ⚠️ `firestore.rules:289` admin uchun ochiq, `api/notify-admin.js:161`
  // yozadi, lekin UI YO'Q edi. Yagona xabar kanali — Telegram, u esa
  // `TELEGRAM_BOT_TOKEN` sozlanmagan bo'lsa jimgina `false` qaytaradi
  // (notify-admin.js:94) → ariza BUTUNLAY yo'qolardi. Google Play bo'yicha
  // bu arizalarga javob berish majburiyati bor.
  const [deletionRequests, setDeletionRequests] = useState([]);
  const [delReqLoading, setDelReqLoading] = useState(false);
  // ⚠️ AUDIT 2026-09-02 (2), A-4 — mantiqiy bayroq, ro'yxat UZUNLIGI emas.
  // Ilgari shart `deletionRequests.length > 0` edi: kolleksiya bo'sh bo'lsa
  // (odatiy holat) u hech qachon bajarilmas va tab har ochilganda so'rov
  // qaytadan ketardi. Qo'shni bo'limlar (`proLoaded`, `gapsLoaded`,
  // `questionsLoaded`) allaqachon shu naqshda.
  const [delReqLoaded, setDelReqLoaded] = useState(false);
  const [delReqError, setDelReqError] = useState(null);
  // Bajarilgan arizalar standart holatda YASHIRIN (2026-08-19) — pastdagi
  // `visibleDeletionRequests` ga qarang.
  const [delReqShowDone, setDelReqShowDone] = useState(false);
  const loadDeletionRequests = ({ force = false } = {}) => {
    if (!force && delReqLoaded) return;
    setDelReqLoading(true);
    setDelReqError(null);
    getDocs(query(collection(db, 'deletionRequests'), orderBy('createdAt', 'desc'), limit(50)))
      .then(snap => {
        setDeletionRequests(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setDelReqLoaded(true);
      })
      .catch(e => {
        console.error('deletionRequests load:', e);
        setDelReqError(e?.message || 'Yuklashda xatolik');
      })
      .finally(() => setDelReqLoading(false));
  };
  useEffect(() => {
    if (!isAdmin || tab !== 'deletions') return;
    loadDeletionRequests();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAdmin]);
  const newDeletionRequests = deletionRequests.filter(r => r.status === 'pending').length;
  const doneDeletionRequests = deletionRequests.length - newDeletionRequests;
  // Ekranda faqat javob KUTAYOTGANLAR. Bajarilganlar ro'yxatdan chiqadi, lekin
  // hujjat o'chirilmaydi — 'Arxiv' tugmasi ularni qaytarib ko'rsatadi.
  const visibleDeletionRequests = delReqShowDone
    ? deletionRequests
    : deletionRequests.filter(r => r.status === 'pending');

  // ⚠️ 2026-08-19 — "Bajarildi" tugmasi arizaning HOLATINI o'zgartiradi,
  // hisobni o'chirmaydi (haqiqiy o'chirish — pastdagi ro'yxatda ⋮ → o'chirish,
  // `api/notify-admin?action=delete-user`). Ilgari admin telefonni QO'LDA
  // ko'chirib, qidiruv maydoniga qo'yib, "Bazadan qidirish"ni bosardi — uch
  // qadam, va raqamni adashtirsa BOSHQA odam o'chib ketishi mumkin edi.
  // Endi ariza telefonini to'g'ridan-to'g'ri server qidiruviga uzatamiz.
  const findUserFromRequest = (phone) => {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length < 9) { showToast("Arizada telefon raqami yo'q", 'error'); return; }
    setUserSearch(digits);
    searchUsersOnServer(digits);
    // Natija Foydalanuvchilar ro'yxatida chiqadi — ariza endi alohida tabda
    // turgani uchun o'sha tabga o'tkazamiz, aks holda admin qidiruv ishlamadi
    // deb o'ylardi.
    setTab('users');
  };

  const setDeletionRequestStatus = async (id, status) => {
    try {
      const handledAt = new Date().toISOString();
      await updateDoc(doc(db, 'deletionRequests', id), { status, handledAt });
      // `handledAt` lokal holatga ham yoziladi — arxivda 'qachon bajarilgani'
      // sahifani yangilamasdan ko'rinsin.
      setDeletionRequests(prev => prev.map(r => (r.id === id ? { ...r, status, handledAt } : r)));
      // Hisobni o'chirish — huquqiy ahamiyatga ega so'rov: "bajarildi" deb kim
      // va qachon belgilagani keyinchalik isbot bo'ladi.
      logAdminAction('deletion_request.status', id, { holat: status });
      showToast(status === 'done' ? "Bajarildi deb belgilandi" : 'Holat yangilandi', 'success');
    } catch (e) {
      showToast('Xatolik: ' + e.message, 'error');
    }
  };

  // ── Foydalanuvchi kartochkasi (B-3) ──
  // Qatorda faqat ism/email va 3 ta tugma bor edi: obuna qachon tugashi,
  // qanday olingani, ro'yxatdan o'tgan sanasi HECH QAYERDA ko'rinmasdi.
  // Ma'lumot allaqachon yuklangan — qo'shimcha o'qish kerak emas (0 kvota).
  const [userCard, setUserCard] = useState(null);

  // ── Qator amallari menyusi (⋮) ──
  // Ilgari har qatorda 3 ta ikonka-tugma turardi (Pro / Rol / O'chirish) —
  // ular ~110px joy egallab, ism, PRO muddati, fan va oxirgi faollik
  // matnlarini siqib qo'yardi (telefonda ism «...» bilan kesilardi). Endi
  // bitta ⋮ tugmasi (32px) va amallar menyu ichida — matnli, ya'ni
  // «bu ikonka nima qilardi?» degan savol ham qolmaydi.
  // Holat: { id, up } — `up` menyu tepaga ochilishini bildiradi (qator ekran
  // pastida bo'lsa; aks holda menyu ekrandan chiqib ketardi).
  const [userMenu, setUserMenu] = useState(null);
  const closeUserMenu = () => setUserMenu(null);
  const toggleUserMenu = (id, btn) => {
    setUserMenu(prev => {
      if (prev?.id === id) return null;
      const r = btn.getBoundingClientRect();
      return { id, up: r.bottom + 200 > window.innerHeight };
    });
  };
  // Amal bajarilishi bilan menyu yopiladi — aks holda tasdiq oynasi
  // ustida osilib qolardi.
  const runUserAction = (fn) => { closeUserMenu(); fn(); };

  // Tashqariga bosish / Escape — menyuni yopadi.
  // ⚠️ Bu yerda `position: fixed` ko'rinmas qatlam ISHLATILMAYDI: qator
  // hover'da `transform: translateY(-2px)` oladi (AdminPage.css), transform
  // esa `fixed` uchun containing block yaratadi — qatlam butun ekranni emas,
  // qatorning o'zini qoplab qolardi va menyu yopilmasdi.
  useEffect(() => {
    if (!userMenu) return;
    const onDown = (e) => { if (!e.target.closest?.('.admin-menu-wrap')) closeUserMenu(); };
    const onKey = (e) => { if (e.key === 'Escape') closeUserMenu(); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [userMenu]);

  // ── Platforma umumiy statistikasi (arzon count so'rovlari) ──
  const [overview, setOverview] = useState(null); // { users, premium, questions, referrals, unsolvedObjections }
  // Savol paketi holati (`settings/version.bundles`) — "savol yuklash arzonmi
  // yoki qimmatmi?" degan savolning yagona ko'rsatkichi.
  const [bundleInfo, setBundleInfo] = useState(null); // null | { fanlar, savollar, updatedAt }
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState(null);

  // ── Fan kesimi: qaysi fan o'qituvchilari nechta ──
  // { rows: [{ id, name, total, premium, questions }], unknown, totalUsers, totalQuestions }
  const [subjectStats, setSubjectStats] = useState(null);
  const [subjectStatsLoading, setSubjectStatsLoading] = useState(false);
  const [subjectStatsError, setSubjectStatsError] = useState(null);
  const [subjectFilter, setSubjectFilter] = useState('all'); // all | <fan id> | none

  // ── Kunlik faollik tarixi (`metrics/{YYYY-MM-DD}`) ──
  // 14 ta hujjat = 14 o'qish, faqat "Statistika" tabi ochilganda.
  const [metrics, setMetrics] = useState([]);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metricsError, setMetricsError] = useState(null);
  // `undefined` — hali o'qilmagan, `null` — hujjat YO'Q (cron hech qachon
  // ishlamagan). Farq muhim: ikkinchisi nosozlik, birinchisi shunchaki kutish.
  const [cronHealth, setCronHealth] = useState(undefined);
  const [cronTriggering, setCronTriggering] = useState(false);
  const [lbRebuilding, setLbRebuilding] = useState(false);
  const [objTopicRows, setObjTopicRows] = useState(null);
  const [objTopicLoading, setObjTopicLoading] = useState(false);
  const [tgBotInfo, setTgBotInfo] = useState(undefined);
  const [tgBotConnecting, setTgBotConnecting] = useState(false);

  // ── Referral statistika state ──
  const [allReferrals, setAllReferrals] = useState([]);
  const [referralLoading, setReferralLoading] = useState(false);
  const [referralSummary, setReferralSummary] = useState({ total: 0, paid: 0, pending: 0, totalBonus: 0 });
  const [objections, setObjections] = useState([]);
  const [questionRequests, setQuestionRequests] = useState([]); // "Ko'proq savol kerak" so'rovlari
  // So'rov egalarining profillari (uid -> users/{uid} yoki null = hisob yo'q).
  const [reqUsers, setReqUsers] = useState({});
  const [users, setUsers] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  // Baza haqiqatan yuklanganmi. `questions.length > 0` YETARLI EMAS: bo'sh baza
  // ham 0 uzunlik beradi, JSON import esa dublikat tekshiruvi uchun aynan shu
  // farqni bilishi kerak (T-3).
  const [questionsLoaded, setQuestionsLoaded] = useState(false);
  // ⚠️ ADMIN AUDIT 2026-08-06, B-6 BAND — savol tahriri va «Yangilanishni
  // yuborish» hech qanday tarzda bog'lanmagan edi. Admin savolni tuzatib
  // publish qilishni unutsa, foydalanuvchilar ESKI keshdagi savolni ko'raveradi
  // (loyihaning ma'lum keshi tuzog'i: scripts/bump-questions-version.mjs).
  // Endi har yozuvdan keyin Savollar tabida ogohlantirish tasmasi chiqadi.
  const [pendingPublish, setPendingPublish] = useState(false);
  // Delta-only bundle sync uchun o'zgargan/o'chirilgan savollar jurnali:
  // Map<category, { upserts: Map<id, obj>, deletes: Set<id> }>
  const dirtyBundleOpsRef = useRef(new Map());
  const queueBundleUpsert = useCallback((cat, qObj) => {
    const c = Array.isArray(cat) ? cat[0] : cat;
    if (!c || !qObj?.id) return;
    if (!dirtyBundleOpsRef.current.has(c)) {
      dirtyBundleOpsRef.current.set(c, { upserts: new Map(), deletes: new Set() });
    }
    const entry = dirtyBundleOpsRef.current.get(c);
    entry.deletes.delete(String(qObj.id));
    entry.upserts.set(String(qObj.id), qObj);
  }, []);
  const queueBundleDelete = useCallback((cat, id) => {
    const c = Array.isArray(cat) ? cat[0] : cat;
    if (!c || !id) return;
    if (!dirtyBundleOpsRef.current.has(c)) {
      dirtyBundleOpsRef.current.set(c, { upserts: new Map(), deletes: new Set() });
    }
    const entry = dirtyBundleOpsRef.current.get(c);
    entry.upserts.delete(String(id));
    entry.deletes.add(String(id));
  }, []);

  // Yuborilmagan savol o'zgarishlari (dirtyBundleOpsRef) turganda tabni tasodifan yopishdan himoya
  useEffect(() => {
    if (!pendingPublish) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [pendingPublish]);
  const [loading, setLoading] = useState(true);
  const [objectionsError, setObjectionsError] = useState(null);
  // E'tirozlar ro'yxati oynasi: listener shu chegara bilan ishlaydi (T-8),
  // «Yana yuklash» uni oshiradi.
  const [objLimit, setObjLimit] = useState(LIST_PAGE_SIZE);
  // Bazadagi HAQIQIY sonlar (aggregatsiya): { total, unsolved }.
  // `objections` massivi faqat yuklangan oyna — «jami» undan chiqmaydi.
  const [objCounts, setObjCounts] = useState(null);
  const objCountTimerRef = useRef(null);
  // ADMIN UX AUDIT 2026-08-18, M-2: «Tuzatish» oynasi ochilgan e'tiroz.
  const [fixTarget, setFixTarget] = useState(null);
  // A-1: shubhali savollar ro'yxati (ataylab yuklanadi — kvota).
  const [suspicious, setSuspicious] = useState([]);
  const [suspLoading, setSuspLoading] = useState(false);
  const [suspError, setSuspError] = useState(null);
  const [suspLoaded, setSuspLoaded] = useState(false);
  const [suspOpen, setSuspOpen] = useState(false);
  // K-3: bir martalik `qHash` to'ldirish holati.


  // A-3: «hozir faol» — 15 daqiqalik oyna (pastdagi effekt izohiga qarang).
  const [liveActive, setLiveActive] = useState(null);
  const [search, setSearch] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState(null);
  const [userSearchServer, setUserSearchServer] = useState(false); // server qidiruvi natijasimi
  // Ro'yxat `USER_PAGE_SIZE` chegarasiga tiqilib qoldimi — ya'ni bazada
  // ro'yxatda KO'RINMAYDIGAN odam bormi. Faqat shu holatda mijozdagi qidiruv
  // to'liq emas, va UI shuni ochiq aytishi kerak.
  const [usersTruncated, setUsersTruncated] = useState(false);
  // Bazadan YUKLANGAN ro'yxatning hajmi — `users.length` dan FARQ QILADI.
  // Server qidiruvi natijasi ro'yxatga qo'shilib boradi, ya'ni `users.length`
  // qidiruvlar davomida o'sadi. «Eng yangi N ta ko'rsatilmoqda» satri esa
  // aynan yuklangan hajmni aytishi kerak, aks holda son sekin-asta
  // yolg'onga aylanardi.
  const [usersBaseCount, setUsersBaseCount] = useState(0);
  // Shu sessiyada bazadan ALLAQACHON so'ralgan matnlar. Avtomatik qidiruv
  // bir matn uchun bir marta ishlashi kerak: admin harfni o'chirib qayta
  // yozsa yoki tugmani bossa, aynan o'sha natija uchun ikkinchi marta
  // o'qish sarflanardi. To'plam `useRef` da — o'zgarishi qayta render
  // talab qilmaydi, va «Yangilash» bosilganda tozalanadi.
  const serverSearchedRef = useRef(new Set());
  const [referralError, setReferralError] = useState(null);
  // GEMINI.md 1-qoida: standart holatda faqat ochiq (`solved == false`) e'tirozlar o'qiladi
  const [filterSolved, setFilterSolved] = useState('unsolved'); // unsolved | all | solved
  const [expandedId, setExpandedId] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState({ isOpen: false, text: "", onConfirm: null });

  const confirmAction = (text, onConfirm) => {
    setConfirmDialog({ isOpen: true, text, onConfirm });
  };

  // Dublikat preview state (o'chirishdan oldin ko'rsatish uchun)
  const [dupPreview, setDupPreview] = useState(null); // null | { groups, totalRemove, scope }
  const [dupAnalyzing, setDupAnalyzing] = useState(false);
  const [dupDeleting, setDupDeleting] = useState(false);


  // Question Management State
  const [isAdding, setIsAdding] = useState(false);
  const [editingQ, setEditingQ] = useState(null);
  const [newQ, setNewQ] = useState({ q: '', opts: ['', '', '', ''], correct: 0, topicId: 0, explanation: '', mnemonic: '', image: '' });
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  // Paket qurishda "3/16" ko'rinishidagi jarayon — 40 MB yuklanayotganda
  // tugma jim tursa admin sahifani yopib yuborardi.

  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isUploadingJSON, setIsUploadingJSON] = useState(false);

  // Question Filters & Search State
  const [questionSearch, setQuestionSearch] = useState('');
  const [questionCategoryFilter, setQuestionCategoryFilter] = useState('all');
  const [questionTopicFilter, setQuestionTopicFilter] = useState('all');

  // Notification Management State
  const [adminNotifs, setAdminNotifs] = useState([]);
  const [newNotif, setNewNotif] = useState({ title: '', message: '', type: 'info', targetUser: 'all' });
  const [notifTargetMode, setNotifTargetMode] = useState('all'); // all | non_pro | pro | expiring_pro | subject | single
  const [notifSubject, setNotifSubject] = useState(SUBJECTS[0]?.id || 'chqbt');
  const [notifUserQuery, setNotifUserQuery] = useState('');
  const [isSendingNotif, setIsSendingNotif] = useState(false);

  // Bildirishnomalar ro'yxati — faqat «Bildirishnomalar» tabi ochilganda yuklanadi
  // (har AdminPage ochilishida 100 o'qish va keraksiz `settings/announcements`
  // yozuvining oldini oladi).
  useEffect(() => {
    if (!isAdmin || tab !== 'notifications') return undefined;
    const qNotifs = query(collection(db, 'notifications'), orderBy('date', 'desc'), limit(100));
    const unsub = onSnapshot(qNotifs, (snap) => {
      setAdminNotifs(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (err) => console.error("Notifs fetch error:", err));
    return () => unsub();
  }, [isAdmin, tab]);

  // Umumiy e'lonlar suratini (`settings/announcements`) FAQAT e'lon yuborilgan
  // yoki o'chirilganda yangilaymiz — har sahifa ochilishida shartsiz yozilmaydi.
  const syncAnnouncementsSnapshot = async (nextList) => {
    try {
      const items = buildAnnouncementItems(nextList);
      await publishAnnouncements(items);
    } catch (e) {
      console.warn("E'lonlar surati yozilmadi:", e?.code || e?.message || e);
    }
  };

  // ── Umumiy statistika (count aggregation — barcha hujjatlarni o'qimaydi, arzon) ──
  const loadOverview = async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      // A-17: `unsolvedObjections` qo'shildi. Ilgari sarlavhadagi va tab
      // badge'idagi raqam FAQAT yuklangan 200 ta e'tirozdan hisoblanardi
      // (limit(200)) — go'yo jami son bo'lib ko'rinardi. Aggregatsiya
      // so'rovi 1000 hujjatga 1 o'qish, ya'ni deyarli bepul.
      const [u, p, q, r, o, oAll, v, dr, sr] = await Promise.all([
        getCountFromServer(collection(db, 'users')),
        getCountFromServer(query(collection(db, 'users'), where('isPremium', '==', true))),
        getCountFromServer(collection(db, 'questions')),
        getCountFromServer(collection(db, 'referrals')),
        getCountFromServer(query(collection(db, 'objections'), where('solved', '==', false))),
        getCountFromServer(collection(db, 'objections')).catch(() => null),
        // 1 ta hujjat o'qish — lekin platformaning eng qimmat sozlamasi shu:
        // paket qurilmagan bo'lsa har foydalanuvchi fan boshiga ~2 900 o'qish
        // sarflaydi (qarang: handleRebuildBundles).
        getDoc(doc(db, 'settings', 'version')).catch(() => null),
        // Hisobni o'chirish arizalari — javob berish Google Play majburiyati.
        // Ro'yxatning O'ZI faqat tab ochilganda yuklanadi; bu yerda faqat SON,
        // aks holda tab nishoni ochilmaguncha 0 bo'lib turardi (ya'ni yangi
        // ariza ko'zga tashlanmasdi).
        getCountFromServer(query(collection(db, 'deletionRequests'), where('status', '==', 'pending'))).catch(() => null),
        // B2B Maktab so'rovlari — yangi direktor murojaati tab ochilmasdan ham ko'zga tashlansin
        getCountFromServer(query(collection(db, 'schoolRequests'), where('status', '==', 'new'))).catch(() => null),
      ]);
      const unsolvedVal = o.data().count;
      const totalObjVal = oAll ? oAll.data().count : null;
      setOverview({
        users: u.data().count,
        premium: p.data().count,
        questions: q.data().count,
        referrals: r.data().count,
        unsolvedObjections: unsolvedVal,
        totalObjections: totalObjVal,
        pendingDeletions: dr ? dr.data().count : null,
        newSchoolRequests: sr ? sr.data().count : 0,
      });
      if (totalObjVal !== null) {
        setObjCounts({ total: totalObjVal, unsolved: unsolvedVal });
      }
      const vData = v?.exists?.() ? v.data() : null;
      const b = (vData?.bundles && Object.keys(vData.bundles).length > 0)
        ? vData.bundles
        : (vData?.fsBundles || {});
      setBundleInfo({
        fanlar: Object.keys(b).length,
        savollar: Object.values(b).reduce((a, x) => a + (x?.count || 0), 0),
        updatedAt: Object.values(b)[0]?.updatedAt || vData?.updatedAt || null,
      });
    } catch (e) {
      console.error('Overview load error:', e);
      const isQuota = e?.code === 'resource-exhausted' || (e?.message && e.message.includes('RESOURCE_EXHAUSTED'));
      const msg = isQuota
        ? "⚠️ Firebase kunlik o'qish limiti (50,000 o'qish/kun) tugadi. Soat 05:00 da (UTC 00:00) limit yangilanadi yoki Firebase Console'da Blaze (pay-as-you-go) tarifiga o'tish lozim."
        : (e?.message || 'Yuklashda xatolik');
      setOverviewError(msg);
    } finally {
      setOverviewLoading(false);
    }
  };

  useEffect(() => {
    if (!isAdmin) return;
    loadOverview();
  }, [isAdmin]);

  // ── Fan bo'yicha o'qituvchilar kesimi ────────────────────────────────────
  // Platformaning HAR BIR foydalanuvchisi — o'qituvchi, va uning fani
  // `users/{uid}.subject` da turadi. Bu kesimsiz "keyingi savol/konspektni
  // qaysi fanga yozaman?" degan savol ko'r-ko'rona hal qilinardi.
  //
  // NARXI: 16 fan × 2 so'rov (jami + Pro) + 1 umumiy son = 33 aggregatsiya
  // so'rovi. `getCountFromServer` har 1000 mos hujjatga 1 o'qish sarflaydi,
  // ya'ni amalda ~33 O'QISH — hujjatlarning o'zi yuklanmaydi.
  // Shu sabab bu ATAYLAB dangasa: faqat "Statistika" tabi birinchi marta
  // ochilganda ishga tushadi (loadOverview kabi har kirishda emas).
  //
  // INDEKS: ikkala filtr ham TENGLIK (`==`) — Firestore bunday so'rovni bir
  // maydonli indekslarni zigzag birlashtirib bajaradi, KOMPOZIT INDEKS SHART
  // EMAS. Baribir har bir so'rov alohida `catch` bilan o'ralgan: bittasi
  // yiqilsa qolgan 15 fan ko'rinaversin.
  const loadSubjectStats = async () => {
    setSubjectStatsLoading(true);
    setSubjectStatsError(null);
    try {
      const usersCol = collection(db, 'users');
      const [counted, totalSnap, metaSnap] = await Promise.all([
        Promise.all(SUBJECTS.map(async (s) => {
          const [tot, pro] = await Promise.all([
            getCountFromServer(query(usersCol, where('subject', '==', s.id)))
              .then(r => r.data().count).catch(() => null),
            getCountFromServer(query(usersCol, where('subject', '==', s.id), where('isPremium', '==', true)))
              .then(r => r.data().count).catch(() => null),
          ]);
          return { id: s.id, name: s.name, total: tot, premium: pro };
        })),
        getCountFromServer(usersCol).then(r => r.data().count).catch(() => null),
        // Fan bo'yicha savol soni — `handlePublishBundles` yozadi (A-1 bandi).
        // Bu yerda faqat O'QILADI: 1 ta hujjat = 1 o'qish.
        getDoc(doc(db, 'settings', 'questionMeta')).then(s => (s.exists() ? s.data() : {})).catch(() => ({})),
      ]);

      const rows = counted.map(r => ({
        ...r,
        total: r.total ?? 0,
        premium: r.premium ?? 0,
        failed: r.total === null,
        questions: metaSnap?.[r.id]?.count ?? null,
      }));
      const sumSubjects = rows.reduce((a, r) => a + r.total, 0);

      setSubjectStats({
        rows,
        // ⚠️ Ayirma bilan hisoblanadi, `where('subject','==','')` bilan EMAS.
        // Sabab: onboardingni tashlab ketgan hisoblarda maydon bo'sh satr
        // ('') YOKI umuman yo'q bo'lishi mumkin, Firestore esa maydoni yo'q
        // hujjatni tenglik filtriga QO'SHMAYDI — bunday odamlar jimgina
        // yo'qolardi va ustunlar yig'indisi jamiga teng kelmasdi.
        unknown: totalSnap === null ? null : Math.max(0, totalSnap - sumSubjects),
        totalUsers: totalSnap,
        totalQuestions: rows.reduce((a, r) => a + (r.questions || 0), 0),
        updatedAt: new Date(),
      });
    } catch (e) {
      console.error('Fan statistikasi xatosi:', e);
      const isQuota = e?.code === 'resource-exhausted' || (e?.message && e.message.includes('RESOURCE_EXHAUSTED'));
      const msg = isQuota
        ? "⚠️ Firebase kunlik o'qish limiti (50,000 o'qish/kun) tugadi. Soat 05:00 da (UTC 00:00) limit yangilanadi yoki Blaze tarifiga o'tish lozim."
        : (e?.message || 'Yuklashda xatolik');
      setSubjectStatsError(msg);
    } finally {
      setSubjectStatsLoading(false);
    }
  };

  useEffect(() => {
    if (!isAdmin || tab !== 'stats') return;
    if (subjectStats || subjectStatsLoading) return;
    loadSubjectStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAdmin]);

  // ── Kunlik faollik tarixi ────────────────────────────────────────────────
  // Hujjat ID'si va `date` maydoni — `YYYY-MM-DD`.
  // Firestore'da `orderBy(documentId(), 'desc')` maxsus indeks talab qiladi;
  // shu sababli avval `date` maydoni bo'yicha tartiblaymiz (avtomatik indeks mavjud),
  // agar xato bersa to'g'ridan-to'g'ri olib xotirada saralaymiz (indeks talab qilmaydi).
  const loadMetrics = async ({ force = false } = {}) => {
    if (!force && (metrics.length > 0 || metricsLoading)) return;
    setMetricsLoading(true);
    setMetricsError(null);
    try {
      let docs = [];
      try {
        const snap = await getDocs(query(
          collection(db, 'metrics'),
          orderBy('date', 'desc'),
          limit(14),
        ));
        docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      } catch (orderErr) {
        const snap = await getDocs(collection(db, 'metrics'));
        docs = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.date || b.id).localeCompare(a.date || a.id))
          .slice(0, 14);
      }
      setMetrics(docs);
    } catch (e) {
      console.error('metrics load error:', e);
      setMetricsError(e?.message || 'Yuklashda xatolik');
    } finally {
      setMetricsLoading(false);
    }

    // Cron izi — 1 ta o'qish. `metrics` bo'sh bo'lishining IKKI sababi bor
    // (hali kun tugamagan / cron o'lik) va ularni faqat shu hujjat ajratadi.
    try {
      const hs = await getDoc(doc(db, 'meta', 'cronHealth'));
      setCronHealth(hs.exists() ? hs.data() : null);
    } catch (e) {
      console.warn('cronHealth load error:', e);
      setCronHealth(undefined);
    }

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (idToken) {
        const tgResp = await fetch('/api/check-user?action=tg-setup-webhook', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ checkOnly: true }),
        });
        const tgData = await tgResp.json().catch(() => null);
        setTgBotInfo(tgData);
      }
    } catch (e) {
      console.warn('tgBotInfo load error:', e);
    }
  };

  const handleConnectTelegramAuthBot = async () => {
    if (tgBotConnecting) return;
    setTgBotConnecting(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        showToast('Tizimga qayta kiring (admin token topilmadi)', 'error');
        return;
      }
      const resp = await fetch('/api/check-user?action=tg-setup-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ checkOnly: false }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        showToast(data?.message || data?.error || 'Bot webhookini ulashda xatolik', 'error');
        setTgBotInfo(data);
        return;
      }
      setTgBotInfo(data);
      showToast(`✅ @${data.botUsername} tasdiqlash boti muvaffaqiyatli ulandi!`, 'success');
    } catch (e) {
      showToast(e?.message || 'Botni ulashda xatolik', 'error');
    } finally {
      setTgBotConnecting(false);
    }
  };

  const handleTriggerCronDaily = async () => {
    if (cronTriggering) return;
    setCronTriggering(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        showToast("Tizimga qayta kiring (admin token topilmadi)", 'error');
        return;
      }
      showToast("Kunlik cron vazifasi ishga tushirilmoqda...", 'info');
      const resp = await fetch('/api/cron-daily', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data?.error || `Server xatosi: ${resp.status}`);
      }
      showToast("Kunlik cron muvaffaqiyatli bajarildi!", 'success');
      await loadMetrics({ force: true });
    } catch (err) {
      console.error('Trigger cron-daily error:', err);
      showToast(err?.message || "Cron'ni ishga tushirishda xatolik", 'error');
    } finally {
      setCronTriggering(false);
    }
  };

  const handleRebuildLeaderboard = async () => {
    if (lbRebuilding) return;
    setLbRebuilding(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        showToast("Tizimga qayta kiring (admin token topilmadi)", 'error');
        return;
      }
      const resp = await fetch('/api/notify-admin?action=clean-leaderboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ rebuild: true }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) {
        throw new Error(data?.error || `Server xatosi: ${resp.status}`);
      }
      logAdminAction('leaderboard.rebuild', 'settings/leaderboard', {
        fanlar: data.subjects ?? 0,
        top: data.all ?? 0,
      });
      showToast(`🏆 Reyting yangilandi (${data.subjects ?? 0} ta fan ligasi + Top-${data.all ?? 0})!`, 'success');
    } catch (err) {
      console.error('Rebuild leaderboard error:', err);
      showToast(err?.message || 'Reytingni yangilashda xatolik', 'error');
    } finally {
      setLbRebuilding(false);
    }
  };

  const handleCleanUserFromLeaderboard = (u) => {
    if (!u?.id) return;
    const label = u.displayName || u.shortId || u.email || u.id;
    confirmAction(
      `"${label}" foydalanuvchining ball va natijalarini umumiy reyting hamda 30-fan ligasidan tozalaysizmi?\n\n(Foydalanuvchining kirish hisobi va Pro obunasi O'CHMAYDI — faqat reyting/userStats tozalanadi.)`,
      async () => {
        try {
          const idToken = await auth.currentUser?.getIdToken();
          if (!idToken) throw new Error('Sessiya topilmadi — qaytadan kiring');
          const resp = await fetch('/api/notify-admin?action=clean-leaderboard', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ uid: u.id }),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
          }
          logAdminAction('leaderboard.clean_user', u.id, { kim: label });
          showToast('🧹 Foydalanuvchi reyting va fan ligasidan tozalandi!', 'success');
        } catch (err) {
          showToast('Xatolik: ' + (err?.message || err), 'error');
        }
      }
    );
  };

  const handleClearUserDevices = (u) => {
    if (!u?.id) return;
    const label = u.displayName || u.shortId || u.email || u.id;
    confirmAction(
      `"${label}" hisobiga bog'langan barcha faol qurilmalar ro'yxatini (0/2) tozalaysizmi?\n\nFoydalanuvchi o'zining yangi qurilmasidan bemalol kira oladi.`,
      async () => {
        try {
          await withWriteTimeout(updateDoc(doc(db, 'users', u.id), { activeDevices: [] }));
          syncUserLists(u.id, { activeDevices: [] });
          setUserCard(prev => (prev?.id === u.id ? { ...prev, activeDevices: [] } : prev));
          logAdminAction('user.clear_devices', u.id, { kim: label });
          showToast('📱 Faol qurilmalar ro\'yxati tozalandi (0/2)!', 'success');
        } catch (err) {
          showToast(describeFirebaseError(err), 'error');
        }
      }
    );
  };

  const loadObjTopicBreakdown = async () => {
    if (objTopicLoading) return;
    setObjTopicLoading(true);
    try {
      // GEMINI.md 1-qoida: faqat ochiq (`solved == false`) e'tirozlarni o'qiymiz;
      // agar E'tirozlar tabida allaqachon yuklangan bo'lsa — 0 qo'shimcha Firestore read!
      let openList = objections.filter(o => !o.solved);
      if (openList.length === 0 && (unsolvedCount > 0)) {
        const snap = await getDocs(
          query(collection(db, 'objections'), where('solved', '==', false), limit(LIST_PAGE_SIZE))
        );
        openList = snap.docs.map(d => d.data());
      }
      const counts = {};
      openList.forEach(o => {
        const subLabel = SUBJECT_MAP[o.category]?.name || o.category || '';
        const key = [subLabel, o.topic || 'Boshqa'].filter(Boolean).join(' · ');
        counts[key] = (counts[key] || 0) + 1;
      });
      const total = openList.length;
      const rows = Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .map(([topic, count]) => ({
          topic,
          count,
          pct: total > 0 ? Math.round((count / total) * 100) : 0,
        }));
      setObjTopicRows({ rows, total });
    } catch (err) {
      showToast("Mavzular kesimini yuklashda xatolik: " + (err?.message || err), 'error');
    } finally {
      setObjTopicLoading(false);
    }
  };

  useEffect(() => {
    if (!isAdmin || tab !== 'stats') return;
    loadMetrics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAdmin]);

  const handleSendNotification = async () => {
    if (!newNotif.title || !newNotif.message) {
      showToast("Sarlavha va matnni to'ldiring!", 'error');
      return;
    }
    if (notifTargetMode === 'single' && (!newNotif.targetUser || newNotif.targetUser === 'all' || newNotif.targetUser === 'pick')) {
      showToast('Qabul qiluvchi foydalanuvchini tanlang!', 'error');
      return;
    }
    setIsSendingNotif(true);
    try {
      const isSingle = notifTargetMode === 'single';
      const audience = (!isSingle && notifTargetMode !== 'all')
        ? { mode: notifTargetMode, ...(notifTargetMode === 'subject' ? { subject: notifSubject } : {}) }
        : null;
      const effectiveTargetUser = isSingle ? newNotif.targetUser : 'all';

      // MARSHRUTLASH: umumiy va segmentlangan e'lon → ochiq `notifications` + `settings/announcements`;
      // bitta kishiga xabar → `users/{uid}/notifications` subkolleksiyasi.
      const notifPayload = {
        title: newNotif.title,
        message: newNotif.message,
        type: newNotif.type,
        targetUser: effectiveTargetUser,
        ...(audience ? { audience } : {}),
        date: new Date().toISOString(),
      };
      if (isSingle) {
        await addDoc(
          collection(db, 'users', effectiveTargetUser, 'notifications'),
          { ...notifPayload, read: false }
        );
      } else {
        const added = await addDoc(collection(db, 'notifications'), notifPayload);
        await syncAnnouncementsSnapshot([{ id: added.id, ...notifPayload }, ...adminNotifs]);
      }
      // FCM push (best-effort) — segment bo'yicha ham serverda filtrlanadi
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (idToken) {
          await fetch('/api/notify-admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({
              action: 'push',
              title: newNotif.title,
              body: newNotif.message,
              target: effectiveTargetUser,
              ...(audience ? { audience } : {}),
            }),
          });
        }
      } catch (pushErr) {
        console.warn('Push yuborishda xato (zararsiz):', pushErr);
      }
      logAdminAction('notification.send', isSingle ? effectiveTargetUser : (audience ? `${audience.mode}:${audience.subject || ''}` : 'all'), {
        sarlavha: newNotif.title.slice(0, 80),
        tur: newNotif.type,
      });
      showToast("✅ Bildirishnoma muvaffaqiyatli yuborildi!", 'success');
      setNewNotif({ title: '', message: '', type: 'info', targetUser: 'all' });
      setNotifTargetMode('all');
      setNotifUserQuery('');
    } catch (e) {
      showToast("Xatolik: " + e.message, 'error');
    }
    setIsSendingNotif(false);
  };

  const handleDeleteNotification = (notifId) => {
    // ⚠️ AUDIT 2026-09-02 (2), A-1 — matn ilgari «bazadan o'chirish» derdi.
    // Texnik jihatdan to'g'ri edi, lekin admin buni «qaytarib oldim» deb
    // o'qirdi — holbuki e'lon uni allaqachon olgan foydalanuvchilarda
    // qolib ketardi. Endi mijoz suratni solishtiradi va o'chirilganini
    // ro'yxatidan chiqaradi, ya'ni matnni ham rostiga keltirsak bo'ladi.
    confirmAction(
      "Bu e'lonni o'chirasizmi? U bazadan va foydalanuvchilarning ro'yxatidan ham yo'qoladi (ilovani keyingi ochganlarida).",
      async () => {
    try {
      await deleteDoc(doc(db, 'notifications', notifId));
      await syncAnnouncementsSnapshot(adminNotifs.filter(n => n.id !== notifId));
      logAdminAction('notification.delete', notifId);
      showToast("🗑️ Bildirishnoma o'chirildi", 'info');
    } catch (e) { showToast("Xatolik: " + e.message, 'error'); }
    });
  };



  const processJsonQuestions = async (jsonString) => {
    // ⚠️ ADMIN UX AUDIT 2026-08-18, K-3 BAND — import endi BAZASIZ ishlaydi.
    //
    // AVVAL (2026-08-06, T-3): dublikat filtri `questions` state'iga tayanardi,
    // ya'ni import butun bazani yuklashni TALAB QILARDI — panelning o'z
    // ogohlantirishiga ko'ra ~47 000 o'qish, bepul kunlik kvota esa 50 000.
    // Amalda 20 ta savol qo'shish ilovani o'sha kuni HAMMA uchun o'chirib
    // qo'yishi mumkin edi.
    //
    // ENDI: har savolning `qHash` i hisoblanadi va serverdan 30 talab
    // so'raladi (`where('qHash','in',[...])`). 200 savollik import ~ 7 so'rov.
    //
    // ⚠️ Bu faqat `qHash` YOZILGAN savollarni topadi. Eski yozuvlarda u yo'q,
    // shuning uchun «Savollar» tabida bir martalik «qHash to'ldirish» amali
    // bor. To'ldirilmaguncha xotiradagi eski tekshiruv zaxira bo'lib qoladi.
    setIsUploadingJSON(true);
    showToast("JSON fayl tahlil qilinmoqda...", 'info');
    try {
      const parsed = JSON.parse(jsonString);
      const list = Array.isArray(parsed) ? parsed : (parsed.questions || []);
      
      if (!Array.isArray(list) || list.length === 0) {
        showToast("Xato: Savollar topilmadi. JSON massiv formatida bo'lishi kerak!", 'error');
        setIsUploadingJSON(false);
        return;
      }

      // Ta'rif BITTA joyda — src/utils/qHash.js. Eski lokal nusxada oddiy
      // apostrof (U+0027) hisobga olinmasdi, ya'ni «bo'lim» va «bo‘lim» turli
      // savol sanalardi va dublikat jimgina o'tib ketardi.
      const normalize = normalizeQuestion;

      // Xotiradagi to'plam — ZAXIRA. Baza yuklangan bo'lsa ishlaydi; yuklanmagan
      // bo'lsa bo'sh qoladi va asosiy tekshiruv `qHash` orqali SERVERDA bajariladi.
      const existingSet = new Set(questions.map(q => normalize(q.q)));

      // ⚠️ AUDIT 2026-08-06, T-16 BAND — validatsiya kuchaytirildi.
      // AVVAL: `parseInt(q.topicId) || 0` — noma'lum yoki buzilgan `topicId`
      // JIMGINA 0 ga (chqbt 1-bo'limi) tushardi va savol butunlay BOSHQA fanga
      // yozilardi. `correct` esa variantlar chegarasidan chiqsa ham qabul
      // qilinardi — natijada to'g'ri javobi YO'Q savol foydalanuvchiga borardi.
      // Endi noaniq yozuv rad etiladi va sababi bo'yicha sanaladi.
      const knownTopicIds = new Set(TOPICS.map(t => t.id));
      const toAdd = [];
      const skipped = { format: 0, topic: 0, correct: 0, duplicate: 0 };

      list.forEach(q => {
        if (!q.q || !Array.isArray(q.opts) || q.opts.length < 2 || q.correct === undefined) {
          skipped.format++;
          return;
        }

        const resolvedTopicId = Number.parseInt(q.topicId, 10);
        if (!Number.isInteger(resolvedTopicId) || !knownTopicIds.has(resolvedTopicId)) {
          skipped.topic++;
          return;
        }

        const correctIdx = Number.parseInt(q.correct, 10);
        if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= q.opts.length) {
          skipped.correct++;
          return;
        }

        const normQText = normalize(q.q);
        if (existingSet.has(normQText)) {
          skipped.duplicate++;
          return;
        }

        toAdd.push({
          q: q.q,
          opts: q.opts,
          correct: correctIdx,
          topicId: resolvedTopicId,
          category: getCategoryFromTopicId(resolvedTopicId),
          explanation: q.explanation || `✓ To'g'ri javob: ${String.fromCharCode(65 + correctIdx)}`,
          mnemonic: q.mnemonic || '',
          image: q.image || '',
          // K-3: keyingi importlar shu maydon orqali dublikatni SERVERDAN
          // topadi — butun bazani yuklash kerak bo'lmaydi.
          qHash: qHashOf(q.q),
          createdAt: new Date().toISOString()
        });
        existingSet.add(normQText);
      });

      // ── K-3: SERVERDAN dublikat tekshiruvi ────────────────────────────
      // `in` operatori bir so'rovda 30 ta qiymatni oladi. 200 savollik
      // import = 7 so'rov. Bu — butun bazani yuklashning (47 000 o'qish)
      // o'rnini bosadi.
      //
      // Xato bo'lsa (indeks yo'q, tarmoq uzildi) import TO'XTATILADI: jimgina
      // davom etsa dublikat yozilib ketardi, uni keyin qo'lda tozalash kerak
      // bo'lardi.
      if (toAdd.length > 0) {
        const hashes = [...new Set(toAdd.map(q => q.qHash).filter(Boolean))];
        const found = new Set();
        try {
          for (let i = 0; i < hashes.length; i += 30) {
            const snap = await getDocs(query(
              collection(db, 'questions'),
              where('qHash', 'in', hashes.slice(i, i + 30)),
            ));
            snap.forEach(d => found.add(d.data().qHash));
          }
        } catch (dupErr) {
          showToast('Dublikat tekshiruvi bajarilmadi: ' + dupErr.message, 'error');
          setIsUploadingJSON(false);
          return;
        }
        if (found.size > 0) {
          const before = toAdd.length;
          for (let i = toAdd.length - 1; i >= 0; i--) {
            if (found.has(toAdd[i].qHash)) toAdd.splice(i, 1);
          }
          skipped.duplicate += before - toAdd.length;
        }
      }

      const skipSummary = [
        skipped.duplicate ? `${skipped.duplicate} ta takror` : null,
        skipped.format ? `${skipped.format} ta format xatosi` : null,
        skipped.topic ? `${skipped.topic} ta noma'lum bo'lim` : null,
        skipped.correct ? `${skipped.correct} ta noto'g'ri javob indeksi` : null,
      ].filter(Boolean).join(', ');

      if (toAdd.length === 0) {
        showToast(skipSummary ? `Yangi savol yo'q (${skipSummary})` : "Barcha savollar allaqachon bazada mavjud!", 'success');
        setIsUploadingJSON(false);
        return;
      }

      showToast(`${toAdd.length} ta yangi savol topildi${skipSummary ? ` (o'tkazildi: ${skipSummary})` : ''}. Yuklanmoqda...`, 'info');

      // Batch push to Firestore in chunks of 400
      const qRef = collection(db, 'questions');
      const added = [];
      let commitError = null;
      try {
        for (let i = 0; i < toAdd.length; i += 400) {
          const batch = writeBatch(db);
          const chunk = toAdd.slice(i, i + 400);
          const chunkDocs = [];
          chunk.forEach(q => {
            const newDoc = doc(qRef);
            batch.set(newDoc, q);
            chunkDocs.push({ id: newDoc.id, ...q });
          });
          await batch.commit();
          // Lokal ro'yxatga FAQAT commit muvaffaqiyatli bo'lgach qo'shamiz —
          // aks holda yozilmagan savollar ekranda "bor" bo'lib ko'rinardi (T-16).
          added.push(...chunkDocs);
        }
      } catch (commitErr) {
        commitError = commitErr;
      }

      if (added.length > 0) {
        added.forEach(q => queueBundleUpsert(q.category, q));
        logAdminAction('question.import', null, { qoshildi: added.length, otkazildi: list.length - added.length });
        setPendingPublish(true); // B-6
      }

      if (commitError) {
        // Qisman import: shu paytgacha commit qilingan partiyalar bazada QOLADI.
        showToast(`Yuklash to'xtadi: ${added.length} ta yozildi, ${toAdd.length - added.length} ta yozilmadi. Sabab: ${commitError.message}`, 'error');
      } else {
        showToast(`Muvaffaqiyatli! ${added.length} ta yangi savol yuklandi. 🎉`, 'success');
      }

      // Ilgari bu yerda BUTUN kolleksiya qayta o'qilardi (~47 000 o'qish).
      // Nima qo'shganimizni allaqachon bilamiz — lokal ro'yxatga qo'shamiz.
      setQuestions(prev => [...prev, ...added]);

    } catch (e) {
      console.error("JSON upload error:", e);
      showToast("Faylni yuklashda xatolik: " + e.message, 'error');
    }
    setIsUploadingJSON(false);
  };

  const handleFileDrop = (e) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files[0];
    if (file && (file.type === "application/json" || file.name.endsWith('.json'))) {
      const reader = new FileReader();
      reader.onload = (event) => processJsonQuestions(event.target.result);
      reader.readAsText(file);
    } else {
      showToast("Faqat .json kengaytmali fayllar qabul qilinadi!", 'error');
    }
  };

  const handleFileSelect = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => processJsonQuestions(event.target.result);
      reader.readAsText(file);
    }
  };

  // Tariffs State
  const [tariffs, setTariffs] = useState([]);
  const [isAddingTariff, setIsAddingTariff] = useState(false);
  const [editingTariff, setEditingTariff] = useState(null);
  const [newTariff, setNewTariff] = useState({ id: '', name: '', price: 0, durationMonths: 1 });

  // ── Rasm yuklash (ADMIN UX AUDIT 2026-08-18, K-5) ───────────────────
  //
  // Uch o'zgarish:
  //  1. CLIPBOARD'DAN QO'YISH — metodist PDF'dan skrinshot oladi va
  //     to'g'ridan-to'g'ri Ctrl+V qiladi. Ilgari har rasmda uch ortiqcha
  //     qadam bor edi: skrinshot → faylga saqlash → «tanlash» oynasi.
  //  2. SIQISH — 4 MB lik kamera rasmi o'zgarishsiz ketardi va uni HAR BIR
  //     foydalanuvchi mobil internetda yuklab olardi.
  //  3. `setNewQ(prev => …)` — ilgari `{...newQ}` yopilmasi ishlatilardi.
  //     Yuklash davomida admin matnni tahrirlasa, o'sha tahrir YO'QOLARDI
  //     (eskirgan nusxa ustiga yozilardi).
  const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error("Rasmni o'qib bo'lmadi"));
    reader.readAsDataURL(blob);
  });

  const uploadQuestionImage = async (rawFile) => {
    if (!rawFile) return;
    if (!rawFile.type?.startsWith('image/')) {
      showToast('Faqat rasm fayllari qabul qilinadi', 'error');
      return;
    }
    setIsUploadingImage(true);
    try {
      const file = await compressImage(rawFile);
      let finalUrl = null;

      // 1-yo'l: Firebase Storage (agar loyihada yoqilgan bo'lsa)
      try {
        const storageInstance = getStorage();
        const ext = file.type === 'image/webp' ? 'webp' : (rawFile.name?.split('.').pop() || 'img');
        const storageRef = ref(storageInstance, `questions/${Date.now()}.${ext}`);
        await Promise.race([
          uploadBytes(storageRef, file),
          new Promise((_, rej) => setTimeout(() => rej(new Error('storage_timeout')), 10000)),
        ]);
        finalUrl = await getDownloadURL(storageRef);
      } catch (storageErr) {
        // 2-yo'l (Zaxira): Spark rejasida Storage o'chiq bo'lganda ixcham WebP Data-URL (≤120 KB)
        console.warn('Storage mavjud emas, ixcham WebP zaxirasi ishlatiladi:', storageErr?.message);
        const compactFile = await compressImage(rawFile, { maxEdge: 800, quality: 0.72 });
        if (compactFile.size > 120 * 1024) {
          throw new Error(
            `Firebase Storage o'chiq. Ichki saqlash uchun rasm hajmi ≤120 KB bo'lishi kerak (hozir ${Math.round(compactFile.size / 1024)} KB) — rasmni qirqing yoki rasm URL manzilini kiriting.`
          );
        }
        finalUrl = await blobToDataUrl(compactFile);
      }

      setNewQ(prev => ({ ...prev, image: finalUrl }));
      const saved = rawFile.size - file.size;
      showToast(
        saved > 50000
          ? `Rasm tayyor (${Math.round(saved / 1024)} KB tejaldi)`
          : 'Rasm yuklandi!',
        'success',
      );
    } catch (err) {
      showToast('Rasm yuklashda xatolik: ' + err.message, 'error');
    }
    setIsUploadingImage(false);
  };

  const handleImageUpload = (e) => uploadQuestionImage(e.target.files[0]);

  // Savol matni maydoniga qo'yilgan rasm — matn qo'yish buzilmaydi:
  // faqat clipboard'da RASM bo'lsagina aralashamiz.
  const handleImagePaste = (e) => {
    const item = [...(e.clipboardData?.items || [])]
      .find(i => i.type?.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    uploadQuestionImage(item.getAsFile());
  };

  // ── E'tirozlarning HAQIQIY sonlari ──
  // ⚠️ 2026-09-12: «Jami», «Hal qilingan» va foiz ilgari yuklangan ro'yxatdan
  // (limit 200) hisoblanardi — bazada e'tiroz 200 dan oshsa ham son 200 da
  // qotib turardi. Aggregatsiya har 1000 hujjatga 1 o'qish, ya'ni deyarli bepul.
  const loadObjectionCounts = useCallback(async () => {
    try {
      const [all, open] = await Promise.all([
        getCountFromServer(collection(db, 'objections')),
        getCountFromServer(query(collection(db, 'objections'), where('solved', '==', false))),
      ]);
      setObjCounts({ total: all.data().count, unsolved: open.data().count });
    } catch (e) {
      // Son olinmasa hisob yuklangan ro'yxatga qaytadi — panel buzilmaydi.
      console.warn("E'tirozlar soni olinmadi:", e?.code || e?.message || e);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return undefined;
    // GEMINI.md 1-qoida: boshqa tablarda (jumladan `stats` tabida!) e'tirozlar
    // o'qilmaydi — hisoblagichlar `loadOverview` / `objCounts` da 2 o'qishda olingan.
    if (tab !== 'objections') return undefined;

    setLoading(true);
    // Kompozit indeks talab qilmaslik uchun tenglik filtri (`where('solved', ...)`)
    // bilan `orderBy` qo'shilmaydi — tartiblash xotirada bajariladi.
    // Shu orqali 200 ta yopilgan e'tiroz ortida qolib ketgan eski ochiq e'tirozlar ham 100% topiladi!
    const q = filterSolved === 'unsolved'
      ? query(collection(db, 'objections'), where('solved', '==', false), limit(objLimit))
      : filterSolved === 'solved'
        ? query(collection(db, 'objections'), where('solved', '==', true), limit(objLimit))
        : query(collection(db, 'objections'), orderBy('timestamp', 'desc'), limit(objLimit));

    const unsub = onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
      const items = snap.docs.map(d => {
        const raw = d.data();
        const tsDate = raw.timestamp?.toDate ? raw.timestamp.toDate() : (raw.date ? new Date(raw.date) : null);
        const tsMs = tsDate && !Number.isNaN(tsDate.getTime()) ? tsDate.getTime() : 0;
        return {
          ...raw,
          fbId: d.id,
          _tsMs: tsMs,
          date: raw.timestamp?.toDate?.()?.toLocaleString() || raw.date,
        };
      });
      items.sort((a, b) => (b._tsMs || 0) - (a._tsMs || 0));
      setObjections(items);
      setObjectionsError(null);
      setLoading(false);
      if (!snap.metadata.hasPendingWrites && !snap.metadata.fromCache) {
        clearTimeout(objCountTimerRef.current);
        objCountTimerRef.current = setTimeout(loadObjectionCounts, 800);
      }
    }, (err) => {
      console.error('objections fetch error:', err);
      setObjectionsError(err?.message || 'Yuklashda xatolik');
      setLoading(false);
    });
    return () => { unsub(); clearTimeout(objCountTimerRef.current); };
  }, [isAdmin, tab, filterSolved, objLimit, loadObjectionCounts]);

  // ── "Ko'proq savol kerak" so'rovlari — faqat «So'rovlar» tabi ochilganda yuklanadi ──
  useEffect(() => {
    if (!isAdmin || tab !== 'requests') return undefined;
    // limit(200) — T-8. DIQQAT: "bajarildi" deb belgilash faqat YUKLANGAN
    // so'rovlarga ta'sir qiladi; 200 tadan oshsa qolganlari keyingi ochilishda ko'rinadi.
    const qReq = query(collection(db, 'questionRequests'), orderBy('timestamp', 'desc'), limit(200));
    const unsub = onSnapshot(qReq, (snap) => {
      setQuestionRequests(snap.docs.map(d => ({
        ...d.data(),
        fbId: d.id,
        date: d.data().timestamp?.toDate()?.toLocaleString() || d.data().date
      })));
    }, (err) => console.error('questionRequests fetch error:', err));
    return () => unsub();
  }, [isAdmin, tab]);

  // ── So'rov egalarining obuna holati ──
  // ⚠️ 2026-08-31: talab darajasi KIM so'raganini ko'rsatmasdi — Pro
  // obunachining so'rovi sinovdagi odamnikidan ajralmasdi, holbuki ular bir
  // xil og'irlikda emas: pul to'lagan odam kutayotgan mavzu birinchi
  // navbatda to'ldirilishi kerak.
  //
  // Yuklash naqshi errorLogs dagidek: FAQAT noyob va hali olinmagan uid'lar,
  // 30 talik bo'laklarda (`in` filtri chegarasi) va faqat «E'tirozlar» yoki
  // «So'rovlar» tabi ochilganda — o'qish kvotasi behuda sarflanmasin.
  useEffect(() => {
    if (!isAdmin || (tab !== 'requests' && tab !== 'objections')) return undefined;
    const sourceList = tab === 'requests' ? questionRequests : objections;
    const loadedById = new Set(users.map(u => u.id));
    const missing = [...new Set(sourceList.map(r => r.uid).filter(Boolean))]
      .filter(uid => !(uid in reqUsers) && !loadedById.has(uid));
    if (!missing.length) return undefined;
    let alive = true;
    (async () => {
      const map = {};
      for (let i = 0; i < missing.length; i += 30) {
        const chunk = missing.slice(i, i + 30);
        const us = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', chunk)));
        us.docs.forEach(d => { map[d.id] = { id: d.id, ...d.data() }; });
      }
      // Topilmagan uid ham `null` bilan belgilanadi — aks holda o'chirilgan
      // hisoblar har snapshot'da qayta-qayta so'ralaverardi.
      missing.forEach(uid => { if (!(uid in map)) map[uid] = null; });
      if (alive) setReqUsers(prev => ({ ...prev, ...map }));
    })().catch(e => console.error("foydalanuvchi profillari yuklanmadi:", e));
    return () => { alive = false; };
  }, [isAdmin, tab, questionRequests, objections, reqUsers, users]);

  // ── Kontent bo'shliqlari va inventar (2026-08-31) ──
  // So'rovlar tabining IKKINCHI qatlami. «Ko'proq savol kerak» tugmasini
  // bo'sh ekranni ko'rganlarning ozgina qismi bosadi, ya'ni so'rovlar soni
  // talabni KAM ko'rsatadi. `contentGaps` esa hodisani sanaydi: mavzu rostdan
  // bo'sh chiqqani va foydalanuvchi mavzuni tugatib qo'ygani
  // (src/services/contentGaps.js). Hujjat mavzu boshiga bitta — kolleksiya
  // kichik, o'qish arzon.
  const [gaps, setGaps] = useState([]);
  const [gapsLoading, setGapsLoading] = useState(false);
  const [gapsError, setGapsError] = useState(null);
  const [gapsLoaded, setGapsLoaded] = useState(false);
  const loadContentGaps = ({ force = false } = {}) => {
    if (!force && gapsLoaded) return;
    setGapsLoading(true);
    setGapsError(null);
    getDocs(collection(db, 'contentGaps'))
      .then(snap => {
        setGaps(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setGapsLoaded(true);
      })
      .catch(e => {
        console.error('contentGaps load:', e);
        setGapsError(e?.message || 'Yuklashda xatolik');
      })
      .finally(() => setGapsLoading(false));
  };
  useEffect(() => {
    if (!isAdmin || tab !== 'requests') return;
    loadContentGaps();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, tab]);

  // Savollar inventari — FAQAT tugma bosilganda. Har mavzu uchun bitta
  // agregat so'rov (`getCountFromServer`), ya'ni fanga ~7–10 ta so'rov va
  // har 1000 mos hujjatga 1 o'qish. Butun bazani yuklashdan ming marta arzon.
  const [invCategory, setInvCategory] = useState('chqbt');
  const [inventory, setInventory] = useState(null);
  const [invLoading, setInvLoading] = useState(false);
  const [invError, setInvError] = useState(null);
  const topicsOfCategory = (cat) => TOPICS.filter(tp => (Array.isArray(tp.category)
    ? tp.category.includes(cat)
    : tp.category === cat));
  const loadInventory = async () => {
    setInvLoading(true);
    setInvError(null);
    try {
      const topics = topicsOfCategory(invCategory);
      const pairs = await Promise.all(topics.map(tp => getCountFromServer(query(
        collection(db, 'questions'),
        where('category', '==', invCategory),
        where('topicId', '==', tp.id),
      )).then(r => [tp.id, r.data().count])));
      const byTopic = {};
      pairs.forEach(([id, c]) => { byTopic[id] = c; });
      setInventory({
        category: invCategory,
        byTopic,
        total: pairs.reduce((sum, [, c]) => sum + c, 0),
        at: Date.now(),
      });
    } catch (e) {
      console.error('inventar:', e);
      setInvError(e?.message || 'Sanashda xatolik');
    } finally {
      setInvLoading(false);
    }
  };

  // Mavzu qatorlari: inventar + so'rovlar + hodisalar bitta jadvalda.
  const gapByKey = useMemo(() => {
    const m = {};
    gaps.forEach(g => { m[`${g.category}:${g.topicId}`] = g; });
    return m;
  }, [gaps]);
  const reqCountByKey = useMemo(() => {
    const m = {};
    questionRequests.forEach(r => {
      const k = `${r.category}:${r.topicId}`;
      m[k] = (m[k] || 0) + 1;
    });
    return m;
  }, [questionRequests]);
  const inventoryRows = useMemo(() => {
    const rows = [{ topicId: -1, topicName: "Aralash / Barcha bo'limlar" }]
      .concat(topicsOfCategory(invCategory).map(tp => ({ topicId: tp.id, topicName: tp.name })));
    const fresh = inventory && inventory.category === invCategory ? inventory : null;
    return rows.map(r => {
      const g = gapByKey[`${invCategory}:${r.topicId}`] || {};
      return {
        ...r,
        // «Aralash» qatorida fan bo'yicha JAMI son ko'rsatiladi — bu qatordagi
        // signal ham aynan butun fanga tegishli.
        questions: fresh ? (r.topicId === -1 ? fresh.total : (fresh.byTopic[r.topicId] ?? 0)) : null,
        requests: reqCountByKey[`${invCategory}:${r.topicId}`] || 0,
        empty: g.empty || 0,
        exhausted: g.exhausted || 0,
        pro: g.pro || 0,
      };
    }).sort((a, b) => (b.empty + b.exhausted + b.requests) - (a.empty + a.exhausted + a.requests) || a.topicId - b.topicId);
  }, [invCategory, inventory, gapByKey, reqCountByKey]);

  // ── Pro obunachilar (2026-08-31) ──
  // Ilgari Pro haqidagi yagona ma'lumot Statistikadagi BITTA raqam edi va u
  // `isPremium` bayrog'i bo'yicha sanardi — ya'ni muddati o'tgan hisob ham
  // "Pro" bo'lib turardi. Foydalanuvchilar ro'yxati esa eng yangi
  // USER_PAGE_SIZE ta hisobni ko'rsatadi, obunachi esa o'sha ro'yxatga
  // tushmasligi mumkin. Natijada "kimning obunasi ertaga tugaydi" degan
  // savolga panel javob berolmasdi.
  //
  // Bu yerda ATAYLAB alohida so'rov: `isPremium == true`. O'qish soni =
  // obunachilar soni (Statistikadagi "Pro" raqami), ya'ni oldindan ma'lum va
  // kichik. `orderBy` YO'Q — tenglik + tartib birga kompozit indeks talab
  // qilardi; saralash mijozda bajariladi.
  const PRO_PAGE_SIZE = 500;
  const [proUsers, setProUsers] = useState([]);
  const [proLoading, setProLoading] = useState(false);
  const [proError, setProError] = useState(null);
  const [proLoaded, setProLoaded] = useState(false);
  const [proTruncated, setProTruncated] = useState(false);
  const [proFilter, setProFilter] = useState('all');
  const [proSearch, setProSearch] = useState('');
  const [proSubject, setProSubject] = useState('all');
  const loadProUsers = async ({ force = false } = {}) => {
    if (!force && proLoaded) return;
    setProLoading(true);
    setProError(null);
    try {
      const snap = await getDocs(query(
        collection(db, 'users'),
        where('isPremium', '==', true),
        limit(PRO_PAGE_SIZE),
      ));
      setProUsers(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      setProTruncated(snap.size >= PRO_PAGE_SIZE);
      setProLoaded(true);
    } catch (e) {
      console.error('pro users load:', e);
      setProError(e?.message || 'Yuklashda xatolik');
    } finally {
      setProLoading(false);
    }
  };
  useEffect(() => {
    if (!isAdmin || tab !== 'premium') return;
    loadProUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, tab]);

  // Har obunachi uchun: muddat, qolgan kun va JIMLIK muddati.
  // Jimlik ataylab bor: pul to'lagan-u ilovaga kirmayotgan odam — obunani
  // yangilamaydigan odam. Uni tugash sanasidan OLDIN ko'rish kerak.
  const IDLE_ALERT_DAYS = 14;
  const proRows = useMemo(() => {
    const now = Date.now();
    const toDate = (v) => {
      if (!v) return null;
      const d = v?.toDate ? v.toDate() : new Date(v?.seconds ? v.seconds * 1000 : v);
      return Number.isNaN(d?.getTime?.()) ? null : d;
    };
    return proUsers.map(u => {
      const exp = toDate(u.premiumExpire);
      const last = toDate(u.lastActiveAt);
      return {
        ...u,
        exp,
        since: toDate(u.premiumSince),
        pushPerm: u.pushPerm || null,
        daysLeft: exp ? Math.ceil((exp.getTime() - now) / 86400000) : null,
        expired: !!exp && exp.getTime() < now,
        idleDays: last ? Math.floor((now - last.getTime()) / 86400000) : null,
        // Obuna necha kunga olingan (sotilgan paket uzunligi) va necha kundan
        // beri obunachi — ikkalasi ham "kim uzoq qoladi" savoliga ishlaydi.
        planDays: (() => {
          const since = toDate(u.premiumSince);
          return since && exp ? Math.round((exp.getTime() - since.getTime()) / 86400000) : null;
        })(),
        memberDays: (() => {
          const since = toDate(u.premiumSince);
          return since ? Math.floor((now - since.getTime()) / 86400000) : null;
        })(),
      };
    }).sort((a, b) => {
      // Avval muammo: muddati o'tgan-u bayrog'i ochiq hisoblar (ular Pro
      // sanog'ini shishiradi va kontentga kirishda davom etadi), keyin tez
      // orada tugaydiganlar. Muddatsizlar oxirida.
      if (a.expired !== b.expired) return a.expired ? -1 : 1;
      if ((a.daysLeft === null) !== (b.daysLeft === null)) return a.daysLeft === null ? 1 : -1;
      if (a.daysLeft !== b.daysLeft) return (a.daysLeft ?? 0) - (b.daysLeft ?? 0);
      return (b.idleDays ?? 0) - (a.idleDays ?? 0);
    });
  }, [proUsers]);

  const proSummary = useMemo(() => ({
    jami: proRows.length,
    faol: proRows.filter(r => !r.expired).length,
    tugagan: proRows.filter(r => r.expired).length,
    tugayotgan: proRows.filter(r => !r.expired && r.daysLeft !== null && r.daysLeft <= 7).length,
    muddatsiz: proRows.filter(r => r.exp === null).length,
    jim: proRows.filter(r => r.idleDays !== null && r.idleDays >= IDLE_ALERT_DAYS).length,
    yangi30: proRows.filter(r => r.memberDays !== null && r.memberDays <= 30).length,
    ortachaPaket: (() => {
      const vals = proRows.map(r => r.planDays).filter(v => v !== null);
      return vals.length ? Math.round(vals.reduce((a, v) => a + v, 0) / vals.length) : null;
    })(),
    pushOchiq: proRows.filter(r => r.pushPerm === 'granted').length,
  }), [proRows]);

  // Pro obunachilar QAYSI fanda tayyorlanmoqda — kontentni qayerga qo'yish
  // kerakligini shu ro'yxat aytadi: pul to'lagan odam kutayotgan fan
  // birinchi navbatda to'ldirilishi kerak.
  const proBySubject = useMemo(() => {
    const m = {};
    proRows.forEach(r => { const k = r.subject || '—'; m[k] = (m[k] || 0) + 1; });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }, [proRows]);

  const visibleProRows = useMemo(() => {
    let rows = proRows;
    if (proFilter === 'expiring') rows = rows.filter(r => !r.expired && r.daysLeft !== null && r.daysLeft <= 7);
    else if (proFilter === 'expired') rows = rows.filter(r => r.expired);
    else if (proFilter === 'endless') rows = rows.filter(r => r.exp === null);
    else if (proFilter === 'idle') rows = rows.filter(r => r.idleDays !== null && r.idleDays >= IDLE_ALERT_DAYS);
    if (proSubject !== 'all') rows = rows.filter(r => (r.subject || '—') === proSubject);
    const q = proSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter(r => [r.displayName, r.phone, r.phoneNumber, r.email, r.shortId]
        .some(v => String(v || '').toLowerCase().includes(q)));
    }
    return rows;
  }, [proRows, proFilter, proSubject, proSearch]);

  // ⚠️ ADMIN AUDIT 2026-08-06 — A-3, A-4, A-15 BANDLARI birga tuzatildi.
  //
  // AVVAL uchta muammo bor edi:
  //  (a) `try/catch` YO'Q — xato bo'lsa ushlanmagan promise rejection, `users`
  //      bo'sh qolardi va tab MANGU "👥 Yuklanmoqda..." ko'rsatardi (A-3);
  //  (b) BUTUN `users` kolleksiyasi chegarasiz o'qilardi — panelga bir kirish
  //      = kolleksiyadagi hujjat soni qadar Firestore o'qishi (A-15);
  //  (c) yuklash FAQAT `tab === 'users'` da ishga tushardi, "Xabarlar"
  //      tabidagi qabul qiluvchi ro'yxati esa AYNI shu massivdan quriladi —
  //      ya'ni bitta kishiga xabar yuborish amalda ishlamasdi (A-4).
  //
  // ⚠️ `orderBy('createdAt')` — `createdAt` maydoni YO'Q hisoblar bu ro'yxatga
  // TUSHMAYDI (Firestore maydonsiz hujjatni tartiblashdan chiqaradi). Bunday
  // eski hisoblar bor (AuthContext.jsx:64 shu holatni ochiq ishlaydi), shuning
  // uchun ular SERVER QIDIRUVI orqali topiladi va UI'da bu ochiq yozilgan.
  // (2026-08-20 da tekshirildi: o'sha kundagi 394 hisobning HAMMASIDA `createdAt` bor,
  //  ya'ni bu xavf amalda yo'q — lekin kod baribir shu holatga tayyor turadi.)
  //
  // 2026-08-20: chegara `USER_PAGE_SIZE` ga o'tdi va SESSIYA KESHI qo'shildi
  // — sabablari konstanta izohida. Kesh `force` bilan chetlab o'tiladi
  // («Yangilash» tugmasi), aks holda admin yangi ro'yxatdan o'tgan odamni
  // 10 daqiqa ko'rmasligi mumkin edi.
  const loadUsers = async ({ force = false } = {}) => {
    if (!force && users.length > 0) return;

    if (!force) {
      const cached = readUserCache();
      if (cached) {
        // Kesh eski (kattaroq) chegara bilan yozilgan bo'lishi mumkin —
        // sessiya 10 daqiqa yashaydi, deploy esa undan tez keladi. Kesilmasa
        // «eng yangi 100 ta» deb turib 500 qator ko'rsatilardi.
        const list = cached.slice(0, USER_PAGE_SIZE);
        setUsers(list);
        setUsersBaseCount(list.length);
        setUsersTruncated(list.length >= USER_PAGE_SIZE);
        setUserSearchServer(false);
        return; // 0 Firestore o'qishi
      }
    }

    setUsersLoading(true);
    setUsersError(null);
    try {
      const snap = await getDocs(query(
        collection(db, 'users'),
        orderBy('createdAt', 'desc'),
        limit(USER_PAGE_SIZE),
      ));
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setUsers(list);
      setUsersBaseCount(list.length);
      // Chegaraga TIQILIB qolgan bo'lsa, bazada ko'rinmayotgan odam bor.
      // Bu bayroq ikki ishni qiladi: ko'rsatkichda ochiq aytiladi, VA
      // avtomatik server qidiruviga ruxsat beradi (chegaraga tiqilmagan
      // ro'yxatda bazaga murojaat qilish ortiqcha o'qish bo'lardi).
      setUsersTruncated(list.length >= USER_PAGE_SIZE);
      setUserSearchServer(false);
      writeUserCache(list);
    } catch (e) {
      console.error('users load error:', e);
      setUsersError(e?.message || 'Yuklashda xatolik');
    } finally {
      setUsersLoading(false);
    }
  };

  // ── Server tomonda qidiruv ──────────────────────────────────────────────
  //
  // Mijozdagi `filter()` faqat YUKLANGAN ro'yxat (100 ta) ichida ishlaydi.
  // Bazadagi qolgan hamma odam FAQAT shu funksiya orqali topiladi — va
  // 2026-08-29 dan boshlab bu ASOSIY yo'l, zaxira emas.
  //
  // ⚠️ NATIJA RO'YXATNI ALMASHTIRMAYDI, unga QO'SHILADI. Avval
  // `setUsers(natija)` qilinardi — qidiruvdan keyin ro'yxat yo'qolar, uni
  // qaytarish esa to'liq qayta yuklashni (yuzlab o'qish) talab qilardi.
  // Endi topilgan odam ro'yxatga qo'shilib qoladi: o'sha odamni ikkinchi
  // marta qidirish 0 o'qish, va qidiruvdan chiqish ham bepul.
  //
  // SO'ROVLAR — IKKI BOSQICH, ataylab:
  //   1-BOSQICH (doim): `searchTokens` array-contains + `shortId`/`email`
  //     tengligi + `phone` oralig'i. Asosiysi — token so'rovi: prefikslar
  //     hujjatning o'zida saqlanadi (utils/userSearch.js), shuning uchun
  //     baza 500 ta ham, 50 000 ta ham bo'lsa narx bir xil: ≤30 o'qish.
  //   2-BOSQICH (faqat 1-bosqich BO'SH qaytganda): eski `displayName`
  //     prefiks so'rovi. `searchTokens` hali yozilmagan hisoblar uchun
  //     (backfill: `node scripts/backfill-search-tokens.mjs`). Backfill
  //     to'liq bajarilgach bu bosqich amalda hech qachon ishlamaydi —
  //     shuning uchun uning narxi odatiy qidiruvga qo'shilmaydi.
  //
  // ⚠️ Token so'roviga `orderBy` QO'SHMANG: `array-contains` + `orderBy`
  // KOMPOZIT indeks talab qiladi, u loyihada e'lon qilinmagan — so'rov
  // jimgina yiqilar va qidiruv yana "yarim ko'r" bo'lib qolardi.
  //
  // `termArg` — arizadan kelgan telefon kabi TAYYOR so'z. Berilmasa maydondagi
  // matn ishlatiladi. `onClick={searchUsersOnServer}` hodisa obyektini uzatadi,
  // shuning uchun tur tekshiruvi shart — aks holda [object Object] qidirilardi.
  // `auto` — avtomatik (debounce) qidiruvmi: bunda «topilmadi» xabari
  // ko'rsatilmaydi, chunki admin hali yozib tugatmagan bo'lishi mumkin.
  const searchUsersOnServer = async (termArg, { auto = false } = {}) => {
    const term = (typeof termArg === 'string' ? termArg : userSearch).trim();
    if (!term) { loadUsers({ force: true }); return; }

    // `null` — matn juda qisqa (1 harf / 3 raqam). Bunday so'rov bazadan
    // tasodifiy 30 kishini keltirardi: foyda yo'q, o'qish sarflangan.
    const tokenKey = serverSearchKey(term);

    // Bir xil matn ikki marta so'ralmasin: avtomatik qidiruv ishlagandan
    // keyin admin tugmani ham bossa, ikkinchi so'rov aynan o'sha natijani
    // qaytarardi — bu sof yo'qotilgan kvota.
    serverSearchedRef.current.add(term.toLowerCase());

    setUsersLoading(true);
    setUsersError(null);
    try {
      const digits = term.replace(/\D/g, '');
      const queries = [];

      if (tokenKey) {
        queries.push(query(
          collection(db, 'users'),
          where('searchTokens', 'array-contains', tokenKey),
          limit(USER_SEARCH_LIMIT),
        ));
      }
      // shortId formati: harf(lar) + 4 raqam (utils/shortId.js) — doim katta harf
      queries.push(query(collection(db, 'users'), where('shortId', '==', term.toUpperCase()), limit(5)));
      queries.push(query(collection(db, 'users'), where('email', '==', term.toLowerCase()), limit(5)));

      // Telefon 998XXXXXXXXX ko'rinishida saqlanadi (AuthContext cleanPhone).
      // Admin raqamni 998 bilan ham, 998 siz ham yozadi — ikkisi ham sinaladi.
      // Chegara 5 raqam: undan qisqasi butun bazaga mos kelardi.
      if (digits.length >= 5) {
        const phoneVariants = [...new Set([
          digits,
          digits.startsWith('998') ? digits.slice(3) : `998${digits}`,
        ])];
        phoneVariants.forEach(p => {
          // Prefiks oralig'i: to'liq bo'lmagan raqam bilan ham topilsin.
          // '\uf8ff' — Unicode private-use belgisi, Firestore'da prefiks
          // oralig'ining standart yuqori chegarasi. ESCAPE ko'rinishida
          // yozilgan ATAYLAB: xom belgi muharrirda ko'rinmaydi va tasodifan
          // o'chirilsa so'rov jimgina ANIQ TENGLIKka tushib qolardi.
          queries.push(query(
            collection(db, 'users'),
            where('phone', '>=', p),
            where('phone', '<=', `${p}\uf8ff`),
            limit(10),
          ));
          // Soxta email — telefon+@iqro.uz (login modeli)
          queries.push(query(collection(db, 'users'), where('email', '==', `${p}@iqro.uz`), limit(5)));
        });
      }

      // Bitta so'rov indeks yetishmasligi sababli yiqilsa, qolganlari ishlashda davom etsin
      const runAll = async (qs) => {
        const snaps = await Promise.all(qs.map(q => getDocs(q).catch(() => null)));
        const acc = new Map();
        snaps.forEach(s => s?.docs.forEach(d => acc.set(d.id, { id: d.id, ...d.data() })));
        return acc;
      };

      let found = await runAll(queries);

      // 2-BOSQICH — faqat hech narsa topilmaganda. Eski (tokensiz) hisoblar
      // uchun ism prefiksi bo'yicha so'rov. Cheklovi ochiq: ism/familiyaning
      // BOSHIDAN mos kelishini talab qiladi va registrga sezgir, shuning
      // uchun uchta yozuv varianti sinaladi.
      if (found.size === 0 && /\p{L}/u.test(term)) {
        const nameVariants = [...new Set([
          term,
          term.toLowerCase(),
          term.charAt(0).toUpperCase() + term.slice(1).toLowerCase(),
        ])];
        found = await runAll(nameVariants.map(v => query(
          collection(db, 'users'),
          where('displayName', '>=', v),
          where('displayName', '<=', `${v}\uf8ff`),
          limit(20),
        )));
      }

      // Natijani qidiruv matni bo'yicha QAYTA filtrlash. Kerak, chunki
      // token so'rovi faqat ENG UZUN so'zni izlaydi: «abdulazizova oyxon»
      // da «oyxon» server tomonda tekshirilmagan bo'ladi. Telefon oralig'i
      // ham keraksiz qo'shnilarni olib kelishi mumkin.
      const hits = Array.from(found.values()).filter(u => matchesUserSearch(u, term));

      if (hits.length === 0) {
        if (!auto) showToast(`«${term}» bo'yicha bazada hech kim topilmadi`, 'info');
        return;
      }

      // Ro'yxatga QO'SHAMIZ. Allaqachon bor hisob ALMASHTIRILMAYDI: undagi
      // mahalliy o'zgarishlar (premium berildi, tahrirlandi) yo'qolmasin.
      let added = 0;
      setUsers(prev => {
        const byId = new Map(prev.map(u => [u.id, u]));
        hits.forEach(u => { if (!byId.has(u.id)) { byId.set(u.id, u); added += 1; } });
        return byId.size === prev.length ? prev : Array.from(byId.values());
      });
      setUserSearchServer(true);
      if (!auto || added > 0) {
        showToast(
          added > 0
            ? `Bazadan ${added} ta hisob topildi`
            : `${hits.length} ta natija — hammasi ro'yxatda bor edi`,
          'success',
        );
      }
    } catch (e) {
      console.error('user search error:', e);
      setUsersError(e?.message || 'Qidiruvda xatolik');
    } finally {
      setUsersLoading(false);
    }
  };

  // ── Avtomatik server qidiruvi (2026-08-29) ────────────────────────────
  //
  // MUAMMO: bazadan qidirish uchun ALOHIDA tugma bosish kerak edi. Admin
  // buni bosmasa — ro'yxatda yo'q odamni «bazada mavjud emas» deb o'qirdi.
  // Ro'yxat 100 taga tushgach bu holat kundalik bo'lib qolardi, shuning
  // uchun panel endi bazadan O'ZI so'raydi.
  //
  // KVOTA QANDAY SAQLANADI — beshta shart, HAMMASI kerak:
  //   1) matn kamida `USER_AUTOSEARCH_MIN` belgidan iborat;
  //   2) yozib tugatilgan (`USER_SEARCH_DEBOUNCE` jim turish) — aks holda
  //      «abdulaziz» so'zi 9 ta alohida so'rov bo'lardi;
  //   3) YUKLANGAN ro'yxatda hech kim topilmagan — topilgan bo'lsa bazaga
  //      murojaat qilishning ma'nosi yo'q;
  //   4) ro'yxat CHALA (`usersTruncated`); to'liq bo'lsa mijozdagi
  //      "topilmadi" allaqachon YAKUNIY javob;
  //   5) bu matn shu sessiyada hali so'ralmagan (`serverSearchedRef`).
  //
  // Ya'ni odatiy ish jarayonida — ro'yxatdagi odamni qidirish — bitta ham
  // qo'shimcha o'qish bo'lmaydi. Eng yomon holat: har bir YANGI ism uchun
  // bir marta ≤30 o'qish.
  //
  // ⚠️ Bu yerda `filteredUsers` ATAYLAB ishlatilmadi: unga fan filtri ham
  // kiradi, ya'ni fan tanlab qo'yilgan bo'lsa har qidiruv bazaga chiqib
  // ketardi. Bu yerda faqat MATN muhim.
  useEffect(() => {
    if (!isAdmin || tab !== 'users' || usersLoading) return undefined;
    const term = userSearch.trim();
    if (term.length < USER_AUTOSEARCH_MIN) return undefined;
    if (!usersTruncated) return undefined;
    if (serverSearchedRef.current.has(term.toLowerCase())) return undefined;
    if (users.some(u => matchesUserSearch(u, term))) return undefined;

    const timer = setTimeout(() => searchUsersOnServer(term, { auto: true }), USER_SEARCH_DEBOUNCE);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userSearch, users, usersTruncated, usersLoading, tab, isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    // "Xabarlar" tabi ham shu ro'yxatga tayanadi (A-4)
    if (tab !== 'users' && tab !== 'notifications') return;
    loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAdmin]);

  // ── Savollar bazasini yuklash — ATAYLAB, QO'LDA ──────────────────────────
  // ⚠️ `questions` kolleksiyasida ~47 000 hujjat bor. Bitta to'liq yuklash =
  // 47 000 Firestore o'qish, ya'ni Spark bepul rejasining KUNLIK kvotasining
  // (50 000) deyarli hammasi. Ilgari bu tab ochilishi bilan avtomatik ishga
  // tushardi — bitta tasodifiy bosish kvotani tugatib, ilovani o'sha kun
  // davomida HAMMA foydalanuvchi uchun buzardi (statistika, reyting,
  // bildirishnomalar `permission-denied` bergan bo'lardi).
  // Endi faqat admin ataylab tugmani bosganda yuklanadi.
  // ── «Shubhali savollar» (ADMIN UX AUDIT 2026-08-18, A-1) ────────────
  //
  // NEGA: shu paytgacha buzuq savolni faqat KIMDIR SHIKOYAT QILSA topish
  // mumkin edi — ya'ni moderatsiya sof reaktiv edi. Ko'pchilik foydalanuvchi
  // esa shikoyat qilmaydi: xato javobni ko'radi, yelka qisadi va ketadi.
  //
  // Bu ro'yxat `questionStats` (cron yig'adi) asosida buzuq savollarni
  // SHIKOYAT KUTMASDAN topadi va har biriga o'sha «Tuzatish» oynasini beradi.
  //
  // NARXI: ~300 ta o'qish, faqat admin ATAYLAB bosganda. `orderBy` va `where`
  // BITTA maydonda (`shown`) — composite indeks kerak emas.
  // ── Bir martalik `qHash` to'ldirish (ADMIN UX AUDIT 2026-08-18, K-3) ──
  //
  // Eski savollarda `qHash` yo'q, ya'ni import ularni dublikat sifatida
  // TOPA OLMAYDI. Bu amal bazani bir marta ko'rib chiqib maydonni to'ldiradi.
  //
  // NARXI: bazani yuklash (~47 000 o'qish) + yozuv. ATAYLAB bir marta
  // bajariladi — shundan keyin har import 7 ta so'rov bilan kifoyalanadi.
  // Shu sababli bu yerda baza yuklangan bo'lishi SHART: qayta yuklamaymiz.
  const loadSuspicious = async () => {
    if (suspLoading) return;
    setSuspLoading(true);
    setSuspError(null);
    try {
      const snap = await getDocs(query(
        collection(db, 'questionStats'),
        where('shown', '>=', SUSP_MIN_SHOWN),
        orderBy('shown', 'desc'),
        limit(SUSP_SCAN_LIMIT),
      ));

      const rows = [];
      snap.forEach(d => {
        const s = d.data();
        const shown = s.shown || 0;
        if (shown < SUSP_MIN_SHOWN) return;
        const wrongRate = (s.wrong || 0) / shown;
        if (wrongRate < SUSP_MIN_WRONG_RATE) return;
        rows.push({
          id: d.id,
          shown,
          wrong: s.wrong || 0,
          wrongRate,
          picks: s.picks || {},
          avgMs: s.msCount ? Math.round(s.msSum / s.msCount) : null,
          // Zarar o'lchovi: 90% xato x 40 ko'rsatish < 70% xato x 900 ko'rsatish.
          score: shown * wrongRate,
        });
      });
      rows.sort((a, b) => b.score - a.score);
      const top = rows.slice(0, SUSP_TOP);

      // Savol matnini olish — `documentId() in` 30 talik bo'laklarda.
      // 20 ta savol = 1 ta so'rov.
      const byId = new Map();
      for (let i = 0; i < top.length; i += 30) {
        const ids = top.slice(i, i + 30).map(r => r.id);
        if (ids.length === 0) break;
        const qs = await getDocs(query(
          collection(db, 'questions'),
          where(documentId(), 'in', ids),
        ));
        qs.forEach(d => byId.set(d.id, { id: d.id, ...d.data() }));
      }

      setSuspicious(top.map(r => {
        const q = byId.get(r.id) || null;
        return { ...r, question: q, diagnosis: diagnoseQuestion(r, q) };
      }));
      setSuspLoaded(true);
    } catch (e) {
      // Indeks yo'q bo'lsa Firestore aniq havola beradi — xabarni yashirmaymiz.
      setSuspError(e.message);
    } finally {
      setSuspLoading(false);
    }
  };

  // ── «So'nggi 15 daqiqada faol» (ADMIN UX AUDIT 2026-08-18, A-3) ──────
  //
  // MUAMMO: panel «real vaqt» ko'rsatkichi deb kunlik cron yozgan raqamni
  // ko'rsatardi. U Toshkent vaqti bilan 11:00 da hisoblanib, keyingi kunga
  // qadar O'ZGARMASDI — ya'ni «hozir nechta odam test yechyapti?» degan
  // savolga javob yo'q edi.
  //
  // NEGA AYNAN 15 DAQIQA: Firestore'da haqiqiy «online» holati yo'q — u
  // Realtime Database presence talab qiladi (alohida mahsulot, ulanish
  // hisoblagichi bilan). Bor bo'lgan eng yaqin va ROST signal —
  // `userStats.lastActiveAt` (mijoz test yakunlaganda yozadi).
  //
  // Shuning uchun yorliq ATAYLAB «hozir onlayn» EMAS, «so'nggi 15 daqiqada
  // faol» deb yozilgan: panel o'zini haqiqatdan aniqroq ko'rsatmasligi kerak.
  //
  // NARXI: 1 ta agregatsiya so'rovi (hujjatlar yuklanmaydi) har 60 soniyada,
  // FAQAT statistika tabi ochiq VA sahifa ko'rinib turganda. Tab fonda
  // qolsa so'rov to'xtaydi — ochiq unutilgan panel kvota yemasin.
  useEffect(() => {
    if (!isAdmin || tab !== 'stats') return undefined;

    let cancelled = false;
    const read = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
        const snap = await getCountFromServer(query(
          collection(db, 'userStats'),
          where('lastActiveAt', '>=', since),
        ));
        if (!cancelled) setLiveActive(snap.data().count);
      } catch {
        // Indeks yoki kvota — jimgina '—' bo'lib qoladi, panel yiqilmaydi.
        if (!cancelled) setLiveActive(null);
      }
    };

    read();
    const id = setInterval(read, 60000);
    document.addEventListener('visibilitychange', read);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener('visibilitychange', read);
    };
  }, [isAdmin, tab]);

  const loadAllQuestions = async () => {
    if (questionsLoaded || questionsLoading) return;
    if (!questionCategoryFilter || questionCategoryFilter === 'all') {
      showToast("Kvotani tejash uchun avval pastdagi «Kategoriya» filtridan bitta fan tanlang, keyin yuklang.", 'info');
      return;
    }
    setQuestionsLoading(true);
    try {
      // Avval /api/get-questions orqali (~4 o'qish, to'liq kolleksiya o'qilmaydi)
      const token = await auth.currentUser?.getIdToken();
      let list = null;
      if (token) {
        try {
          const res = await fetch(`/api/get-questions?category=${encodeURIComponent(questionCategoryFilter)}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
            list = await res.json();
          }
        } catch { /* fallback to single-category Firestore query */ }
      }
      if (!Array.isArray(list)) {
        const snap = await getDocs(query(collection(db, 'questions'), where('category', '==', questionCategoryFilter)));
        list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      }
      setQuestions(list);
      setQuestionsLoaded(true);
    } catch (e) {
      showToast('Savollarni yuklashda xatolik: ' + e.message, 'error');
    } finally {
      setQuestionsLoading(false);
    }
  };

  useEffect(() => {
    if (!isAdmin || tab !== 'tariffs') return;
    const unsub = onSnapshot(doc(db, 'settings', 'premium'), (docSnap) => {
      if (docSnap.exists() && docSnap.data().plans) {
        setTariffs(docSnap.data().plans);
      } else {
        setTariffs([
          { id: 'monthly', name: '1 Oylik', price: 50000, durationMonths: 1 },
          { id: 'quarterly', name: '3 Oylik', price: 120000, durationMonths: 3 },
          { id: 'semi_annual', name: '6 Oylik', price: 180000, durationMonths: 6 },
        ]);
      }
    });
    return () => unsub();
  }, [tab, isAdmin]);

  // ── Referral jamlanmasi — YAGONA formula ──
  // ⚠️ ADMIN AUDIT 2026-08-06, A-9 BAND: ilgari jamlanma IKKI xil hisoblanardi.
  // Boshlang'ich yuklashda `pending = status === 'pending'`, har amaldan keyin
  // esa `pending = total - paid`. Jadval `status === 'active'` holatini ham
  // chizadi — demak 'active' yozuvlari bo'lsa, boshida ular hech qayerda
  // sanalmasdi (total ≠ paid + pending), bitta tugma bosilgach esa BIRDAN
  // `pending` ga qo'shilib, raqam sakrardi.
  // `totalBonus` ham endi haqiqiy `bonusAmount` dan yig'iladi — qattiq
  // kodlangan 15000 dan emas (summa o'zgarsa jimgina noto'g'ri bo'lardi).
  const summarizeReferrals = (refs) => {
    const paid = refs.filter(r => r.status === 'paid').length;
    return {
      total: refs.length,
      paid,
      pending: refs.filter(r => r.status !== 'paid').length,
      totalBonus: refs.reduce((sum, r) => sum + (r.bonusPaid ? (r.bonusAmount || 25000) : 0), 0),
    };
  };

  // ── Referral tab ma'lumotlarini yuklash ──
  // A-15: chegarasiz o'qish → `limit(LIST_PAGE_SIZE)`.
  // `createdAt` har referral hujjatida bor (api/find-referral.js:181), shuning
  // uchun `orderBy` hech kimni ro'yxatdan tushirib qoldirmaydi.
  const [referralSearch, setReferralSearch] = useState('');
  const [referralStatusFilter, setReferralStatusFilter] = useState('all'); // 'all' | 'paid' | 'pending' | 'active_discount'

  const loadReferrals = async ({ force = false } = {}) => {
    if (!force && allReferrals.length > 0) return;
    setReferralLoading(true);
    setReferralError(null);
    try {
      const snap = await getDocs(query(
        collection(db, 'referrals'),
        orderBy('createdAt', 'desc'),
        limit(LIST_PAGE_SIZE),
      ));
      const refs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setAllReferrals(refs);
      setReferralSummary(summarizeReferrals(refs));
    } catch (e) {
      console.error("Referrals load error:", e);
      setReferralError(e?.message || 'Yuklashda xatolik');
      showToast("Referral ma'lumotlarini yuklashda xatolik: " + e.message, 'error');
    }
    setReferralLoading(false);
  };

  useEffect(() => {
    if (!isAdmin || tab !== 'referrals') return;
    loadReferrals();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAdmin]);

  // Bitta referral yozuvini LOKAL yangilaydi va jamlanmani qayta hisoblaydi.
  // Admin amalidan keyin butun kolleksiyani qayta o'qish shart emas (T-8).
  const applyReferralPatch = (refId, patch) => {
    const next = allReferrals.map(r => (r.id === refId ? { ...r, ...patch } : r));
    setAllReferrals(next);
    setReferralSummary(summarizeReferrals(next));
  };

  // Referral hujjati ID si. 2026-08-05 dan beri deterministik
  // (`${referrerId}_${referredId}`, api/find-referral.js); undan oldingilari
  // tasodifiy ID bilan yozilgan — ular `referredId` bo'yicha topiladi.
  const findReferralIdFor = async (referredId, referrerId) => {
    if (referrerId) {
      const det = await getDoc(doc(db, 'referrals', `${referrerId}_${referredId}`));
      if (det.exists()) return det.id;
    }
    const found = await getDocs(query(
      collection(db, 'referrals'), where('referredId', '==', referredId), limit(1),
    ));
    return found.empty ? null : found.docs[0].id;
  };

  // ═══ Taklif to'lovini qayd etish — YAGONA tranzaksiya ═══
  //
  // Ikki joydan chaqiriladi: «Takliflar» jadvalidagi «To'ladi» tugmasi va
  // «Pro berish» oynasidagi «Bu to'lov» belgisi.
  //
  // ⚠️ AUDIT 2026-08-06, T-9 BAND — avval `bonusPaid` OLDINDAN tekshirilmasdi:
  // ikki marta bosilsa (yoki allaqachon to'langan referralda) `increment(15000)`
  // qayta bajarilib, referrer ikki barobar bonus olardi. payment-webhook.js ham
  // bonus beradi — ya'ni qo'sh hisoblash ehtimoli bor edi.
  // Endi tekshiruv va barcha yozuvlar BITTA tranzaksiyada (redeem-promo.js naqshi).
  //
  // ⚠️ 2026-09-11 — DO'STNING CHEGIRMASI ENDI SHU YERDA SARFLANADI.
  // payment-webhook to'lovda `referralDiscount: 0` yozadi, bu qo'lda qayd
  // etish yo'li esa chegirmaga tegmasdi — to'lagan do'st keyingi uzaytirishda
  // ham -50% ko'rardi. Click o'chiq (config.CLICK_ENABLED), ya'ni hozir HAMMA
  // to'lov aynan shu qo'lda yo'ldan o'tadi. Do'st hisobini o'chirgan bo'lsa
  // uning hujjatiga yozilmaydi: `update` tranzaksiyani yiqitib, taklif
  // qiluvchi bonussiz qolardi.
  const markReferralPaidTx = async (refId, referrerIdHint) => {
    const out = await runTransaction(db, async (tx) => {
      const refDoc = doc(db, 'referrals', refId);
      const snap = await tx.get(refDoc);
      if (!snap.exists()) throw new Error('NOT_FOUND');
      if (snap.data().bonusPaid === true || snap.data().status === 'paid') throw new Error('ALREADY_PAID');

      const referrerId = snap.data().referrerId || referrerIdHint || null;
      const referredId = snap.data().referredId || null;
      const referredName = snap.data().referredName || "Do'stingiz";
      const referrerRef = referrerId ? doc(db, 'users', referrerId) : null;
      const referredRef = referredId ? doc(db, 'users', referredId) : null;

      const [referrerSnap, referredSnap] = await Promise.all([
        referrerRef ? tx.get(referrerRef) : Promise.resolve(null),
        referredRef ? tx.get(referredRef) : Promise.resolve(null),
      ]);

      const paidAt = new Date().toISOString();
      const discountClosed = !!referredSnap?.exists();
      if (discountClosed) {
        tx.update(referredRef, { referralDiscount: 0, discountExpired: true });
      }

      if (!referrerSnap || !referrerSnap.exists()) {
        tx.update(refDoc, {
          status: 'paid',
          bonusPaid: false,
          bonusAmount: 0,
          referrerDeleted: true,
          paidAt,
        });
        return { paidAt, referrerId, referredId: discountClosed ? referredId : null, bonusPaid: false, bonusAmount: 0, referrerDeleted: true };
      }

      const currentCount = Number(referrerSnap.data().referralCount) || 0;
      if (currentCount >= 20) {
        tx.update(refDoc, {
          status: 'paid',
          bonusPaid: false,
          bonusAmount: 0,
          limitReached: true,
          paidAt,
        });
        return { paidAt, referrerId, referredId: discountClosed ? referredId : null, bonusPaid: false, bonusAmount: 0, limitReached: true };
      }

      const newCount = currentCount + 1;
      tx.update(refDoc, {
        status: 'paid',
        bonusPaid: true,
        bonusAmount: 25000,
        paidAt,
      });
      tx.update(referrerRef, {
        referralBonus: increment(25000),
        referralCount: newCount,
      });

      return {
        paidAt,
        referrerId,
        referredId: discountClosed ? referredId : null,
        referredName,
        newCount,
        bonusPaid: true,
        bonusAmount: 25000,
      };
    });

    // Taklif qiluvchiga ilova ichida bildirishnoma (payment-webhook.js bilan bir xil)
    if (out.bonusPaid && out.referrerId) {
      const unlockedExtra = out.newCount === 5;
      addDoc(collection(db, 'users', out.referrerId, 'notifications'), {
        title: unlockedExtra ? "🏆 +2 ta qo'shimcha joy ochildi!" : '🎉 Referral bonusi tushdi!',
        message: unlockedExtra
          ? `Tabriklaymiz! ${out.referredName} Pro obuna oldi va sizga +25 000 so'm bonus yozildi. 5 ta do'stga yetganingiz uchun yana +2 ta qo'shimcha taklif joyi ochildi!`
          : `${out.referredName} Pro obuna oldi — hisobingizga +25 000 so'm referral bonus yozildi. Keyingi to'lovingizda avtomatik ayiriladi!`,
        type: 'referral_bonus',
        read: false,
        date: out.paidAt,
      }).catch((e) => console.warn('Referrer notif xatosi:', e?.message));
    }

    return out;
  };

  // Tranzaksiyadan keyingi LOKAL yangilash — butun kolleksiyani qayta o'qimaymiz (T-8)
  const applyReferralPaidLocally = (refId, { paidAt, referredId, referrerId, bonusPaid = true, bonusAmount = 25000, newCount }) => {
    applyReferralPatch(refId, { status: 'paid', bonusPaid, bonusAmount, paidAt });
    setUsers(prev => prev.map(x => {
      if (referredId && x.id === referredId) return { ...x, referralDiscount: 0, discountExpired: true };
      if (bonusPaid && referrerId && x.id === referrerId) {
        return {
          ...x,
          referralBonus: (Number(x.referralBonus) || 0) + bonusAmount,
          referralCount: newCount ?? ((Number(x.referralCount) || 0) + 1),
        };
      }
      return x;
    }));
  };

  // ═══ Admin: Referral statusini "to'ladi" ga o'zgartirish ═══
  const handleMarkReferralPaid = async (refId, referrerId) => {
    confirmAction("Bu referralni 'To'ladi' deb belgilashni tasdiqlaysizmi? Taklif qiluvchiga 25 000 so'm bonus yoziladi, do'stning taklif chegirmasi yopiladi.", async () => {
    try {
      const done = await markReferralPaidTx(refId, referrerId);
      logAdminAction('referral.mark_paid', refId, { referrerId: done.referrerId, bonus: 25000 });
      showToast("✅ Referral to'langan deb belgilandi va bonus berildi!", 'success');
      applyReferralPaidLocally(refId, done);
    } catch (e) {
      if (e.message === 'ALREADY_PAID') {
        showToast('Bu referral bo\'yicha bonus allaqachon berilgan', 'info');
      } else if (e.message === 'NOT_FOUND') {
        showToast('Referral topilmadi (o\'chirilgan bo\'lishi mumkin)', 'error');
      } else {
        showToast("Xatolik: " + e.message, 'error');
      }
    }
    });
  };

  // ═══ Admin: Referral bepul premiumini bekor qilish ═══
  const handleCancelReferralPremium = async (referredId, referralDocId) => {
    confirmAction("Bu foydalanuvchining bepul premium statusini bekor qilishni tasdiqlaysizmi?", async () => {
    try {
      // ⚠️ ADMIN AUDIT 2026-08-06, A-2 BAND — avval `isPremium: false` SHARTSIZ
      // yozilardi. Referral orqali kelgan odam keyinchalik HAQIQIY to'lov qilgan
      // bo'lsa (premiumPlan: 'paid'), uning referral yozuvida `freeExpire` hamon
      // turardi va bu tugma ko'rinardi. Bir bosish — pul to'lagan mijoz Pro'ni
      // yo'qotardi (AuthContext.jsx:42 `isPremium && premiumPlan === 'paid'`
      // sharti buziladi), `premiumExpire` esa kelajakda turgani uchun
      // cron-daily ham uni tiklamasdi.
      // Endi obuna turi tranzaksiya ichida o'qiladi va to'langan obunaga TEGILMAYDI.
      const keptPaid = await runTransaction(db, async (tx) => {
        const refDoc = doc(db, 'referrals', referralDocId);
        const userDoc = referredId ? doc(db, 'users', referredId) : null;
        // Firestore tranzaksiyasida barcha o'qishlar yozuvlardan OLDIN bo'lishi shart
        const uSnap = userDoc ? await tx.get(userDoc) : null;
        const uData = uSnap?.exists() ? uSnap.data() : null;
        const isPaid = uData?.premiumPlan === 'paid';

        tx.update(refDoc, { freeExpire: null });
        if (userDoc && uData) {
          tx.update(userDoc, isPaid
            // To'lagan mijoz: faqat referral bepul muddatini olib tashlaymiz
            ? { freeMonthExpire: null }
            // Bepul premium: to'liq bekor qilish. `premiumExpire`/`premiumPlan`
            // ham tozalanadi — togglePremium'dagi bekor qilish yo'li bilan bir xil.
            : { isPremium: false, freeMonthExpire: null, premiumExpire: null, premiumPlan: 'expired' });
        }
        return isPaid;
      });
      showToast(
        keptPaid
          ? "Bepul muddat bekor qilindi. Foydalanuvchi TO'LOV qilgani uchun Pro statusi saqlandi."
          : "✅ Bepul premium status bekor qilindi!",
        keptPaid ? 'info' : 'success'
      );
      logAdminAction('referral.cancel_free', referralDocId, { referredId: referredId || null, toloviBor: keptPaid });
      // Lokal yangilash — butun kolleksiyani qayta o'qimaymiz (T-8)
      applyReferralPatch(referralDocId, { freeExpire: null });
    } catch (e) {
      showToast("Xatolik: " + e.message, 'error');
    }
    });
  };

  // (Sababsiz «Faqat yopish» olib tashlandi — barcha ochiq e'tirozlar FixQuestionModal orqali izoh bilan yopiladi)

  const handleDeleteObjection = (fbId) => {
    confirmAction("E'tirozni o'chirishni tasdiqlaysizmi?", async () => {
    try {
      await deleteDoc(doc(db, 'objections', fbId));
      logAdminAction('objection.delete', fbId);
      showToast("🗑️ O'chirildi", 'info');
    } catch (e) {
      console.error('admin amali xatosi:', e?.code, e?.message);
      showToast(describeFirebaseError(e), 'error');
    }
    });
  };

  // ── "Savol qo'shildi" deb belgilash + so'ragan foydalanuvchilarga bildirishnoma ──
  const handleFulfillRequest = (group) => {
    const pendingItems = group.items.filter(i => !i.fulfilled);
    if (pendingItems.length === 0) return;
    const uniqueUids = [...new Set(pendingItems.map(i => i.uid).filter(Boolean))];
    confirmAction(`"${group.topicName}" mavzusiga savol qo'shildi deb belgilab, so'rov yuborgan ${uniqueUids.length} ta foydalanuvchiga bildirishnoma yuborilsinmi?`, async () => {
      try {
        // 1) So'rovlarni "bajarildi" deb belgilash (400 talik batch)
        const fulfilledAt = new Date().toISOString();
        for (let i = 0; i < pendingItems.length; i += 400) {
          const batch = writeBatch(db);
          pendingItems.slice(i, i + 400).forEach(it =>
            batch.update(doc(db, 'questionRequests', it.fbId), { fulfilled: true, fulfilledAt })
          );
          await batch.commit();
        }
        // 2) Har bir foydalanuvchiga BIR MARTA (deduplikatsiya) shaxsiy bildirishnoma
        await Promise.allSettled(uniqueUids.map(uid => addDoc(
          collection(db, 'users', uid, 'notifications'), {
            title: '✅ Yangi savollar qo\'shildi!',
            message: `Siz so'ragan "${group.topicName}" mavzusiga yangi savollar qo'shildi. Hoziroq sinab ko'ring!`,
            type: 'success',
            read: false,
            date: new Date().toISOString(),
          })));
        logAdminAction('request.fulfill', group.key || group.topicName, { soni: pendingItems.length, foydalanuvchilar: uniqueUids.length });
        showToast(`✅ Bajarildi! ${uniqueUids.length} ta foydalanuvchiga bildirishnoma yuborildi`, 'success');
      } catch (e) {
        showToast('Xatolik: ' + e.message, 'error');
      }
    });
  };

  const handleDeleteRequestGroup = (group) => {
    confirmAction(`"${group.topicName}" bo'yicha ${group.items.length} ta so'rovni o'chirishni tasdiqlaysizmi?`, async () => {
      try {
        for (let i = 0; i < group.items.length; i += 400) {
          const batch = writeBatch(db);
          group.items.slice(i, i + 400).forEach(it => batch.delete(doc(db, 'questionRequests', it.fbId)));
          await batch.commit();
        }
        logAdminAction('request.delete_group', group.key || group.topicName, { soni: group.items.length });
        showToast("🗑️ So'rovlar o'chirildi", 'info');
      } catch (e) { showToast('Xatolik: ' + e.message, 'error'); }
    });
  };

  // ⚠️ ADMIN AUDIT 2026-08-06, A-5 va B-4 BANDLARI.
  //
  // AVVAL: `window.prompt("Necha kunga Pro berilsin?\n(bo'sh qoldiring — muddatsiz)")`.
  // Uch muammo:
  //  1. Bo'sh qoldirish `premiumExpire: null` yozardi. AuthContext.jsx:51 buni
  //     MANGU premium deb biladi va `api/cron-daily.js` ham bunday hisoblarga
  //     tegmaydi — ya'ni obuna hech qachon tugamasdi. Bu «premiumExpire —
  //     muddatning yagona manbasi» qoidasiga zid. Muddatsiz variant OLIB
  //     TASHLANDI (mavjud null-muddatli hisoblarga BU O'ZGARISH TEGMAYDI —
  //     ular alohida migratsiya qarori).
  //  2. `window.prompt` dizayn tizimidan tashqarida va TWA/PWA muhitida
  //     bloklanishi mumkin — bunda amal jimgina bajarilmasdi.
  //  3. Kun soni so'ralardi, aniq sana emas — «31-dekabrgacha bering»
  //     so'rovi qo'lda hisoblashni talab qilardi.
  const [premiumModal, setPremiumModal] = useState(null); // { userId, name, currentExpire, plan }
  const [premiumUntil, setPremiumUntil] = useState('');
  const [premiumSaving, setPremiumSaving] = useState(false);

  // Foydalanuvchiga ketadigan xabar. Admin uni YUBORISHDAN OLDIN ko'radi va
  // tahrirlashi mumkin — matn kodda qotib qolmasin (bir kishiga «imtihoningiz
  // bilan omad», boshqasiga «maktabingiz uchun» deb yozish tabiiy ehtiyoj).
  const [premiumNotice, setPremiumNotice] = useState('');
  const [premiumNotify, setPremiumNotify] = useState(true);
  // Admin matnga qo'l urgan bo'lsa, sana o'zgarganda uni QAYTA YOZMAYMIZ —
  // aks holda tahrir jimgina yo'qolardi.
  const [noticeTouched, setNoticeTouched] = useState(false);
  // «Bu to'lov» belgisi — taklif chegirmasi faol foydalanuvchiga Pro berilganda.
  // ATAYLAB standart holatda O'CHIQ: sovg'a Pro chegirma va bonusga tegmasin
  // (izoh `markReferralPaidTx` da).
  const [premiumReferralPaid, setPremiumReferralPaid] = useState(false);
  const DEFAULT_ADMIN_TARIFFS = [
    { id: 'monthly', name: '1 Oylik', price: 50000, durationMonths: 1 },
    { id: 'quarterly', name: '3 Oylik', price: 120000, durationMonths: 3 },
    { id: 'semi_annual', name: '6 Oylik', price: 180000, durationMonths: 6 },
  ];
  const [grantTariffs, setGrantTariffs] = useState(DEFAULT_ADMIN_TARIFFS);
  const [premiumMode, setPremiumMode] = useState('payment'); // 'payment' | 'gift'
  const [premiumPlanId, setPremiumPlanId] = useState('monthly');
  const [premiumDurationMonths, setPremiumDurationMonths] = useState(1);
  const [premiumPlanPrice, setPremiumPlanPrice] = useState(50000);
  const [premiumPaidAmount, setPremiumPaidAmount] = useState(50000);
  const [premiumConsumeBonus, setPremiumConsumeBonus] = useState(true);
  const [premiumConsumePromo, setPremiumConsumePromo] = useState(true);
  const [noticeCopied, setNoticeCopied] = useState(false);

  const copyGrantNotice = async () => {
    const text = String(premiumNotice || '').trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setNoticeCopied(true);
    } catch {
      setNoticeCopied(false);
      showToast("Ko'chirib bo'lmadi — xabarni qo'lda belgilab oling", 'error');
    }
  };

  // Sana kiritish maydoni uchun `YYYY-MM-DD` — MAHALLIY kun bo'yicha.
  //
  // ⚠️ 2026-09-05: ilgari `d.toISOString().slice(0, 10)` edi. U UTC kunini
  // beradi, `d.getDate()` esa mahalliy kunni o'zgartiradi — ikkisi Toshkentda
  // (UTC+5) soat 00:00–05:00 oralig'ida BOSHQA kunni ko'rsatardi. Oqibati:
  // «30 kun» tugmasi 29 kunlik sana qo'yardi, `min` esa kechagi kunni ruxsat
  // etib, «Sana kelajakda bo'lishi kerak» qizil xabariga olib kelardi.
  const isoDay = (d) => {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  const dayFromNow = (days, baseExpire = null) => {
    const now = new Date();
    const cur = parseFirestoreDate(baseExpire);
    const base = (cur && cur > now) ? new Date(cur.getTime()) : now;
    base.setDate(base.getDate() + days);
    return isoDay(base);
  };

  // Sana o'zgarsa xabar matni ham yangilanadi (muddat va kun soni matn ichida).
  useEffect(() => {
    if (!premiumModal || noticeTouched || !premiumUntil) return;
    setPremiumNotice(buildGrantMessage({
      name: premiumModal.rawName,
      expireIso: new Date(`${premiumUntil}T23:59:59`),
    }));
    setNoticeCopied(false);
  }, [premiumModal, premiumUntil, noticeTouched]);

  const openGrantModal = (u, { isExtend = false } = {}) => {
    const userId = u.id;
    const label = u?.displayName || u?.shortId || u?.email || userId;
    const activeExp = parseFirestoreDate(u?.premiumExpire);
    const hasActiveExp = Boolean(activeExp && activeExp > new Date());
    const effDiscount = effectiveReferralDiscount(u);
    const curBonus = Math.max(0, Number(u?.referralBonus) || 0);
    const rawPromo = u?.promoDiscount;
    const promoExp = parseFirestoreDate(rawPromo?.expiresAt);
    const hasActivePromo = Boolean(rawPromo?.percent > 0 && (!promoExp || promoExp > new Date()));

    const livePlans = tariffs.length > 0 ? tariffs : grantTariffs;
    const initialPlan = livePlans.find(p => p.id === 'monthly' || Number(p.durationMonths) === 1) || livePlans[0] || DEFAULT_ADMIN_TARIFFS[0];
    const defaultPlanPrice = Number(initialPlan.price) || 50000;
    const defaultMonths = Number(initialPlan.durationMonths) || 1;
    const defaultDays = defaultMonths === 999 ? 365 * 5 : defaultMonths * 30;
    const calc = computeBonusUsage(defaultPlanPrice, u || {});

    setPremiumUntil(dayFromNow(defaultDays, isExtend && hasActiveExp ? activeExp : null));
    setNoticeTouched(false);
    setPremiumNotify(true);
    setPremiumMode('payment');
    setPremiumPlanId(initialPlan.id || 'monthly');
    setPremiumDurationMonths(defaultMonths);
    setPremiumPlanPrice(defaultPlanPrice);
    setPremiumPaidAmount(calc.finalPrice ?? defaultPlanPrice);
    setPremiumConsumeBonus(curBonus > 0);
    setPremiumConsumePromo(hasActivePromo);
    setPremiumReferralPaid(Boolean(u?.referredBy && !isExtend));
    setNoticeCopied(false);

    // Agar «Tariflar» tabi hali ochilmagan bo'lsa, settings/premium dan keshli o'qiymiz
    if (tariffs.length === 0) {
      getSettings('premium').then((docData) => {
        if (Array.isArray(docData?.plans) && docData.plans.length > 0) {
          setGrantTariffs(docData.plans);
          const first = docData.plans.find(p => p.id === 'monthly' || Number(p.durationMonths) === 1) || docData.plans[0];
          if (first) {
            const pPrice = Number(first.price) || 50000;
            const pMonths = Number(first.durationMonths) || 1;
            const pCalc = computeBonusUsage(pPrice, u || {});
            setPremiumPlanId(first.id);
            setPremiumDurationMonths(pMonths);
            setPremiumPlanPrice(pPrice);
            setPremiumPaidAmount(pCalc.finalPrice ?? pPrice);
            setPremiumUntil(dayFromNow(pMonths === 999 ? 365 * 5 : pMonths * 30, isExtend && hasActiveExp ? activeExp : null));
          }
        }
      }).catch(() => {});
    } else {
      setGrantTariffs(tariffs);
    }

    setPremiumModal({
      userId,
      name: label,
      isExtend,
      referralDiscount: effDiscount,
      referredBy: u?.referredBy || null,
      referralBonus: curBonus,
      promoDiscount: hasActivePromo ? rawPromo : null,
      userObj: u,
      rawName: u?.displayName || null,
      currentExpire: u?.premiumExpire || null,
      plan: u?.premiumPlan || null,
    });
  };

  const syncUserLists = (userId, patchOrFn) => {
    const apply = (list) => list.map(x => {
      if (x.id !== userId) return x;
      return typeof patchOrFn === 'function' ? patchOrFn(x) : { ...x, ...patchOrFn };
    });
    setUsers(apply);
    setProUsers(prev => {
      const exists = prev.some(x => x.id === userId);
      const updated = apply(prev);
      if (typeof patchOrFn === 'object' && patchOrFn.isPremium === false) {
        return updated.filter(x => x.id !== userId);
      }
      if (!exists && typeof patchOrFn === 'object' && patchOrFn.isPremium === true) {
        const fromUsers = users.find(x => x.id === userId);
        if (fromUsers) return [{ ...fromUsers, ...patchOrFn }, ...updated];
      }
      return updated;
    });
    clearUserCache();
  };

  const togglePremium = (userId, currentStatus, userHint = null) => {
    const u = userHint || users.find(x => x.id === userId) || proUsers.find(x => x.id === userId)
      || (userCard?.id === userId ? userCard : null);
    const label = u?.displayName || u?.shortId || u?.email || userId;

    // ── Bekor qilish ──
    if (currentStatus) {
      const paidWarning = u?.premiumPlan === 'paid'
        ? "\n\n⚠️ DIQQAT: bu foydalanuvchi Pro ni TO'LOV orqali olgan. Bekor qilsangiz to'langan obuna yo'qoladi."
        : '';
      confirmAction(`"${label}" foydalanuvchidan Pro statusini olib tashlaysizmi?${paidWarning}`, async () => {
        try {
          const revokePatch = {
            isPremium: false,
            premiumExpire: null,
            premiumPlan: 'expired',
          };
          await withWriteTimeout(updateDoc(doc(db, 'users', userId), revokePatch));
          syncUserLists(userId, revokePatch);
          logAdminAction('premium.revoke', userId, { oldingiReja: u?.premiumPlan || null });
          showToast("Pro bekor qilindi", 'info');
        } catch (e) {
          console.error('premium.revoke xatosi:', e?.code, e?.message);
          showToast(describeFirebaseError(e), 'error');
        }
      });
      return;
    }

    // ── Berish: aniq sana va to'lov/sovg'a tanlovi bilan ──
    openGrantModal(u || { id: userId }, { isExtend: false });
  };

  const grantPremium = async () => {
    if (!premiumModal) return;
    const { userId } = premiumModal;

    if (!premiumUntil) { showToast('Tugash sanasini tanlang', 'error'); return; }
    const expire = new Date(`${premiumUntil}T23:59:59`);
    if (Number.isNaN(expire.getTime())) { showToast("Sana noto'g'ri", 'error'); return; }
    if (expire <= new Date()) { showToast("Sana kelajakda bo'lishi kerak", 'error'); return; }
    const maxDate = new Date(); maxDate.setFullYear(maxDate.getFullYear() + 5);
    if (expire > maxDate) { showToast('Muddat 5 yildan oshmasin — sanani tekshiring', 'error'); return; }

    setPremiumSaving(true);
    const premiumExpire = expire.toISOString();
    const isPayment = premiumMode === 'payment';
    const shouldConsumeBonus = isPayment && premiumConsumeBonus && (premiumModal.referralBonus > 0);
    const shouldConsumePromo = isPayment && premiumConsumePromo && Boolean(premiumModal.promoDiscount);
    const shouldMarkRef = isPayment && premiumReferralPaid && Boolean(premiumModal.referredBy);

    try {
      let usedServerApi = false;
      let serverData = null;

      // 1-yo'l: Server Admin SDK endpoint (`payments/` yozuvi + atomik bonus/promo + referralCount)
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (idToken) {
          const res = await fetch('/api/notify-admin?action=grant-premium', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              uid: userId,
              mode: premiumMode,
              expireIso: premiumExpire,
              planId: premiumPlanId,
              durationMonths: premiumDurationMonths,
              planPrice: Number(premiumPlanPrice) || 0,
              paidAmount: Number(premiumPaidAmount) || 0,
              consumeBonus: shouldConsumeBonus,
              consumePromo: shouldConsumePromo,
              markReferralPaid: shouldMarkRef,
            }),
          });
          const ct = res.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const data = await res.json();
            if (!res.ok || !data.ok) {
              throw new Error(data.error || `HTTP ${res.status}`);
            }
            usedServerApi = true;
            serverData = data;
          }
        }
      } catch (apiErr) {
        // Faqat dev muhitida API yo'q bo'lsa client fallback'ga o'tamiz; haqiqiy xatoda to'xtaymiz
        if (usedServerApi || !/json|fetch|network/i.test(String(apiErr?.message || ''))) {
          showToast(`Pro berishda xato: ${apiErr.message}`, 'error');
          return;
        }
      }

      const patch = {
        isPremium: true,
        premiumExpire,
        premiumPlan: isPayment ? 'paid' : 'admin',
        premiumSince: serverData?.premiumSince || premiumModal.userObj?.premiumSince || new Date().toISOString(),
        premiumMethod: isPayment ? 'telegram' : 'admin',
      };
      if (serverData?.transId) patch.premiumTransId = serverData.transId;
      if (shouldConsumeBonus) {
        const calc = computeBonusUsage(Number(premiumPlanPrice) || 0, premiumModal.userObj || {});
        patch.referralBonus = serverData?.remainingBonus ?? calc.remainingBonus;
      }
      if (shouldConsumePromo) patch.promoDiscount = null;
      if (shouldMarkRef) {
        patch.referralDiscount = 0;
        patch.discountExpired = true;
      }

      if (!usedServerApi) {
        // Lokal dev zaxirasi (Vercel serverless mavjud bo'lmaganda)
        await withWriteTimeout(updateDoc(doc(db, 'users', userId), patch));
        if (shouldMarkRef && premiumModal.referredBy) {
          asPromise(async () => {
            const refId = await findReferralIdFor(userId, premiumModal.referredBy);
            if (!refId) throw new Error('NOT_FOUND');
            const done = await markReferralPaidTx(refId, premiumModal.referredBy);
            applyReferralPaidLocally(refId, done);
          }).catch(() => {});
        }
      } else if (serverData?.referralOutcome?.paid) {
        const rOut = serverData.referralOutcome;
        const refDocId = `${rOut.referrerId}_${userId}`;
        applyReferralPaidLocally(refDocId, {
          paidAt: new Date().toISOString(),
          referredId: userId,
          referrerId: rOut.referrerId,
          bonusPaid: true,
          bonusAmount: rOut.bonusAmount || 25000,
          newCount: rOut.newCount,
        });
      }

      syncUserLists(userId, patch);
      logAdminAction('premium.grant', userId, {
        gacha: premiumUntil,
        tur: isPayment ? 'telegram' : 'admin',
        summa: isPayment ? (Number(premiumPaidAmount) || 0) : 0,
        usedBonus: serverData?.usedBonus || 0,
      });

      if (premiumNotify) {
        sendGrantNotice(userId, premiumNotice, premiumModal?.rawName, premiumUntil).then((ok) => {
          if (!ok) showToast("Pro berildi, lekin xabar yetkazilmadi — «Xabarlar» bo'limidan qo'lda yuborishingiz mumkin", 'info');
        });
      }

      const bonusNote = serverData?.usedBonus > 0
        ? ` (bonusdan -${serverData.usedBonus.toLocaleString()} so'm)`
        : '';
      showToast(
        `${isPayment ? "To'lov qayd etildi va " : ''}Pro ${premiumModal.isExtend ? 'uzaytirildi' : 'berildi'} — ${new Date(premiumExpire).toLocaleDateString('uz-UZ')} gacha${bonusNote} ✅`,
        'success'
      );
      setPremiumModal(null);
    } catch (e) {
      console.error('premium.grant xatosi:', e?.code, e?.message);
      showToast(describeFirebaseError(e), 'error');
    } finally {
      setPremiumSaving(false);
    }
  };

  /**
   * Foydalanuvchiga «Pro faollashtirildi» xabarini yetkazadi.
   *
   * ⚠️ IKKI QAT'IY QOIDA:
   *
   *  1. BU FUNKSIYA HECH QACHON XATO TASHLAMAYDI. `adminLog.js` dagi bilan
   *     bir xil sabab: u Pro berilgandan KEYIN chaqiriladi, ya'ni baza
   *     o'zgarishi allaqachon bo'lgan. Xato yuqoriga uchsa, admin qizil
   *     xabar ko'rib amalni qayta bajarardi — biz aynan shu naqshni
   *     tuzatyapmiz, yangisini qo'shmaymiz.
   *
   *  2. Xabar SHAXSIY subkolleksiyaga yoziladi (`users/{uid}/notifications`),
   *     ochiq `notifications` ga EMAS: u kolleksiyani tizimga kirgan har kim
   *     o'qiy oladi (firestore.rules:345) — ism va obuna muddati begonaga
   *     ko'rinib qolardi. Bir kishiga atalgan xabar uchun marshrut
   *     handleSendNotification (yuqorida) va payment-webhook.js:153 bilan
   *     bir xil.
   */
  const sendGrantNotice = async (userId, text, rawName, untilDay) => {
    const message = String(text || '').trim();
    if (!message) return true;
    const nowIso = new Date().toISOString();

    // `date` MAJBURIY: useNotifications qo'shimcha o'qishni `where('date','>',kursor)`
    // bilan qiladi — maydonsiz hujjat qo'ng'iroqqa umuman yetib bormaydi.
    //
    // `withWriteTimeout` bu yerda ham bor: kvota tugagan kuni bu yozuv ham
    // settle bo'lmaydi va `await` abadiy osilib qolardi.
    const ok = await asPromise(() => withWriteTimeout(addDoc(collection(db, 'users', userId, 'notifications'), {
      type: 'success',
      title: GRANT_TITLE,
      message,
      read: false,
      date: nowIso,
      createdAt: nowIso,
    }))).then(() => true).catch((e) => {
      console.warn('Pro xabari yozilmadi (Pro BERILGAN):', e?.code || e?.message);
      return false;
    });

    // FCM push — best-effort va NATIJAGA TA'SIR QILMAYDI: asosiy kanal
    // ilova ichidagi xabar, push esa faqat "ustiga qo'shimcha" (tokeni
    // yo'q foydalanuvchida u umuman bo'lmaydi).
    // Matn ilova ichidagidan qisqaroq va ALOQA MANZILISIZ
    // (utils/premiumMessage.js dagi izoh: Play anti-steering).
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (idToken) {
        await fetch('/api/notify-admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({
            action: 'push',
            title: GRANT_TITLE,
            body: buildGrantPush({ name: rawName, expireIso: untilDay ? new Date(`${untilDay}T23:59:59`) : null }),
            target: userId,
          }),
          // Serverless funksiya javob bermay qolsa ham osilib qolmasin.
          signal: AbortSignal.timeout(10000),
        });
      }
    } catch (pushErr) {
      console.warn('Pro push yuborilmadi (zararsiz):', pushErr);
    }
    return ok;
  };

  // ⚠️ ADMIN AUDIT 2026-08-06, A-13 BAND — avval bu amal TASDIQSIZ edi: bitta
  // bosish to'liq admin huquqini berardi (savol o'chirish, hisob yo'q qilish,
  // Pro tarqatish). Panelda 10 ta `confirmAction` bor edi, eng kuchli amal esa
  // ularning orasida emas edi. Tugma foydalanuvchi qatorida ⭐ yonida, 32×32 px —
  // telefonda noto'g'ri bosish real xavf.
  // Qo'shimcha: admin o'zidan huquqni olib, paneldan chiqib ketishi mumkin edi.
  // ⚠️ HAMKOR AUDITI 2026-08-15: rol tanlash `window.prompt` da edi ("1, 2 yoki
  // 3 kiriting"). Ikki muammo:
  //  1. `window.prompt` TWA/PWA (Play ilovasi) muhitida BLOKLANADI — tugma
  //     jimgina ishlamasdi. Aynan shu sabab D-8 bandida boshqa prompt'lar
  //     panel ichidagi formalarga ko'chirilgan edi.
  //  2. Raqam kiritish — xato bosish oson: "3" to'liq admin huquqi demak.
  // Endi panel ichidagi modal: variantlar ko'rinib turadi, hamkor kodi shu
  // yerda kiritiladi, xavfli variant esa alohida tasdiq oynasidan o'tadi.
  const [roleModal, setRoleModal] = useState(null); // { id, name, role, partnerCode }
  const [rolePartnerCode, setRolePartnerCode] = useState('');

  const handleManageRole = (u) => {
    if (u.id === user?.uid) {
      showToast("O'z rolingizni bu yerdan o'zgartira olmaysiz", 'error');
      return;
    }
    // Foydalanuvchi kartochkasi ochiq bo'lsa yopamiz: ikkita modal bir vaqtda
    // ochilsa, `useModalA11y` ning ikki fokus tutqichi bir-biriga xalaqit
    // beradi (Escape ikkalasini yopadi, fokus sakraydi).
    setUserCard(null);
    setRolePartnerCode(u.partnerCode || '');
    setRoleModal({
      id: u.id,
      name: u.displayName || u.email || u.shortId || 'Ustoz',
      role: u.role || 'user',
      partnerCode: u.partnerCode || null,
    });
  };

  // Rolni yozish — uchala variant uchun bitta yo'l (yozuv + ro'yxat + jurnal).
  const applyRole = (target, nextRole, partnerCode = null) => {
    const patch = nextRole === 'partner'
      ? { role: 'partner', partnerCode }
      : { role: nextRole, partnerCode: null };
    setRoleModal(null);
    const label = nextRole === 'admin' ? "To'liq admin"
      : nextRole === 'partner' ? `Hamkor ustoz (${partnerCode})`
      : 'Oddiy foydalanuvchi';
    const question = nextRole === 'admin'
      ? "DIQQAT: Foydalanuvchiga TO'LIQ ADMIN huquqini berasizmi?\n\nU savollarni tahrirlash va o'chirish, foydalanuvchi hisoblarini yo'q qilish va Pro tarqatish imkoniyatiga ega bo'ladi."
      : nextRole === 'partner'
        ? `Foydalanuvchiga HAMKOR USTOZ huquqi va '${partnerCode}' promokodi biriktirilsinmi?\n\nU faqat /partner sahifasidan o'z guruhi statistikasini ko'radi.`
        : 'Ushbu foydalanuvchini ODDIY FOYDALANUVCHI ga aylantirasizmi?';
    confirmAction(question, async () => {
      try {
        await updateDoc(doc(db, 'users', target.id), patch);
        setUsers(prev => prev.map(item => (item.id === target.id ? { ...item, ...patch } : item)));
        if (userCard?.id === target.id) setUserCard(prev => ({ ...prev, ...patch }));
        logAdminAction(
          nextRole === 'admin' ? 'role.grant_admin'
            : nextRole === 'partner' ? 'role.set_partner' : 'role.set_user',
          target.id,
          nextRole === 'partner' ? { partnerCode } : undefined,
        );
        showToast(`Rol o'zgartirildi: ${label}`, 'success');
      } catch (e) {
        console.error('admin amali xatosi:', e?.code, e?.message);
        showToast(describeFirebaseError(e), 'error');
      }
    });
  };

  const handleSetPartnerCode = (userId, currentPartnerCode) => {
    const u = users.find(x => x.id === userId)
      || userCard
      || { id: userId, role: 'partner', partnerCode: currentPartnerCode };
    handleManageRole({ ...u, id: userId, partnerCode: currentPartnerCode ?? u.partnerCode });
  };

  // ⚠️ AUDIT 2026-08-06, T-12 BAND — avval bu yerda faqat ikkita hujjat
  // o'chirilardi (`users/{uid}`, `userStats/{uid}`). Firebase AUTH hisobi
  // qolardi: foydalanuvchi kirishda davom etardi, lekin profil hujjati
  // yo'qligidan hamma joyda paywall ko'rardi — zombi hisob. Bildirishnoma
  // subkolleksiyasi ham qolib ketardi. Auth hisobini faqat Admin SDK o'chira
  // oladi, shuning uchun amal serverga ko'chirildi.
  const handleDeleteUser = async (userId, userEmail) => {
    confirmAction(`DIQQAT!!! Siz foydalanuvchini (${userEmail || userId}) tizimdan butunlay o'chirmoqchisiz.\n\nUshbu amal foydalanuvchining KIRISH HISOBINI, profilini, bildirishnomalarini va reytingdagi barcha natijalarini batamom supurib tashlaydi!\n\nTasdiqlaysizmi?`, async () => {
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Sessiya topilmadi — qaytadan kiring');

      const res = await fetch('/api/notify-admin?action=delete-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ uid: userId }),
      });
      // Dev muhitida /api/* serverless funksiyalari ishlamaydi va HTML qaytaradi
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error("API javob bermadi (lokal dev muhitida bu kutilgan holat)");
      }
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || (data.errors || []).join('; ') || `HTTP ${res.status}`);
      }

      setUsers(prev => prev.filter(u => u.id !== userId));
      setProUsers(prev => prev.filter(u => u.id !== userId));
      clearUserCache();
      logAdminAction('user.delete', userId, { email: userEmail || null, tozalandi: data.deleted || null });
      showToast("🗑️ Hisob, profil va barcha bog'liq yozuvlar butunlay o'chirildi!", 'success');
    } catch (e) {
      console.error("Foydalanuvchini o'chirishda xatolik:", e);
      showToast("Xatolik yuz berdi: " + e.message, 'error');
    }
    });
  };

  // ── Parolni tiklash ──
  // Foydalanuvchi parolini unutsa, o'zi tiklay OLMAYDI: Firebase Auth emaili
  // soxta (`998XXXXXXXXX@iqro.uz`), demak tiklash xati yuboriladigan pochta
  // qutisi yo'q. Sabab va texnik tafsilot: api/notify-admin.js `reset-password`.
  // Shu sababli yagona yo'l — admin vaqtinchalik parol beradi.
  //
  // Natija TOAST'da ko'rsatilmaydi: toast o'z-o'zidan yo'qoladi va parol
  // ko'chirilmay qolib ketardi (uni qayta ko'rish imkoni yo'q — Firebase
  // parolni xeshlab saqlaydi, o'qib bo'lmaydi). Shuning uchun modal.
  const [resetPwModal, setResetPwModal] = useState(null); // { name, password, rawName, phone, email }

  const handleResetPassword = (u) => {
    const label = u.displayName || u.email || u.phoneNumber || u.id;
    confirmAction(
      `${label} uchun YANGI VAQTINCHALIK parol yaratilsinmi?\n\n`
      + `· Eski paroli darhol ishlamay qoladi.\n`
      + `· Ochiq qolgan seanslari uziladi — hamma qurilmada qaytadan kirishi kerak.\n`
      + `· Yangi parolni faqat SIZ ko'rasiz va o'ziga yetkazasiz.`,
      async () => {
        try {
          const idToken = await auth.currentUser?.getIdToken();
          if (!idToken) throw new Error('Sessiya topilmadi — qaytadan kiring');

          const res = await fetch('/api/notify-admin?action=reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({ uid: u.id }),
          });
          // Dev muhitida /api/* serverless funksiyalari ishlamaydi va HTML qaytaradi
          const ct = res.headers.get('content-type') || '';
          if (!ct.includes('application/json')) {
            throw new Error('API javob bermadi (lokal dev muhitida bu kutilgan holat)');
          }
          const data = await res.json();
          if (!res.ok || !data.ok) {
            const known = {
              cannot_reset_admin: "Admin hisobining parolini bu yerdan tiklab bo'lmaydi",
              user_not_found: 'Auth hisobi topilmadi (profil hujjati yetim qolgan)',
              too_many_requests: "Juda ko'p urinish — bir soatdan keyin qayta urining",
              forbidden: 'Huquq yetarli emas',
            };
            throw new Error(known[data.error] || data.error || `HTTP ${res.status}`);
          }

          setUserCard(null);
          // `rawName`/`phone`/`email` — Telegramga tayyor xabar uchun
          // (utils/resetPasswordMessage.js): ism tozalanadi, raqam niqoblanadi.
          setResetPwModal({
            name: label,
            password: data.password,
            rawName: u.displayName || null,
            phone: u.phone || u.phoneNumber || null,
            email: u.email || null,
          });
          // Parolning O'ZI jurnalga YOZILMAYDI — `adminActions` panelda
          // o'qiladigan oddiy kolleksiya, jonli parol u yerda qolmasligi kerak.
          logAdminAction('user.reset_password', u.id, { kim: label });
        } catch (e) {
          console.error('Parolni tiklashda xatolik:', e);
          showToast('Xatolik: ' + e.message, 'error');
        }
      }
    );
  };

  // ── CSV eksport (admin yozuvlari uchun) ──
  const exportCSV = (filename, headers, rows) => {
    if (!rows.length) { showToast("Eksport uchun ma'lumot yo'q", 'info'); return; }
    const esc = (v) => {
      let s = (v === undefined || v === null) ? '' : String(v);
      // CSV formula injection himoyasi (=, +, -, @, tab, CR bilan boshlansa ' qo'shamiz)
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [headers.join(','), ...rows.map(r => r.map(esc).join(','))].join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' }); // BOM — Excel kirillni to'g'ri o'qiydi
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filename}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`📥 ${rows.length} ta yozuv eksport qilindi`, 'success');
  };

  const exportUsers = () => {
    exportCSV('foydalanuvchilar',
      ['ID', 'Ism', 'Email', 'Telefon', 'TG tasdiq', 'Fan', 'Toifa', 'Pro', 'Rol', "Ro'yxatdan o'tgan", 'Oxirgi faollik'],
      filteredUsers.map(u => [
        u.shortId || '',
        u.displayName || '',
        u.email || '',
        u.phone || u.phoneNumber || '',
        u.phoneVerified ? 'Ha' : "Yo'q",
        subjectName(u.subject) || '',
        TOIFA_NAMES[u.teacherCategory] || u.teacherCategory || '',
        u.isPremium ? 'Ha' : "Yo'q",
        u.role || 'user',
        u.createdAt?.toDate ? u.createdAt.toDate().toLocaleDateString('uz-UZ')
          : (u.createdAt ? new Date(u.createdAt.seconds ? u.createdAt.seconds * 1000 : u.createdAt).toLocaleDateString('uz-UZ') : ''),
        u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleString('uz-UZ') : '',
      ])
    );
  };

  const exportReferrals = () => {
    exportCSV('referrallar',
      ['Taklif qiluvchi', 'Taklif qilingan', 'Sana', 'Status', 'Bonus', "Bonus to'langan"],
      allReferrals.map(r => [
        r.referrerName || '',
        r.referredName || '',
        r.createdAt ? new Date(r.createdAt).toLocaleDateString('uz-UZ') : '',
        r.status || 'pending',
        r.bonusAmount || (r.bonusPaid ? 25000 : 0),
        r.bonusPaid ? 'Ha' : "Yo'q",
      ])
    );
  };

  // ── Savollarni JSON'ga zaxiralash (import bilan mos format; dedup/publish'dan oldin backup) ──
  const exportQuestionsJSON = () => {
    if (!questions.length) { showToast("Savollar hali yuklanmagan", 'info'); return; }
    // id'ni chiqarib tashlaymiz — fayl qayta import qilinganda toza bo'lishi uchun
    const data = questions.map(({ id, ...rest }) => rest);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `savollar_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`📥 ${data.length} ta savol JSON ga zaxiralandi`, 'success');
  };


  // topicId asosida category avtomatik hisoblanadi
  // TOPICS ro'yxatidan qidiriladi

  const handleSaveQuestion = async () => {
    if (!newQ.q || newQ.q.trim() === '') {
      showToast("Xato: Savol matnini kiriting!", 'error');
      return;
    }
    if (newQ.opts.some(opt => !opt || opt.trim() === '')) {
      showToast("Xato: Barcha variantlarni to'ldiring!", 'error');
      return;
    }
    const correctVal = parseInt(newQ.correct, 10);
    if (isNaN(correctVal) || correctVal < 0 || correctVal >= newQ.opts.length) {
      showToast(`Xato: To'g'ri javob indeksi 0 dan ${newQ.opts.length - 1} gacha bo'lishi shart!`, 'error');
      return;
    }

    try {
      // category ni topicId dan avtomatik hisoblab, savolga qo'shamiz
      const questionToSave = {
        ...newQ,
        correct: correctVal,
        category: getCategoryFromTopicId(newQ.topicId),
        // K-3: dublikat kaliti. Matn tahrirlansa QAYTA hisoblanadi —
        // aks holda eski hash qolib, keyingi import dublikatni topmasdi.
        qHash: qHashOf(newQ.q),
      };
      // Ilgari saqlashdan keyin BUTUN kolleksiya qayta o'qilardi (~47 000 o'qish)
      // — bitta savol uchun. Endi lokal ro'yxatni to'g'ridan-to'g'ri yangilaymiz.
      const wasEditing = editingQ;
      if (wasEditing) {
        await updateDoc(doc(db, 'questions', wasEditing.id), questionToSave);
        const updatedObj = { ...wasEditing, ...questionToSave };
        setQuestions(prev => prev.map(q =>
          q.id === wasEditing.id ? updatedObj : q
        ));
        queueBundleUpsert(questionToSave.category, updatedObj);
        logAdminAction('question.update', wasEditing.id, { topicId: questionToSave.topicId });
        showToast("✅ Savol yangilandi!", 'success');
      } else {
        const newRef = await addDoc(collection(db, 'questions'), questionToSave);
        const createdObj = { id: newRef.id, ...questionToSave };
        setQuestions(prev => [...prev, createdObj]);
        queueBundleUpsert(questionToSave.category, createdObj);
        logAdminAction('question.create', newRef.id, { topicId: questionToSave.topicId });
        showToast("✅ Yangi savol qo'shildi!", 'success');
      }
      setPendingPublish(true); // B-6: publish eslatmasi
      setIsAdding(false);
      setEditingQ(null);
      setNewQ({ q: '', opts: ['', '', '', ''], correct: 0, topicId: 0, explanation: '', mnemonic: '', image: '' });
    } catch (e) {
      console.error('admin amali xatosi:', e?.code, e?.message);
      showToast(describeFirebaseError(e), 'error');
    }
  };

  // Dublikatlarni tahlil qiladi (aniq + yaqin-takror), O'CHIRMAYDI — preview ochadi.
  const analyzeDuplicates = () => {
    // ⚠️ AUDIT 2026-08-06, T-19 BAND — tahlil har savol uchun trigram `Set`
    // quradi. 45 000 savolda bu o'n millionlab satr obyekti, ya'ni yuzlab MB
    // xotira va asosiy oqimda uzoq qotish (`setTimeout` yordam bermaydi —
    // hisob baribir bitta blokda ketadi). Brauzer tabi qulashi mumkin edi.
    // Endi katta hajmda avval fan filtri talab qilinadi: fan bo'yicha ~3 000
    // savol — xavfsiz va tahlil sifatiga ta'sir qilmaydi (dublikatlar deyarli
    // doim bitta fan ichida bo'ladi).
    // ⚠️ ADMIN AUDIT 2026-08-06, A-7 BAND — bu guard YO'Q edi. Baza yuklanmagan
    // bo'lsa `questions` bo'sh → poolSize 0 → hech qanday klaster topilmaydi →
    // yashil "Takroriy savollar topilmadi!" toasti chiqardi. Admin bazada
    // dublikat yo'q degan XATO xulosaga kelardi.
    // JSON import (`processJsonQuestions`) va zaxira (`exportQuestionsJSON`)
    // da bu tekshiruv allaqachon bor edi — faqat shu yo'l unutilgan.
    if (!questionsLoaded) {
      showToast("Avval «Savollarni yuklash» tugmasini bosing — busiz dublikat tahlili bo'sh natija beradi", 'error');
      return;
    }

    const scopeCheck = questionCategoryFilter !== 'all' ? questionCategoryFilter : 'all';
    const poolSize = scopeCheck === 'all'
      ? questions.length
      : questions.filter(q => q.category === scopeCheck).length;
    if (poolSize > DUP_MAX_POOL) {
      showToast(
        `Juda katta hajm (${poolSize} ta savol). Avval yuqoridagi fan filtrini tanlang — aks holda brauzer qotib qoladi.`,
        'error'
      );
      return;
    }

    setDupAnalyzing(true);
    // og'ir hisob UI ni bloklamasligi uchun keyingi tick'da
    setTimeout(() => {
    try {
      const scope = questionCategoryFilter !== 'all' ? questionCategoryFilter : 'all';
      const pool = scope === 'all' ? questions : questions.filter(q => q.category === scope);
      const items = pool.map(q => {
        const norm = normalizeText(q.q);
        return { id: q.id, q: q.q, category: q.category, topicId: q.topicId, explen: (q.explanation || '').length, norm, tris: trigrams(norm) };
      });
      const n = items.length;

      // Union-find
      const parent = items.map((_, i) => i);
      const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
      const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };

      // 1) Aniq dublikat: bir xil normalized matn
      const byNorm = new Map();
      items.forEach((it, i) => {
        if (!it.norm) return;
        if (byNorm.has(it.norm)) union(i, byNorm.get(it.norm));
        else byNorm.set(it.norm, i);
      });

      // 2) Yaqin dublikat: trigram inverted-index bloklash → nomzod juftlar
      const index = new Map();
      items.forEach((it, i) => { for (const t of it.tris) { if (!index.has(t)) index.set(t, []); index.get(t).push(i); } });
      for (let i = 0; i < n; i++) {
        const cand = new Map();
        for (const t of items[i].tris) {
          const arr = index.get(t);
          if (!arr || arr.length > 200) continue; // juda keng trigramni o'tkaz (tezlik)
          for (const j of arr) if (j > i) cand.set(j, (cand.get(j) || 0) + 1);
        }
        for (const [j, shared] of cand) {
          if (find(i) === find(j)) continue;
          const minSize = Math.min(items[i].tris.size, items[j].tris.size);
          if (shared < minSize * 0.5) continue; // arzon prefilter
          if (jaccard(items[i].tris, items[j].tris) >= DUP_SIM_THRESHOLD) union(i, j);
        }
      }

      // Klasterlash
      const clusters = new Map();
      for (let i = 0; i < n; i++) { const r = find(i); if (!clusters.has(r)) clusters.set(r, []); clusters.get(r).push(i); }
      const groups = [];
      let totalRemove = 0;
      for (const idxs of clusters.values()) {
        if (idxs.length < 2) continue;
        idxs.sort((a, b) => items[b].explen - items[a].explen); // eng to'liq (uzun izoh) saqlanadi
        const keepI = idxs[0];
        const removed = idxs.slice(1).map(j => ({
          id: items[j].id, q: items[j].q, category: items[j].category, topicId: items[j].topicId,
          sim: Math.round(jaccard(items[keepI].tris, items[j].tris) * 100),
        }));
        totalRemove += removed.length;
        groups.push({ keep: { id: items[keepI].id, q: items[keepI].q, topicId: items[keepI].topicId }, removed });
      }
      groups.sort((a, b) => b.removed.length - a.removed.length);

      if (totalRemove === 0) { showToast('Takroriy savollar topilmadi!', 'success'); setDupPreview(null); }
      else setDupPreview({ groups, totalRemove, scope: scope === 'all' ? 'Barchasi' : scope });
    } catch (e) {
      showToast('Tahlilda xatolik: ' + e.message, 'error');
    } finally {
      setDupAnalyzing(false);
    }
    }, 50);
  };

  // Preview tasdiqlangach — dublikatlarni Firestore'dan o'chiradi (400 talik batch).
  const executeDuplicateDeletion = async () => {
    if (!dupPreview) return;
    const removeIds = dupPreview.groups.flatMap(g => g.removed.map(r => r.id));
    setDupDeleting(true);
    try {
      showToast(`${removeIds.length} ta dublikat o'chirilmoqda...`, 'info');
      for (let i = 0; i < removeIds.length; i += 400) {
        const batch = writeBatch(db);
        removeIds.slice(i, i + 400).forEach(id => batch.delete(doc(db, 'questions', id)));
        await batch.commit();
      }
      dupPreview.groups.forEach(g => g.removed.forEach(r => queueBundleDelete(r.category, r.id)));
      logAdminAction('question.dedupe', dupPreview.scope, { ochirildi: removeIds.length, guruh: dupPreview.groups.length });
      setPendingPublish(true); // B-6
      showToast(`Muvaffaqiyatli! ${removeIds.length} ta dublikat o'chirildi. 🎉`, 'success');
      // Ilgari butun kolleksiya qayta o'qilardi (~47 000 o'qish).
      // O'chirilgan ID'lar bizda bor — lokal ro'yxatdan olib tashlaymiz.
      const removedSet = new Set(removeIds);
      setQuestions(prev => prev.filter(q => !removedSet.has(q.id)));
      setDupPreview(null);
    } catch (e) {
      showToast("O'chirishda xatolik: " + e.message, 'error');
    } finally {
      setDupDeleting(false);
    }
  };

  // ── Savol keshini bekor qilish (foydalanuvchilarga yangilanishni yetkazish) ──
  //
  // ⚠️ AUDIT 2026-08-05, 2-BAND — TUZATILDI.
  // AVVAL bu funksiya barcha savollarni yig'ib Storage'ga `bundles/<fan>.json`
  // qilib yuklardi, `getDownloadURL()` bilan havola olardi va uni
  // `settings/version.urls` ga yozardi. Uch jihatdan xavfli edi:
  //
  //   1. getDownloadURL() `?token=...` havolasi qaytaradi — u Storage
  //      xavfsizlik QOIDALARINI BUTUNLAY CHETLAB O'TADI va autentifikatsiyasiz,
  //      muddatsiz ishlaydi.
  //   2. `settings` hujjatini HAR BIR kirgan foydalanuvchi o'qiy oladi
  //      (firestore.rules: `allow read: if isLoggedIn()`), ya'ni o'sha havola
  //      bepul hisob uchun ham ko'rinardi → ~47k savollik pullik baza oqib
  //      ketardi.
  //   3. Bir tugma bosish bilan butun `questions` kolleksiyasi mijoz brauzeriga
  //      yuklanardi (~47 000 o'qish).
  //
  // Endi bu tugma FAQAT `dbVersion` ni oshiradi — ilovaga aynan shu kerak:
  // TestPage/ExamPage localforage keshini `dbVersion` o'zgargani bo'yicha
  // bekor qiladi va savollarni /api/get-questions orqali (premium tekshiruvi
  // bilan) qaytadan oladi. Storage'ga hech narsa yozilmaydi.
  //
  // Bir xil mantiq CLI'da: scripts/bump-questions-version.mjs
  const handlePublishBundles = async () => {
    confirmAction(
      "O'zgargan fanlarning savol paketlarini (questionBundles) yangilab, foydalanuvchilarga yetkazasizmi? Ularning keshidagi savollar darhol yangilanadi.",
      async () => {
        setIsSyncing(true);
        try {
          const newVersion = Date.now();
          const nowIso = new Date().toISOString();
          const dirtyEntries = Array.from(dirtyBundleOpsRef.current.entries());
          let syncedBundles = 0;
          let syncedChunks = 0;

          // 1-qadam: Delta-only bundle sync — faqat o'zgargan fanlarning o'zgargan bo'laklari yoziladi.
          // Serverning o'zi o'zgargan fanning `questionMeta[cat]` (shu jumladan `topics`) va oxirgi
          // qadamda `dbVersion` ni bitta marta yangilaydi — o'zgarmagan 29 ta fanni qayta sanab kvota sarflamaymiz!
          let serverHandledAll = false;
          if (dirtyEntries.length > 0) {
            const idToken = await auth.currentUser?.getIdToken();
            if (idToken) {
              for (let idx = 0; idx < dirtyEntries.length; idx += 1) {
                const [cat, ops] = dirtyEntries[idx];
                const isLast = idx === dirtyEntries.length - 1;
                const res = await fetch('/api/notify-admin?action=sync-bundle', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${idToken}`,
                  },
                  body: JSON.stringify({
                    category: cat,
                    upserts: Array.from(ops.upserts.values()),
                    deletes: Array.from(ops.deletes),
                    bumpVersion: isLast,
                  }),
                });
                const ct = res.headers.get('content-type') || '';
                if (res.ok && ct.includes('application/json')) {
                  const data = await res.json();
                  if (data.ok) {
                    syncedBundles += 1;
                    syncedChunks += Number(data.writtenChunks || 0);
                  }
                }
              }
              serverHandledAll = syncedBundles === dirtyEntries.length;
            }
          }

          // 2-qadam (faqat qo'lda versiya yangilanganda yoki lokal dev zaxirasida):
          let refreshedSubjects = syncedBundles;
          if (!serverHandledAll) {
            const categories = [...new Set(
              TOPICS.map(t => (Array.isArray(t.category) ? t.category[0] : t.category)).filter(Boolean)
            )];
            const counted = await Promise.all(categories.map(cat =>
              getCountFromServer(query(collection(db, 'questions'), where('category', '==', cat)))
                .then(s => [cat, s.data().count])
                .catch(() => null)
            ));
            const prevMetaSnap = await getDoc(doc(db, 'settings', 'questionMeta')).catch(() => null);
            const prevMeta = prevMetaSnap?.exists() ? prevMetaSnap.data() : {};
            const questionMeta = {};
            counted.filter(Boolean).forEach(([cat, count]) => {
              questionMeta[cat] = {
                ...(prevMeta[cat]?.topics ? { topics: prevMeta[cat].topics } : {}),
                count,
                updatedAt: nowIso,
              };
            });

            await setDoc(doc(db, 'settings', 'version'), {
              dbVersion: newVersion,
              urls: {},
              updatedAt: nowIso,
            }, { merge: true });

            if (Object.keys(questionMeta).length > 0) {
              await setDoc(doc(db, 'settings', 'questionMeta'), questionMeta, { merge: true });
            }
            refreshedSubjects = Object.keys(questionMeta).length;
          }

          invalidateSettings('questionMeta');
          invalidateSettings('version');

          dirtyBundleOpsRef.current.clear();
          setPendingPublish(false);
          logAdminAction('question.publish', null, {
            version: newVersion,
            fanlar: refreshedSubjects,
            syncedBundles,
            syncedChunks,
          });
          showToast(
            syncedBundles > 0
              ? `✅ Yangilanish yuborildi — ${syncedBundles} ta fan paketi (${syncedChunks} bo'lak) yangilandi!`
              : `✅ Yangilanish yuborildi — ${refreshedSubjects} ta fan bo'yicha versiya yangilandi`,
            'success'
          );
        } catch (e) {
          console.error('Versiya yangilash xatosi:', e);
          showToast('Xatolik: ' + e.message, 'error');
        }
        setIsSyncing(false);
      }
    );
  };

  // ── Savol paketlarini qayta qurish (Storage) ────────────────────────────
  //
  // NEGA KERAK — bu platformaning eng qimmat nuqtasi edi:
  // `settings/version.bundles` bo'sh bo'lsa `api/get-questions` 404 beradi va
  // ilova TestPage/ExamPage dagi zaxira yo'lga tushadi — ya'ni HAR sovuq
  // yuklashda `getDocs(where('category','==',fan))` = fan boshiga ~2 900
  // FIRESTORE O'QISHI. Spark kunlik limiti (50 000) shunday ~17 ta yuklashga
  // yetadi, keyin ilova HAMMA uchun ishlamay qoladi.
  //
  // Paket qurilgach o'sha yo'l 2 ta o'qishga tushadi (users/{uid} +
  // settings/version) — savollarning o'zi Storage'dan keladi.
  //
  // XAVFSIZLIK: fayl MAXFIY yuklanadi va `getDownloadURL()` CHAQIRILMAYDI —
  // aynan o'sha `?token=` havolasi 2026-08-05 auditidagi teshik edi. Firestore'ga
  // faqat ICHKI YO'L (`bundles/<fan>.json`) yoziladi; uni o'qish Admin SDK
  // bilan faqat serverdan mumkin (storage.rules: `allow read: if false`).
  //
  // NARXI: bu tugma QO'SHIMCHA o'qish sarflamaydi — allaqachon yuklangan
  // ro'yxatdan quriladi. Shuning uchun avval «Bazani yuklash» kerak (u ataylab
  // qo'lda: ~45 000 o'qish). Ya'ni kuniga bir marta baza yuklab, paketni
  // qayta qurish — butun oy davomidagi eng qimmat amal.
  const handleDeleteQuestion = (id) => {
    confirmAction("Savolni o'chirishni tasdiqlaysizmi?", async () => {
try {
      const target = questions.find(q => q.id === id);
      await deleteDoc(doc(db, 'questions', id));
      if (target?.category) queueBundleDelete(target.category, id);
      logAdminAction('question.delete', id);
      setPendingPublish(true); // B-6
      showToast("🗑️ Savol o'chirildi", 'info');
      setQuestions(prev => prev.filter(q => q.id !== id));
    } catch (e) {
      console.error('admin amali xatosi:', e?.code, e?.message);
      showToast(describeFirebaseError(e), 'error');
    }
    });
  };

  const handleSaveTariff = async () => {
    const cleanId = String(newTariff.id || '').trim().toLowerCase();
    const cleanName = String(newTariff.name || '').trim();
    const price = Number(newTariff.price);
    const months = Number(newTariff.durationMonths);
    if (!/^[a-z0-9_-]{2,32}$/.test(cleanId) || cleanId.includes('__')) {
      showToast("ID faqat lotin harfi, raqam, '-' yoki '_' bo'lishi kerak ('__' taqiqlanadi)", 'error');
      return;
    }
    if (!cleanName) {
      showToast("Tarif nomini kiriting", 'error');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      showToast("Narx noto'g'ri — musbat son kiriting", 'error');
      return;
    }
    if (!Number.isInteger(months) || months < 1) {
      showToast("Muddat noto'g'ri — butun son (oy) kiriting, cheksiz uchun 999", 'error');
      return;
    }
    const perDay = months !== 999 ? Math.round(price / (months * 30)) : null;
    const defaultColors = { monthly: '#3B82F6', quarterly: '#0E97E0', semi_annual: '#10B981', yearly: '#10B981' };
    const normalized = {
      ...newTariff,
      id: cleanId,
      name: cleanName,
      price,
      durationMonths: months,
      perDay,
      color: newTariff.color || defaultColors[cleanId] || '#0E97E0',
    };
    try {
      let updatedTariffs = [...tariffs];
      if (editingTariff) {
        updatedTariffs = updatedTariffs.map(t => t.id === normalized.id ? normalized : t);
      } else {
        if (updatedTariffs.some(t => t.id === normalized.id)) {
          showToast("Bunday ID dagi tarif mavjud", 'error');
          return;
        }
        updatedTariffs.push(normalized);
      }
      // Barcha tariflarning `perDay` va `savings` maydonlarini joriy 1-oylik narxga nisbatan qayta hisoblaymiz
      const monthly = updatedTariffs.find(t => t.id === 'monthly' || Number(t.durationMonths) === 1);
      const baseMonth = monthly?.price > 0 ? Number(monthly.price) / Math.max(1, Number(monthly.durationMonths) || 1) : 50000;
      updatedTariffs = updatedTariffs.map(t => {
        const m = Number(t.durationMonths) || 0;
        const p = Number(t.price) || 0;
        const nextPerDay = m > 0 && m !== 999 ? Math.round(p / (m * 30)) : null;
        let nextSavings = null;
        if (m > 1 && m !== 999 && baseMonth > 0) {
          const pct = Math.round(((baseMonth * m - p) / (baseMonth * m)) * 100);
          if (pct >= 5) nextSavings = `${pct}%`;
        }
        return { ...t, perDay: nextPerDay, savings: nextSavings };
      });
      await setDoc(doc(db, 'settings', 'premium'), { plans: updatedTariffs }, { merge: true });
      invalidateSettings('premium');
      logAdminAction('tariff.save', normalized.id, { price, months });
      showToast("✅ Tarif saqlandi!", 'success');
      setIsAddingTariff(false);
      setEditingTariff(null);
    } catch (e) {
      console.error('admin amali xatosi:', e?.code, e?.message);
      showToast(describeFirebaseError(e), 'error');
    }
  };

  const handleDeleteTariff = (tariffId) => {
    if (tariffs.length <= 1) {
      showToast("Oxirgi tarifni o'chirib bo'lmaydi — kamida 1 ta tarif qolishi shart", 'error');
      return;
    }
    confirmAction("Tarifni o'chirishni tasdiqlaysizmi?", async () => {
try {
      const updatedTariffs = tariffs.filter(t => t.id !== tariffId);
      // ⚠️ A-12: ilgari `updateDoc` edi — u mavjud bo'lmagan hujjatda
      // `not-found` beradi. `settings/premium` yo'q bo'lgan holat kodda ochiq
      // ishlanadi (default `lifetime` tarifi ko'rsatiladi), ya'ni admin aynan
      // o'sha ko'rsatilgan tarifni o'chirmoqchi bo'lsa sababsiz xato olardi.
      await setDoc(doc(db, 'settings', 'premium'), { plans: updatedTariffs }, { merge: true });
      invalidateSettings('premium');
      logAdminAction('tariff.delete', tariffId);
      showToast("🗑️ Tarif o'chirildi", 'info');
    } catch (e) {
      console.error('admin amali xatosi:', e?.code, e?.message);
      showToast(describeFirebaseError(e), 'error');
    }
    });
  };

  // E'tiroz egasining to'liq ma'lumotini yig'ish (hujjatdagi + keshdagi profil)
  const resolveObjectionUser = (o) => {
    const u = (o?.uid && (reqUsers[o.uid] || users.find(x => x.id === o.uid))) || null;
    const name = (o?.userName || u?.displayName || '').trim();
    const shortId = o?.userShortId || u?.shortId || '';
    const rawEmail = (o?.userEmail || u?.email || '').trim();
    const iqroPhoneMatch = /^(\d{9,15})@iqro\.uz$/i.exec(rawEmail);
    const rawPhone = String(o?.userPhone || u?.phone || u?.phoneNumber || iqroPhoneMatch?.[1] || '').replace(/\D/g, '');
    const formattedPhone = /^998\d{9}$/.test(rawPhone)
      ? `+998 ${rawPhone.slice(3, 5)} ${rawPhone.slice(5, 8)} ${rawPhone.slice(8, 10)} ${rawPhone.slice(10, 12)}`
      : (rawPhone ? `+${rawPhone}` : '');
    const realEmail = rawEmail && !iqroPhoneMatch ? rawEmail : '';
    return { profile: u ? { id: o.uid, ...u } : null, name, shortId, rawPhone, formattedPhone, realEmail, rawEmail };
  };

  const filtered = objections.filter(o => {
    const qTerm = search.trim().toLowerCase();
    let matchSearch = !qTerm
      || o.question?.toLowerCase().includes(qTerm)
      || o.topic?.toLowerCase().includes(qTerm)
      || o.note?.toLowerCase().includes(qTerm);
    if (!matchSearch && qTerm) {
      const info = resolveObjectionUser(o);
      matchSearch = [info.name, info.shortId, info.rawPhone, info.formattedPhone, info.realEmail, info.rawEmail]
        .some(v => String(v || '').toLowerCase().includes(qTerm));
    }
    const matchFilter = filterSolved === 'all' || (filterSolved === 'solved' ? o.solved : !o.solved);
    return matchSearch && matchFilter;
  });

  // E'tirozlarni savol matni bo'yicha guruhlash:
  // bir savolga ≥2 shikoyat = ehtimoliy xato savol → flag + ro'yxat boshiga
  const objKey = (o) => (o.question || '').trim().toLowerCase().slice(0, 100);
  const objectionCounts = {};
  objections.forEach(o => {
    const key = objKey(o);
    if (key) objectionCounts[key] = (objectionCounts[key] || 0) + 1;
  });
  const filteredSorted = [...filtered].sort((a, b) => {
    const ca = objectionCounts[objKey(a)] || 0;
    const cb = objectionCounts[objKey(b)] || 0;
    const fa = ca >= 2 && !a.solved ? 1 : 0;
    const fb = cb >= 2 && !b.solved ? 1 : 0;
    if (fa !== fb) return fb - fa;
    return cb - ca;
  });

  // Hisoblagich «100/100» bo'lib qolmasligi uchun: filtr HAQIQATAN
  // ishlayaptimi (matn kiritilgan yoki fan tanlangan)?
  const usersFilterActive = subjectFilter !== 'all' || !!userSearch.trim();

  const filteredUsers = users.filter(u => {
    // Fan filtri ATAYLAB mijoz tomonda: `where('subject','==',x)` ni
    // `orderBy('createdAt')` bilan birga ishlatish KOMPOZIT INDEKS talab
    // qiladi (tenglik + boshqa maydon bo'yicha tartiblash), u esa loyihada
    // e'lon qilinmagan. Aniq raqamlar baribir "Statistika" tabida —
    // bu filtr yuklangan ro'yxatni ko'zdan kechirish uchun.
    if (subjectFilter !== 'all') {
      const has = !!u.subject;
      if (subjectFilter === 'none' ? has : u.subject !== subjectFilter) return false;
    }
    // 2026-08-20: qidiruv `matchesUserSearch` ga ko'chirildi. Avvalgi kod
    // xom `toLowerCase()` bilan solishtirardi va butun qidiruv matnini BITTA
    // bo'lak deb qarardi. Uch nuqsoni bor edi:
    //  · «O‘monov» (tipografik apostrof) «O'monov» deb yozilsa topilmasdi;
    //  · «aziz omonov» deb yozilsa hech narsa chiqmasdi, chunki bazada ism
    //    «Omonov Aziz» tartibida — satr sifatida mos kelmaydi;
    //  · telefonni 998 siz («901234567») yozsa topilmasdi, chunki bazada
    //    raqam «998901234567» ko'rinishida saqlanadi.
    // Endi matn so'zlarga bo'linadi va har biri alohida izlanadi.
    return matchesUserSearch(u, userSearch);
  });

  // ── Fan kesimini ko'rsatishga tayyorlash ──
  // Saralash: eng ko'p o'qituvchili fan tepada — panel ochilganda birinchi
  // ko'zga tushadigan qator eng muhimi bo'lsin.
  //
  // «Savol yetishmaydi» belgisi ATAYLAB NISBIY: mutlaq son ("3000 dan kam")
  // aldaydi, chunki fanlar hajmi tabiiy ravishda har xil. Bu yerda fanning
  // FOYDALANUVCHI ulushi uning SAVOL ulushi bilan solishtiriladi — ya'ni
  // "talab bor, kontent yo'q" holati. 5% chegara kichik fanlarda shovqin
  // chiqmasligi uchun.
  //
  // Koeffitsiyent 0.5 — belgi FAQAT ulush ikki barobar past bo'lganda yonadi.
  // 0.6 da sinab ko'rildi: 4.9 savol/kishi bo'lgan fan ham belgilanib qoldi,
  // ya'ni ogohlantirish o'z ma'nosini yo'qotardi.
  const subjectRows = (() => {
    if (!subjectStats?.rows) return [];
    const assigned = subjectStats.rows.reduce((a, r) => a + r.total, 0);
    const totalQ = subjectStats.totalQuestions || 0;
    const maxTotal = Math.max(1, ...subjectStats.rows.map(r => r.total));
    return subjectStats.rows
      .map(r => {
        const userShare = assigned > 0 ? r.total / assigned : 0;
        const qShare = totalQ > 0 && r.questions != null ? r.questions / totalQ : null;
        return {
          ...r,
          barPct: Math.round((r.total / maxTotal) * 100),
          sharePct: Math.round(userShare * 100),
          proPct: r.total > 0 ? Math.round((r.premium / r.total) * 100) : null,
          perUser: r.total > 0 && r.questions != null ? r.questions / r.total : null,
          needsContent: qShare !== null && userShare >= 0.05 && qShare < userShare * 0.5,
        };
      })
      .sort((a, b) => b.total - a.total);
  })();

  const filteredQuestions = questions.filter(q => {
    const qText = q.q || '';
    const category = q.category || '';
    const topicId = q.topicId !== undefined ? q.topicId : '';

    const matchSearch = !questionSearch || qText.toLowerCase().includes(questionSearch.toLowerCase());
    const matchCategory = questionCategoryFilter === 'all' || category === questionCategoryFilter;
    const matchTopic = questionTopicFilter === 'all' || String(topicId) === String(questionTopicFilter);

    return matchSearch && matchCategory && matchTopic;
  });

  // ⚠️ 2026-09-12: bu sonlar ilgari FAQAT yuklangan oynadan (limit 200)
  // hisoblanardi — «Jami» va «Hal qilingan» 200 dan oshmasdi. Endi asosiy
  // manba aggregatsiya (`objCounts`); ro'yxatdan hisob — u kelguncha zaxira.
  const loadedUnsolved = objections.filter(o => !o.solved).length;
  const totalObjections = objCounts?.total ?? objections.length;
  const unsolvedCount = objCounts?.unsolved ?? overview?.unsolvedObjections ?? loadedUnsolved;
  const solvedCount = objCounts
    ? Math.max(0, objCounts.total - objCounts.unsolved)
    : objections.filter(o => o.solved).length;
  // Ro'yxatga sig'magan (eskiroq) e'tirozlar bormi va ular hozir yuklanyaptimi.
  const objectionsTruncated = objections.length < totalObjections;
  const objLoadingMore = objectionsTruncated && objections.length < objLimit;

  // ── So'rov egasining obuna holati (rozetka uchun) ──
  // Manba — AuthContext dagi `computeTrialStatus`, ya'ni admin ko'rgan holat
  // foydalanuvchi ilovada ko'radigan holat bilan AYNAN bir xil bo'ladi.
  const requesterTier = useCallback((uid) => {
    const u = reqUsers[uid];
    if (u === undefined) return { key: 'loading', label: '…', chip: 'admin-chip--muted' };
    if (u === null) return { key: 'gone', label: "HISOB O'CHIRILGAN", chip: 'admin-chip--muted' };
    const { status, daysLeft } = computeTrialStatus(u);
    if (status === 'premium') {
      const exp = u.premiumExpire ? new Date(u.premiumExpire) : null;
      return {
        key: 'pro',
        label: exp ? `PRO · ${exp.toLocaleDateString('uz-UZ')}` : 'PRO · MUDDATSIZ',
        chip: 'admin-chip--amber',
      };
    }
    if (status === 'trial') return { key: 'trial', label: `SINOV · ${daysLeft} kun`, chip: 'admin-chip--green' };
    // 'urgency' (8–10 kun) ham shu yerda: kontentga kirish huquqi allaqachon yo'q.
    return { key: 'expired', label: 'MUDDATI TUGAGAN', chip: 'admin-chip--muted' };
  }, [reqUsers]);

  // ── "Ko'proq savol kerak" so'rovlarini mavzu bo'yicha guruhlash (talab darajasi) ──
  const requestGroups = Object.values(
    questionRequests.reduce((acc, r) => {
      const key = `${r.category}:${r.topicId}`;
      if (!acc[key]) {
        acc[key] = {
          key,
          category: r.category,
          categoryName: r.categoryName || r.category,
          topicId: r.topicId,
          topicName: r.topicName || 'Aralash',
          items: [],
        };
      }
      acc[key].items.push(r);
      return acc;
    }, {})
  )
    .map(g => {
      const tiers = g.items.map(i => requesterTier(i.uid).key);
      return {
        ...g,
        count: g.items.length,
        pending: g.items.filter(i => !i.fulfilled).length,
        pro: tiers.filter(k => k === 'pro').length,
        trial: tiers.filter(k => k === 'trial').length,
        expired: tiers.filter(k => k === 'expired' || k === 'gone').length,
        latest: g.items.reduce((max, i) => {
          const t = i.timestamp?.toDate ? i.timestamp.toDate().getTime() : new Date(i.date || 0).getTime();
          return t > max ? t : max;
        }, 0),
      };
    })
    .sort((a, b) => {
      // Faol talab (bajarilmagan) tepada, keyin PRO so'rovlari, keyin umumiy son.
      //
      // ⚠️ 2026-08-31: ilgari tartib FAQAT songa qarardi — sinovdagi to'rt kishi
      // pul to'lagan bitta obunachidan tepada turardi. Pro so'rovi qimmatroq:
      // u allaqachon to'langan va javobsiz qolsa obuna uzilishi mumkin.
      if ((a.pending > 0) !== (b.pending > 0)) return a.pending > 0 ? -1 : 1;
      if (b.pro !== a.pro) return b.pro - a.pro;
      if (b.count !== a.count) return b.count - a.count;
      return b.latest - a.latest;
    });
  const pendingReqGroups = requestGroups.filter(g => g.pending > 0).length;

  // ── Modal a11y (D-3) ──
  // ⚠️ ADMIN AUDIT 2026-08-06: panelda 5 ta modal bor, hech birida
  // `role="dialog"`, `aria-modal`, Escape yoki fokus tutqichi YO'Q edi.
  // `useModalA11y` AYNAN shu muammo uchun yaratilgan (T-10) va 11 ta modalga
  // ulangan — admin paneli o'sha ro'yxatga kirmagan edi.
  const qModalRef = useModalA11y(isAdding, () => { setIsAdding(false); setEditingQ(null); });
  const tariffModalRef = useModalA11y(isAddingTariff, () => setIsAddingTariff(false));
  const dupModalRef = useModalA11y(!!dupPreview, () => { if (!dupDeleting) setDupPreview(null); });
  const premiumModalRef = useModalA11y(!!premiumModal, () => { if (!premiumSaving) setPremiumModal(null); });
  const userCardRef = useModalA11y(!!userCard, () => setUserCard(null));
  const roleModalRef = useModalA11y(!!roleModal, () => setRoleModal(null));

  // ── Tab ta'rifi bitta joyda ──
  // Ilgari 11 ta tab tugmasi qo'lda takrorlangan edi (har biri ~4 qator bir xil
  // JSX). Ro'yxatga aylantirish tab qo'shishni bir qatorlik ishga aylantiradi
  // va `role="tab"`/`aria-selected` ni HAMMASIGA bir xil beradi (D-4).
  const TABS = [
    { key: 'objections', label: "E'tirozlar", Icon: MessageCircle, badge: unsolvedCount },
    { key: 'requests', label: "So'rovlar", Icon: Inbox, badge: pendingReqGroups },
    { key: 'questions', label: 'Savollar', Icon: FileText, badge: pendingPublish ? 1 : 0 },
    { key: 'users', label: 'Foydalanuvchilar', Icon: Users, badge: 0 },
    // Nishon = e'tibor talab qiladiganlar: muddati o'tgan-u bayrog'i ochiq +
    // 7 kun ichida tugaydiganlar. Ro'yxat yuklanmaguncha 0.
    { key: 'premium', label: 'Pro obunachilar', Icon: Crown, badge: proSummary.tugagan + proSummary.tugayotgan },
    { key: 'leads', label: 'Sotuv CRM', Icon: Flame, badge: 0 },
    // Hisobni o'chirish arizalari 2026-08-31 gacha Foydalanuvchilar tabining
    // ichida, ro'yxat tepasida turardi — Google Play javob berishni majbur
    // qilgan ariza boshqa ishning yon qatoriga aylanib qolgandi. Endi alohida
    // bo'lim. Nishon soni umumiy statistikadan (agregat so'rov) olinadi, ya'ni
    // tab ochilmasdan ham ko'rinadi.
    { key: 'deletions', label: "Hisob o'chirish", Icon: Trash2, badge: overview?.pendingDeletions ?? newDeletionRequests },
    { key: 'payments', label: "To'lovlar", Icon: CreditCard, badge: 0 },
    { key: 'stats', label: 'Statistika', Icon: BarChart3, badge: 0 },
    { key: 'tariffs', label: 'Tariflar', Icon: Zap, badge: 0 },
    { key: 'notifications', label: 'Xabarlar', Icon: Bell, badge: 0 },
    { key: 'referrals', label: 'Referral', Icon: Users, badge: 0 },
    { key: 'promos', label: 'Promo', Icon: Ticket, badge: 0 },
    { key: 'schools', label: 'Maktablar', Icon: School, badge: overview?.newSchoolRequests ?? 0 },
    { key: 'partnerSets', label: "Hamkor to'plamlari", Icon: CalendarDays, badge: 0 },
    { key: 'journal', label: 'Jurnal', Icon: AlertTriangle, badge: unresolvedErrorCount },
  ];

  if (!isAdmin) {
    return (
      <div className="page" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', gap: '16px' }}>
        <AlertTriangle size={48} style={{ color: 'var(--red)' }} />
        <div style={{ fontSize: 'var(--fs-5xl)', fontWeight: '800', color: 'var(--text)' }}>Ruxsat yo'q</div>
        <div style={{ color: 'var(--text3)', fontSize: 'var(--fs-lg)', textAlign: 'center' }}>
          Bu sahifa faqat adminlar uchun. <br/>
          Sizning hozirgi emailingiz: <b>{user?.email}</b> <br/>
          Roli: <b>{user?.role || 'user'}</b>
        </div>
      </div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="admin-page">
      <div className="admin-header">
        {/* ⚠️ 2026-09-09 — BITTA QATOR.
            Ilgari bu joy uch qavat edi: to'liq kenglikdagi «Bosh sahifaga
            qaytish» tugmasi → ostida ADMIN rozetkasi + sarlavha → ostida
            email. Telefonda ular ~100px egallardi va aynan shu balandlik
            pastdagi foydalanuvchilar ro'yxatidan o'g'irlanardi.
            Endi: [←] [sarlavha + email] [ADMIN] — bir qatorda ~40px.
            Orqaga tugmasi ikonka-only: yo'nalish yonidagi sarlavhadan
            allaqachon ma'lum, nomi esa aria-label/title da qoladi. */}
        <div className="admin-topbar">
          <button
            className="admin-back-btn"
            onClick={() => navigate('/dashboard')}
            aria-label="Bosh sahifaga qaytish"
            title="Bosh sahifaga qaytish"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="admin-topbar-text">
            <h1 className="admin-title">Boshqaruv Paneli</h1>
            <div className="admin-subtitle">{user?.email}</div>
          </div>
          <div className="admin-badge"><Shield size={13} /> ADMIN</div>
        </div>
        <div className="admin-quick-stats">
          <div className="admin-quick-stat">
            {/* A-17 → 2026-09-12: `unsolvedCount` aggregatsiyadan (objCounts) —
                ro'yxat oynasiga bog'liq emas va har o'zgarishda yangilanadi. */}
            <div className="admin-quick-stat-val" style={{ color: 'var(--amber)' }}>
              {unsolvedCount}
            </div>
            <div className="admin-quick-stat-lbl">Kutmoqda</div>
          </div>
          <div className="admin-quick-stat">
            <div className="admin-quick-stat-val" style={{ color: 'var(--green)' }}>{solvedCount}</div>
            <div className="admin-quick-stat-lbl">Hal qilindi</div>
          </div>
          <div className="admin-quick-stat">
            <div className="admin-quick-stat-val" style={{ color: 'var(--blue)' }}>{overview?.users ?? (users.length || '—')}</div>
            <div className="admin-quick-stat-lbl">Foydalanuvchi</div>
          </div>
        </div>
      </div>

      {/* Tab qatori — sichqoncha g'ildiragi va tugmalar bilan gorizontal suriladi.
          `--pad-l/--pad-r` surish tugmasi CHIQQANDA o'sha tomonga joy ochadi:
          tugma `position: absolute` bo'lgani uchun bo'lmasa u eng chekkadagi
          tabning USTIGA tushib, uni yopib qo'yardi (bosilganda ham tab emas,
          surish ishlardi). Telefonda tugmalar umuman ko'rsatilmaydi —
          AdminPage.css dagi izohga qarang. */}
      <div className={`admin-tabs-wrap${canScrollLeft ? ' admin-tabs-wrap--pad-l' : ''}${canScrollRight ? ' admin-tabs-wrap--pad-r' : ''}`}>
        {canScrollLeft && (
          <button 
            className="admin-tabs-scroll-btn admin-tabs-scroll-btn--left" 
            onClick={() => scrollTabs('left')} 
            aria-label="Chapga surish"
            type="button"
          >
            <ChevronLeft size={16} />
          </button>
        )}
        <div 
          className="admin-tabs" 
          ref={tabsContainerRef}
          onWheel={handleTabsWheel}
          role="tablist" 
          aria-label="Admin bo'limlari"
        >
          {TABS.map(({ key, label, Icon, badge }) => (
            <motion.button
              key={key}
              whileTap={{ scale: 0.95 }}
              role="tab"
              aria-selected={tab === key}
              className={`admin-tab ${tab === key ? 'active' : ''}`}
              ref={tab === key ? activeTabRef : null}
              onClick={() => setTab(key)}
            >
              <Icon size={15} /> {label}
              {badge > 0 && <span className="admin-tab-badge">{badge}</span>}
            </motion.button>
          ))}
        </div>
        {canScrollRight && (
          <button 
            className="admin-tabs-scroll-btn admin-tabs-scroll-btn--right" 
            onClick={() => scrollTabs('right')} 
            aria-label="O'ngga surish"
            type="button"
          >
            <ChevronRight size={16} />
          </button>
        )}
      </div>

      {/* Global B-6 ogohlantirish tasmasi: admin qaysi tabda (masalan, E'tirozlar)
          savolni tuzatgan bo'lsa ham, sahifadan chiqib ketmasdan oldin 1 bosishda
          paket va dbVersion ni foydalanuvchilarga yuborishi ko'z o'ngida turadi! */}
      {pendingPublish && (
        <div
          className="admin-info-box admin-info-box--warn"
          style={{
            marginBottom: 16,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ flex: 1, minWidth: 220 }}>
            <div className="admin-info-title">
              <AlertTriangle size={15} /> Yuborilmagan savol o&apos;zgarishlari bor
              {dirtyBundleOpsRef.current.size > 0 && ` (${dirtyBundleOpsRef.current.size} ta fan)`}
            </div>
            <div className="admin-info-text">
              Savol tuzatildi, lekin foydalanuvchilar keshiga (<code>questionBundles</code> + <code>dbVersion</code>) hali yuborilmadi.
              Sahifani yopishdan oldin yuborish tugmasini bosing.
            </div>
          </div>
          <button className="btn btn-primary" onClick={handlePublishBundles} disabled={isSyncing}>
            <UploadCloud size={14} /> {isSyncing ? 'Yuborilmoqda...' : '🚀 Hoziroq yuborish'}
          </button>
        </div>
      )}

      {tab === 'leads' && (
        <LeadsTab
          onGrantPro={(u) => openGrantModal(u, {
            isExtend: Boolean(u?.isPremium && u?.premiumExpire && new Date(u.premiumExpire) > new Date()),
          })}
          onOpenUserCard={(u) => setUserCard(u)}
          onExportCSV={exportCSV}
        />
      )}

      {tab === 'promos' && (
        <PromoTab
          onGrantPro={(u) => openGrantModal(u, {
            isExtend: Boolean(u?.isPremium && u?.premiumExpire && new Date(u.premiumExpire) > new Date()),
          })}
          onOpenUserCard={(u) => setUserCard(u)}
          onExportCSV={exportCSV}
        />
      )}

      {tab === 'schools' && <SchoolsTab />}

      {tab === 'partnerSets' && <PartnerSetsTab />}

      {tab === 'journal' && (
        <div>
          {/* Ikkita ko'rinish bitta tabda: client xatolari va admin amallari
              bir xil turdagi ma'lumot (kuzatuv). Alohida 13-tab telefondagi
              tab qatorini yanada siqib qo'yardi. */}
          <div className="admin-row-between" style={{ marginBottom: 14 }}>
            <div className="admin-segment" role="tablist" aria-label="Jurnal ko'rinishi">
              <button role="tab" aria-selected={journalView === 'errors'}
                className={journalView === 'errors' ? 'active' : ''}
                onClick={() => setJournalView('errors')}>
                Client xatolari{unresolvedErrorCount > 0 ? ` (${unresolvedErrorCount})` : ''}
              </button>
              <button role="tab" aria-selected={journalView === 'actions'}
                className={journalView === 'actions' ? 'active' : ''}
                onClick={() => setJournalView('actions')}>
                Admin amallari{adminActions.length > 0 ? ` (${adminActions.length})` : ''}
              </button>
            </div>
            <div className="admin-row--tight">
              {journalView === 'errors' && (
                <button
                  className={`btn btn-sm ${errorsShowResolved ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setErrorsShowResolved(v => !v)}
                >
                  {errorsShowResolved ? '✅ Hal qilinganlar ko\'rinmoqda' : 'Hal qilinganlarni ko\'rsatish'}
                </button>
              )}
              <button
                className="btn btn-sm btn-outline"
                onClick={() => (journalView === 'errors' ? loadErrorLogs() : loadAdminActions())}
                disabled={journalView === 'errors' ? errorsLoading : actionsLoading}
              >
                <RefreshCw size={14} className={(journalView === 'errors' ? errorsLoading : actionsLoading) ? 'spin' : ''} /> Yangilash
              </button>
            </div>
          </div>

          {/* ── Admin amallari (B-5) ── */}
          {journalView === 'actions' && (
            actionsLoading ? (
              <div className="admin-state-block">Yuklanmoqda...</div>
            ) : actionsError ? (
              <div className="admin-info-box admin-info-box--error">
                <div className="admin-info-title"><AlertCircle size={15} /> Jurnalni o'qib bo'lmadi</div>
                <div className="admin-info-text">{actionsError}</div>
              </div>
            ) : adminActions.length === 0 ? (
              <div className="admin-state-block">
                <div className="admin-empty-icon">🗒️</div>
                <div className="admin-empty-text">Hali qayd etilgan amal yo'q</div>
                <div className="admin-info-text" style={{ marginTop: 6 }}>
                  Jurnal shu tuzatishdan keyingi amallarni yozadi — undan oldingilari qayd etilmagan.
                </div>
              </div>
            ) : (
              <>
                {/* Jurnalning chegarasi ochiq aytiladi: adminlar bu ro'yxatga
                    "hamma o'zgarish shu yerda" deb ishonmasligi kerak. */}
                <div className="admin-info-box" style={{ marginBottom: 12 }}>
                  <div className="admin-info-text">
                    Jurnal <strong>panel orqali</strong> qilingan amallarni yozadi va
                    keyin <strong>o'zgartirib/o'chirib bo'lmaydi</strong> (firestore.rules).
                    Firebase konsoli yoki server skriptidan qilingan o'zgarish bu yerga tushmaydi.
                  </div>
                </div>

                {/* Filtr: "kim savolni o'chirdi?" degan savolga tez javob berish
                    uchun. `Xavflilar` — qaytarilmas amallar (o'chirish, huquq). */}
                <div className="admin-row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                  {[['all', 'Hammasi'], ['danger', '⚠️ Xavflilar'],
                    ...Object.entries(ADMIN_ACTION_GROUPS)].map(([key, label]) => (
                    <button
                      key={key}
                      className={`admin-chip ${actionFilter === key ? 'admin-chip--blue' : 'admin-chip--muted'}`}
                      style={{ cursor: 'pointer', border: 'none' }}
                      onClick={() => setActionFilter(key)}
                      aria-pressed={actionFilter === key}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="admin-search-wrap" style={{ marginBottom: 12 }}>
                  <Search size={16} className="admin-search-icon" />
                  <input
                    className="admin-search"
                    value={actionSearch}
                    onChange={e => setActionSearch(e.target.value)}
                    placeholder="Admin emaili, hujjat ID yoki izoh bo'yicha qidirish..."
                    aria-label="Jurnalda qidirish"
                  />
                </div>

                {filteredActions.length === 0 ? (
                  <div className="admin-state-block">
                    <div className="admin-empty-text">Bu filtrga mos yozuv yo'q</div>
                  <div className="admin-info-text" style={{ marginTop: 6 }}>
                      Filtr faqat yuklangan {adminActions.length} ta yozuv ustida ishlaydi —
                      eskiroq amal uchun avval «Ko'proq yuklash».
                    </div>
                  </div>
                ) : (
                  <div className="admin-stack">
                    {filteredActions.map(a => {
                      const info = describeAdminAction(a.type);
                      // Server vaqti bilan mijoz vaqti orasidagi katta farq —
                      // yo admin kompyuterining soati noto'g'ri, yo yozuv
                      // qo'lda soxtalashtirilgan. Ikkalasi ham jurnal
                      // ishonchliligiga tegadi, shuning uchun ko'rsatiladi.
                      const serverMs = a.ts?.toDate ? a.ts.toDate().getTime() : null;
                      const skewMin = serverMs
                        ? Math.abs(serverMs - new Date(a.createdAt).getTime()) / 60000 : 0;
                      const metaLine = formatActionMeta(a.meta);
                      return (
                        <div key={a.id} className="admin-card">
                          <div className="admin-row-between">
                            <div style={{ minWidth: 0 }}>
                              <div className="admin-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 700, color: info.danger ? 'var(--red)' : 'var(--text)' }}>
                                  {info.danger && '⚠️ '}{info.label}
                                </span>
                                <span className="admin-chip admin-chip--muted">
                                  {ADMIN_ACTION_GROUPS[info.group] || info.group}
                                </span>
                              </div>
                              <div className="admin-meta-line" style={{ marginTop: 4 }}>
                                <span>👤 {a.actorEmail || a.actorUid}</span>
                                {a.target && <span>🎯 {a.target}</span>}
                                <span title={serverMs ? `Server: ${new Date(serverMs).toLocaleString()}` : 'Server vaqti yozilmagan (eski yozuv)'}>
                                  🕒 {new Date(a.createdAt).toLocaleString()}
                                </span>
                                {skewMin > 5 && (
                                  <span style={{ color: 'var(--amber)' }}>
                                    ⚠️ soat farqi ~{Math.round(skewMin)} daq.
                                  </span>
                                )}
                              </div>
                            </div>
                            {metaLine && (
                              <span className="admin-chip admin-chip--muted">{metaLine}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {!actionsDone && (
                  <button
                    className="btn btn-outline"
                    style={{ width: '100%', marginTop: 12 }}
                    onClick={loadMoreAdminActions}
                    disabled={actionsMoreLoading}
                  >
                    {actionsMoreLoading ? 'Yuklanmoqda…' : `Ko'proq yuklash (+${JOURNAL_PAGE_SIZE})`}
                  </button>
                )}
              </>
            )
          )}

          {/* ── Client xatolari ── */}
          {journalView === 'errors' && (errorsLoading && errorLogs.length === 0 ? (
            <div className="admin-state-block">Yuklanmoqda...</div>
          ) : errorsError ? (
            <div className="admin-info-box admin-info-box--error">
              <div className="admin-info-title"><AlertCircle size={15} /> Xatolarni o'qib bo'lmadi</div>
              <div className="admin-info-text">{errorsError}</div>
            </div>
          ) : visibleErrorLogs.length === 0 ? (
            <div className="admin-state-block">
              <CheckCircle size={40} style={{ color: 'var(--green)', marginBottom: 10 }} />
              <div style={{ fontWeight: 700 }}>Xatolar yo'q</div>
              <div className="admin-info-text">
                {errorLogs.length > 0
                  ? "Barcha xatolar hal qilindi deb belgilangan."
                  : "Production'da qayd etilgan client xatosi topilmadi."}
              </div>
            </div>
          ) : (
            <div className="admin-stack">
              {/* Guruhlash: jurnaldagi 198 yozuvning 164 tasi (83%) BITTA xato edi.
                  Tekis ro'yxatda ular ekranni to'ldirib, qolgan 6 xil nosozlikni
                  (ikkitasi ishlab chiqarish crash'i) ko'zdan yashirardi. Guruhlangan
                  ko'rinish «1 xato x 164 marta» va «164 xato» ni ajratadi. */}
              <div className="admin-row-between">
                <div className="admin-info-text">
                  {errorsGrouped
                    ? `${errorGroups.length} xil xato · jami ${visibleErrorLogs.length} yozuv`
                    : `${visibleErrorLogs.length} ta yozuv`}
                </div>
                <button className="btn btn-sm btn-outline"
                  onClick={() => { setErrorsGrouped(v => !v); setOpenErrorGroup(null); }}>
                  <Layers size={14} /> {errorsGrouped ? "Tekis ro'yxat" : 'Guruhlash'}
                </button>
              </div>

              {errorItems.map(group => {
                const log = group.logs[0];                          // eng yangi yozuv — guruh namunasi
                const oldest = group.logs[group.logs.length - 1];
                const n = group.logs.length;
                const allResolved = group.logs.every(l => l.resolved);
                const open = openErrorGroup === group.sig;
                const sev = log.severity || 'error';
                const ua = prettyUA(log.userAgent);
                // uid bo'lsa — ism/telefon; users'da topilmasa (akkaunt o'chirilgan)
                // uid'ning boshi ko'rsatiladi. uid umuman yo'q = kirmagan mehmon.
                const who = log.uid
                  ? (userLabel(errorUsers[log.uid]) || `${log.uid.slice(0, 8)}… (topilmadi)`)
                  : 'Kirmagan mehmon';
                const sevClass = sev === 'info' ? 'admin-chip--blue' : sev === 'warning' ? 'admin-chip--amber' : 'admin-chip--red';
                return (
                  <div key={group.sig} className={`admin-card ${allResolved ? 'admin-card--dim' : ''}`}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="admin-row" style={{ marginBottom: 4 }}>
                          <span className={`admin-chip ${sevClass}`}>{sev}</span>
                          {n > 1 && <span className="admin-chip admin-chip--amber">{n}× takror</span>}
                          {n > 1 && group.uids.size > 0 && (
                            <span className="admin-chip">{group.uids.size} foydalanuvchi</span>
                          )}
                          {allResolved && (
                            <span className="admin-chip admin-chip--green">✅ HAL QILINDI</span>
                          )}
                        </div>
                        <div style={{ fontSize: 'var(--fs-base)', fontWeight: 700, color: 'var(--text)', wordBreak: 'break-word' }}>
                          {log.message}
                        </div>
                      </div>
                      <div className="admin-row--tight">
                        <button
                          className={`admin-icon-btn ${allResolved ? 'is-on' : ''}`}
                          onClick={() => (n > 1 ? resolveErrorGroup(group, !allResolved) : toggleErrorResolved(log.id, !log.resolved))}
                          aria-label={allResolved ? 'Hal qilinmagan deb belgilash' : 'Hal qilindi deb belgilash'}
                          title={n > 1 ? `${n} ta yozuvni birdan belgilash` : (allResolved ? 'Hal qilinmagan deb belgilash' : 'Hal qilindi deb belgilash')}
                        >
                          <CheckCircle size={15} />
                        </button>
                        {n === 1 ? (
                          <button
                            className="admin-icon-btn"
                            onClick={() => deleteErrorLog(log.id)}
                            aria-label="Xato yozuvini o'chirish"
                            title="O'chirish"
                          >
                            <Trash2 size={15} />
                          </button>
                        ) : (
                          // Guruhni BUTUNLAY o'chirish tugmasi ATAYLAB YO'Q: bir bosishda
                          // 164 ta kuzatuv yozuvini yo'qotish juda oson bo'lardi.
                          // O'chirish faqat ochilgan ro'yxatda, bittalab.
                          <button
                            className="admin-icon-btn"
                            onClick={() => setOpenErrorGroup(open ? null : group.sig)}
                            aria-label="Guruhdagi yozuvlarni ochish"
                            title={open ? 'Yopish' : `${n} ta yozuvni ko'rish`}
                          >
                            {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                          </button>
                        )}
                      </div>
                    </div>
                    {log.stack && (
                      <pre style={{ margin: '8px 0 0', fontSize: 'var(--fs-xs)', color: 'var(--text3)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 120, overflow: 'auto' }}>{log.stack}</pre>
                    )}
                    {log.context && (
                      <pre style={{ margin: '8px 0 0', fontSize: 'var(--fs-xs)', color: 'var(--text2)', background: 'var(--bg3)', borderRadius: 8, padding: '6px 8px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 100, overflow: 'auto' }}>
                        {JSON.stringify(log.context, null, 2)}
                      </pre>
                    )}
                    <div className="admin-meta-line" style={{ marginTop: 8 }}>
                      {group.urls.size > 0 && <span>🔗 {[...group.urls].slice(0, 3).join(' · ')}</span>}
                      {ua && <span title={log.userAgent}>🌐 {ua}</span>}
                      {n === 1 && (
                        <span title={log.uid || 'uid yozilmagan'} style={{ color: log.uid ? 'var(--text2)' : 'var(--text3)' }}>
                          👤 {who}
                        </span>
                      )}
                      {log.createdAt && (
                        <span>🕒 {n > 1
                          ? `${new Date(oldest.createdAt).toLocaleDateString()} → ${new Date(log.createdAt).toLocaleString()}`
                          : new Date(log.createdAt).toLocaleString()}</span>
                      )}
                    </div>
                    {open && (
                      <div style={{ marginTop: 10, borderTop: '1px solid var(--border)', paddingTop: 10, display: 'grid', gap: 6 }}>
                        {group.logs.map(l => (
                          <div key={l.id} className="admin-row-between" style={{ gap: 8 }}>
                            <div className="admin-meta-line" style={{ flex: 1, minWidth: 0 }}>
                              <span>🕒 {l.createdAt ? new Date(l.createdAt).toLocaleString() : '—'}</span>
                              <span style={{ color: l.uid ? 'var(--text2)' : 'var(--text3)' }}>
                                👤 {l.uid ? (userLabel(errorUsers[l.uid]) || `${l.uid.slice(0, 8)}…`) : 'mehmon'}
                              </span>
                              {l.resolved && <span className="admin-chip admin-chip--green">hal</span>}
                            </div>
                            <div className="admin-row--tight">
                              <button className={`admin-icon-btn ${l.resolved ? 'is-on' : ''}`}
                                onClick={() => toggleErrorResolved(l.id, !l.resolved)}
                                aria-label="Hal qilindi deb belgilash" title="Hal qilindi deb belgilash">
                                <CheckCircle size={14} />
                              </button>
                              <button className="admin-icon-btn" onClick={() => deleteErrorLog(l.id)}
                                aria-label="Yozuvni o'chirish" title="O'chirish">
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* ════════════════════════════════════════════
          TO'LOVLAR (B-1) — «to'ladim, Pro yo'q» murojaatlarini tekshirish
          ════════════════════════════════════════════ */}
      {tab === 'payments' && (() => {
        const qPay = paymentSearch.trim().toLowerCase();
        const visiblePayments = payments.filter(p => {
          const mismatch = Number.isFinite(p.paidAmount)
            && Number.isFinite(p.expectedAmount)
            && p.paidAmount !== p.expectedAmount;
          const isOk = !mismatch && p.status === 'success';
          if (paymentFilter === 'success' && !isOk) return false;
          if (paymentFilter === 'issues' && isOk) return false;
          if (!qPay) return true;
          const pu = paymentUsers[p.uid];
          return [
            p.id, p.transId, p.uid, p.planId, p.provider,
            pu?.displayName, pu?.shortId, pu?.phone, pu?.phoneNumber, pu?.email,
          ].some(v => String(v || '').toLowerCase().includes(qPay));
        });
        const okPayments = visiblePayments.filter(p => {
          const mismatch = Number.isFinite(p.paidAmount)
            && Number.isFinite(p.expectedAmount)
            && p.paidAmount !== p.expectedAmount;
          return !mismatch && p.status === 'success';
        });
        const totalRevenueSum = okPayments.reduce((sum, p) => sum + (Number(p.paidAmount) || 0), 0);
        const exportPaymentsCsv = () => {
          exportCSV(
            'tolovlar',
            ['Sana', 'Usul', 'ID', 'Ism', 'Telefon', 'Tarif', 'Muddat (oy)', 'Promo', 'Kutilgan', "To'langan", 'Tugash sanasi', 'Holat', 'Tranzaksiya ID'],
            visiblePayments.map(p => {
              const pu = paymentUsers[p.uid];
              const mismatch = Number.isFinite(p.paidAmount)
                && Number.isFinite(p.expectedAmount)
                && p.paidAmount !== p.expectedAmount;
              return [
                p.createdAt ? new Date(p.createdAt).toLocaleString('uz-UZ') : '',
                p.provider || '',
                pu?.shortId || p.uid || '',
                pu?.displayName || '',
                pu ? formatAdminUserIdentity(pu) : '',
                p.planId || '',
                p.durationMonths ?? '',
                p.promoCode ? `${p.promoCode}${p.promoPercent ? ` (-${p.promoPercent}%)` : ''}` : '',
                p.expectedAmount ?? '',
                p.paidAmount ?? '',
                p.premiumExpire ? new Date(p.premiumExpire).toLocaleDateString('uz-UZ') : '',
                mismatch ? 'SUMMA MOS EMAS' : (p.status || ''),
                p.transId || p.id,
              ];
            })
          );
        };
        return (
        <div className="admin-stack">
          <div className="admin-row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="admin-section-title admin-section-title--flush" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <CreditCard size={18} style={{ color: 'var(--blue)' }} />
              <span>To&apos;lovlar ({paymentSearch.trim() || paymentFilter !== 'all' ? `${visiblePayments.length} / ${payments.length}` : payments.length})</span>
              {okPayments.length > 0 && (
                <span className="admin-chip admin-chip--green">
                  💰 {totalRevenueSum.toLocaleString('uz-UZ')} so&apos;m ({okPayments.length} ta)
                </span>
              )}
            </div>
            <div className="admin-row--tight">
              <button className="btn btn-sm btn-outline" onClick={exportPaymentsCsv} disabled={!visiblePayments.length} title="To'lovlarni CSV formatida yuklab olish">
                <Download size={14} /> CSV
              </button>
              <button className="btn btn-sm btn-outline" onClick={() => loadPayments({ force: true })} disabled={paymentsLoading}>
                <RefreshCw size={14} className={paymentsLoading ? 'spin' : ''} /> Yangilash
              </button>
            </div>
          </div>

          <div className="admin-info-box">
            <div className="admin-info-text">
              Har muvaffaqiyatli to&apos;lov <code>api/payment-webhook.js</code> yoki admin tomonidan yoziladi.
              «To&apos;ladim, lekin Pro kelmadi» murojaatida shu yerdan <strong>ism, telefon, qisqa ID, tranzaksiya ID</strong> yoki
              UID bo&apos;yicha izlang: <strong>Kutilgan</strong> va <strong>To&apos;langan</strong>
              summalar farq qilsa, to&apos;lov <code>AMOUNT_MISMATCH</code> bilan rad etilgan bo&apos;ladi.
              Eng yangi {LIST_PAGE_SIZE} tasi ko&apos;rsatiladi.
            </div>
          </div>

          {payments.length > 0 && (
            <div className="admin-filter-bar" style={{ marginBottom: 4 }}>
              <div className="admin-search-wrap">
                <Search size={16} className="admin-search-icon" />
                <input
                  className="admin-search"
                  placeholder="Ism, telefon, shortId (A0001), tranzaksiya ID yoki UID..."
                  value={paymentSearch}
                  onChange={e => setPaymentSearch(e.target.value)}
                />
              </div>
              <div className="admin-row--tight">
                {[
                  ['all', 'Barchasi'],
                  ['success', '✅ Muvaffaqiyatli'],
                  ['issues', '⚠️ Xato / Mos emas'],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    className={`btn btn-sm ${paymentFilter === k ? 'btn-primary' : 'btn-outline'}`}
                    onClick={() => setPaymentFilter(k)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          )}

          {paymentsLoading && payments.length === 0 ? (
            <div className="admin-state-block">Yuklanmoqda...</div>
          ) : paymentsError ? (
            <div className="admin-info-box admin-info-box--error">
              <div className="admin-info-title"><AlertCircle size={15} /> To&apos;lovlarni o&apos;qib bo&apos;lmadi</div>
              <div className="admin-info-text">{paymentsError}</div>
            </div>
          ) : payments.length === 0 ? (
            <div className="admin-state-block">
              <div className="admin-empty-icon">💳</div>
              <div className="admin-empty-text">Hali to&apos;lov yozuvi yo&apos;q</div>
            </div>
          ) : visiblePayments.length === 0 ? (
            <div className="admin-state-block">
              <div className="admin-empty-text">Qidiruv bo&apos;yicha to&apos;lov topilmadi</div>
            </div>
          ) : (
            <div className="glass-panel" style={{ padding: 20 }}>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      {['Sana', 'Foydalanuvchi', 'Tarif', 'Kutilgan', "To'langan", 'Muddat', 'Holat'].map(h => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visiblePayments.map(p => {
                      const mismatch = Number.isFinite(p.paidAmount)
                        && Number.isFinite(p.expectedAmount)
                        && p.paidAmount !== p.expectedAmount;
                      const fmt = (n) => (Number.isFinite(n) ? new Intl.NumberFormat('uz-UZ').format(n) : '—');
                      const pu = paymentUsers[p.uid];
                      const uPhone = pu?.phone || pu?.phoneNumber || (pu?.email?.endsWith('@iqro.uz') ? pu.email.split('@')[0] : pu?.email) || '';
                      return (
                        <tr key={p.id}>
                          <td>
                            <div>{p.createdAt ? new Date(p.createdAt).toLocaleDateString('uz-UZ') : '—'}</div>
                            <div className="admin-td-sub">{p.provider || '—'}</div>
                          </td>
                          <td>
                            {pu ? (
                              <button
                                type="button"
                                className="admin-link-btn"
                                style={{ textAlign: 'left', textDecoration: 'none' }}
                                onClick={() => setUserCard(pu)}
                              >
                                <div style={{ fontWeight: 700, color: 'var(--text)' }}>
                                  {pu.displayName || '—'} {pu.shortId ? <span className="admin-chip admin-chip--muted">{pu.shortId}</span> : null}
                                </div>
                                {uPhone && <div className="admin-td-sub">{uPhone}</div>}
                              </button>
                            ) : (
                              <div className="admin-td-sub">{p.uid || '—'}</div>
                            )}
                            <div className="admin-td-sub">tx: {p.transId || p.id}</div>
                          </td>
                          <td>
                            <div>{p.planId || '—'}</div>
                            {p.durationMonths && p.durationMonths !== 999 && (
                              <div className="admin-td-sub">{p.durationMonths} oy</div>
                            )}
                            {p.promoCode && (
                              <span className="admin-chip admin-chip--amber" style={{ marginTop: 2 }}>
                                🎟️ {p.promoCode}{p.promoPercent ? ` -${p.promoPercent}%` : ''}
                              </span>
                            )}
                          </td>
                          <td>{fmt(p.expectedAmount)}</td>
                          <td style={{ color: mismatch ? 'var(--red)' : 'var(--text)', fontWeight: mismatch ? 700 : 400 }}>
                            {fmt(p.paidAmount)}
                          </td>
                          <td className="admin-td-sub">
                            {p.premiumExpire
                              ? new Date(p.premiumExpire).toLocaleDateString('uz-UZ')
                              : (p.durationMonths === 999 ? 'Cheksiz' : '—')}
                          </td>
                          <td>
                            {mismatch ? (
                              <span className="admin-chip admin-chip--red">SUMMA MOS EMAS</span>
                            ) : p.status === 'success' ? (
                              <span className="status-badge-neon paid">✅ {p.status}</span>
                            ) : (
                              <span className="status-badge-neon pending">{p.status || '—'}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {tab === 'objections' && (
        <div>
          {/* ── SHUBHALI SAVOLLAR (ADMIN UX AUDIT 2026-08-18, A-1) ──────
              E'tirozlar — bu odamlar SHIKOYAT QILGAN savollar. Ko'pchilik
              esa shikoyat qilmaydi. Bu blok statistikadan buzuq savolni
              shikoyat kutmasdan topadi: moderatsiya reaktivdan proaktivga
              o'tadi. Yopiq turadi — ochilganda kvota sarflanadi. */}
          <div className="admin-susp">
            <button
              className="admin-susp-head"
              onClick={() => { setSuspOpen(o => !o); if (!suspLoaded && !suspLoading) loadSuspicious(); }}
              aria-expanded={suspOpen}
            >
              <span className="admin-susp-title">
                <Activity size={16} style={{ color: 'var(--amber)' }} /> Shubhali savollar
                {suspLoaded && suspicious.length > 0 && (
                  <span className="admin-chip admin-chip--red">{suspicious.length}</span>
                )}
              </span>
              {suspOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            {suspOpen && (
              <div className="admin-susp-body">
                <div className="admin-info-text">
                  Xato foizi <strong>{Math.round(SUSP_MIN_WRONG_RATE * 100)}%</strong> dan yuqori va
                  kamida <strong>{SUSP_MIN_SHOWN}</strong> marta ko'rsatilgan savollar.
                  Ro'yxat <em>ko'rsatilgan x xato foizi</em> bo'yicha saralanadi — ya'ni
                  tepada eng ko'p zarar yetkazayotgani turadi.
                  {' '}Yuqori foiz o'z-o'zidan nuqson emas: savol qiyin ham bo'lishi mumkin.
                  Aynan shuning uchun har qatorga javob taqsimotidan diagnoz qo'yiladi.
                </div>

                {suspLoading && <div className="admin-state-block">Statistika o'qilmoqda...</div>}

                {suspError && (
                  <div className="admin-info-box admin-info-box--error">
                    <div className="admin-info-title"><AlertCircle size={15} /> O'qib bo'lmadi</div>
                    <div className="admin-info-text">{suspError}</div>
                  </div>
                )}

                {suspLoaded && !suspLoading && suspicious.length === 0 && !suspError && (
                  <div className="admin-info-box">
                    <div className="admin-info-title"><CheckCircle2 size={15} /> Shubhali savol topilmadi</div>
                    <div className="admin-info-text">
                      Statistika hali yig'ilmagan bo'lishi ham mumkin: birinchi ma'lumot
                      foydalanuvchilar test yechgandan va kunlik cron ishlagandan keyin paydo bo'ladi.
                    </div>
                  </div>
                )}

                {suspicious.map(s => (
                  <div key={s.id} className="admin-susp-row">
                    <div className="admin-susp-q">
                      {s.question
                        ? s.question.q
                        : <span style={{ color: 'var(--text3)' }}>[savol o'chirilgan — {s.id}]</span>}
                      {s.diagnosis && (
                        <div className={'admin-susp-diag is-' + s.diagnosis.kind}>{s.diagnosis.text}</div>
                      )}
                    </div>
                    <div className="admin-susp-n">{s.shown.toLocaleString('uz-UZ')}</div>
                    <div className="admin-susp-n is-bad">{Math.round(s.wrongRate * 100)}%</div>
                    <button
                      className="btn btn-sm btn-primary"
                      disabled={!s.question}
                      onClick={() => setFixTarget({
                        // Sun'iy e'tiroz: haqiqiy shikoyat yo'q, lekin oyna
                        // aynan shu shaklni kutadi. `fbId` yo'q — modal buni
                        // hisobga oladi (closeAllObjections). `category` — paket sinxronizatsiyasi uchun SHART!
                        questionId: s.id,
                        category: s.question?.category || getCategoryFromTopicId(s.question?.topicId),
                        question: s.question?.q || '',
                        options: s.question?.opts || [],
                        correct: s.question?.opts?.[s.question?.correct] || null,
                        note: s.diagnosis?.text || 'Statistika bo’yicha shubhali',
                        date: '—',
                        reason: s.diagnosis?.kind === 'key' ? 'wrong_answer' : 'other',
                      })}
                    >
                      <Edit3 size={14} /> Tuzatish
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="admin-filter-bar">
            <div className="admin-search-wrap">
              <Search size={16} className="admin-search-icon" />
              <input
                className="admin-search"
                placeholder="Savol yoki mavzu bo'yicha qidirish..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <div className="admin-row--tight">
              {['unsolved', 'all', 'solved'].map(f => (
                <button
                  key={f}
                  className={`btn btn-sm ${filterSolved === f ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => { setFilterSolved(f); setObjLimit(LIST_PAGE_SIZE); }}
                >
                  {f === 'unsolved' ? `⏳ Kutmoqda (${unsolvedCount})` : f === 'all' ? 'Barchasi' : '✅ Hal qilingan'}
                </button>
              ))}
            </div>
          </div>

          {/* ⚠️ 2026-09-12: ro'yxat bazadagi hammasi EMAS — faqat eng yangi
              `objLimit` tasi. Buni aytmasak, eskiroq hal qilinmagan e'tiroz
              «Kutmoqda» filtrida ko'rinmay qolganini admin bilmasdi. */}
          {!objectionsError && !loading && objectionsTruncated && (
            <div className="admin-stats-indicator">
              <span>
                📋 Eng yangi <strong>{objections.length}</strong> ta ko'rsatilmoqda · bazada <strong>{totalObjections}</strong> ta
                {loadedUnsolved < unsolvedCount ? <> · kutmoqda <strong>{unsolvedCount}</strong>, ro'yxatda {loadedUnsolved}</> : null}
              </span>
              <button
                className="btn btn-sm btn-outline"
                disabled={objLoadingMore}
                onClick={() => setObjLimit(n => n + LIST_PAGE_SIZE)}
              >
                {objLoadingMore ? 'Yuklanmoqda…' : `Yana ${Math.min(LIST_PAGE_SIZE, totalObjections - objections.length)} ta yuklash`}
              </button>
            </div>
          )}

          {/* A-3: xato holati — ilgari `loading` mangu true bo'lib qolardi */}
          {objectionsError ? (
            <div className="admin-info-box admin-info-box--error">
              <div className="admin-info-title"><AlertCircle size={15} /> E'tirozlarni o'qib bo'lmadi</div>
              <div className="admin-info-text">
                {objectionsError}<br />
                Sahifani yangilab ko'ring. Xato takrorlansa — Firestore qoidalari yoki indeks muammosi.
              </div>
            </div>
          ) : loading ? (
            <div className="admin-state-block">Yuklanmoqda...</div>
          ) : filtered.length === 0 ? (
            <div className="glass-panel" style={{ padding: '60px', textAlign: 'center' }}>
              <div style={{ fontSize: 'var(--fs-10xl)', marginBottom: '12px' }}>🎉</div>
              <div style={{ color: 'var(--text2)', fontWeight: '600' }}>Hamma e'tirozlar hal qilindi!</div>
            </div>
          ) : (
            <div className="admin-stack">
              <AnimatePresence>
                {filteredSorted.map((obj) => {
                  const uInfo = resolveObjectionUser(obj);
                  return (
                  <motion.div
                    key={obj.fbId}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className={`admin-objection-card glass-panel ${obj.solved ? 'is-solved' : 'is-open'}`}
                  >
                    <div
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}
                      onClick={() => setExpandedId(expandedId === obj.fbId ? null : obj.fbId)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, flexWrap: 'wrap' }}>
                        <span className={`status-badge-neon ${obj.solved ? 'paid' : 'pending'}`} style={{ fontSize: 'var(--fs-2xs)', padding: '2px 8px', borderRadius: '6px' }}>
                          {obj.solved ? '✅ HAL QILINDI' : '⏳ YANGI'}
                        </span>
                        {(objectionCounts[objKey(obj)] || 0) >= 2 && (
                          <span className="admin-chip admin-chip--red">
                            ⚠ {objectionCounts[objKey(obj)]} ta shikoyat
                          </span>
                        )}
                        {/* M-3: shikoyat turi. Eski yozuvlarda maydon yo'q —
                            chip ko'rsatilmaydi (soxta 'Boshqa' emas). */}
                        {obj.reason && obj.reason !== 'other' && (
                          <span className="admin-chip">
                            {REASON_LABELS[obj.reason] || obj.reason}
                          </span>
                        )}
                        <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--blue)', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          {(() => {
                            const SubjIcon = SUBJECT_MAP[obj.category]?.icon;
                            if (typeof SubjIcon === 'string') return <span>{SubjIcon}</span>;
                            if (SubjIcon) return <SubjIcon size={14} style={{ flexShrink: 0 }} />;
                            return <span>📘</span>;
                          })()}
                          <span>
                            {SUBJECT_MAP[obj.category]?.name || obj.category || ''}
                            {obj.topic ? `${(SUBJECT_MAP[obj.category]?.name || obj.category) ? ' · ' : ''}${obj.topic}` : ''}
                          </span>
                        </span>
                        <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>{obj.date}</span>

                        {/* Foydalanuvchi: faqat ID va Ism-familiya */}
                        {(uInfo.shortId || uInfo.name) && (
                          <span
                            onClick={uInfo.profile ? (e) => { e.stopPropagation(); setUserCard(uInfo.profile); } : undefined}
                            title={uInfo.profile ? "Foydalanuvchi kartasini ochish" : undefined}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              flexWrap: 'wrap',
                              gap: 6,
                              padding: '3px 9px',
                              borderRadius: 8,
                              background: 'var(--bg3)',
                              border: '1px solid var(--border)',
                              fontSize: 'var(--fs-xs)',
                              cursor: uInfo.profile ? 'pointer' : 'default',
                            }}
                          >
                            {uInfo.shortId && (
                              <span style={{ fontWeight: 800, color: 'var(--accent)', fontFamily: 'monospace' }}>
                                #{uInfo.shortId}
                              </span>
                            )}
                            {uInfo.name && (
                              <span style={{ fontWeight: 700, color: 'var(--text)' }}>
                                👤 {uInfo.name}
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                      {expandedId === obj.fbId ? <ChevronUp size={16} style={{ color: 'var(--text3)', flexShrink: 0, marginTop: 4 }} /> : <ChevronDown size={16} style={{ color: 'var(--text3)', flexShrink: 0, marginTop: 4 }} />}
                    </div>
                    <div style={{ marginTop: '10px', fontSize: 'var(--fs-base)', color: 'var(--text)', fontWeight: '500', lineHeight: '1.4' }}>
                      📝 {obj.question?.slice(0, 120)}{obj.question?.length > 120 ? '...' : ''}
                    </div>
                    <AnimatePresence>
                      {expandedId === obj.fbId && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          style={{ overflow: 'hidden' }}
                        >
                          <div style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <div style={{ background: 'var(--bg3)', padding: '12px', borderRadius: '10px', fontSize: 'var(--fs-base)', color: 'var(--text)', lineHeight: '1.5' }}>
                              <strong>Savol:</strong> {obj.question}
                            </div>
                            {obj.selectedAnswer && (
                              <div style={{ background: 'var(--red-bg)', padding: '10px 12px', borderRadius: '10px', fontSize: 'var(--fs-md)', color: 'var(--red)', fontWeight: '600', border: '1px solid rgba(239,68,68,0.2)' }}>
                                🔘 Foydalanuvchi belgilagan javob: {String(obj.selectedAnswer).replace(/^[A-D]\)\s*/, '')}
                              </div>
                            )}
                            {obj.correct && (
                              <div style={{ background: 'var(--green-bg)', padding: '10px 12px', borderRadius: '10px', fontSize: 'var(--fs-md)', color: 'var(--green)', fontWeight: '600', border: '1px solid rgba(16,185,129,0.2)' }}>
                                ✅ To'g'ri javob: {obj.correct.replace(/^[A-D]\)\s*/, '')}
                              </div>
                            )}
                            <div style={{ background: 'var(--amber-bg)', padding: '12px', borderRadius: '10px', fontSize: 'var(--fs-md)', color: 'var(--text2)', border: '1px solid rgba(245,158,11,0.2)' }}>
                              <strong>E'tiroz:</strong> {obj.note}
                            </div>
                            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                              {/* ── M-1/M-2: ASOSIY amal endi «Tuzatish» ──
                                  Ilgari bu yerdagi yagona amal «Hal qilindi deb
                                  belgilash» edi — u FAQAT e'tirozga bayroq
                                  qo'yardi, savolga tegmasdi. Ya'ni panel
                                  tozalanardi, buzuq savol esa qolaverardi.
                                  «Tuzatish» savolni 1 o'qishda ochadi va
                                  chindan tahrirlashga imkon beradi. */}
                              {!obj.solved && (
                                <button
                                  className="btn btn-sm btn-primary"
                                  onClick={() => setFixTarget(obj)}
                                  title={obj.questionId
                                    ? "Savolni ochib tuzatish yoki ilmiy asos bilan rad etish (1 o'qish)"
                                    : "Eski e'tiroz — tushuntirish yozib yopish"}
                                >
                                  <Edit3 size={14} /> Ko&apos;rib chiqish / Tuzatish
                                </button>
                              )}
                              <button
                                className="btn btn-sm btn-outline admin-btn-danger"
                                onClick={() => handleDeleteObjection(obj.fbId)}
                              >
                                <Trash2 size={14} /> O&apos;chirish
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}

      {tab === 'requests' && (
        <div className="admin-stack-l">
          <div className="admin-section-title"><Inbox size={18} style={{ color: 'var(--blue)' }} /> Savol so'rovlari ({questionRequests.length})</div>
          <div className="admin-info-box">
            <div className="admin-info-text">
              Foydalanuvchilar savol yetishmagan mavzular uchun <strong>"Ko'proq savol kerak"</strong> so'rovini yuboradi. Savol qo'shgach <strong>"Savol qo'shildi"</strong> tugmasini bosing — so'rov yuborgan barcha foydalanuvchilarga avtomatik bildirishnoma boradi.
            </div>
            <div className="admin-info-text" style={{ marginTop: 8 }}>
              Tartib: avval <strong>bajarilmagan</strong>, keyin <strong>Pro so'rovlari</strong> ko'p bo'lgan mavzu, keyin umumiy son. Rozetkalar:
              <span className="admin-chip admin-chip--amber" style={{ margin: '0 4px' }}>PRO</span> to'lagan obunachi,
              <span className="admin-chip admin-chip--green" style={{ margin: '0 4px' }}>SINOV</span> bepul 7 kunlik davr.
              Obunasi tugaganlar 31-avgustdan beri so'rov <strong>yubora olmaydi</strong> (firestore.rules) — ro'yxatdagi eski yozuvlar shundan oldingi davrga tegishli.
            </div>
          </div>

          {/* ── Kontent inventari va hodisa hisoblagichlari (2026-08-31) ──
              Yuqoridagi ro'yxat — tugma BOSGANLAR. Bu jadval esa hodisani
              ko'rsatadi: mavzu rostdan bo'sh chiqqani va uni tugatib
              qo'yganlar. Bo'sh ekranni ko'rgan odamlarning ko'pchiligi
              shikoyat yozmaydi — shuning uchun talabni faqat so'rovlar bilan
              o'lchash bazani noto'g'ri joyga to'ldirishga olib keladi. */}
          <div className="glass-panel" style={{ padding: 16 }}>
            <div className="admin-row-between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
              <div className="admin-row" style={{ fontWeight: 800, color: 'var(--text)' }}>
                <Database size={16} style={{ color: 'var(--blue)' }} /> Kontent inventari
                {gapsLoading && <span className="admin-info-text">&nbsp;yuklanmoqda…</span>}
              </div>
              <div className="admin-row--tight">
                <select
                  className="admin-select"
                  style={{ maxWidth: 210 }}
                  value={invCategory}
                  onChange={(e) => setInvCategory(e.target.value)}
                  aria-label="Fan tanlash"
                >
                  {SUBJECTS.map(sub => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
                </select>
                <button className="btn btn-sm btn-outline" onClick={loadInventory} disabled={invLoading}>
                  <RefreshCw size={13} className={invLoading ? 'spin' : ''} /> Savollarni sanash
                </button>
              </div>
            </div>

            <div className="admin-info-text" style={{ marginBottom: 10 }}>
              <strong>So'rov</strong> — tugma bosganlar soni.{' '}
              <strong>Bo'sh ekran</strong> — mavzu rostdan bo'sh chiqqan hodisalar; bir qurilma bir mavzu uchun kuniga bir marta sanaladi.{' '}
              <strong>Tugatgan</strong> — savollarni to'liq aylanib chiqqanlar (haftada bir marta). Bu ikkisi tugma bosilishini KUTMAYDI.{' '}
              <strong>Pro</strong> — shu hodisalarning nechtasi to'lagan obunachidan kelgani.{' '}
              <strong>Savol</strong> ustuni «Savollarni sanash» bosilganda hisoblanadi — fanga ~7–10 ta agregat so'rov, butun bazani yuklashdan ming marta arzon.
            </div>

            {(gapsError || invError) && (
              <div className="admin-info-text" style={{ color: 'var(--red)', marginBottom: 8 }}>{gapsError || invError}</div>
            )}

            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Mavzu</th>
                    <th>Savol</th>
                    <th>So'rov</th>
                    <th>Bo'sh ekran</th>
                    <th>Tugatgan</th>
                    <th>Pro</th>
                  </tr>
                </thead>
                <tbody>
                  {inventoryRows.map(r => (
                    <tr key={r.topicId}>
                      <td>
                        {r.topicName}
                        <span style={{ color: 'var(--text3)' }}> #{r.topicId}</span>
                      </td>
                      <td>{r.questions === null ? '—' : r.questions.toLocaleString()}</td>
                      <td>{r.requests || '—'}</td>
                      <td>{r.empty ? <span className="admin-chip admin-chip--amber">{r.empty}</span> : '—'}</td>
                      <td>{r.exhausted ? <span className="admin-chip admin-chip--blue">{r.exhausted}</span> : '—'}</td>
                      <td>{r.pro ? <span className="admin-chip admin-chip--amber">⭐ {r.pro}</span> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!gapsLoaded && !gapsLoading && !gapsError && (
              <div className="admin-info-text" style={{ marginTop: 8 }}>Hodisa hisoblagichlari hali yuklanmadi.</div>
            )}
          </div>

          {questionRequests.length === 0 ? (
            <div className="glass-panel" style={{ padding: '60px', textAlign: 'center' }}>
              <div style={{ fontSize: 'var(--fs-10xl)', marginBottom: '12px' }}>📥</div>
              <div style={{ color: 'var(--text2)', fontWeight: '600' }}>Hali savol so'rovlari yo'q</div>
              <div style={{ color: 'var(--text3)', fontSize: 'var(--fs-md)', marginTop: '6px' }}>Foydalanuvchilar savol yetishmagan bo'limlardan so'rov yuborganda shu yerda paydo bo'ladi.</div>
            </div>
          ) : (
            <div className="admin-stack">
              {requestGroups.map(group => (
                <motion.div
                  key={group.key}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="glass-panel"
                  style={{ padding: '16px', border: group.pending > 0 ? '1px solid rgba(14,151,224,0.3)' : '1px solid rgba(16,185,129,0.25)', opacity: group.pending > 0 ? 1 : 0.8 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 800, background: 'var(--blue-bg)', color: 'var(--blue)', padding: '3px 10px', borderRadius: 8 }}>
                          🔥 {group.count} ta so'rov
                        </span>
                        {group.pending === 0 ? (
                          <span className="status-badge-neon paid" style={{ fontSize: 'var(--fs-2xs)', padding: '2px 8px', borderRadius: 6 }}>✅ BAJARILDI</span>
                        ) : (
                          <span className="status-badge-neon pending" style={{ fontSize: 'var(--fs-2xs)', padding: '2px 8px', borderRadius: 6 }}>⏳ {group.pending} KUTMOQDA</span>
                        )}
                        {group.pro > 0 && (
                          <span className="admin-chip admin-chip--amber">⭐ {group.pro} Pro</span>
                        )}
                        {group.trial > 0 && (
                          <span className="admin-chip admin-chip--green">🎁 {group.trial} sinov</span>
                        )}
                        {group.expired > 0 && (
                          <span className="admin-chip admin-chip--muted">⌛ {group.expired} tugagan</span>
                        )}
                        <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)' }}>{group.categoryName}</span>
                      </div>
                      <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, color: 'var(--text)' }}>
                        {group.topicName} <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', fontWeight: 500 }}>#{group.topicId}</span>
                      </div>
                      {/* So'raganlar — ism YONIDA obuna holati. Ilgari bu qator faqat
                          ismlarni sanardi, ya'ni Pro obunachi ham, sinovdagi odam ham,
                          hisobini o'chirgan odam ham bir xil ko'rinardi. */}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                        {group.items.slice(0, 6).map(i => {
                          const tier = requesterTier(i.uid);
                          return (
                            <span
                              key={i.fbId}
                              className={`admin-chip ${tier.chip}`}
                              title={i.userEmail || i.uid}
                              style={{ fontWeight: 600 }}
                            >
                              {i.userName || i.userEmail || 'Anonim'}
                              <span style={{ fontWeight: 800, opacity: 0.85 }}>· {tier.label}</span>
                            </span>
                          );
                        })}
                        {group.items.length > 6 && (
                          <span className="admin-chip admin-chip--muted">+{group.items.length - 6}</span>
                        )}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                      {group.pending > 0 && (
                        <button className="btn btn-sm" style={{ background: 'var(--green)', color: '#fff', border: 'none' }} onClick={() => handleFulfillRequest(group)}>
                          <CheckCircle size={14} /> Savol qo'shildi
                        </button>
                      )}
                      <button className="btn btn-sm btn-outline admin-btn-danger" onClick={() => handleDeleteRequestGroup(group)} title="So'rovlarni o'chirish">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'premium' && (
        <div className="admin-stack-l">
          <div className="admin-row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="admin-section-title admin-section-title--flush">
              <Crown size={18} style={{ color: 'var(--amber)' }} /> Pro obunachilar ({proRows.length})
            </div>
            <div className="admin-row--tight">
              <button
                className="btn btn-sm btn-outline"
                onClick={() => exportCSV(
                  'pro_obunachilar',
                  ['ID', 'Ism', 'Telefon', 'Fan', 'Toifa', 'Tarif', 'Usul', 'Boshlangan', 'Tugaydi', 'Qolgan kun', 'Oxirgi faollik'],
                  visibleProRows.map(u => [
                    u.shortId || u.id,
                    u.displayName || '',
                    u.phone || u.phoneNumber || '',
                    subjectName(u.subject) || '',
                    TOIFA_NAMES[u.teacherCategory] || u.teacherCategory || '',
                    u.premiumPlan || '',
                    u.premiumMethod || '',
                    u.since ? u.since.toISOString().slice(0, 10) : '',
                    u.exp ? u.exp.toISOString().slice(0, 10) : 'muddatsiz',
                    u.daysLeft ?? '',
                    u.idleDays === null ? '' : u.idleDays + ' kun oldin',
                  ]),
                )}
              >
                <Download size={13} /> CSV
              </button>
              <button className="btn btn-sm btn-outline" onClick={() => loadProUsers({ force: true })} disabled={proLoading}>
                <RefreshCw size={13} className={proLoading ? 'spin' : ''} /> Yangilash
              </button>
            </div>
          </div>

          <div className="admin-info-box">
            <div className="admin-info-text">
              Ro'yxat <code>isPremium</code> bo'yicha bazadan ALOHIDA o'qiladi — Foydalanuvchilar tabidagi «eng yangi {USER_PAGE_SIZE} ta hisob» chegarasiga bog'liq emas, ya'ni bironta obunachi tushib qolmaydi.
            </div>
            <div className="admin-info-text" style={{ marginTop: 8 }}>
              <strong>Muddati tugagan</strong> qatorlar tepada: ular hali ham <code>isPremium</code> bilan turibdi, ya'ni Statistikadagi «Pro» raqamiga kiradi va kontentga kirishda davom etadi.{' '}
              <strong>Jim</strong> — pul to'lagan, lekin {IDLE_ALERT_DAYS} kundan beri ilovaga kirmagan odam: obunani yangilamasligi ehtimoli eng yuqori guruh, ular bilan tugash sanasidan OLDIN gaplashish kerak.{' '}
              Kartochkalar filtr vazifasini ham bajaradi; qatorni bossangiz foydalanuvchi kartasi ochiladi.
            </div>
          </div>

          {proError && <div className="admin-state-block" style={{ color: 'var(--red)' }}>{proError}</div>}
          {proLoading && proRows.length === 0 && <div className="admin-state-block">Yuklanmoqda...</div>}

          <div className="admin-stats-grid">
            {[
              { key: 'all', val: proSummary.jami, lbl: 'Jami Pro', color: 'var(--amber)' },
              { key: 'expiring', val: proSummary.tugayotgan, lbl: '7 kun ichida tugaydi', color: 'var(--blue)' },
              { key: 'expired', val: proSummary.tugagan, lbl: 'Muddati tugagan', color: 'var(--red)' },
              { key: 'idle', val: proSummary.jim, lbl: IDLE_ALERT_DAYS + '+ kun kirmagan', color: 'var(--text3)' },
              { key: 'endless', val: proSummary.muddatsiz, lbl: 'Muddatsiz', color: 'var(--green)' },
            ].map(c => (
              <button
                key={c.key}
                type="button"
                className="stat-box glass-panel"
                onClick={() => setProFilter(c.key)}
                aria-pressed={proFilter === c.key}
                style={{
                  cursor: 'pointer',
                  font: 'inherit',
                  outline: proFilter === c.key ? '2px solid var(--blue)' : 'none',
                  outlineOffset: '-2px',
                }}
              >
                <div className="stat-box-val" style={{ color: c.color }}>{c.val}</div>
                <div className="stat-box-lbl">{c.lbl}</div>
              </button>
            ))}
          </div>

          <div className="admin-search-wrap">
            <Search size={16} className="admin-search-icon" />
            <input
              className="admin-search"
              value={proSearch}
              onChange={e => setProSearch(e.target.value)}
              placeholder="Ism, telefon yoki ID bo'yicha qidirish..."
              aria-label="Pro obunachilar orasidan qidirish"
            />
          </div>

          {/* Fan kesimi: pul to'lagan odamlar qaysi fanga tayyorlanmoqda —
              kontentni qayerga qo'yish kerakligini shu ro'yxat aytadi. */}
          {proBySubject.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <span className="admin-info-text" style={{ marginRight: 2 }}>Fan bo'yicha:</span>
              <button
                type="button"
                className={`admin-chip ${proSubject === 'all' ? 'admin-chip--blue' : 'admin-chip--muted'}`}
                style={{ cursor: 'pointer' }}
                onClick={() => setProSubject('all')}
              >
                Hammasi {proRows.length}
              </button>
              {proBySubject.map(([sub, n]) => (
                <button
                  key={sub}
                  type="button"
                  className={`admin-chip ${proSubject === sub ? 'admin-chip--blue' : 'admin-chip--muted'}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setProSubject(proSubject === sub ? 'all' : sub)}
                >
                  {subjectName(sub) || sub} {n}
                </button>
              ))}
            </div>
          )}

          <div className="admin-info-text">
            O'rtacha sotilgan paket: <strong>{proSummary.ortachaPaket !== null ? proSummary.ortachaPaket + ' kun' : '—'}</strong> ·
            oxirgi 30 kunda yangi: <strong>{proSummary.yangi30}</strong> ·
            push ruxsati bor: <strong>{proSummary.pushOchiq}</strong> / {proRows.length}
            {' '}(qolganlariga eslatma YETIB BORMAYDI — ular bilan boshqa yo'l bilan bog'laning)
          </div>

          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Obunachi</th>
                  <th>Aloqa</th>
                  <th>Fan / toifa</th>
                  <th>Tarif</th>
                  <th>Tugaydi</th>
                  <th>Faollik</th>
                </tr>
              </thead>
              <tbody>
                {visibleProRows.map(u => (
                  <tr key={u.id} onClick={() => setUserCard(u)} style={{ cursor: 'pointer' }}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{u.displayName || '—'}</div>
                      <div className="admin-td-sub">
                        {u.shortId || u.id.slice(0, 8)}
                        {u.memberDays !== null && ` · ${u.memberDays} kundan beri`}
                      </div>
                    </td>
                    <td className="admin-td-sub">{u.phoneNumber || u.phone || u.email || '—'}</td>
                    <td>
                      <div>{subjectName(u.subject) || '—'}</div>
                      <div className="admin-td-sub">{TOIFA_NAMES[u.teacherCategory] || u.teacherCategory || '—'}</div>
                    </td>
                    <td>
                      <span className="admin-chip admin-chip--muted">{u.premiumPlan || '—'}</span>
                      <div className="admin-td-sub">
                        {u.premiumMethod || '—'}{u.planDays !== null && ` · ${u.planDays} kunlik`}
                      </div>
                    </td>
                    <td>
                      {u.exp ? (
                        <>
                          <div>{u.exp.toLocaleDateString('uz-UZ')}</div>
                          <div className="admin-td-sub" style={{ marginTop: 3 }}>
                            {u.expired
                              ? <span className="admin-chip admin-chip--red">tugagan</span>
                              : u.daysLeft <= 7
                                ? <span className="admin-chip admin-chip--amber">{u.daysLeft} kun qoldi</span>
                                : u.daysLeft + ' kun qoldi'}
                          </div>
                        </>
                      ) : <span className="admin-chip admin-chip--green">muddatsiz</span>}
                    </td>
                    <td>
                      {u.idleDays === null ? '—' : (u.idleDays >= IDLE_ALERT_DAYS
                        ? <span className="admin-chip admin-chip--muted">{u.idleDays} kun jim</span>
                        : u.idleDays + ' kun oldin')}
                      {/* Push ruxsati — «bu odamga eslatma yubora olamizmi?»
                          degan savolning javobi. Ruxsat yo'q bo'lsa, obuna
                          tugashi haqidagi eslatma unga YETIB BORMAYDI. */}
                      <div className="admin-td-sub">
                        {u.pushPerm === 'granted' ? '🔔 eslatma boradi'
                          : u.pushPerm === 'denied' ? '🔕 bloklangan'
                            : u.pushPerm === 'default' ? "🔕 so'ralmagan" : '🔕 —'}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {proLoaded && visibleProRows.length === 0 && (
            <div className="admin-state-block">Bu filtrda obunachi yo'q.</div>
          )}
          {proTruncated && (
            <div className="admin-info-text">
              ⚠️ Ro'yxat {PRO_PAGE_SIZE} ta bilan chegaralangan — obunachilar shundan ko'p bo'lsa, qolgani ko'rinmaydi (o'qish kvotasi himoyasi).
            </div>
          )}
        </div>
      )}

      {tab === 'deletions' && (
        <div className="admin-stack-l">
          <div className="admin-section-title">
            <Trash2 size={18} style={{ color: 'var(--amber)' }} /> Hisobni o'chirish arizalari ({deletionRequests.length})
          </div>
          <div className="admin-info-box">
            <div className="admin-info-text">
              Foydalanuvchi ilovadan hisobini o'chirishni so'raganda ariza shu yerga tushadi. Google Play qoidalari bo'yicha bunday arizaga javob berish <strong>majburiy</strong>, shuning uchun «Bajarildi» belgisi arizani o'chirmaydi — u javob berilganining isboti sifatida <strong>Arxiv</strong>da saqlanadi.
            </div>
            <div className="admin-info-text" style={{ marginTop: 8 }}>
              «Bajarildi» — arizaning HOLATI. Hisobning o'zini o'chirish uchun «Hisobni topish» tugmasi orqali Foydalanuvchilar ro'yxatiga o'ting.
            </div>
          </div>
          {/* ⚠️ 2026-08-19: "Bajarildi" bosilgach ariza ro'yxatdan KETMASDI.
              Bajarilganlar to'planib, "Foydalanuvchilar" tabining butun birinchi
              ekranini egallardi — admin har safar ularni aylantirib o'tishga
              majbur bo'lardi, YANGI ariza esa ular orasida ko'zga tashlanmasdi.
              Endi standart holatda faqat KUTAYOTGAN arizalar ko'rinadi.
              Bajarilganlar O'CHIRILMAYDI — Google Play talabi bo'yicha ular
              "arizaga javob berilgani"ning isboti, shuning uchun "Arxiv"
              tugmasi ostida turadi (naqsh: Jurnaldagi `errorsShowResolved`). */}
            <div className="glass-panel" style={{ padding: 16, marginBottom: 16 }}>
              <div className="admin-row-between" style={{ marginBottom: 10 }}>
                <div className="admin-row" style={{ fontWeight: 800, color: 'var(--text)' }}>
                  <Trash2 size={16} style={{ color: 'var(--amber)' }} /> Hisobni o'chirish arizalari
                  {newDeletionRequests > 0 && <span className="admin-tab-badge">{newDeletionRequests}</span>}
                </div>
                <div className="admin-row--tight">
                  {doneDeletionRequests > 0 && (
                    <button
                      className={`btn btn-sm ${delReqShowDone ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => setDelReqShowDone(v => !v)}
                      title="Bajarilgan arizalar o'chirilmaydi — javob berilganining isboti sifatida saqlanadi"
                    >
                      {delReqShowDone ? 'Arxivni yashirish' : `Arxiv (${doneDeletionRequests})`}
                    </button>
                  )}
                  <button className="btn btn-sm btn-outline" onClick={() => loadDeletionRequests({ force: true })} disabled={delReqLoading}>
                    <RefreshCw size={13} className={delReqLoading ? 'spin' : ''} /> Yangilash
                  </button>
                </div>
              </div>
              {delReqError ? (
                <div className="admin-info-text" style={{ color: 'var(--red)' }}>{delReqError}</div>
              ) : visibleDeletionRequests.length === 0 ? (
                // Yig'ilgan holat — bitta satr. Kartochka butunlay yo'qolmaydi,
                // aks holda "Arxiv" tugmasiga yo'l ham qolmasdi.
                <div className="admin-info-text">
                  ✅ Javob kutayotgan ariza yo'q{doneDeletionRequests > 0 ? ` — ${doneDeletionRequests} tasi bajarilgan (Arxiv)` : ''}
                </div>
              ) : (
                <div className="admin-stack-s">
                  {visibleDeletionRequests.map(r => (
                    <div key={r.id} className={`admin-card ${r.status !== 'pending' ? 'admin-card--dim' : ''}`}>
                      <div className="admin-row-between">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, color: 'var(--text)' }}>{r.name || '—'}</div>
                          <div className="admin-meta-line" style={{ marginTop: 3 }}>
                            <span>📞 {r.phone || '—'}</span>
                            {r.createdAt && <span>🕒 {new Date(r.createdAt).toLocaleString()}</span>}
                            <span className={`admin-chip ${r.status === 'pending' ? 'admin-chip--amber' : 'admin-chip--green'}`}>
                              {r.status || 'pending'}
                            </span>
                            {/* Server takroriy murojaatni shu arizaga qo'shadi
                                (api/notify-admin.js) — nechta ekani ko'rinsin */}
                            {r.repeatCount > 0 && (
                              <span className="admin-chip admin-chip--blue">🔁 {r.repeatCount + 1} marta yozgan</span>
                            )}
                            {/* Arxivda "qachon bajarilgani" ko'rinsin — aynan shu
                                sana huquqiy jihatdan isbot bo'ladi */}
                            {r.status !== 'pending' && r.handledAt && (
                              <span>✅ {new Date(r.handledAt).toLocaleString()}</span>
                            )}
                          </div>
                          {/* `pre-line`: server takroriy murojaatlarni bitta
                              matnga qatorma-qator qo'shadi — aks holda hammasi
                              bitta uzun satrga yopishib qolardi */}
                          {r.reason && <div className="admin-info-text" style={{ marginTop: 6, whiteSpace: 'pre-line' }}>{r.reason}</div>}
                        </div>
                        {r.status === 'pending' && (
                          <div className="admin-row--tight">
                            <button className="btn btn-sm btn-outline" onClick={() => findUserFromRequest(r.phone)} title="Shu telefon bo'yicha hisobni pastdagi ro'yxatda topish">
                              <Search size={13} /> Hisobni topish
                            </button>
                            <button className="btn btn-sm btn-outline" onClick={() => setDeletionRequestStatus(r.id, 'done')}>
                              <CheckCircle size={13} /> Bajarildi
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
        </div>
      )}
      {tab === 'questions' && (
        <div className="admin-stack-l">
          <div className="admin-section-title"><FileText size={18} style={{ color: 'var(--blue)' }} /> Savollar Bazasi ({questions.length ? questions.length : (overview?.questions ?? '—')})</div>

          {/* Savollar yuklanmagan — ataylab tasdiqlash kerak (kvota himoyasi) */}
          {questions.length === 0 && (
            <div className="admin-info-box">
              <div className="admin-info-title">
                <AlertCircle size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
                {questionCategoryFilter === 'all' ? "Savollarni ko'rish uchun avval fan tanlang" : "Tanlangan fan savollari yuklanmagan"}
              </div>
              <div className="admin-info-text">
                Bazada jami <strong>{overview?.questions ?? '54 000+'}</strong> ta savol bor. Spark kunlik kvotasini
                (50 000 o'qish) himoya qilish uchun butun baza birdaniga tortilmaydi — avval pastdan
                kerakli <strong>fanni tanlang</strong> (yukla: ~4 paket o'qish).
              </div>
              <motion.button
                whileTap={{ scale: 0.98 }}
                className="btn btn-outline"
                style={{ marginTop: 10 }}
                onClick={loadAllQuestions}
                disabled={questionsLoading || questionCategoryFilter === 'all'}
              >
                <Database size={14} /> {questionsLoading ? 'Yuklanmoqda...' : (questionCategoryFilter === 'all' ? 'Avval fan tanlang' : `${questionCategoryFilter} fanini yuklash`)}
              </motion.button>
            </div>
          )}

          {/* ── Savol paketi holati ────────────────────────────────────── */}
          {bundleInfo && bundleInfo.fanlar > 0 && (
            <div className="admin-info-box">
              <div style={{ flex: 1, minWidth: 220 }}>
                <div className="admin-info-title" style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--green)' }}>
                  <CheckCircle2 size={16} /> Savol paketi faol — {bundleInfo.fanlar} ta fan
                </div>
                <div className="admin-info-text">
                  {bundleInfo.savollar > 0 ? `${bundleInfo.savollar.toLocaleString('uz-UZ')} ta savol paketlangan.` : 'Barcha fanlar to\'plami yuklangan va faol.'}
                  {bundleInfo.updatedAt && <> Oxirgi yangilangan: <strong>{new Date(bundleInfo.updatedAt).toLocaleString('uz-UZ')}</strong>.</>}
                </div>
              </div>
            </div>
          )}

          <div className="admin-action-bar">
            <motion.button whileHover={{ scale: 1.01, y: -1 }} whileTap={{ scale: 0.98 }} className="btn btn-primary admin-btn-ok" onClick={handlePublishBundles} disabled={isSyncing}>
              <UploadCloud size={14} /> {isSyncing ? 'Yuborilmoqda...' : '🚀 Yangilanishni yuborish'}
            </motion.button>

            <motion.button whileHover={{ scale: 1.01, y: -1 }} whileTap={{ scale: 0.98 }} className="btn btn-outline admin-btn-danger" onClick={analyzeDuplicates} disabled={dupAnalyzing}>
              <Trash2 size={14} /> {dupAnalyzing ? 'Tahlil...' : 'Dublikatlar'}
            </motion.button>
            <motion.button whileHover={{ scale: 1.01, y: -1 }} whileTap={{ scale: 0.98 }} className="btn btn-outline" onClick={exportQuestionsJSON} disabled={!questions.length} title="Barcha savollarni JSON faylga zaxiralash">
              <Download size={14} /> Zaxira (JSON)
            </motion.button>
            <motion.button whileHover={{ scale: 1.01, y: -1 }} whileTap={{ scale: 0.98 }} className="btn btn-primary" onClick={() => { setIsAdding(true); setEditingQ(null); setNewQ({ q: '', opts: ['', '', '', ''], correct: 0, topicId: 0, explanation: '', mnemonic: '', image: '' }); }}>
              <Plus size={14} /> Yangi savol
            </motion.button>
          </div>

          {/* Glassmorphic Filter and Search Bar */}
          <div className="admin-glass-filter-bar">
            <div className="admin-search-wrap">
              <Search size={16} className="admin-search-icon" />
              <input
                className="admin-search"
                placeholder="Savol matni bo'yicha qidirish..."
                value={questionSearch}
                onChange={e => setQuestionSearch(e.target.value)}
              />
            </div>
            <div className="admin-filter-selects">
              <div className="admin-select-wrapper">
                <span className="admin-select-label">Kategoriya:</span>
                <select
                  className="admin-select"
                  value={questionCategoryFilter}
                  onChange={e => {
                    setQuestionCategoryFilter(e.target.value);
                    setQuestionTopicFilter('all'); // category o'zgarganda mavzuni reset qilamiz
                    setQuestions([]);
                    setQuestionsLoaded(false);
                  }}
                >
                  <option value="all">Barchasi (fan tanlang)</option>
                  {SUBJECTS.map(s => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="admin-select-wrapper">
                <span className="admin-select-label">Mavzu:</span>
                <select
                  className="admin-select"
                  value={questionTopicFilter}
                  onChange={e => setQuestionTopicFilter(e.target.value)}
                >
                  <option value="all">Barchasi</option>
                  {TOPICS.filter(t => 
                    questionCategoryFilter === 'all' || 
                    t.category === questionCategoryFilter || 
                    (Array.isArray(t.category) && t.category.includes(questionCategoryFilter))
                  ).map(t => (
                    <option key={t.id} value={t.id}>
                      #{t.id} — {t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Real-time stats indicator */}
          <div className="admin-stats-indicator">
            <span>Ko'rsatilmoqda: <strong>{Math.min(50, filteredQuestions.length)} ta</strong></span>
            <span>Topildi: <strong>{filteredQuestions.length} ta</strong></span>
            <span>Jami: <strong>{questions.length} ta</strong></span>
          </div>

          {/* Drag and Drop JSON Upload Area */}
          <motion.div
            whileHover={{ scale: 1.005 }}
            whileTap={{ scale: 0.995 }}
            onDragOver={(e) => { e.preventDefault(); setIsDraggingFile(true); }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={handleFileDrop}
            className={`admin-dropzone ${isDraggingFile ? 'is-dragging' : ''}`}
            onClick={() => document.getElementById('json-file-input').click()}
          >
            <input
              id="json-file-input"
              type="file"
              accept=".json"
              style={{ display: 'none' }}
              onChange={handleFileSelect}
            />
            {isUploadingJSON ? (
              <div>
                {/* C-4: `spin-icon` klassi CSS'da HECH QAYERDA ta'riflanmagan edi —
                    "yuklanmoqda" ko'rsatkichi qimirlamasdi. `.spin` esa mavjud
                    (src/index.css:1618). */}
                <div className="admin-dropzone-icon spin" style={{ display: 'inline-block' }}>⏳</div>
                <div className="admin-dropzone-title">Savollar yuklanmoqda, iltimos kuting...</div>
              </div>
            ) : (
              <div>
                <div className="admin-dropzone-icon">📁</div>
                <div className="admin-dropzone-title">
                  {isDraggingFile ? 'Faylni shu yerga tashlang' : 'JSON faylni sudrab tashlang yoki bosing'}
                </div>
                <div className="admin-dropzone-hint">
                  topicId va category avtomatik bog'lanadi. Dublikat serverdan
                  tekshiriladi — bazani oldindan yuklash SHART EMAS.
                </div>
              </div>
            )}
          </motion.div>

          <div className="admin-stack-s">
            {filteredQuestions.slice(0, 50).map((q) => (
              <div key={q.id} className="admin-q-card">
                <div className="admin-q-text">{q.q}</div>
                <div className="admin-q-footer">
                  <span className="admin-q-topic">#{q.topicId} · {q.category || 'chqbt'}</span>
                  <div className="admin-q-actions">
                    <button className="btn btn-sm btn-outline" aria-label="Savolni tahrirlash" title="Tahrirlash" onClick={() => { setEditingQ(q); setNewQ(toEditableQuestion(q)); setIsAdding(true); }}><Edit3 size={14} /></button>
                    <button className="btn btn-sm btn-outline admin-btn-danger" aria-label="Savolni o'chirish" title="O'chirish" onClick={() => handleDeleteQuestion(q.id)}><Trash2 size={14} /></button>
                  </div>
                </div>
              </div>
            ))}
            {filteredQuestions.length === 0 && (
              <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text3)', fontSize: 'var(--fs-base)' }}>
                Savol topilmadi 🔍
              </div>
            )}
            {filteredQuestions.length > 50 && (
              <div style={{ textAlign: 'center', padding: 16, color: 'var(--text3)', fontSize: 'var(--fs-md)' }}>
                ... va yana {filteredQuestions.length - 50} ta savol
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div>
          <div className="admin-row-between" style={{ marginBottom: 14 }}>
            <div className="admin-section-title admin-section-title--flush">
              {/* ⚠️ Ilgari HAR DOIM «{filtrlangan}/{yuklangan}» ko'rinardi.
                  Filtr yo'q paytda bu «(100/100)» bo'lib chiqardi — hech narsa
                  aytmaydigan, ustiga-ustak pastdagi «bazada 800 ta» satriga
                  qarama-qarshi ko'rinadigan raqam. Endi ikkinchi son FAQAT
                  haqiqatan filtr ishlaganda chiqadi. */}
              <Users size={18} style={{ color: 'var(--blue)' }} /> Foydalanuvchilar ({usersFilterActive ? `${filteredUsers.length} / ${users.length}` : users.length})
            </div>
            {/* ⚠️ Kenglik qoidalari inline emas, CSS'da (`.admin-users-toolbar`).
                Inline `maxWidth` bilan qidiruv maydoni telefonda «Fam...» bo'lib
                siqilib qolardi: flex bola sifatida u cheksiz kichrayishi mumkin
                edi. Endi maydonning eng kichik kengligi bor va sig'masa qator
                O'RALADI — siqilmaydi. */}
            <div className="admin-row admin-users-toolbar">
              <div className="admin-search-wrap">
                <Search size={16} className="admin-search-icon" />
                <input
                  className="admin-search"
                  placeholder="Familiya, ism, ID, telefon yoki email..."
                  value={userSearch}
                  onChange={e => setUserSearch(e.target.value)}
                  // Enter — QO'LDA majburlash. 2026-08-29 dan u shartsiz
                  // ishlaydi: server natijasi endi ro'yxatni almashtirmay,
                  // unga QO'SHILADI, ya'ni Enter hech qachon ko'rinib turgan
                  // odamni yo'qotmaydi (avval aynan shu sabab shartli edi).
                  // Odatda buning hojati yo'q — avtomatik qidiruv o'zi
                  // ishlaydi; Enter esa "hoziroq, kutmasdan" degani.
                  onKeyDown={e => { if (e.key === 'Enter') searchUsersOnServer(); }}
                />
              </div>
              <select
                className="admin-select"
                value={subjectFilter}
                onChange={e => setSubjectFilter(e.target.value)}
                aria-label="Fan bo'yicha filtr"
                title="Yuklangan ro'yxatni fan bo'yicha filtrlash"
              >
                <option value="all">Barcha fanlar</option>
                {SUBJECTS.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                <option value="none">Fan belgilanmagan</option>
              </select>
              {/* 2026-08-29: bu tugma endi ZAXIRA. Ro'yxatda topilmasa panel
                  bazadan o'zi so'raydi (yuqoridagi avtomatik qidiruv effekti),
                  shuning uchun tugma faqat "kutmasdan, hoziroq" va "yana bir
                  bor urinib ko'r" holatlari uchun qoldi. */}
              {/* ⚠️ 2026-09-09 — ikonka-only qilindi. Uzun matn + lupa
                  ikonkasi bilan bu tugma telefonda IKKINCHI QIDIRUV MAYDONI
                  bo'lib ko'rinardi (yuqorida allaqachon lupali maydon bor) va
                  o'ziga alohida qator olardi. Vazifasi o'zgarmadi — yuqoridagi
                  izohda yozilganidek u zaxira yo'l; asosiy holatda qidiruv
                  bazaga o'zi chiqadi. Ikonka `Database` — lupa emas, aks
                  holda ikkita bir xil belgi yonma-yon turardi. */}
              <button className="btn btn-sm btn-outline admin-icon-btn" onClick={searchUsersOnServer} disabled={usersLoading || !userSearch.trim()} aria-label="Butun bazadan qidirish" title="Kutmasdan, hoziroq butun bazadan qidirish">
                <Database size={14} />
              </button>
              {/* Kesh ATAYLAB tozalanadi: admin «Yangilash» bosganda eng
                  yangi ma'lumotni so'ragan bo'ladi, keshdagi 10 daqiqalik
                  nusxa esa keyingi ochilishda yana o'sha eski holatni
                  qaytarib qo'yishi mumkin edi. Qidirilgan matnlar to'plami
                  ham shu yerda tozalanadi — «Yangilash» = "hammasini
                  boshidan", ya'ni eski qidiruv natijasi ushlab qolmasin. */}
              <button className="btn btn-sm btn-outline admin-icon-btn" onClick={() => { setUserSearch(''); serverSearchedRef.current.clear(); clearUserCache(); loadUsers({ force: true }); }} disabled={usersLoading} aria-label="Ro'yxatni yangilash" title="Ro'yxatni bazadan qayta yuklash">
                <RefreshCw size={14} className={usersLoading ? 'spin' : ''} />
              </button>
              <button className="btn btn-sm btn-outline" onClick={exportUsers} disabled={!filteredUsers.length} title="CSV faylga eksport">
                <Download size={14} /> CSV
              </button>
            </div>
          </div>

          {/* A-15 → 2026-08-20 da qayta yozildi.
              AVVAL bu satr HAR DOIM "Eng yangi N ta ko'rsatilmoqda" deb turardi
              — ya'ni ro'yxat to'liq bo'lgan holatda ham admin uni chala deb
              o'qirdi, chala bo'lganda esa qanchasi tushib qolganini bilmasdi.
              Endi ikki holat AJRATILADI, chunki qidiruvning ishonchliligi
              aynan shunga bog'liq: ro'yxat to'liq bo'lsa «topilmadi» = rostdan
              yo'q; chala bo'lsa «topilmadi» hech narsani isbotlamaydi. */}
          {!usersError && users.length > 0 && (
            <div className="admin-stats-indicator">
              <span>
                {usersTruncated
                  ? <>👥 Eng yangi <strong>{usersBaseCount}</strong> ta ko'rsatilmoqda{overview?.users ? <> · bazada <strong>{overview.users}</strong> ta</> : null}{userSearchServer ? <> · 🔎 <strong>+{users.length - usersBaseCount}</strong> ta bazadan topildi</> : null}</>
                  : <>✅ Bazadagi <strong>barcha {users.length}</strong> ta hisob yuklangan</>}
              </span>
              <span style={{ color: 'var(--text3)' }}>
                {subjectFilter !== 'all'
                  // Bu son BUTUN bazaning emas, faqat yuklangan ro'yxatning
                  // kesimi — aks holda admin uni fan bo'yicha jami deb o'qishi
                  // mumkin. Haqiqiy jami "Statistika" tabida.
                  ? <>Fan filtri faqat shu ro'yxat ichida — bazadagi jami son «Statistika» tabida</>
                  // 2026-08-29: ilgari bu yerda "«Bazadan qidirish» bilan
                  // toping" deb turardi — ya'ni to'g'ri natija adminning
                  // tugmani bosishini eslab qolishiga bog'liq edi. Endi
                  // qidiruv o'zi bazaga chiqadi, matn ham shuni aytadi.
                  // 2026-09-09: matndan «— familiya, ism, ID, telefon, email»
                  // qismi olib tashlandi. U qidiruv maydonining O'Z
                  // placeholder'ini so'zma-so'z takrorlardi (u ham roppa-rosa
                  // shu ro'yxat) va telefonda satrni ikki qatorga cho'zib,
                  // ro'yxatdan bir qator joy o'g'irlardi.
                  : <>Qidiruv butun bazani qamraydi</>}
              </span>
            </div>
          )}

          {/* 2026-08-29: bu yerda «Ro'yxat to'liq emas» ogohlantirish qutisi
              turardi. U OLIB TASHLANDI, chunki aytayotgan gapi endi YOLG'ON:
              qutining butun mazmuni "bu ro'yxatdagi qidiruv hammasini
              qamramaydi" edi, qidiruv esa endi server indeksi orqali butun
              bazaga chiqadi. Ro'yxatning o'zi chala ekani yuqoridagi bir
              qatorlik ko'rsatkichda qoladi — ogohlantirishga aylantirishning
              hojati yo'q, chunki undan kelib chiqadigan xato xulosa
              («bazada yo'q») endi mumkin emas. */}

          {usersError ? (
            <div className="admin-info-box admin-info-box--error">
              <div className="admin-info-title"><AlertCircle size={15} /> Foydalanuvchilarni o'qib bo'lmadi</div>
              <div className="admin-info-text">{usersError}</div>
              <button className="btn btn-outline" style={{ marginTop: 10 }} onClick={() => loadUsers({ force: true })}>
                <RefreshCw size={14} /> Qayta urinish
              </button>
            </div>
          ) : usersLoading && users.length === 0 ? (
            <div className="admin-empty"><div className="admin-empty-icon">👥</div><div className="admin-empty-text">Yuklanmoqda...</div></div>
          ) : users.length === 0 ? (
            <div className="admin-state-block">
              <div className="admin-empty-icon">👥</div>
              <div className="admin-empty-text">Foydalanuvchi topilmadi</div>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="glass-panel" style={{ padding: '40px', textAlign: 'center', color: 'var(--text3)' }}>
              {/* Matn qidiruv QAY DARAJADA bajarilganiga qarab o'zgaradi.
                  Bu farq muhim: «ro'yxatda yo'q» va «bazada yo'q» bir xil
                  gap emas, va admin ikkinchisini birinchisidan chiqarib
                  olmasligi kerak. Uch holat bor:
                    · ro'yxat to'liq → javob yakuniy;
                    · bu matn bazadan ham so'ralgan → javob yakuniy;
                    · hali so'ralmagan (yozilyapti / juda qisqa) → javob
                      HALI TAYYOR EMAS, shuni ochiq aytamiz. */}
              {!usersTruncated || serverSearchedRef.current.has(userSearch.trim().toLowerCase()) ? (
                <>
                  Bazada <strong>«{userSearch}»</strong> bo'yicha hech kim yo'q 🔍<br />
                  <span style={{ fontSize: 13 }}>
                    {usersTruncated ? 'Butun baza qidirildi' : `Barcha ${users.length} ta hisob tekshirildi`}
                  </span><br />
                </>
              ) : (
                <>
                  Ro'yxatda topilmadi — bazadan qidirilmoqda… 🔍<br />
                  <span style={{ fontSize: 13 }}>
                    {userSearch.trim().length < USER_AUTOSEARCH_MIN
                      ? `Kamida ${USER_AUTOSEARCH_MIN} ta belgi yozing`
                      : 'Bir soniya kuting yoki Enter bosing'}
                  </span><br />
                </>
              )}
              {/* Fan filtri yoqiqda "Butun bazadan qidirish" chalg'itadi —
                  u qidiruv MATNI bo'yicha ishlaydi, fan bo'yicha emas. */}
              {subjectFilter !== 'all' ? (
                <button className="btn btn-sm btn-outline" style={{ marginTop: 12 }} onClick={() => setSubjectFilter('all')}>
                  <X size={14} /> Fan filtrini tozalash
                </button>
              ) : (
                <button className="btn btn-sm btn-outline" style={{ marginTop: 12 }} onClick={searchUsersOnServer}>
                  <Search size={14} /> Yana bazadan qidirib ko'rish
                </button>
              )}
            </div>
          ) : (
            <div className="admin-stack-s">
              {filteredUsers.map((u) => {
                // B-3: obuna holati qatorning O'ZIDA ko'rinadi. Ilgari faqat
                // ⭐ bor edi — muddati o'tgan hisob ham "Pro" bo'lib turardi.
                const exp = u.premiumExpire ? new Date(u.premiumExpire) : null;
                const expired = exp && exp < new Date();
                // ⋮ menyusi ochiq qator SIBLING qatorlardan tepaga ko'tariladi.
                // Sababi `.admin-user-row:hover` dagi `transform` — u qatorni
                // STACKING CONTEXT ga aylantiradi va menyuning `z-index: 40`
                // qiymati o'sha qator ICHIDA qamalib qoladi. Natijada sichqoncha
                // ⋮ ustida turganda (bosgandan keyingi odatiy holat) pastdagi
                // qatorlarning ⋮ tugmalari ochilgan menyu USTIDA chizilardi.
                const menuOpen = userMenu?.id === u.id;
                return (
                <div key={u.id} className={`admin-user-row${menuOpen ? ' admin-user-row--menu-open' : ''}`}>
                  <button
                    className="admin-user-left"
                    onClick={() => setUserCard(u)}
                    aria-label={`${u.displayName || u.id} kartochkasini ochish`}
                  >
                    <div className="admin-user-avatar-sm">
                      {(u.displayName || u.email || u.phoneNumber || '?')[0].toUpperCase()}
                    </div>
                    <div className="admin-user-details">
                      <div className="admin-user-name-line">
                        <span className="admin-user-name-sm">{u.displayName || '—'}</span>
                        {u.shortId && <span className="admin-chip admin-chip--muted">{u.shortId}</span>}
                        {u.phoneVerified && (
                          <span className="admin-chip admin-chip--green" title="Telegram orqali tasdiqlangan telefon raqam">
                            ✓ TG
                          </span>
                        )}
                        {u.isPremium && (
                          <span className={`admin-chip ${expired ? 'admin-chip--red' : 'admin-chip--amber'}`}>
                            {expired ? 'PRO — MUDDATI TUGAGAN' : exp ? `PRO · ${exp.toLocaleDateString('uz-UZ')}` : 'PRO · MUDDATSIZ'}
                          </span>
                        )}
                        {u.role === 'admin' && <span className="admin-chip admin-chip--blue">ADMIN</span>}
                        {u.role === 'partner' && (
                          <span className="admin-chip" style={{ background: 'rgba(16,185,129,0.15)', color: 'var(--green)', border: '1px solid rgba(16,185,129,0.3)', fontWeight: 800 }}>
                            🤝 HAMKOR {u.partnerCode ? `(${u.partnerCode})` : ''}
                          </span>
                        )}
                      </div>
                      <div className="admin-user-subtext">
                        {formatAdminUserIdentity(u)}
                        {/* Fan — platformadagi har bir foydalanuvchi o'qituvchi,
                            shuning uchun bu ism/telefondan keyingi eng foydali
                            belgi. Bo'sh bo'lsa = onboarding tugallanmagan. */}
                        {subjectName(u.subject)
                          ? <> · {subjectName(u.subject)}</>
                          : <span style={{ color: 'var(--text3)', opacity: 0.7 }}> · fan yo'q</span>}
                        {u.lastActiveAt && (
                          <span style={{ color: 'var(--text3)' }}>
                            {' · 🕒 '}
                            {(() => {
                              const d = new Date(u.lastActiveAt);
                              const now = new Date();
                              const diffMs = now - d;
                              const diffMin = Math.floor(diffMs / 60000);
                              const diffH = Math.floor(diffMs / 3600000);
                              const diffD = Math.floor(diffMs / 86400000);
                              if (diffMin < 1) return 'hozir';
                              if (diffMin < 60) return `${diffMin} daqiqa oldin`;
                              if (diffH < 24) return `${diffH} soat oldin`;
                              if (diffD < 7) return `${diffD} kun oldin`;
                              return d.toLocaleDateString('uz-UZ');
                            })()}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                  <div className="admin-user-actions-sm admin-menu-wrap">
                    <button
                      onClick={e => toggleUserMenu(u.id, e.currentTarget)}
                      className={`action-btn-sm${menuOpen ? ' menu-open' : ''}`}
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                      aria-label={`${u.displayName || u.id} — amallar menyusi`}
                      title="Amallar"
                    >
                      <MoreVertical size={16} />
                    </button>

                    {menuOpen && (
                      <div className={`admin-menu${userMenu.up ? ' admin-menu--up' : ''}`} role="menu">
                        <button
                          role="menuitem"
                          className="admin-menu-item"
                          onClick={() => runUserAction(() => togglePremium(u.id, u.isPremium))}
                        >
                          <Crown size={15} style={{ color: 'var(--amber)', flexShrink: 0 }} />
                          {u.isPremium ? 'Pro statusini bekor qilish' : 'Pro statusini berish'}
                        </button>

                        <button
                          role="menuitem"
                          className="admin-menu-item"
                          onClick={() => runUserAction(() => handleManageRole(u))}
                        >
                          <Shield size={15} style={{ color: u.role === 'admin' ? 'var(--blue)' : u.role === 'partner' ? 'var(--green)' : 'var(--text3)', flexShrink: 0 }} />
                          <span>
                            Rolni boshqarish
                            <span className="admin-menu-hint">Joriy: {u.role === 'admin' ? 'Admin' : u.role === 'partner' ? 'Hamkor' : 'Foydalanuvchi'}</span>
                          </span>
                        </button>

                        <button
                          role="menuitem"
                          className="admin-menu-item"
                          onClick={() => runUserAction(() => handleResetPassword(u))}
                        >
                          <KeyRound size={15} style={{ color: 'var(--text3)', flexShrink: 0 }} />
                          <span>
                            Parolni tiklash
                            <span className="admin-menu-hint">Vaqtinchalik parol beriladi</span>
                          </span>
                        </button>

                        <div className="admin-menu-sep" />

                        <button
                          role="menuitem"
                          className="admin-menu-item admin-menu-item--danger"
                          onClick={() => runUserAction(() => handleDeleteUser(u.id, u.email || u.phoneNumber))}
                        >
                          <Trash2 size={15} style={{ flexShrink: 0 }} />
                          Foydalanuvchini o'chirish
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'stats' && (
        <div className="admin-stack-l">
          {/* ── Platforma umumiy ko'rsatkichlari ── */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div className="admin-section-title admin-section-title--flush"><BarChart3 size={18} style={{ color: 'var(--blue)' }} /> Platforma ko'rsatkichlari</div>
            <button className="btn btn-sm btn-outline" onClick={loadOverview} disabled={overviewLoading}>
              <RefreshCw size={14} className={overviewLoading ? 'spin' : ''} /> {overviewLoading ? 'Yangilanmoqda...' : 'Yangilash'}
            </button>
          </div>
          {/* D-5: statistika tabida xato holati umuman yo'q edi — barcha
              raqamlar jimgina «—» bo'lib qolardi */}
          {overviewError && (
            <div className="admin-info-box admin-info-box--error">
              <div className="admin-info-title"><AlertCircle size={15} /> Ko'rsatkichlarni o'qib bo'lmadi</div>
              <div className="admin-info-text">{overviewError}</div>
            </div>
          )}
          <div className="admin-stats-grid">
            {/* A-3: yagona JONLI ko'rsatkich — qolganlari kunlik cron'dan */}
            <div className="stat-box glass-panel">
              <div className="stat-box-val admin-live" style={{ color: 'var(--green)' }}>
                {liveActive ?? '—'}
              </div>
              <div className="stat-box-lbl">So'nggi 15 daqiqada faol</div>
            </div>
            <div className="stat-box glass-panel">
              <div className="stat-box-val" style={{ color: 'var(--blue)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><Users size={18} /> {overview?.users ?? '—'}</div>
              <div className="stat-box-lbl">Foydalanuvchilar</div>
            </div>
            <div className="stat-box glass-panel">
              <div className="stat-box-val" style={{ color: 'var(--amber)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><Crown size={18} /> {overview?.premium ?? '—'}</div>
              <div className="stat-box-lbl">Pro</div>
            </div>
            <div className="stat-box glass-panel">
              <div className="stat-box-val" style={{ color: 'var(--green)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><Database size={18} /> {overview?.questions ?? '—'}</div>
              <div className="stat-box-lbl">Savollar</div>
            </div>
            <div className="stat-box glass-panel">
              <div className="stat-box-val" style={{ color: 'var(--accent2)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>🔗 {overview?.referrals ?? '—'}</div>
              <div className="stat-box-lbl">Referrallar</div>
            </div>
          </div>

          {/* ── Kunlik faollik (metrics kolleksiyasi) ──────────────────────
              Manba: api/cron-daily.js har kuni 11:00 (Toshkent) da bir hujjat
              yozadi. Shu paytgacha "kecha nechta odam kirdi?" degan savolga
              javob beradigan joy umuman yo'q edi. */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
            <div className="admin-section-title admin-section-title--flush">
              <Activity size={18} style={{ color: 'var(--blue)' }} /> Kunlik faollik
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                className="btn btn-sm btn-outline"
                onClick={handleRebuildLeaderboard}
                disabled={lbRebuilding}
                title="Umumiy Top-50 va barcha 30 ta fan ligasini (settings/leaderboard) hoziroq qayta yig'ish"
              >
                <Trophy size={14} className={lbRebuilding ? 'spin' : ''} style={{ color: 'var(--amber)' }} />{' '}
                {lbRebuilding ? 'Yangilanmoqda...' : 'Reytingni yangilash (30 fan)'}
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={handleTriggerCronDaily}
                disabled={cronTriggering}
                title="Kunlik cron-daily vazifasini hoziroq qo'lda ishga tushirish"
              >
                <Zap size={14} className={cronTriggering ? 'spin' : ''} /> {cronTriggering ? 'Ishga tushirilmoqda...' : "Cron'ni hozir ishga tushirish"}
              </button>
              <button className="btn btn-sm btn-outline" onClick={() => loadMetrics({ force: true })} disabled={metricsLoading}>
                <RefreshCw size={14} className={metricsLoading ? 'spin' : ''} /> {metricsLoading ? 'Yuklanmoqda...' : 'Yangilash'}
              </button>
            </div>
          </div>

          {/* ── Cron holati (2026-08-19) ────────────────────────────────────
              NEGA: 11 ta hisob qisqa ID'siz qolgani aniqlanganda ma'lum
              bo'ldiki, ularni to'ldirishi kerak bo'lgan kunlik cron BIRON
              MARTA ishlamagan. Panel esa buni "hali ma'lumot yig'ilmagan,
              ertaga paydo bo'ladi" deb ko'rsatib turardi — ya'ni o'lik
              tizim odatiy kutishga o'xshardi. Endi holat AYTIB beriladi.
              Manba: `meta/cronHealth` (api/_shared.js `cronHeartbeat`). */}
          {(() => {
            if (cronHealth === undefined) return null;   // o'qilmagan — jim turamiz
            const d = cronHealth?.daily || null;
            const started = d?.startedAt ? new Date(d.startedAt) : null;
            const finished = d?.finishedAt ? new Date(d.finishedAt) : null;
            const fmt = (x) => (x ? x.toLocaleString('uz-UZ') : '—');

            if (!started) return (
              <div className="admin-info-box admin-info-box--error">
                <div className="admin-info-title"><AlertTriangle size={15} /> Kunlik cron ishlamayapti</div>
                <div className="admin-info-text">
                  <code>/api/cron-daily</code> hech qachon muvaffaqiyatli chaqirilmagan.
                  Eng ehtimolli sabab — Vercel loyihasida <code>CRON_SECRET</code> env
                  o'zgaruvchisi yo'q: usiz Vercel <code>Authorization</code> sarlavhasini
                  qo'shmaydi va endpoint 401 qaytaradi.
                  <br />
                  Oqibati: muddati o'tgan Pro obunalar bekor qilinmaydi, ID'siz qolgan
                  hisoblarga qisqa ID berilmaydi, kunlik ko'rsatkichlar va reyting
                  yozilmaydi.
                  <div style={{ marginTop: 12 }}>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={handleTriggerCronDaily}
                      disabled={cronTriggering}
                      style={{ fontSize: 13 }}
                    >
                      <Zap size={14} className={cronTriggering ? 'spin' : ''} />
                      {cronTriggering ? 'Ishga tushirilmoqda...' : "Hozir sinab ko'rish (Qo'lda ishga tushirish)"}
                    </button>
                  </div>
                </div>
              </div>
            );

            if (!finished || finished < started) return (
              <div className="admin-info-box admin-info-box--warn">
                <div className="admin-info-title"><AlertTriangle size={15} /> Cron yarim yo'lda uzilgan</div>
                <div className="admin-info-text">
                  Oxirgi yurish {fmt(started)} da boshlangan, lekin tugamagan —
                  ehtimol 60 soniyalik funksiya limitiga urilgan. Ba'zi ishlar
                  (ID to'ldirish, obuna muddati) bajarilmay qolgan bo'lishi mumkin.
                </div>
              </div>
            );

            const ageH = (Date.now() - started.getTime()) / 3600000;
            if (ageH > 36) return (
              <div className="admin-info-box admin-info-box--warn">
                <div className="admin-info-title"><AlertTriangle size={15} /> Cron {Math.floor(ageH / 24)} kundan beri ishlamadi</div>
                <div className="admin-info-text">Oxirgi muvaffaqiyatli yurish: {fmt(finished)}.</div>
              </div>
            );

            const rem = cronHealth?.reminder || null;
            const remStarted = rem?.startedAt ? new Date(rem.startedAt) : null;
            const remFinished = rem?.finishedAt ? new Date(rem.finishedAt) : null;
            const remAgeH = remStarted ? (Date.now() - remStarted.getTime()) / 3600000 : null;
            const remLine = remStarted ? (
              !remFinished || remFinished < remStarted ? (
                <div className="admin-info-text" style={{ color: 'var(--amber)', display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                  <AlertTriangle size={14} /> Kechki eslatma cron (19:00): {fmt(remStarted)} da boshlangan, lekin uzilib qolgan
                </div>
              ) : remAgeH > 36 ? (
                <div className="admin-info-text" style={{ color: 'var(--amber)', display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                  <AlertTriangle size={14} /> Kechki eslatma cron (19:00): {Math.floor(remAgeH / 24)} kundan beri ishlamadi (oxirgi: {fmt(remFinished)})
                </div>
              ) : (
                <div className="admin-info-text" style={{ color: 'var(--text3)', display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                  <CheckCircle2 size={14} style={{ color: 'var(--green)' }} />
                  Kechki eslatma cron (19:00): {fmt(remFinished)} · {rem.errors ? `${rem.errors} ta xato` : 'xatosiz'}
                  {rem.sent != null ? ` · ${rem.sent} ta push yuborildi` : ''}
                </div>
              )
            ) : (
              <div className="admin-info-text" style={{ color: 'var(--text3)', marginTop: 4 }}>
                ℹ️ Kechki eslatma cron (<code>/api/cron-reminder</code>, 19:00): hali yozuv yo&apos;q
              </div>
            );

            return (
              <div>
                <div className="admin-info-text" style={{ color: 'var(--text3)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={14} style={{ color: 'var(--green)' }} />
                  Kunlik cron (14:00): {fmt(finished)} · {d.errors ? `${d.errors} ta xato` : 'xatosiz'}
                  {d.shortIdsAssigned ? ` · ${d.shortIdsAssigned} ta ID to'ldirildi` : ''}
                </div>
                {remLine}
              </div>
            );
          })()}

          {/* ── Telegram Tasdiqlash Boti holati va 1-bosishda ulash ── */}
          <div className="admin-info-box" style={{ marginTop: 12 }}>
            <div className="admin-row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div>
                <div className="admin-info-title">
                  🤖 Telegram telefon tasdiqlash va parol tiklash boti
                </div>
                <div className="admin-info-text" style={{ marginTop: 4 }}>
                  {tgBotInfo === undefined ? (
                    'Bot holati tekshirilmoqda...'
                  ) : tgBotInfo?.configured === false ? (
                    <>
                      <code>TELEGRAM_AUTH_BOT_TOKEN</code> hali Vercel Environment Variables ichiga qo&apos;shilmagan.
                      @BotFather orqali bot ochib, tokenni Vercel&apos;ga qo&apos;shing va shu yerdagi tugmani bosing.
                    </>
                  ) : tgBotInfo?.webhookUrl ? (
                    <>
                      Faol: <strong>@{tgBotInfo.botUsername}</strong> · Webhook ulangan ✅
                      {tgBotInfo.lastErrorMessage ? ` · Oxirgi ogohlantirish: ${tgBotInfo.lastErrorMessage}` : ''}
                    </>
                  ) : (
                    <>
                      Bot topildi: <strong>@{tgBotInfo?.botUsername || '—'}</strong> · Webhook hali ulanmagan!
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={handleConnectTelegramAuthBot}
                disabled={tgBotConnecting}
              >
                {tgBotConnecting ? 'Ulanmoqda...' : (tgBotInfo?.webhookUrl ? '🔄 Webhookni yangilash' : '🤖 Telegram Tasdiqlash Botini Ulash')}
              </button>
            </div>
          </div>

          {metricsError ? (
            <div className="admin-info-box admin-info-box--error">
              <div className="admin-info-title"><AlertCircle size={15} /> Faollik tarixini o'qib bo'lmadi</div>
              <div className="admin-info-text">{metricsError}</div>
            </div>
          ) : metricsLoading && metrics.length === 0 ? (
            <div className="admin-empty"><div className="admin-empty-icon">📈</div><div className="admin-empty-text">Yuklanmoqda...</div></div>
          ) : metrics.length === 0 ? (
            <div className="admin-info-box">
              <div className="admin-info-title"><Info size={15} /> Hali ma'lumot yig'ilmagan</div>
              <div className="admin-info-text">
                {/* ⚠️ Bu matn AVVAL shartsiz "ertaga paydo bo'ladi" derdi — cron
                    umuman ishlamayotganda ham. Endi sabab yuqoridagi holat
                    qutisida turadi, bu yerda faqat kutilayotgan holat. */}
                Har kun bitta qator qo'shiladi: jami, Pro, kunlik va haftalik faol
                foydalanuvchilar. Yozuvni kunlik cron (soat 14:00, Toshkent) qo'shadi —
                uning holati yuqorida ko'rsatilgan.
              </div>
            </div>
          ) : (
            <>
              {/* ── Konversiya voronkasi (eng so'nggi kun) ──────────────────
                  Auditda aniqlangan bo'shliq: panel faqat "jami" va "Pro"
                  raqamlarini ko'rsatardi, ya'ni "qayerda odam yo'qolyapti?"
                  degan savolga javob yo'q edi. Voronka aynan shuni ko'rsatadi:
                  ro'yxatdan o'tdi → testni boshladi → to'ladi. */}
              {(() => {
                const m = metrics[0];
                if (!m || !m.total) return null;
                const pct = (n) => (n == null ? '—' : `${Math.round((n / m.total) * 100)}%`);
                const steps = [
                  { label: "Ro'yxatdan o'tgan", val: m.total, hint: 'jami hisoblar' },
                  { label: 'Testni boshlagan', val: m.activated, hint: 'kamida bir marta javob bergan' },
                  { label: 'Haftalik faol', val: m.wau, hint: "so'nggi 7 kunda yechgan" },
                  { label: "Pul to'lagan", val: m.paidActive, hint: 'promo/admin Pro hisobga olinmagan' },
                ];
                return (
                  <div className="glass-panel" style={{ padding: 20 }}>
                    <div className="admin-info-text" style={{ marginBottom: 12 }}>
                      <strong>{m.id}</strong> holatiga ko'ra voronka:
                    </div>
                    <div className="admin-stats-grid">
                      {steps.map(s => (
                        <div key={s.label} className="stat-box">
                          <div className="stat-box-val" style={{ color: 'var(--blue)' }}>
                            {s.val ?? '—'}
                            <span style={{ fontSize: '0.6em', color: 'var(--text3)', marginLeft: 6 }}>{pct(s.val)}</span>
                          </div>
                          <div className="stat-box-lbl">{s.label}</div>
                          <div className="stat-box-lbl" style={{ color: 'var(--text3)', fontSize: '0.85em' }}>{s.hint}</div>
                        </div>
                      ))}
                    </div>
                    {/* ── TUSHUM, SO'MDA (ADMIN UX AUDIT 2026-08-18, A-2) ──
                        Ilgari bu yerda faqat TRANZAKSIYALAR SONI ko'rsatilardi
                        (`.count()`), ya'ni 12 ta to'lov 12 x 29 000 ham,
                        12 x 199 000 ham bo'lishi mumkin edi — panel farqni
                        ko'rsatmasdi. Endi cron summani ham yozadi. */}
                    {(m.paymentsSumToday != null || m.paymentsSum30d != null) && (
                      <div className="admin-stats-grid" style={{ marginTop: 14 }}>
                        <div className="stat-box">
                          <div className="stat-box-val" style={{ color: 'var(--green)' }}>
                            {(m.paymentsSumToday ?? 0).toLocaleString('uz-UZ')}
                          </div>
                          <div className="stat-box-lbl">Bugungi tushum, so'm</div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-box-val" style={{ color: 'var(--green)' }}>
                            {(m.paymentsSum30d ?? 0).toLocaleString('uz-UZ')}
                          </div>
                          <div className="stat-box-lbl">30 kunlik tushum, so'm</div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-box-val">
                            {m.paymentsSum30d && (m.paymentsCount30d || m.paidActive)
                              ? Math.round(m.paymentsSum30d / (m.paymentsCount30d || m.paidActive)).toLocaleString('uz-UZ')
                              : '—'}
                          </div>
                          <div className="stat-box-lbl">O'rtacha chek, so'm</div>
                        </div>
                      </div>
                    )}
                    {/* ── Push kanali (2026-08-19) ────────────────────────
                        NEGA: 357 hisobning hech birida token yo'q edi va buni
                        ko'rsatadigan joy yo'q edi — eslatma tizimi jimgina
                        o'lik turardi. Uch raqam sababni ajratadi:
                        «so'ralmagan» ko'p → oyna chiqmayapti; «bloklangan»
                        ko'p → ruxsat berilmayapti (Play ilovasida
                        bildirishnoma delegatsiyasi yoqilmagan bo'lishi
                        mumkin); «ruxsat bor, token yo'q» → getToken yiqilyapti
                        (sabab `users/{uid}.pushLastError` da). */}
                    {m.pushTokens != null && (
                      <div className="admin-stats-grid" style={{ marginTop: 14 }}>
                        <div className="stat-box">
                          <div className="stat-box-val" style={{ color: m.pushTokens ? 'var(--green)' : 'var(--red)' }}>
                            {m.pushTokens}
                          </div>
                          <div className="stat-box-lbl">Push tokeni bor</div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-box-val" style={{ color: 'var(--amber)' }}>{m.pushDenied ?? 0}</div>
                          <div className="stat-box-lbl">Ruxsat bloklangan</div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-box-val" style={{ color: 'var(--text3)' }}>{m.pushUnasked ?? 0}</div>
                          <div className="stat-box-lbl">Hali so'ralmagan</div>
                        </div>
                        <div className="stat-box">
                          <div className="stat-box-val" style={{ color: 'var(--text3)' }}>{m.pushUnknown ?? 0}</div>
                          <div className="stat-box-lbl">Holati noma'lum</div>
                        </div>
                      </div>
                    )}
                    {m.paymentsTotal != null && (
                      <div className="admin-info-text" style={{ marginTop: 12 }}>
                        Jami to'lovlar (soni): <strong>{m.paymentsTotal}</strong>
                        {m.paymentsToday ? <> · so'nggi 24 soatda <strong>{m.paymentsToday}</strong></> : null}
                        {m.paymentsSum30d == null && (
                          <><br /><span style={{ color: 'var(--text3)' }}>
                            So'mdagi tushum ertangi cron'dan keyin paydo bo'ladi.
                          </span></>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="glass-panel" style={{ padding: 20 }}>
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        {['Sana', 'Jami', 'Pro', "To'lagan", 'Kunlik faol', 'Haftalik faol', 'Yangi'].map(h => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {metrics.map(m => (
                        <tr key={m.id}>
                          <td>{m.id}</td>
                          <td>{m.total ?? '—'}</td>
                          <td>{m.premium ?? '—'}</td>
                          <td>{m.paidActive ?? '—'}</td>
                          <td><strong>{m.dau ?? '—'}</strong></td>
                          <td>{m.wau ?? '—'}</td>
                          <td>{m.newToday ? `+${m.newToday}` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="admin-info-text" style={{ marginTop: 10 }}>
                  «Kunlik faol» — oxirgi 24 soatda test yechgan odamlar soni
                  (<code>userStats.lastActiveAt</code>). Ro'yxatdan o'tib hech narsa qilmagan
                  hisoblar bu ustunga tushmaydi. «To'lagan» — <code>premiumPlan == 'paid'</code>,
                  ya'ni promo yoki admin qo'lda bergan Pro bu ustunga kirmaydi.
                </div>
              </div>
            </>
          )}

          {/* ── Fan bo'yicha o'qituvchilar ── */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
            <div className="admin-section-title admin-section-title--flush">
              <Users size={18} style={{ color: 'var(--blue)' }} /> Fan bo'yicha o'qituvchilar
            </div>
            <button className="btn btn-sm btn-outline" onClick={loadSubjectStats} disabled={subjectStatsLoading}>
              <RefreshCw size={14} className={subjectStatsLoading ? 'spin' : ''} /> {subjectStatsLoading ? 'Sanalmoqda...' : 'Yangilash'}
            </button>
          </div>

          {subjectStatsError ? (
            <div className="admin-info-box admin-info-box--error">
              <div className="admin-info-title"><AlertCircle size={15} /> Fan kesimini o'qib bo'lmadi</div>
              <div className="admin-info-text">{subjectStatsError}</div>
              <button className="btn btn-outline" style={{ marginTop: 10 }} onClick={loadSubjectStats}>
                <RefreshCw size={14} /> Qayta urinish
              </button>
            </div>
          ) : subjectStatsLoading && !subjectStats ? (
            <div className="admin-empty"><div className="admin-empty-icon">📊</div><div className="admin-empty-text">Fanlar sanalmoqda...</div></div>
          ) : subjectStats ? (
            <div className="glass-panel" style={{ padding: 20 }}>
              <div className="admin-subject-list">
                {subjectRows.map(r => (
                  <div key={r.id} className="admin-subject-row">
                    <div className="admin-subject-head">
                      <span className="admin-subject-name">{r.name}</span>
                      <span className="admin-subject-count">
                        {r.failed ? '—' : <>{r.total.toLocaleString()} ta</>}
                        {!r.failed && r.sharePct > 0 && <span className="admin-subject-share"> · {r.sharePct}%</span>}
                      </span>
                    </div>
                    <div className="admin-subject-bar">
                      <div className="admin-subject-bar-fill" style={{ width: `${r.barPct}%` }} />
                    </div>
                    <div className="admin-subject-meta">
                      <span>Pro: <strong>{r.premium.toLocaleString()}</strong>{r.proPct !== null && ` (${r.proPct}%)`}</span>
                      <span>Savol: <strong>{r.questions != null ? r.questions.toLocaleString() : '—'}</strong></span>
                      {r.perUser !== null && <span>{r.perUser.toFixed(1)} savol/kishi</span>}
                      {r.needsContent && (
                        <span className="admin-chip admin-chip--amber">⚠️ Savol yetishmaydi</span>
                      )}
                      {r.failed && <span className="admin-chip admin-chip--red">so'rov yiqildi</span>}
                    </div>
                  </div>
                ))}

                {/* Onboardingni tugatmaganlar. Nolga teng bo'lsa ko'rsatilmaydi. */}
                {subjectStats.unknown > 0 && (
                  <div className="admin-subject-row admin-subject-row--muted">
                    <div className="admin-subject-head">
                      <span className="admin-subject-name">Fan belgilanmagan</span>
                      <span className="admin-subject-count">{subjectStats.unknown.toLocaleString()} ta</span>
                    </div>
                    <div className="admin-subject-meta">
                      <span>Onboardingni tugatmagan yoki profilda fan tanlamagan hisoblar</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="admin-subject-note">
                {/* Ikkala ogohlantirish ham raqamlarni noto'g'ri o'qishdan saqlaydi. */}
                <div>
                  «Savol» ustuni <strong>«Yangilanishni yuborish»</strong> tugmasi oxirgi bosilgandagi holat —
                  savol qo'shgandan keyin uni bosmasangiz, bu yerdagi son ham, foydalanuvchidagi badge ham eskiradi.
                </div>
                <div style={{ marginTop: 6 }}>
                  «Pro» — <code>isPremium</code> bayrog'i bo'yicha, ya'ni <strong>muddati tugaganlar ham</strong> shu songa kiradi.
                  Kim, qachongacha va qaysi tarifda ekani —{' '}
                  <button
                    type="button"
                    className="admin-link-btn"
                    onClick={() => setTab('premium')}
                  >
                    «Pro obunachilar» bo'limida
                  </button>.
                </div>
                {subjectStats.totalUsers != null && (
                  <div style={{ marginTop: 6 }}>
                    Jami <strong>{subjectStats.totalUsers.toLocaleString()}</strong> foydalanuvchi ·
                    oxirgi sanoq {subjectStats.updatedAt.toLocaleTimeString('uz-UZ')}
                  </div>
                )}
              </div>
            </div>
          ) : null}

          <div className="admin-section-title" style={{ marginTop: 8 }}><MessageCircle size={18} style={{ color: 'var(--amber)' }} /> E'tirozlar statistikasi</div>
          <div className="admin-stats-grid">
            <div className="stat-box glass-panel">
              <div className="stat-box-val">{totalObjections}</div>
              <div className="stat-box-lbl">Jami E'tirozlar</div>
            </div>
            <div className="stat-box glass-panel">
              <div className="stat-box-val" style={{ color: 'var(--amber)' }}>{unsolvedCount}</div>
              <div className="stat-box-lbl">Kutmoqda</div>
            </div>
            <div className="stat-box glass-panel">
              <div className="stat-box-val" style={{ color: 'var(--green)' }}>{solvedCount}</div>
              <div className="stat-box-lbl">Hal qilingan</div>
            </div>
            <div className="stat-box glass-panel">
              <div className="stat-box-val" style={{ color: 'var(--blue)' }}>
                {totalObjections > 0 ? Math.round((solvedCount / totalObjections) * 100) : 0}%
              </div>
              <div className="stat-box-lbl">Hal qilish darajasi</div>
            </div>
          </div>

          <div className="glass-panel" style={{ padding: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: objTopicRows ? 16 : 0 }}>
              <div>
                <div style={{ fontWeight: '700', fontSize: 'var(--fs-xl)', color: 'var(--text)' }}>
                  Ochiq e&apos;tirozlar — fan va mavzu kesimida
                </div>
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2 }}>
                  Kvotani tejash uchun faqat ochiq (<code>solved == false</code>) e&apos;tirozlar va faqat so&apos;rov bo&apos;yicha hisoblanadi
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={loadObjTopicBreakdown}
                disabled={objTopicLoading}
              >
                <RefreshCw size={13} className={objTopicLoading ? 'spin' : ''} />{' '}
                {objTopicLoading ? 'Yuklanmoqda...' : (objTopicRows ? 'Yangilash' : "Kesimni ko'rsatish")}
              </button>
            </div>
            {objTopicRows && (
              objTopicRows.rows.length === 0 ? (
                <div className="admin-info-text" style={{ color: 'var(--green)', fontWeight: 600 }}>
                  🎉 Hozircha ochiq e&apos;tirozlar yo&apos;q!
                </div>
              ) : (
                objTopicRows.rows.map(({ topic, count, pct }) => (
                  <div key={topic} style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
                    <div style={{ minWidth: '140px', fontSize: 'var(--fs-md)', color: 'var(--text2)', fontWeight: '500', flex: '0 0 auto' }}>{topic}</div>
                    <div style={{ flex: 1, height: '8px', background: 'var(--bg3)', borderRadius: '4px', overflow: 'hidden' }}>
                      <div style={{ width: `${pct}%`, height: '100%', background: 'var(--blue)', borderRadius: '4px', transition: 'width 0.6s ease' }} />
                    </div>
                    <div style={{ minWidth: '50px', textAlign: 'right', fontSize: 'var(--fs-md)', fontWeight: '700', color: 'var(--text2)' }}>{count} ta</div>
                  </div>
                ))
              )
            )}
          </div>
        </div>
      )}

      {tab === 'tariffs' && (
        <div className="admin-stack-l">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div className="admin-section-title"><Zap size={18} style={{ color: 'var(--amber)' }} /> Pro Tariflar</div>
            <button className="btn btn-primary" onClick={() => { setIsAddingTariff(true); setEditingTariff(null); setNewTariff({ id: '', name: '', price: 0, durationMonths: 1 }); }}>
              <Plus size={14} /> Yangi tarif
            </button>
          </div>

          <div className="admin-stack">
            {tariffs.map((t) => (
              <div key={t.id} className="admin-tariff-card">
                <div className="admin-tariff-info">
                  <div className="admin-tariff-name">{t.name}</div>
                  <div className="admin-tariff-details">{t.id} · {t.durationMonths === 999 ? 'Cheksiz' : `${t.durationMonths} oy`}</div>
                </div>
                <div className="admin-tariff-price">{new Intl.NumberFormat('uz-UZ').format(t.price)} so'm</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-sm btn-outline" onClick={() => { setEditingTariff(t); setNewTariff({...t}); setIsAddingTariff(true); }}><Edit3 size={14} /></button>
                  <button className="btn btn-sm btn-outline admin-btn-danger" onClick={() => handleDeleteTariff(t.id)}><Trash2 size={14} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'notifications' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          {/* Yangi bildirishnoma yuborish formasi */}
          <div className="glass-panel" style={{ padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
              <div style={{ fontSize: 'var(--fs-2xl)', fontWeight: '700', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Send size={20} style={{ color: 'var(--blue)' }} /> Yangi Bildirishnoma / Kampaniya
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[
                  {
                    label: '🎁 Chegirma aksiyasi',
                    mode: 'non_pro',
                    type: 'warning',
                    title: '🎁 Pro obunaga maxsus chegirma!',
                    message: "Attestatsiyaga to'liq tayyorlanish uchun bugun Pro obunani maxsus chegirma bilan faollashtiring — barcha mavzular va 100 ballik real imtihon rejimi darhol ochiladi!",
                  },
                  {
                    label: "📚 Fan savollari qo'shildi",
                    mode: 'subject',
                    type: 'success',
                    title: "📚 Faningizga yangi savollar qo'shildi!",
                    message: "Sizning faningiz bo'yicha yangi attestatsiya savollari va ilmiy izohlar bazaga yuklandi. Hoziroq test bo'limiga kirib o'z bilimingizni sinab ko'ring!",
                  },
                  {
                    label: '⏳ Obuna uzaytirish',
                    mode: 'expiring_pro',
                    type: 'warning',
                    title: '⏳ Pro obunangiz yakunlanmoqda',
                    message: "Kunlik zanjiringiz va xatolar ustida ishlash tizimi to'xtab qolmasligi uchun Pro obunangizni oldindan qulay tarifda uzaytiring!",
                  },
                  {
                    label: '🔥 Attestatsiya marafoni',
                    mode: 'all',
                    type: 'info',
                    title: '🔥 Haftalik diagnostika sinovidan o‘ting!',
                    message: "Imtihongacha tayyorgarlik darajangizni aniqlash uchun 50 savollik real attestatsiya simulyatorida kuchingizni sinab ko'ring!",
                  },
                ].map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => {
                      setNotifTargetMode(tpl.mode);
                      setNewNotif((prev) => ({
                        ...prev,
                        title: tpl.title,
                        message: tpl.message,
                        type: tpl.type,
                        targetUser: 'all',
                      }));
                    }}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '16px' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', gridColumn: 'span 2' }}>
                <label className="admin-label">Sarlavha</label>
                <input 
                  className="modal-input" 
                  placeholder="Masalan: 🎉 Yangi imtihon bo'limi qo'shildi!" 
                  value={newNotif.title} 
                  onChange={e => setNewNotif({...newNotif, title: e.target.value})} 
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', gridColumn: 'span 2' }}>
                <label className="admin-label">Xabar matni</label>
                <textarea 
                  className="modal-input" 
                  style={{ minHeight: '80px' }}
                  placeholder="Xabar mazmunini batafsil yozing..." 
                  value={newNotif.message} 
                  onChange={e => setNewNotif({...newNotif, message: e.target.value})} 
                />
              </div>

              <div className="admin-form-row">
                <label className="admin-label">Xabar turi</label>
                <select 
                  className="modal-input" 
                  value={newNotif.type} 
                  onChange={e => setNewNotif({...newNotif, type: e.target.value})}
                >
                  <option value="info">ℹ️ Ma&apos;lumot (Info - Ko&apos;k)</option>
                  <option value="success">✅ Muvaffaqiyat (Success - Yashil)</option>
                  <option value="warning">⚠️ Aksiya / Eslatma (Warning - Sariq)</option>
                </select>
              </div>

              <div className="admin-form-row">
                <label className="admin-label">Auditoriya (Segment)</label>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {[
                    { key: 'all', label: '👥 Barchaga' },
                    { key: 'non_pro', label: '🎁 Bepul / Sinov' },
                    { key: 'pro', label: '👑 Faqat Pro' },
                    { key: 'expiring_pro', label: '⏳ Tugayotgan Pro' },
                    { key: 'subject', label: '📘 Fan bo‘yicha' },
                    { key: 'single', label: '👤 Bitta kishiga' },
                  ].map((seg) => (
                    <button
                      key={seg.key}
                      type="button"
                      className={`btn btn-sm ${notifTargetMode === seg.key ? 'btn-primary' : 'btn-outline'}`}
                      onClick={() => {
                        setNotifTargetMode(seg.key);
                        if (seg.key === 'single') {
                          const firstId = users[0]?.id || '';
                          setNewNotif({ ...newNotif, targetUser: firstId || 'pick' });
                        } else {
                          setNewNotif({ ...newNotif, targetUser: 'all' });
                          setNotifUserQuery('');
                        }
                      }}
                    >
                      {seg.label}
                    </button>
                  ))}
                </div>

                {notifTargetMode === 'subject' && (
                  <div style={{ marginTop: 8 }}>
                    <select
                      className="modal-input"
                      value={notifSubject}
                      onChange={(e) => setNotifSubject(e.target.value)}
                      aria-label="Qabul qiluvchi fan"
                    >
                      {SUBJECTS.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                {notifTargetMode === 'single' && (() => {
                  const chosen = users.find(u => u.id === newNotif.targetUser);
                  const candidates = notifUserQuery.trim()
                    ? users.filter(u => matchesUserSearch(u, notifUserQuery)).slice(0, 8)
                    : users.slice(0, 6);
                  return (
                    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="modal-input"
                          placeholder="Ism, telefon, ID (A0001) yozib Enter bosing..."
                          value={notifUserQuery}
                          onChange={e => setNotifUserQuery(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter' && notifUserQuery.trim()) { e.preventDefault(); searchUsersOnServer(notifUserQuery); } }}
                        />
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          disabled={usersLoading || !notifUserQuery.trim()}
                          onClick={() => searchUsersOnServer(notifUserQuery)}
                          title="Butun bazadan topish"
                        >
                          <Search size={14} />
                        </button>
                      </div>
                      {chosen && (
                        <div className="admin-chip admin-chip--green" style={{ alignSelf: 'flex-start' }}>
                          ✓ Tanlangan: {chosen.displayName || chosen.email || chosen.id} {chosen.shortId ? `(${chosen.shortId})` : ''}
                        </div>
                      )}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {candidates.map(u => {
                          const phoneOrEmail = u.phone || (u.email && !u.email.endsWith('@iqro.uz') ? u.email : (u.email?.split('@')[0] || u.id.slice(0, 6)));
                          const label = [u.displayName || phoneOrEmail, u.shortId].filter(Boolean).join(' · ');
                          const active = newNotif.targetUser === u.id;
                          return (
                            <button
                              key={u.id}
                              type="button"
                              className={`admin-chip ${active ? 'admin-chip--blue' : 'admin-chip--muted'}`}
                              style={{ cursor: 'pointer' }}
                              onClick={() => setNewNotif({ ...newNotif, targetUser: u.id })}
                            >
                              👤 {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div className="admin-info-text">
                🎯 Qabul qiluvchilar:{' '}
                <strong>
                  {notifTargetMode === 'single'
                    ? (users.find(u => u.id === newNotif.targetUser)?.displayName || newNotif.targetUser)
                    : describeAudience(
                      notifTargetMode === 'all' ? null : { mode: notifTargetMode, subject: notifSubject },
                      subjectName
                    )}
                </strong>
              </div>
              <button 
                className="btn btn-primary" 
                onClick={handleSendNotification}
                disabled={isSendingNotif || !newNotif.title || !newNotif.message || (notifTargetMode === 'single' && newNotif.targetUser === 'pick')}
              >
                {isSendingNotif ? 'Yuborilmoqda...' : <><Send size={16} /> Yuborish</>}
              </button>
            </div>
          </div>

          {/* Yuborilgan bildirishnomalar ro'yxati */}
          <div className="glass-panel" style={{ padding: '24px' }}>
            <div style={{ fontSize: 'var(--fs-2xl)', fontWeight: '700', color: 'var(--text)', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Bell size={20} style={{ color: 'var(--amber)' }} /> Yuborilgan Bildirishnomalar Tarixi
            </div>
            
            {adminNotifs.length === 0 ? (
              <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text3)', fontSize: 'var(--fs-base)' }}>
                Hali hech qanday bildirishnoma yuborilmagan.
              </div>
            ) : (
              <div className="admin-stack">
                {adminNotifs.map(n => (
                  <div key={n.id} style={{ padding: '16px', borderRadius: '16px', background: 'var(--bg3)', border: '1px solid var(--border)', display: 'flex', gap: '16px', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', gap: '16px', alignItems: 'center', minWidth: 0 }}>
                      <div style={{ 
                        width: '40px', height: '40px', borderRadius: '12px', flexShrink: 0,
                        background: n.type === 'success' ? 'var(--green-bg)' : n.type === 'warning' ? 'var(--amber-bg)' : 'var(--blue-bg)',
                        color: n.type === 'success' ? 'var(--green)' : n.type === 'warning' ? 'var(--amber)' : 'var(--blue)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center'
                      }}>
                        {n.type === 'success' ? <CheckCircle2 size={20} /> : n.type === 'warning' ? <AlertCircle size={20} /> : <Info size={20} />}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: '700', fontSize: 'var(--fs-lg)', color: 'var(--text)', marginBottom: '4px' }}>{n.title}</div>
                        <div style={{ fontSize: 'var(--fs-md)', color: 'var(--text2)', marginBottom: '6px' }}>{n.message}</div>
                        <div style={{ display: 'flex', gap: '12px', fontSize: 'var(--fs-xs)', color: 'var(--text3)', fontWeight: '500' }}>
                          <span>📅 {new Date(n.date).toLocaleString()}</span>
                          <span>
                            🎯 {n.targetUser === 'all' || !n.targetUser
                              ? describeAudience(n.audience, subjectName)
                              : `👤 Foydalanuvchi: ${n.targetUser}`}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button 
                      className="btn btn-sm btn-outline" 
                      style={{ color: 'var(--red)', borderColor: 'var(--red)', flexShrink: 0 }}
                      onClick={() => handleDeleteNotification(n.id)}
                      title="O'chirish"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ════════════════════════════════════════════
          REFERRALLAR BO'LIMI — Admin Panel
          ════════════════════════════════════════════ */}
      {tab === 'referrals' && (
        <div className="admin-stack-l">

          {/* Umumiy statistika kartalari */}
          <div className="admin-ref-grid">
            {[
              { label: 'Jami referrallar', value: referralSummary.total, icon: '🔗', color: 'var(--blue)' },
              { label: "To'lagan", value: referralSummary.paid, icon: '✅', color: 'var(--green)' },
              { label: 'Kutilmoqda', value: referralSummary.pending, icon: '⏳', color: 'var(--amber)' },
              { label: "Jami bonus", value: referralSummary.totalBonus.toLocaleString() + " so'm", icon: '💰', color: 'var(--accent2)' },
            ].map((card, i) => (
              <div key={i} className="admin-stat-card">
                <div style={{ fontSize: 'var(--fs-4xl)', marginBottom: 4 }}>{card.icon}</div>
                <div style={{ fontSize: 'var(--fs-3xl)', fontWeight: 900, color: card.color }}>{card.value}</div>
                <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', marginTop: 2 }}>{card.label}</div>
              </div>
            ))}
          </div>

          {/* Referrallar jadvali */}
          <div className="glass-panel" style={{ padding: '20px', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: '16px', flexWrap: 'wrap' }}>
              <div style={{ fontSize: 'var(--fs-xl)', fontWeight: '700', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Users size={18} style={{ color: 'var(--blue)' }} /> Barcha referrallar ro'yxati
              </div>
              <div className="admin-row--tight" style={{ flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="admin-input"
                  placeholder="Ism yoki UID bo'yicha qidirish..."
                  value={referralSearch}
                  onChange={e => setReferralSearch(e.target.value)}
                  style={{ maxWidth: 220, fontSize: 'var(--fs-xs)' }}
                />
                <select
                  className="admin-input"
                  value={referralStatusFilter}
                  onChange={e => setReferralStatusFilter(e.target.value)}
                  style={{ maxWidth: 175, fontSize: 'var(--fs-xs)', fontWeight: 700 }}
                >
                  <option value="all">Barchasi ({allReferrals.length})</option>
                  <option value="paid">✅ To'laganlar</option>
                  <option value="pending">⏳ Kutilmoqda</option>
                  <option value="active_discount">🎁 Chegirmasi faollar</option>
                </select>
                <button className="btn btn-sm btn-outline" onClick={() => loadReferrals({ force: true })} disabled={referralLoading} title="Ro'yxatni yangilash">
                  <RefreshCw size={14} className={referralLoading ? 'spin' : ''} />
                </button>
                <button className="btn btn-sm btn-outline" onClick={exportReferrals} disabled={!allReferrals.length} title="CSV faylga eksport">
                  <Download size={14} /> CSV
                </button>
              </div>
            </div>

            {referralError ? (
              <div className="admin-info-box admin-info-box--error">
                <div className="admin-info-title"><AlertCircle size={15} /> Referrallarni o'qib bo'lmadi</div>
                <div className="admin-info-text">{referralError}</div>
              </div>
            ) : referralLoading ? (
              <div className="admin-state-block">⏳ Yuklanmoqda...</div>
            ) : allReferrals.length === 0 ? (
              <div style={{ textAlign: 'center', padding: 40, color: 'var(--text3)' }}>
                <div style={{ fontSize: 'var(--fs-8xl)', marginBottom: 8 }}>🔗</div>
                <div>Hali hech kim referral orqali kelmagan</div>
              </div>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      {["Taklif qiluvchi", "Taklif qilingan", "Sana", "Status", "Bonus", "Bepul tugash", "Amal"].map(h => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {/* A-8: ilgari bu yerda `allReferrals.sort(...)` edi — `sort`
                        JOYIDA ishlaydi, ya'ni React state massivi render paytida
                        mutatsiya qilinardi. Nusxa olamiz. */}
                    {[...allReferrals]
                      .filter((r) => {
                        if (referralStatusFilter === 'paid' && r.status !== 'paid') return false;
                        if (referralStatusFilter === 'pending' && r.status === 'paid') return false;
                        if (referralStatusFilter === 'active_discount') {
                          if (r.status === 'paid') return false;
                          const cd = getReferralDiscountCountdown({
                            referralDiscount: r.discountPercent || 50,
                            createdAt: r.referredCreatedAt || r.createdAt,
                          });
                          if (!cd.active && !r.freeExpire) return false;
                        }
                        const q = referralSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          (r.referrerName || '').toLowerCase().includes(q) ||
                          (r.referredName || '').toLowerCase().includes(q) ||
                          (r.referrerId || '').toLowerCase().includes(q) ||
                          (r.referredId || '').toLowerCase().includes(q)
                        );
                      })
                      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                      .map((r) => (
                        <tr key={r.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{r.referrerName || '—'}</div>
                            <div className="admin-td-sub">{r.referrerId?.slice(0, 8)}...</div>
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{r.referredName || '—'}</div>
                            <div className="admin-td-sub">{r.referredId?.slice(0, 8)}...</div>
                          </td>
                          <td className="admin-td-sub">
                            {r.createdAt ? new Date(r.createdAt).toLocaleDateString('uz-UZ', { day: 'numeric', month: 'short', year: '2-digit' }) : '—'}
                          </td>
                          <td>
                            {r.status === 'paid' ? (
                              <span className="status-badge-neon paid">✅ To'ladi</span>
                            ) : r.status === 'active' ? (
                              <span className="status-badge-neon active">🔄 Faol</span>
                            ) : (
                              <span className="status-badge-neon pending">⏳ Kutilmoqda</span>
                            )}
                          </td>
                          <td style={{ color: r.bonusPaid ? 'var(--green)' : 'var(--text3)', fontWeight: r.bonusPaid ? 700 : 400 }}>
                            {r.bonusPaid ? `+${(r.bonusAmount || 25000).toLocaleString()} so'm` : '—'}
                          </td>
                          <td>
                            {(() => {
                              if (r.status === 'paid') {
                                return (
                                  <span style={{ color: 'var(--green)', fontWeight: 600 }}>
                                    ✅ {r.paidAt ? new Date(r.paidAt).toLocaleDateString('uz-UZ', { day: 'numeric', month: 'short' }) : "To'langan"}
                                  </span>
                                );
                              }
                              if (r.freeExpire) {
                                return (
                                  <span style={{ color: 'var(--text)', fontWeight: 500 }}>
                                    🎁 {new Date(r.freeExpire).toLocaleDateString('uz-UZ', { day: 'numeric', month: 'short' })}
                                  </span>
                                );
                              }
                              if (r.createdAt || r.referredCreatedAt) {
                                const cd = getReferralDiscountCountdown({
                                  referralDiscount: r.discountPercent || 50,
                                  createdAt: r.referredCreatedAt || r.createdAt,
                                });
                                if (cd.isLegacy) {
                                  return <span style={{ color: 'var(--green)', fontWeight: 600 }}>🎁 Faol (legacy)</span>;
                                }
                                if (cd.active && cd.phase === 'trial') {
                                  return (
                                    <span style={{ color: 'var(--blue)', fontWeight: 600 }}>
                                      🎁 Chegirma: {cd.daysLeft} kun
                                    </span>
                                  );
                                }
                                if (cd.active) {
                                  return (
                                    <span style={{ color: 'var(--amber)', fontWeight: 700 }}>
                                      ⏳ Shoshilinch: {cd.daysLeft} kun
                                    </span>
                                  );
                                }
                                return <span style={{ color: 'var(--text3)' }}>❌ Tugagan</span>;
                              }
                              return <span style={{ color: 'var(--text3)' }}>—</span>;
                            })()}
                          </td>
                          <td>
                            <div className="admin-row--tight">
                              {r.status !== 'paid' && (
                                <button
                                  className="btn btn-sm admin-btn-ok"
                                  onClick={() => handleMarkReferralPaid(r.id, r.referrerId)}
                                >
                                  ✓ To'ladi
                                </button>
                              )}
                              {r.freeExpire && (
                                <button
                                  className="btn btn-sm btn-outline admin-btn-danger"
                                  onClick={() => handleCancelReferralPremium(r.referredId, r.id)}
                                  title="Bepul premiumni bekor qilish (to'lagan mijozga tegmaydi)"
                                >
                                  ✕ Bepul Pro
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Qoidalar eslatmasi */}
          <div className="admin-info-box">
            <div className="admin-info-title">ℹ️ Referral tizimi joriy qoidalari (Sog&apos;lom Unit-Ekonomika + Elchi 20)</div>
            <div className="admin-info-text">
              • <strong>Taklif qilingan do&apos;st (B)</strong> ro&apos;yxatdan o&apos;tganda 10 kun ichidagi birinchi to&apos;loviga <strong>1 oylikda -50% (-25 000 so&apos;m), 3 va 6 oylik yirik paketlarda esa maksimal -30 000 so&apos;m</strong> chegirma oladi.<br/>
              • <strong>Taklif qiluvchi (A)</strong> do&apos;sti kamida <strong>25 000 so&apos;m</strong> haqiqiy to&apos;lov qilganda <strong>+25 000 so&apos;m</strong> bonus oladi (0 so&apos;mlik bonus-arbitraj yopiq).<br/>
              • Bosqichlar: <strong>5 → 7 → 20 ta do&apos;st (jami 500 000 so&apos;mgacha bonus)</strong>; 20 tadan oshganda ham yangi do&apos;stlar chegirmadan mahrum bo&apos;lmaydi.<br/>
              • Foydalanuvchi yig&apos;gan bonusini to&apos;lovdan ayiradi yoki o&apos;zi 1 bosishda <strong>Pro kuniga (25k = +15 kun, 50k = +30 kun)</strong> almashtira oladi.<br/>
              • Telegram orqali to&apos;lov qabul qilinganda <strong>«Pro berish»</strong> oynasida «Taklif to&apos;lovi» belgisi orqali bonus va to&apos;lov yozuvi birgalikda qayd etiladi.
            </div>
          </div>
        </div>
      )}

      <AnimatePresence>
        {isAdding && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="modal-overlay"
            style={{ zIndex: 1000 }}
          >
            <motion.div
              ref={qModalRef}
              role="dialog"
              aria-modal="true"
              aria-label={editingQ ? 'Savolni tahrirlash' : "Yangi savol qo'shish"}
              tabIndex={-1}
              initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }}
              className="modal-content"
              style={{ maxWidth: '600px', width: '90%', maxHeight: '90vh', display: 'flex', flexDirection: 'column', padding: '24px' }}
            >
              <div className="modal-title" style={{ flexShrink: 0 }}>{editingQ ? 'Savolni tahrirlash' : 'Yangi savol qo\'shish'}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '20px 0', overflowY: 'auto', flex: 1 }}>
                <div className="admin-form-row">
                  <label className="admin-label">Savol matni</label>
                  <textarea
                    className="modal-input"
                    style={{ minHeight: '80px' }}
                    value={newQ.q}
                    onChange={e => setNewQ({...newQ, q: e.target.value})}
                    onPaste={handleImagePaste}
                    placeholder="Savol matni. Rasmni to'g'ridan-to'g'ri shu yerga qo'ysangiz (Ctrl+V) — avtomatik yuklanadi."
                  />
                </div>
                <div className="admin-form-row">
                  <label className="admin-label">Rasm qo'shish (ixtiyoriy) — yoki savol maydoniga Ctrl+V</label>
                  {newQ.image && (
                    <div style={{ position: 'relative', width: '150px', marginBottom: '8px' }}>
                      <img src={newQ.image} alt="Uploaded" style={{ width: '100%', borderRadius: '8px', border: '1px solid var(--border)' }} />
                      <button 
                        className="btn btn-sm btn-outline" 
                        style={{ position: 'absolute', top: 5, right: 5, padding: '4px', background: 'var(--bg)', color: 'var(--red)' }}
                        onClick={() => setNewQ({...newQ, image: ''})}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleImageUpload}
                    disabled={isUploadingImage}
                    style={{ fontSize: 'var(--fs-input)', color: 'var(--text3)' }}
                  />
                  <input
                    className="modal-input"
                    placeholder="Yoki rasm manzili (URL / /art_img/namuna.webp)"
                    value={newQ.image && !newQ.image.startsWith('data:') ? newQ.image : ''}
                    onChange={e => setNewQ({ ...newQ, image: e.target.value.trim() })}
                  />
                  {isUploadingImage && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--blue)' }}>Yuklanmoqda...</div>}
                </div>
                <div className="admin-form-row">
                  <label className="admin-label">Mavzu (topicId)</label>
                  <select
                    className="modal-input"
                    value={newQ.topicId}
                    onChange={e => setNewQ({...newQ, topicId: parseInt(e.target.value)})}
                    style={{ cursor: 'pointer' }}
                  >
                    {TOPICS.map(t => (
                      <option key={t.id} value={t.id}>
                        {t.id} — {t.name} ({Array.isArray(t.category) ? t.category.join(', ') : t.category})
                      </option>
                    ))}
                  </select>
                  <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: '-4px' }}>
                    ⚡ Category avtomatik ravishda mavzuga mos ravishda belgilanadi.
                  </div>
                </div>
                <div className="admin-stack">
                  <label className="admin-label">Javob variantlari</label>
                  {newQ.opts.map((opt, i) => (
                    <div key={i} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <span style={{ fontSize: 'var(--fs-sm)', fontWeight: '700', color: 'var(--text3)' }}>{String.fromCharCode(65 + i)})</span>
                      <input
                        className="modal-input"
                        value={opt}
                        onChange={e => {
                          const nextOpts = [...newQ.opts];
                          nextOpts[i] = e.target.value;
                          setNewQ({...newQ, opts: nextOpts});
                        }}
                      />
                    </div>
                  ))}
                </div>
                <div className="admin-form-row">
                  <label className="admin-label">To'g'ri javob indeksi (0-3)</label>
                  <input
                    type="number"
                    className="modal-input"
                    value={newQ.correct}
                    onChange={e => setNewQ({...newQ, correct: parseInt(e.target.value)})}
                    min="0" max="3"
                  />
                </div>
                <div className="admin-form-row">
                  <label className="admin-label">Tushuntirish (Explanation)</label>
                  <textarea
                    className="modal-input"
                    value={newQ.explanation}
                    onChange={e => setNewQ({...newQ, explanation: e.target.value})}
                  />
                </div>
                <div className="admin-form-row">
                  <label className="admin-label">Eslab qolish usuli (Mnemonic)</label>
                  <input
                    className="modal-input"
                    value={newQ.mnemonic}
                    onChange={e => setNewQ({...newQ, mnemonic: e.target.value})}
                  />
                </div>
              </div>
              <div className="modal-actions" style={{ flexShrink: 0, marginTop: '16px' }}>
                <button className="btn btn-outline" onClick={() => { setIsAdding(false); setEditingQ(null); }}>Bekor qilish</button>
                <button className="btn btn-primary" onClick={handleSaveQuestion} disabled={!newQ.q || newQ.opts.some(o => !o)}>Saqlash</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isAddingTariff && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="modal-overlay"
            style={{ zIndex: 1000 }}
          >
            <motion.div
              ref={tariffModalRef}
              role="dialog"
              aria-modal="true"
              aria-label={editingTariff ? 'Tarifni tahrirlash' : 'Yangi tarif'}
              tabIndex={-1}
              initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.9, opacity: 0 }}
              className="modal-content"
              style={{ maxWidth: '400px', width: '90%', padding: '24px' }}
            >
              <div className="modal-title">{editingTariff ? 'Tarifni tahrirlash' : 'Yangi tarif'}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '20px 0' }}>
                <div className="admin-form-row">
                  <label className="admin-label">ID (masalan: 6months)</label>
                  <input className="modal-input" value={newTariff.id} onChange={e => setNewTariff({...newTariff, id: e.target.value})} disabled={!!editingTariff} />
                </div>
                <div className="admin-form-row">
                  <label className="admin-label">Nomi</label>
                  <input className="modal-input" value={newTariff.name} onChange={e => setNewTariff({...newTariff, name: e.target.value})} />
                </div>
                <div className="admin-form-row">
                  <label className="admin-label">Narxi (so'm)</label>
                  <input type="number" className="modal-input" value={newTariff.price ?? ''} onChange={e => setNewTariff({...newTariff, price: e.target.value === '' ? '' : parseInt(e.target.value, 10)})} />
                </div>
                <div className="admin-form-row">
                  <label className="admin-label">Muddati (oy, cheksiz uchun 999)</label>
                  <input type="number" className="modal-input" value={newTariff.durationMonths ?? ''} onChange={e => setNewTariff({...newTariff, durationMonths: e.target.value === '' ? '' : parseInt(e.target.value, 10)})} />
                </div>
              </div>
              <div className="modal-actions" style={{ marginTop: '16px' }}>
                <button className="btn btn-outline" onClick={() => { setIsAddingTariff(false); setEditingTariff(null); }}>Bekor qilish</button>
                <button className="btn btn-primary" onClick={handleSaveTariff} disabled={!newTariff.id || !newTariff.name || !newTariff.price}>Saqlash</button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dublikat PREVIEW modali — o'chirishdan oldin ko'rsatadi */}
      {dupPreview && (
        <div className="admin-modal-overlay">
          <motion.div
            ref={dupModalRef}
            role="dialog"
            aria-modal="true"
            aria-label="Topilgan dublikatlar"
            tabIndex={-1}
            initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
            className="admin-modal-panel admin-modal-panel--lg"
          >
            <div className="admin-row-between" style={{ marginBottom: 4 }}>
              <h3 style={{ fontSize: 'var(--fs-2xl)', fontWeight: 800, color: 'var(--text)', margin: 0 }}>🔍 Topilgan dublikatlar</h3>
              <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)' }}>Qamrov: <strong>{dupPreview.scope}</strong></span>
            </div>
            <p style={{ fontSize: 'var(--fs-md)', color: 'var(--text3)', marginBottom: 12 }}>
              <strong style={{ color: 'var(--red)' }}>{dupPreview.totalRemove} ta</strong> savol o'chiriladi · {dupPreview.groups.length} guruh ·
              har guruhda eng to'liq (izohli) variant <strong style={{ color: 'var(--green)' }}>saqlanadi</strong>.
            </p>
            <div style={{ overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 4 }}>
              {dupPreview.groups.map((g, gi) => (
                <div key={gi} className="admin-card">
                  <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginBottom: 6 }}>
                    <span className="admin-chip admin-chip--green">🟢 Saqlanadi</span>
                    <span style={{ fontSize: 'var(--fs-md)', color: 'var(--text)', fontWeight: 600 }}>{g.keep.q}</span>
                  </div>
                  {g.removed.map((r, ri) => (
                    <div key={ri} style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginTop: 4, paddingLeft: 8 }}>
                      <span className="admin-chip admin-chip--red">🔴 {r.sim}%</span>
                      <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)' }}>{r.q} <em style={{ opacity: 0.6 }}>(#{r.topicId})</em></span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            <div className="admin-modal-actions">
              <button className="btn btn-outline" disabled={dupDeleting} onClick={() => setDupPreview(null)}>Bekor qilish</button>
              <button className="btn admin-btn-danger" style={{ background: 'var(--red)', color: '#fff', border: 'none', fontWeight: 700 }} disabled={dupDeleting} onClick={executeDuplicateDeletion}>
                {dupDeleting ? 'O\'chirilmoqda...' : `Hammasini o'chirish (${dupPreview.totalRemove})`}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* ── Pro berish modali (A-5 / B-4) — `window.prompt` o'rniga ── */}
      {/* ── Rolni boshqarish (window.prompt o'rniga) ── */}
      {roleModal && (
        <div className="admin-modal-overlay">
          <motion.div
            ref={roleModalRef}
            role="dialog"
            aria-modal="true"
            aria-label="Foydalanuvchi rolini boshqarish"
            tabIndex={-1}
            initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
            className="admin-modal-panel admin-modal-panel--md"
          >
            <h3 style={{ fontSize: 'var(--fs-2xl)', fontWeight: 800, color: 'var(--text)', margin: 0 }}>
              <Shield size={18} style={{ color: 'var(--blue)', verticalAlign: '-3px', marginRight: 6 }} />
              Rolni boshqarish
            </h3>
            <p className="admin-info-text" style={{ marginTop: 4, marginBottom: 16 }}>
              <strong style={{ color: 'var(--text)' }}>{roleModal.name}</strong> · joriy holat:{' '}
              {roleModal.role === 'admin' ? "To'liq admin"
                : roleModal.role === 'partner' ? `Hamkor ustoz (${roleModal.partnerCode || 'kodsiz'})`
                : 'Oddiy foydalanuvchi'}
            </p>

            <div className="admin-stack">
              <button
                className="btn btn-outline"
                style={{ justifyContent: 'flex-start' }}
                onClick={() => applyRole(roleModal, 'user')}
                disabled={roleModal.role === 'user' && !roleModal.partnerCode}
              >
                👤 Oddiy foydalanuvchi
              </button>

              <div className="admin-info-box">
                <div className="admin-info-title">🤝 Hamkor ustoz</div>
                <div className="admin-info-text" style={{ marginBottom: 8 }}>
                  Faqat <code>/partner</code> sahifasini ochadi: o'z promokodi bilan
                  kirgan ustozlar ro'yxati va biriktirilgan fan bo'yicha natijalar.
                  Fan promokodning o'zida («Promo» bo'limi) belgilanadi.
                </div>
                <div className="admin-row--tight">
                  <input
                    className="admin-input admin-input--code"
                    value={rolePartnerCode}
                    onChange={e => setRolePartnerCode(e.target.value.toUpperCase())}
                    placeholder="MIRONSHOH"
                    aria-label="Hamkor promokodi"
                    style={{ textTransform: 'uppercase' }}
                  />
                  <button
                    className="btn btn-primary"
                    onClick={() => applyRole(roleModal, 'partner', rolePartnerCode.trim().toUpperCase())}
                    disabled={!rolePartnerCode.trim()}
                  >
                    Biriktirish
                  </button>
                </div>
              </div>

              <button
                className="btn btn-outline"
                style={{ justifyContent: 'flex-start', color: 'var(--red)', borderColor: 'var(--red)' }}
                onClick={() => applyRole(roleModal, 'admin')}
                disabled={roleModal.role === 'admin'}
              >
                🛡️ To'liq admin — boshqaruv, savollar va to'lovlar
              </button>
            </div>

            <div className="admin-modal-actions">
              <button className="btn btn-outline" onClick={() => setRoleModal(null)}>Yopish</button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Vaqtinchalik parol — uni ko'rishning YAGONA imkoniyati (Firebase
          parolni xeshlab saqlaydi). Oyna va Telegramga tayyor xabar:
          components/admin/ResetPasswordModal.jsx */}
      {resetPwModal && (
        <ResetPasswordModal
          name={resetPwModal.name}
          password={resetPwModal.password}
          rawName={resetPwModal.rawName}
          phone={resetPwModal.phone}
          email={resetPwModal.email}
          onClose={() => setResetPwModal(null)}
          showToast={showToast}
        />
      )}

      {premiumModal && (
        <div className="admin-modal-overlay">
          <motion.div
            ref={premiumModalRef}
            role="dialog"
            aria-modal="true"
            aria-label="Pro statusini berish"
            style={{ overflowY: 'auto' }}
            tabIndex={-1}
            initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
            className="admin-modal-panel admin-modal-panel--md"
          >
            <h3 style={{ fontSize: 'var(--fs-2xl)', fontWeight: 800, color: 'var(--text)', margin: 0 }}>
              <Crown size={18} style={{ color: 'var(--amber)', verticalAlign: '-3px', marginRight: 6 }} />
              {premiumModal.isExtend ? 'Pro muddatini uzaytirish' : 'Pro berish'}
            </h3>
            <p className="admin-info-text" style={{ marginTop: 4, marginBottom: 14 }}>
              <strong style={{ color: 'var(--text)' }}>{premiumModal.name}</strong>
              {premiumModal.currentExpire && (
                <> · joriy muddat: {new Date(premiumModal.currentExpire).toLocaleDateString('uz-UZ')}</>
              )}
              {premiumModal.referralBonus > 0 && (
                <> · bonus: <strong>{premiumModal.referralBonus.toLocaleString()} so'm</strong></>
              )}
              {premiumModal.promoDiscount?.percent > 0 && (
                <> · promo: <strong>{premiumModal.promoDiscount.code} (-{premiumModal.promoDiscount.percent}%)</strong></>
              )}
            </p>

            {/* To'lov turi: haqiqiy Telegram to'lovi vs Sovg'a (Admin) */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
              <button
                type="button"
                className={`btn btn-sm ${premiumMode === 'payment' ? 'btn-primary' : 'btn-outline'}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setPremiumMode('payment');
                  setPremiumConsumeBonus(premiumModal.referralBonus > 0);
                  setPremiumConsumePromo(Boolean(premiumModal.promoDiscount));
                }}
              >
                💳 To'lov (Telegram/Karta)
              </button>
              <button
                type="button"
                className={`btn btn-sm ${premiumMode === 'gift' ? 'btn-primary' : 'btn-outline'}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setPremiumMode('gift');
                  setPremiumConsumeBonus(false);
                  setPremiumConsumePromo(false);
                  setPremiumReferralPaid(false);
                }}
              >
                🎁 Sovg'a (Admin)
              </button>
            </div>

            <div className="admin-form-row">
              <label className="admin-label" htmlFor="premium-until">Qaysi sanagacha</label>
              <input
                id="premium-until"
                type="date"
                className="admin-input"
                value={premiumUntil}
                min={isoDay(new Date())}
                onChange={e => setPremiumUntil(e.target.value)}
              />
            </div>

            <div className="admin-row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
              {(() => {
                const activePlans = tariffs.length > 0 ? tariffs : grantTariffs;
                const presets = activePlans.map(p => {
                  const months = Number(p.durationMonths) || 1;
                  const price = Number(p.price) || 0;
                  const days = months === 999 ? 365 * 5 : months * 30;
                  const shortPrice = price >= 1000 ? `${Math.round(price / 1000)}k` : String(price);
                  return { d: days, months, label: `${p.name} (${shortPrice})`, id: p.id, price };
                });
                if (!presets.some(x => x.months === 12)) {
                  const m1 = presets.find(x => x.months === 1)?.price || 50000;
                  presets.push({ d: 365, months: 12, label: '1 yil', id: 'yearly', price: m1 * 7 });
                }
                return presets;
              })().map((preset) => (
                <button
                  key={`${preset.id}_${preset.d}`}
                  type="button"
                  className={`btn btn-sm ${premiumPlanId === preset.id ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => {
                    setPremiumPlanId(preset.id);
                    setPremiumDurationMonths(preset.months);
                    setPremiumPlanPrice(preset.price);
                    const calc = computeBonusUsage(preset.price, premiumModal.userObj || {});
                    setPremiumPaidAmount(calc.finalPrice ?? preset.price);
                    setPremiumUntil(dayFromNow(preset.d, premiumModal.isExtend ? premiumModal.currentExpire : null));
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {premiumMode === 'payment' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
                <div className="admin-form-row" style={{ margin: 0 }}>
                  <label className="admin-label">Tarif narxi (so'm)</label>
                  <input
                    type="number"
                    className="admin-input"
                    value={premiumPlanPrice}
                    onChange={e => setPremiumPlanPrice(e.target.value === '' ? '' : Number(e.target.value))}
                  />
                </div>
                <div className="admin-form-row" style={{ margin: 0 }}>
                  <label className="admin-label">To'langan summa (so'm)</label>
                  <input
                    type="number"
                    className="admin-input"
                    value={premiumPaidAmount}
                    onChange={e => setPremiumPaidAmount(e.target.value === '' ? '' : Number(e.target.value))}
                  />
                </div>
              </div>
            )}

            <div className="admin-info-box" style={{ marginTop: 14 }}>
              <div className="admin-info-text">
                Obuna <strong>{premiumUntil ? new Date(`${premiumUntil}T23:59:59`).toLocaleDateString('uz-UZ') : '—'}</strong> kuni
                oxirida tugaydi.
                {premiumMode === 'payment'
                  ? <> Reja <code>paid</code> (<code>telegram</code>) sifatida yoziladi va <code>payments/</code> tushum statistikasiga tushadi.</>
                  : <> Reja <code>admin</code> (sovg'a) deb belgilanadi — tushum va chegirma/bonusga tegmaydi.</>}
              </div>
            </div>

            {premiumMode === 'payment' && premiumModal.referralBonus > 0 && (
              <div className="admin-form-row" style={{ marginTop: 12 }}>
                <label className="admin-label admin-row" style={{ gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={premiumConsumeBonus}
                    onChange={e => setPremiumConsumeBonus(e.target.checked)}
                  />
                  Referral bonusni sarflash ({premiumModal.referralBonus.toLocaleString()} so'm bor — faqat kerakli qismi ayiriladi)
                </label>
              </div>
            )}

            {premiumMode === 'payment' && premiumModal.promoDiscount?.percent > 0 && (
              <div className="admin-form-row" style={{ marginTop: 10 }}>
                <label className="admin-label admin-row" style={{ gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={premiumConsumePromo}
                    onChange={e => setPremiumConsumePromo(e.target.checked)}
                  />
                  Promo chegirmani yopish ({premiumModal.promoDiscount.code} · -{premiumModal.promoDiscount.percent}%)
                </label>
              </div>
            )}

            {/* Taklif qilingan foydalanuvchi: 10 kundan keyin to'lasa ham taklif qiluvchi 25k bonus oladi */}
            {premiumMode === 'payment' && premiumModal.referredBy && (
              <div className="admin-form-row" style={{ marginTop: 12 }}>
                <label className="admin-label admin-row" style={{ gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={premiumReferralPaid}
                    onChange={e => setPremiumReferralPaid(e.target.checked)}
                  />
                  {premiumModal.referralDiscount > 0
                    ? `Taklif to'lovi — ${premiumModal.referralDiscount}% chegirma yopiladi va taklif qiluvchiga 25 000 so'm yoziladi`
                    : "Taklif qilingan foydalanuvchi (10 kunlik chegirma tugagan) — taklif qiluvchiga 25 000 so'm bonus yozilsin"}
                </label>
                <div className="admin-info-text" style={{ marginTop: 4 }}>
                  {Number(premiumPaidAmount) < MIN_PAID_FOR_REFERRAL_BONUS
                    ? <span style={{ color: 'var(--amber)', fontWeight: 700 }}>⚠️ Naqd to&apos;lov {MIN_PAID_FOR_REFERRAL_BONUS.toLocaleString()} so&apos;mdan kam bo&apos;lgani uchun taklif qiluvchiga +25 000 so&apos;m bonus yozilmaydi (faqat do&apos;st chegirmasi yopiladi).</span>
                    : <>Belgilansa: taklif qiluvchining <code>referralCount</code> (+1) va bonusi (+25 000 so&apos;m) oshadi, unga xabar yuboriladi.</>}
                </div>
              </div>
            )}

            {/* ── Foydalanuvchiga ketadigan xabar ──
                Ilgari admin yo'li JIM edi: odam Pro oladi-yu, bilmaydi.
                Matn ko'rinib turadi va tahrirlanadi — «yubordim deb o'ylash»
                holati qolmasin. */}
            <div className="admin-form-row" style={{ marginTop: 14 }}>
              <label className="admin-label admin-row" style={{ gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={premiumNotify}
                  onChange={e => setPremiumNotify(e.target.checked)}
                />
                Foydalanuvchiga xabar yuborilsin
              </label>
              {premiumNotify && (
                <>
                  <textarea
                    className="admin-input"
                    rows={6}
                    value={premiumNotice}
                    onChange={e => { setNoticeTouched(true); setNoticeCopied(false); setPremiumNotice(e.target.value); }}
                    aria-label="Foydalanuvchiga ketadigan xabar matni"
                    style={{ marginTop: 8, resize: 'vertical', lineHeight: 1.5, flexShrink: 0 }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={copyGrantNotice}
                    disabled={!premiumNotice.trim()}
                    style={{
                      marginTop: 8, width: '100%', flexShrink: 0,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    }}
                  >
                    {noticeCopied ? <Check size={16} /> : <Copy size={16} />}
                    {noticeCopied ? "Ko'chirildi — Telegramga qo'ying" : "Xabarni ko'chirish"}
                  </button>
                  <div className="admin-info-text" style={{ marginTop: 6 }}>
                    Qo'ng'iroqqa (shaxsiy xabar) tushadi, havola bosiladigan bo'ladi.
                    Push alohida, qisqaroq matn bilan ketadi — unda aloqa manzili
                    <strong> ataylab yo'q</strong> (Play anti-steering, OBUNA_XABARNOMALARI.md).
                    {noticeTouched && <> · <button type="button" className="btn btn-sm btn-outline" style={{ marginTop: 6 }} onClick={() => setNoticeTouched(false)}>Standart matnga qaytarish</button></>}
                  </div>
                </>
              )}
            </div>

            <div className="admin-modal-actions">
              <button className="btn btn-outline" onClick={() => setPremiumModal(null)} disabled={premiumSaving}>Bekor qilish</button>
              <button className="btn btn-primary" onClick={grantPremium} disabled={premiumSaving || !premiumUntil}>
                {premiumSaving ? 'Saqlanmoqda...' : 'Pro berish'}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* ── Foydalanuvchi kartochkasi (B-3) ── */}
      {userCard && (
        <div className="admin-modal-overlay" onClick={() => setUserCard(null)}>
          <motion.div
            ref={userCardRef}
            role="dialog"
            aria-modal="true"
            aria-label="Foydalanuvchi kartochkasi"
            tabIndex={-1}
            initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
            className="admin-modal-panel admin-modal-panel--md"
            onClick={e => e.stopPropagation()}
          >
            <div className="admin-row-between">
              <div className="admin-row">
                <div className="admin-user-avatar-sm">
                  {(userCard.displayName || userCard.email || '?')[0].toUpperCase()}
                </div>
                <div>
                  <div style={{ fontWeight: 800, color: 'var(--text)' }}>{userCard.displayName || '—'}</div>
                  <div className="admin-user-subtext">{userCard.email || userCard.phone || userCard.phoneNumber || '—'}</div>
                </div>
              </div>
              <button className="admin-icon-btn" onClick={() => setUserCard(null)} aria-label="Yopish"><X size={18} /></button>
            </div>

            <div style={{ overflowY: 'auto', marginTop: 16 }}>
              <table className="admin-table">
                <tbody>
                  {[
                    ['Qisqa ID', userCard.shortId || '—'],
                    ['UID', userCard.id],
                    ['Telefon', userCard.phone || userCard.phoneNumber || '—'],
                    ["Telefon tasdig'i", userCard.phoneVerified ? '✅ Telegram tasdiqlangan' : '—'],
                    ['Faol qurilmalar', Array.isArray(userCard.activeDevices) && userCard.activeDevices.length
                      ? `${userCard.activeDevices.map(d => d?.label || d?.id || 'Qurilma').join(' · ')} (${userCard.activeDevices.length}/2)`
                      : '—'],
                    // Fan/toifa — kartochkada eng kerakli profil maydonlari:
                    // fan qaysi savol bazasini ishlatishini, toifa esa maqsad
                    // foizini belgilaydi (studyContract).
                    ['Fan', subjectName(userCard.subject) || '—'],
                    ['Toifa', TOIFA_NAMES[userCard.teacherCategory] || userCard.teacherCategory || '—'],
                    ['Rol', userCard.role || 'user'],
                    ['Pro', userCard.isPremium ? 'Ha' : "Yo'q"],
                    ['Obuna turi', userCard.premiumPlan || '—'],
                    ['Obuna usuli', userCard.premiumMethod || '—'],
                    ['Pro boshlangan', userCard.premiumSince ? new Date(userCard.premiumSince).toLocaleString('uz-UZ') : '—'],
                    ['Pro tugaydi', userCard.premiumExpire
                      ? new Date(userCard.premiumExpire).toLocaleString('uz-UZ')
                      : (userCard.isPremium ? '⚠️ MUDDATSIZ' : '—')],
                    ["Ro'yxatdan o'tgan", userCard.createdAt?.toDate
                      ? userCard.createdAt.toDate().toLocaleString('uz-UZ')
                      : (userCard.createdAt ? new Date(userCard.createdAt.seconds ? userCard.createdAt.seconds * 1000 : userCard.createdAt).toLocaleString('uz-UZ') : '—')],
                    ['Takliflar soni', userCard.referralCount ?? 0],
                    ['Referral bonusi', (userCard.referralBonus ?? 0).toLocaleString() + " so'm"],
                    // Amaldagi foiz: muddati o'tgan yangi hisobda bazada hali 50 turishi mumkin
                    ['Chegirma', effectiveReferralDiscount(userCard)
                      ? `${effectiveReferralDiscount(userCard)}%`
                      : (userCard.referralDiscount > 0 ? "muddati o'tgan" : '—')],
                    ['Promo chegirma', userCard.promoDiscount?.percent
                      ? `${userCard.promoDiscount.code || ''} (-${userCard.promoDiscount.percent}%)`
                      : '—'],
                    ['Oxirgi faollik', userCard.lastActiveAt
                      ? new Date(userCard.lastActiveAt).toLocaleString('uz-UZ')
                      : '—'],
                    ['Maktab', userCard.schoolName || '—'],
                    ['Hamkor kodi', userCard.partnerCode || '—'],
                    ['Oxirgi tranzaksiya', userCard.premiumTransId || '—'],
                    // ── Push tashxisi (2026-08-19) ──
                    // «Nega bu odamga eslatma bormadi?» degan savolga javob
                    // shu ikki qatorda: ruxsat holati + oxirgi xato kodi.
                    ['Push holati', {
                      granted: '✅ ruxsat berilgan', denied: '⛔ bloklangan',
                      default: '⏳ so\'ralmagan',
                    }[userCard.pushPerm] || '— (hali qayd etilmagan)'],
                    ['Push tokeni', Array.isArray(userCard.fcmTokens) && userCard.fcmTokens.length
                      ? `${userCard.fcmTokens.length} ta qurilma`
                      : "Yo'q"],
                    ['Push xatosi', userCard.pushLastError || '—'],
                  ].map(([k, v]) => (
                    <tr key={k}>
                      <th style={{ width: '45%' }}>{k}</th>
                      <td style={{ wordBreak: 'break-all' }}>{String(v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="admin-modal-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
              {Array.isArray(userCard.activeDevices) && userCard.activeDevices.length > 0 && (
                <button
                  className="btn btn-outline"
                  onClick={() => handleClearUserDevices(userCard)}
                  title="Bog'langan faol qurilmalar ro'yxatini (0/2) tozalash"
                >
                  <Smartphone size={14} /> Qurilmalarni uzish ({userCard.activeDevices.length}/2)
                </button>
              )}
              <button
                className="btn btn-outline"
                onClick={() => handleCleanUserFromLeaderboard(userCard)}
                title="Hisobni o'chirmasdan reyting va 30-fan ligasidan tozalash"
              >
                <Trophy size={14} /> Reytingdan tozalash
              </button>
              <button className="btn btn-outline" onClick={() => handleSetPartnerCode(userCard.id, userCard.partnerCode)}>
                <Sparkles size={14} /> {userCard.partnerCode ? `Hamkor: ${userCard.partnerCode}` : "Hamkor kodi berish"}
              </button>
              <button className="btn btn-outline" onClick={() => { setUserCard(null); setTab('payments'); }}>
                <CreditCard size={14} /> To'lovlar
              </button>
              {userCard.isPremium && (
                <button className="btn btn-outline" onClick={() => { const u = userCard; setUserCard(null); openGrantModal(u, { isExtend: true }); }}>
                  <CalendarDays size={14} /> Muddatni uzaytirish
                </button>
              )}
              <button className="btn btn-primary" onClick={() => { const u = userCard; setUserCard(null); togglePremium(u.id, u.isPremium, u); }}>
                <Crown size={14} /> {userCard.isPremium ? 'Pro bekor qilish' : 'Pro berish'}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* D-3: panel o'zining tasdiq oynasini saqlab turardi. `ConfirmDialog`
          umumiy komponenti allaqachon mavjud va `useModalA11y` bilan
          jihozlangan (Escape, fokus tutqichi, `role="dialog"`). */}
      <ConfirmDialog
        open={confirmDialog.isOpen}
        title="Tasdiqlang"
        text={confirmDialog.text}
        confirmLabel="Tasdiqlash"
        cancelLabel="Bekor qilish"
        danger
        onConfirm={() => {
          const fn = confirmDialog.onConfirm;
          setConfirmDialog({ isOpen: false, text: '', onConfirm: null });
          fn?.();
        }}
        onCancel={() => setConfirmDialog({ isOpen: false, text: '', onConfirm: null })}
      />

      {/* ── M-1/M-2: e'tirozni bir oynada tuzatish ────────────────────
          Savol `questionId` bo'yicha 1 O'QISHDA ochiladi. Saqlangach shu
          savolga tegishli BARCHA e'tiroz yopiladi va lokal ro'yxat darhol
          yangilanadi — panel qayta yuklanmaydi (kvota tejaladi). */}
      <AnimatePresence>
        {fixTarget && (
          <FixQuestionModal
            objection={fixTarget}
            adminEmail={user?.email}
            showToast={showToast}
            onClose={() => setFixTarget(null)}
            onResolved={({ action, questionId, category: resolvedCat, patch, fullQuestion }) => {
              // E'tirozlar ro'yxati onSnapshot bilan o'zi yangilanadi;
              // savollar ro'yxati esa lokal — qo'lda moslaymiz va TO'LIQ savol obyekti bilan
              // (`topicId`, `mnemonic`, `image` yo'qolmasdan!) delta bundle navbatiga qo'shamiz.
              const existing = questions.find(q => q.id === questionId) || {};
              const cat = resolvedCat || patch?.category || fullQuestion?.category || fixTarget?.category || existing?.category;
              if (patch && questionId) {
                setQuestions(prev => prev.map(q =>
                  q.id === questionId ? { ...q, ...patch } : q));
                if (action === 'fixed' && cat) {
                  const merged = fullQuestion
                    ? { ...existing, ...fullQuestion, id: questionId, category: cat }
                    : { ...existing, ...patch, id: questionId, category: cat };
                  queueBundleUpsert(cat, merged);
                }
              }
              if (action === 'retired' && questionId && cat) {
                queueBundleDelete(cat, questionId);
              }
              if (action === 'fixed' || action === 'retired') setPendingPublish(true);
              setFixTarget(null);
            }}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
};

export default AdminPage;
