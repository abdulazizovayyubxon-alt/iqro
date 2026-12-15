import React, { useState, useEffect, useContext, useRef, useMemo, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AppContext } from '../context/AppContext';
import { ObjectionContext } from '../context/ObjectionContext';
import { ToastContext } from '../context/ToastContext';
import { useAuth, computeTrialStatus } from '../context/AuthContext';
import { useTrialExpiry } from '../hooks/useTrialExpiry';
import { isFreeDailyLimitReached } from '../utils/dailyGoal';
import { useTheory } from '../hooks/useTheory';
import { matchKeyPoint } from '../data/theory';
import TheoryPreCard from '../components/theory/TheoryPreCard';
import TheoryModal from '../components/theory/TheoryModal';
import { isTheorySeen, markTheorySeen } from '../services/theorySeen';
import { TOPICS, SUBJECTS, isComingSoon } from '../data/mockData';
import { topicsOfCategory, usePedAudience } from '../data/pedAudience';
import ComingSoonNotice from '../components/ComingSoonNotice';
import { motion, AnimatePresence } from 'framer-motion';
import { RefreshCw, ArrowLeft, X, Zap } from 'lucide-react';
import confetti from 'canvas-confetti';
import { prefersReducedMotion } from '../utils/motion';
import { vibrate } from '../utils/haptics';
import ObjectionModal from '../components/shared/ObjectionModal';
import ConfirmDialog from '../components/shared/ConfirmDialog';
import { dedupQuestions, getPreparedBank, peekPreparedBank } from '../utils/questionBank';
import { canUseFirestoreFallback, markFirestoreFallbackUsed } from '../utils/questionLoader';
import PremiumModal from '../components/PremiumModal';
import FreeMonthBanner from '../components/FreeMonthBanner';
import { BATCH_SIZE, QUESTION_TIMER_SECONDS } from '../config';
import { db, auth } from '../firebase';
import { collection, query, where, getDocs } from 'firebase/firestore';
import { getSettings, formatCount } from '../utils/settingsCache';
import { smartSort, summarizeTestResults, TIMED_OUT } from '../engine/SmartQuestionEngine';
import { buildMistakeDrill, mistakeKey } from '../engine/mistakeQueue';
import { loadFreshCategoryBank, reconcileReviewDataWithBank, looseQuestionKey } from '../utils/syncUserReviewCache';
import { examAtMs } from '../utils/examDate';
import { getOrCreateDeviceId } from '../utils/phone';
import { shuffleQuestionOptions } from '../utils/optionShuffle';
import { selectPlacementQuestions, PLACEMENT_QUESTION_COUNT } from '../utils/placementQuiz';
import { AnalyticsEvents } from '../services/analytics';
import { submitQuestionRequest, hasRequested } from '../services/questionRequests';
import { reportEmptyTopic, reportExhaustedTopic } from '../services/contentGaps';
import localforage from 'localforage';

import SubjectTopicChips, { BlockRow } from '../components/SubjectTopicChips';
import QuestionBox from '../components/test/QuestionBox';
import QuestionNavigator from '../components/test/QuestionNavigator';
import FlashcardView from '../components/test/FlashcardView';
import TestResults from '../components/test/TestResults';
import { useModalBackButton } from '../components/profile/useModalBackButton';

// ════════════════════════════════════════════════════════════════════════════
//  SESSIYA SAQLASH — ikki kalitli sxema
// ════════════════════════════════════════════════════════════════════════════
//
// ⚠️ AUDIT 2026-08-17 — bu yerda ikkita alohida nuqson bor edi:
//
// 1-BAND (MAXFIYLIK). Kalit YAGONA global `test_session` edi va tiklash sharti
//    `(!s.uid || s.uid === user?.uid)` — ya'ni `uid` YO'Q sessiya (masalan
//    token yangilanayotganda, `user` bir lahza null bo'lganda saqlangani)
//    ISTALGAN hisob tomonidan ochilardi. Umumiy qurilmada (maktab kompyuteri,
//    oiladagi bitta telefon) bir o'qituvchi boshqasining tugallanmagan testini
//    — javoblari bilan — ko'rardi. Bu AYNAN o'sha xato `ExamPage.jsx` da T-21
//    bandi sifatida yopilgan, bu faylga esa qo'llanmagan.
//    Endi: kalit uid bo'yicha ajratilgan VA tekshiruv qat'iy (uid bo'lmasa
//    yoki mos kelmasa — tiklanmaydi).
//
// 2-BAND (UNUMDORLIK). Yozuvga `fullPool` — FANNING BARCHA savollari — kirardi
//    va yozuv HAR javob/o'tishda, debounce'siz bajarilardi. O'lchov: CHQBT =
//    2 596 savol ≈ 2.45 MB; 50 savolli blokda ~100 yozuv ≈ 240 MB IndexedDB
//    trafigi, har teginishda o'rta Android'da ~40–60 ms asosiy oqim bloklanishi.
//    Bu ustiga-ustak `firebase.js` da `persistentLocalCache`dan voz kechishga
//    sabab bo'lgan AYNI IndexedDB qatlamini bosim ostida ushlab turardi.
//
//    Yechim — og'ir va yengil ma'lumotni AJRATISH:
//      · `test_pool_${uid}`    — hovuz, BIR MARTA (hovuz yasalganda) yoziladi;
//      · `test_session_${uid}` — javoblar/joriy savol, har o'zgarishda, lekin
//                                debounce bilan va ~2–5 KB hajmda.
//    `questions` ham saqlanmaydi: u `pool.slice(batch*BATCH_SIZE, ...)` dan
//    aynan qayta hosil bo'ladi (pastdagi blok effekti bilan bir xil formula).
//    `stamp` ikki yozuvni bog'laydi — hovuz almashib, sessiya eski qolsa
//    javoblar boshqa savollarga yopishib qolmasligi uchun.
const sessionKeyFor = (uid) => `test_session_${uid}`;
const poolKeyFor = (uid) => `test_pool_${uid}`;
// Eski yagona kalit — faqat tozalash uchun (ichida 2.4 MB qolib ketgan bo'lishi
// mumkin, hech qachon o'qilmaydi).
const LEGACY_SESSION_KEY = 'test_session';

// Kechiktirilgan hovuz yozuvini bajaradi (generateFullPool dagi izohga
// qarang). Modul darajasida: `visibilitychange` tinglovchisi bir marta
// o'rnatiladi va faqat barqaror ref'ni ko'radi.
const flushPendingPool = (pendingRef) => {
  const job = pendingRef.current;
  if (!job) return;
  pendingRef.current = null;
  localforage.setItem(poolKeyFor(job.uid), job.record)
    .catch(e => console.error('Save test pool error:', e));
};

// Taymer rejimi foydalanuvchi tanlovi sifatida saqlanadi (T-10).
const TIMER_MODE_KEY = 'test_timer_mode';
const TIMER_MODES = ['countdown', 'stopwatch', 'off'];
const readTimerMode = () => {
  try {
    const v = localStorage.getItem(TIMER_MODE_KEY);
    return TIMER_MODES.includes(v) ? v : 'stopwatch';
  } catch {
    return 'stopwatch';
  }
};

const BATCH_SIZE_KEY = 'zehin_batch_size';
const QUICK_BATCH_SIZE = 15;
const readPreferredBatchSize = (overrideSize) => {
  if (overrideSize === QUICK_BATCH_SIZE || overrideSize === BATCH_SIZE) return overrideSize;
  try {
    const saved = Number(localStorage.getItem(BATCH_SIZE_KEY));
    return saved === QUICK_BATCH_SIZE ? QUICK_BATCH_SIZE : BATCH_SIZE;
  } catch {
    return BATCH_SIZE;
  }
};

const TestPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const { user, userDoc } = useAuth();
  const { state, batchCommitResults, updateState, saveCustomMnemonic, recordDailyQuestionAnswered } = useContext(AppContext);
  const mode = state.testMode || 'exam';
  const setMode = (m) => updateState({ testMode: m });
  const topicId = state.topicId ?? -1;
  // Aralash mashq uchun bo'limlar to'plami (Tahlil sahifasidagi «mixed» qadam).
  // Bo'sh/yaroqsiz bo'lsa null — oddiy test mantiqi o'zgarmaydi.
  const topicSubset = Array.isArray(state.topicSubset) && state.topicSubset.length > 0
    ? state.topicSubset
    : null;
  const goBack = () => {
    clearSavedSession();
    navigate('/dashboard');
  };
  const { addObjection, hasReported } = useContext(ObjectionContext);
  const [showPremiumModal, setShowPremiumModal] = useState(false);
  const [reqJustSent, setReqJustSent] = useState(false);
  // Yozuv ketayotganda tugma bloklanadi. Ilgari bu yo'q edi va `addDoc`
  // kutilayotganda qayta bosish yangi hujjat yaratardi: 2026-08-29 da bitta
  // foydalanuvchi 1,7 soniyada 6 ta bir xil so'rov yozgan.
  const [reqSending, setReqSending] = useState(false);
  const [showRepetitionBanner, setShowRepetitionBanner] = useState(() => {
    try {
      return localStorage.getItem('hide_repetition_banner') !== 'true';
    } catch {
      return true;
    }
  });

  const handleDismissBanner = () => {
    setShowRepetitionBanner(false);
    try {
      localStorage.setItem('hide_repetition_banner', 'true');
    } catch (e) {
      console.error(e);
    }
  };
  const { isTrialExpired } = useTrialExpiry();
  const pedAudience = usePedAudience();
  const isFreeLimitReached = isFreeDailyLimitReached(isTrialExpired, state.dailyGoal);



  // Premium tekshiruvli mavzu o'zgartirish
  const setTopicId = (id) => {
    if (isFreeLimitReached) {
      setShowPremiumModal(true);
      return;
    }
    updateState({ topicId: id });
  };
  const { showToast } = useContext(ToastContext);
  const [questions, setQuestions] = useState([]);
  const [currentQ, setCurrentQ] = useState(0);
  const [answers, setAnswers] = useState({});
  // Savollar panjarasi (T-11). Bayroq («keyin qaytaman») mashq rejimida
  // YO'Q: bu yerda javob darhol tekshiriladi, ya'ni «shubhali» holat
  // savolning o'zida ✓/✕ bo'lib ko'rinadi — bayroq ikkinchi, ortiqcha
  // belgi bo'lardi. U faqat imtihonda ma'noli (ExamPage).
  const [navOpen, setNavOpen] = useState(false);
  // `true` — birinchi kadrdayoq skelet. `false` bo'lganda mount va yuklash
  // effekti orasidagi kadrda «Mavzu tayyorlanmoqda» bo'sh ekrani va «Ko'proq
  // savol kerak» tugmasi chaqnab o'tardi (2026-09-11). Mount effekti
  // generateFullPool ni HAR DOIM chaqiradi va u holatni o'zi tushiradi.
  const [isGenerating, setIsGenerating] = useState(true);
  // Hovuz BO'SH qolganda buning SABABI: `null` — savol rostdan yo'q;
  // 'paywall' — obuna/sinov muddati tugagan (403 yoki permission-denied);
  // 'network' — server band (429), Firestore kvotasi tugagan yoki aloqa yo'q;
  // 'comingSoon' — fanning savollari hali joylanmagan (mockData `comingSoon`).
  //
  // ⚠️ 2026-08-30 TAHLILI — nega bu ajratildi: uchala holat ham BITTA
  // « Mavzu tayyorlanmoqda » ekranini va « Ko'proq savol kerak » tugmasini
  // ko'rsatardi. Ya'ni obunasi tugagan odamga ilova "sizda obuna yo'q"
  // emas, "bizda savol yo'q" derdi. Natija: questionRequests dagi 41
  // so'rovning 36 tasi (88%) sinov muddati TUGAGAN foydalanuvchilardan
  // kelgan, 73 foizi esa "Barcha bo'limlar" bo'yicha — ya'ni bazada
  // 3024 ta CHQBT savoli turganda "savol yetarli emas" deb yozilgan.
  const [emptyReason, setEmptyReason] = useState(null);
  const [showResults, setShowResults] = useState(false);
  const [amiDelta, setAmiDelta] = useState(0); // shu sessiyada AMI necha ballga o'zgargani
  const [gainedTiers, setGainedTiers] = useState([]); // shu sessiyada olingan track darajalari (muhr-qator)
  const [reward, setReward] = useState({ points: 0, freezes: 0 }); // daraja uchun berilgan ball/zaxira
  const [selectedBatch, setSelectedBatch] = useState(0);
  const [isPlacement, setIsPlacement] = useState(() => location.state?.placement === true);
  const isPlacementRef = useRef(location.state?.placement === true);
  const [activeBatchSize, setActiveBatchSize] = useState(() => (
    location.state?.placement === true
      ? PLACEMENT_QUESTION_COUNT
      : readPreferredBatchSize(location.state?.batchSize)
  ));
  const freshDrillRef = useRef(location.state?.freshDrill === true || location.state?.placement === true);
  const handleBatchSizeChange = (nextSize) => {
    if (nextSize === activeBatchSize) return;
    setActiveBatchSize(nextSize);
    setSelectedBatch(0);
    try { localStorage.setItem(BATCH_SIZE_KEY, String(nextSize)); } catch { /* ignore */ }
  };
  const [showBlockPicker, setShowBlockPicker] = useState(false); // Blok tanlash oynasi (blok chipi orqali)

  // New States: Difficulty Filter and Timer Mode
  const [diffFilter] = useState('ALL'); // 'ALL', 'Y1', 'Y2', 'Y3'
  // ⚠️ AUDIT 2026-08-19, T-10 BAND — sukut bo'yicha `countdown` edi.
  //
  //   Mashq rejimida har savolga 60 soniya sanalar va vaqt tugaganda javob
  //   AVTOMATIK «xato» deb yozilardi. Yangi savolni birinchi marta ko'rayotgan
  //   odam o'ylab ulgurmay xato olardi. Taymerni o'chirish mumkin edi, lekin
  //   bu haqda yagona ishora `title` atributida edi — MOBILDA KO'RINMAYDI.
  //
  //   Endi mashqda sukut bo'yicha SEKUNDOMER: vaqt o'lchanadi, lekin
  //   jazolamaydi. Imtihon sur'atini mashq qilmoqchi bo'lgan foydalanuvchi
  //   taymerga ataylab o'tadi va bu tanlov ESLAB QOLINADI (ilgari har
  //   sahifa ochilganda `countdown`ga qaytardi).
  const [timerMode, setTimerModeState] = useState(readTimerMode);
  const setTimerMode = (m) => {
    setTimerModeState(m);
    try { localStorage.setItem(TIMER_MODE_KEY, m); } catch { /* xotira bloklangan */ }
  };

  // Javobsiz savollar qolganda oxirgi savolda yakunlash tasdig'i
  const [showFinishConfirm, setShowFinishConfirm] = useState(false);

  // Objection Modal State
  const [showObjectionModal, setShowObjectionModal] = useState(false);
  const [activeReviewTab, setActiveReviewTab] = useState('analysis');

  // Timer — har soniyalik wall-clock holati TimerPill komponentida yashaydi
  // (fon/qo'ng'iroqqa chidamli va butun sahifani qayta render qilmaydi).
  const explanationRef = useRef(null);
  const questionStartTimeRef = useRef(Date.now());
  const questionTimesRef = useRef({});
  // Shu blok ichida `dailyGoal.answered` ga allaqachon qo'shilgan savol indekslari (ikki marta sanamaslik uchun)
  const preCountedRef = useRef({});
  // Test natijasini ikki marta saqlashdan himoya (double-tap / sekin tarmoq)
  const committedRef = useRef(false);
  const sessionCheckedRef = useRef(false);
  const isResumingRef = useRef(false);
  // Hovuz «shtampi» — sessiya yozuvi qaysi hovuzga tegishli ekanini bildiradi.
  // Hovuz qayta yasalsa shtamp o'zgaradi va eski sessiya yaroqsiz bo'ladi.
  const poolStampRef = useRef(null);
  // Debounce taymeri (sessiya yozuvi uchun)
  const saveTimerRef = useRef(null);
  // Bo'sh vaqtda yoziladigan hovuz: { uid, record } | null
  const pendingPoolRef = useRef(null);

  // ── Faqat progress yozuvini o'chirish, hovuz qoladi ──
  // Natija ekranida ishlatiladi: keyingi blokka o'tish uchun hovuz kerak,
  // lekin tugagan blokning javoblari tiklanmasligi kerak.
  const clearSessionProgress = () => {
    clearTimeout(saveTimerRef.current);
    const uid = user?.uid;
    if (uid) localforage.removeItem(sessionKeyFor(uid)).catch(() => {});
  };

  // ── Sessiyani to'liq o'chirish (ikkala kalit ham) ──
  // Testdan chiqishda: hovuzni ham qoldirmaymiz, aks holda 2.4 MB gacha yozuv
  // hech kimga kerak bo'lmagan holda IndexedDB'da yotib qolardi.
  const clearSavedSession = () => {
    clearSessionProgress();
    // Hali yozilmagan hovuz ham bekor — aks holda o'chirilgandan KEYIN
    // yozilib, 2.4 MB lik yozuv IndexedDB'da qaytadan paydo bo'lardi.
    pendingPoolRef.current = null;
    const uid = user?.uid;
    if (uid) localforage.removeItem(poolKeyFor(uid)).catch(() => {});
  };

  // ── Sessiyani DARHOL yozish (debounce'ni kutmasdan) ──
  // Ref orqali chaqiriladi: `visibilitychange` tinglovchisi bir marta
  // o'rnatiladi, lekin har doim eng so'nggi holatni yozishi kerak.
  const persistRef = useRef(null);
  persistRef.current = () => {
    const uid = user?.uid;
    if (!uid || questions.length === 0 || showResults || !poolStampRef.current) return;
    // FAQAT yengil ma'lumot: hovuz va savollar bu yerda YO'Q (yuqoridagi izoh).
    localforage.setItem(sessionKeyFor(uid), {
      uid,
      activeCategory: state.activeCategory,
      mode,
      topicId,
      topicSubset,
      poolStamp: poolStampRef.current,
      selectedBatch,
      batchSize: activeBatchSize,
      currentQ,
      answers,
      comboCount,
      questionTimes: questionTimesRef.current,
      preCounted: preCountedRef.current,
      savedAt: Date.now(),
    }).catch(e => console.error('Save test session error:', e));
  };

  // Eski global `test_session` yozuvini bir marta tozalaymiz — ichida 2.4 MB
  // qolib ketgan bo'lishi mumkin va u boshqa hech qachon o'qilmaydi.
  useEffect(() => {
    localforage.removeItem(LEGACY_SESSION_KEY).catch(() => {});
  }, []);

  // Vaqt tugaganda (countdown) — savol «vaqt tugadi» deb belgilanadi.
  // TimerPill onExpire orqali chaqiradi.
  //
  // T-10: bu belgi endi XATO EMAS. `summarizeTestResults` uni javob berilmagan
  // savol kabi o'tkazib yuboradi — statistikaga ham, xatolar ro'yxatiga ham,
  // takrorlash kartalariga ham tushmaydi. Foydalanuvchi to'g'ri javobni va
  // izohni baribir ko'radi (QuestionBox `answers[currentQ] >= 0` ni tekshiradi).
  const handleTimeExpire = () => {
    setAnswers(prev => (prev[currentQ] === undefined ? { ...prev, [currentQ]: TIMED_OUT } : prev));
    questionTimesRef.current[currentQ] = Math.min(
      QUESTION_TIMER_SECONDS,
      (questionTimesRef.current[currentQ] || 0) + QUESTION_TIMER_SECONDS
    );
  };

  const accumulateTime = () => {
    if (answers[currentQ] === undefined && questionStartTimeRef.current) {
      let elapsed = 0;
      if (timerMode === 'countdown') {
        elapsed = Math.min(QUESTION_TIMER_SECONDS, Math.round((Date.now() - questionStartTimeRef.current) / 1000));
      } else if (timerMode === 'stopwatch') {
        // Tab fon rejimida qolib ketganda 7200s kabi yolg'on qiymat tushmasin (ExamPage bilan bir xil 180s chegara)
        elapsed = Math.min(180, Math.round((Date.now() - questionStartTimeRef.current) / 1000));
      }
      questionTimesRef.current[currentQ] = (questionTimesRef.current[currentQ] || 0) + elapsed;
      questionStartTimeRef.current = Date.now();
    }
  };

  // Motivatsion so'zlar va combo
  const [comboCount, setComboCount] = useState(0);
  const [motivationText, setMotivationText] = useState('');
  const motivationTimerRef = useRef(null);

  // Konspekt. `theoryCardOpen` — 1-savol ustidagi ixcham kartochka holati;
  // «o'qilgan» belgisi endi komponent ichida emas, localStorage'da yashaydi
  // (`services/theorySeen`), shuning uchun sahifadan chiqib qaytilsa ham qoladi.
  const [showTheoryModal, setShowTheoryModal] = useState(false);
  const [theoryCardOpen, setTheoryCardOpen] = useState(false);
  const theoryMarkedRef = useRef(false);

  // Flashcard state
  const [fcFlipped, setFcFlipped] = useState(false);
  const [fcKnown, setFcKnown] = useState({}); // { [index]: true/false }

  // ⚠️ 2026-09-14 — mashq testida chiqish/almashtirish tasdig'i YO'Q (mahsulot qarori).
  // Ilgari birinchi javobdan keyin «orqaga» «Testdan chiqish» oynasini, fan/bo'lim/blok
  // bosilishi esa «Hozirgi test bekor qilinadi» oynasini ochardi — mashq uchun ortiqcha
  // to'siq. Sahifadan chiqilsa javoblar sessiyada qoladi va shu fan/bo'limga qaytilganda
  // tiklanadi; fan/bo'lim/blok almashtirilsa tugallanmagan blok natijaga qo'shilmaydi.
  // Orqa tugma himoyasi (`useExitGuard`) faqat imtihonda qoladi (ExamPage).

  // Premium/blok modali ochiq bo'lsa orqa tugma sahifadan emas, modaldan chiqaradi
  // (fan/mavzu tanlagichlarning orqa-tugma himoyasi SubjectTopicChips ichida)
  useModalBackButton(showPremiumModal || showBlockPicker, () => {
    setShowPremiumModal(false);
    setShowBlockPicker(false);
  });

  // Motivatsiya timeout'ini unmount'da tozalash
  useEffect(() => () => clearTimeout(motivationTimerRef.current), []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setActiveReviewTab('analysis');
    // Yangi savolga o'tilganda vaqt o'lchovini boshlash
    // (taymer effekti TimerPill'ga ko'chgani uchun shu yerda tiklanadi).
    questionStartTimeRef.current = Date.now();
  }, [currentQ]);


  const [fullPool, setFullPool] = useState([]);

  const generateReqRef = useRef(0);

  const topicSubsetKey = topicSubset?.join(',') || '';
  useEffect(() => {
    if (isFreeLimitReached) {
      setIsGenerating(false);
      return;
    }
    generateFullPool();
    // topicSubset va pedAudience o'zgarsa ham qayta yig'iladi
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topicId, mode, state.activeCategory, diffFilter, topicSubsetKey, pedAudience, isFreeLimitReached]);

  useEffect(() => {
    if (isResumingRef.current) {
      isResumingRef.current = false;
      return;
    }
    if (fullPool.length > 0) {
      const start = selectedBatch * activeBatchSize;
      setQuestions(fullPool.slice(start, start + activeBatchSize));
      setCurrentQ(0);
      setFcFlipped(false);
      setAnswers({});
      setNavOpen(false);
      questionTimesRef.current = {};
      preCountedRef.current = {};
      committedRef.current = false; // yangi bo'lim → natijani qayta saqlashga ruxsat
      // Natija ekranida bo'lim almashtirilsa yangi bo'lim savollari ko'rinishi kerak
      setShowResults(false);
      setComboCount(0);
      setMotivationText('');
    } else {
      setQuestions([]);
      setCurrentQ(0);
      setAnswers({});
    }
  }, [selectedBatch, fullPool, activeBatchSize]);

  // Dashboard'dagi blok chipidan kelinganda (navigate state.openBlocks) — hovuz
  // yuklangach blok tanlagichni bir marta avtomatik ochamiz.
  const blockIntentRef = useRef(location.state?.openBlocks === true);
  useEffect(() => {
    if (blockIntentRef.current && fullPool.length > activeBatchSize && mode !== 'mistakes') {
      blockIntentRef.current = false;
      setShowBlockPicker(true);
    }
  }, [fullPool, mode, activeBatchSize]);

  const generateFullPool = async () => {
    const currentReq = ++generateReqRef.current;
    setIsGenerating(true);

    // session check on initial mount
    if (!sessionCheckedRef.current) {
      sessionCheckedRef.current = true;
      const uid = user?.uid;
      if (freshDrillRef.current) {
        freshDrillRef.current = false;
        if (uid) localforage.removeItem(sessionKeyFor(uid)).catch(() => {});
      } else {
      try {
        // Tizimga kirmagan holatda tiklash UMUMAN qilinmaydi: egasi aniq
        // bo'lmagan sessiya begona qurilmada ochilmasligi kerak.
        const s = uid ? await localforage.getItem(sessionKeyFor(uid)) : null;
        // topicSubset ham kalitning bir qismi: aralash mashqda topicId ikkala
        // holatda ham -1 bo'ladi, shuning uchun usiz eski sessiya tiklanardi
        const sameSubset = (s?.topicSubset || []).join(',') === (topicSubset || []).join(',');
        // ⚠️ Egalik QAT'IY (AUDIT 2026-08-17, 1-band): uid bo'lmasa yoki mos
        // kelmasa — tiklanmaydi. Kamchiligi (juda kam holatda bitta sessiya
        // yo'qolishi) maxfiylikdan arzon — ExamPage'dagi T-21 bilan bir xil qaror.
        const sessionOk = s && !!s.uid && s.uid === uid
          && s.activeCategory === state.activeCategory && s.mode === mode
          && s.topicId === topicId && sameSubset && !!s.poolStamp;

        if (sessionOk) {
          // Hovuz alohida yozuvda — shtamp va savollar bazasi versiyasi (dbVersion)
          // mos kelishi shart, aks holda admin savolni tuzatib versiyani oshirganda ham
          // foydalanuvchi eski hovuzdagi xato savolni qayta ko'raverardi.
          const [p, vData] = await Promise.all([
            localforage.getItem(poolKeyFor(uid)),
            getSettings('version', { scope: 'session', ttlMs: null }).catch(() => null),
          ]);
          const remoteVer = vData?.dbVersion || 0;
          const pool = Array.isArray(p?.pool) ? p.pool : null;
          const versionOk = s.mode === 'mistakes' || !remoteVer || p?.dbVersion === remoteVer;
          const poolOk = pool && pool.length > 0 && p.stamp === s.poolStamp && versionOk;

          if (poolOk && currentReq === generateReqRef.current) {
            const savedBatchSize = s.batchSize === QUICK_BATCH_SIZE ? QUICK_BATCH_SIZE : BATCH_SIZE;
            const batch = s.selectedBatch || 0;
            const start = batch * savedBatchSize;
            // `questions` saqlanmaydi — hovuzdan aynan shu formula bilan
            // qayta hosil qilinadi (blok effekti ham shuni ishlatadi).
            const restored = pool.slice(start, start + savedBatchSize);
            if (restored.length > 0) {
              isResumingRef.current = true;
              poolStampRef.current = s.poolStamp;
              setActiveBatchSize(savedBatchSize);
              setFullPool(pool);
              setSelectedBatch(batch);
              setQuestions(restored);
              setCurrentQ(Math.min(s.currentQ || 0, restored.length - 1));
              setAnswers(s.answers || {});
              setComboCount(s.comboCount || 0);
              questionTimesRef.current = s.questionTimes || {};
              preCountedRef.current = s.preCounted || {};
              setIsGenerating(false);
              return;
            }
          }
          // Hovuz yo'qolgan/yaroqsiz yoki versiya yangilangan — eski sessiyani tozalaymiz va pastda
          // hovuz normal yo'l bilan yangi bazadan qaytadan yasaladi.
          localforage.removeItem(sessionKeyFor(uid)).catch(() => {});
          localforage.removeItem(poolKeyFor(uid)).catch(() => {});
        }
      } catch (err) {
        console.error("Load test session error:", err);
      }
      }
    }

    setShowResults(false);
    setAnswers({});
    setNavOpen(false);
    questionTimesRef.current = {};
    preCountedRef.current = {};
    setCurrentQ(0);
    setFcFlipped(false);
    setFcKnown({});

    // Savollari hali joylanmagan fan (mockData `comingSoon`): tarmoqqa umuman
    // chiqilmaydi — API 404 va Firestore zaxirasi baribir bo'sh qaytarardi —
    // va bo'sh mavzu signali yozilmaydi. Bo'sh ekranda «tez orada» kartasi chiqadi.
    if (mode !== 'mistakes' && isComingSoon(state.activeCategory)) {
      if (currentReq === generateReqRef.current) {
        setFullPool([]);
        setEmptyReason('comingSoon');
        setIsGenerating(false);
      }
      return;
    }

    // Yuklash nima sababdan uzilgani — bo'sh ekran matnini SHU belgilaydi.
    let failure = null;
    let poolDbVersion = 0;

    try {
      let qList = [];

      if (mode === 'mistakes') {
        const catStats = state.stats?.[state.activeCategory];
        const rawMistakesSource = catStats?.mistakes || [];

        if (rawMistakesSource.length > 0) {
          let bank = { ready: false, byId: new Map(), byKey: new Map(), byLoose: new Map() };
          try {
            const vData = (await getSettings('version', { scope: 'session', ttlMs: null }).catch(() => null)) || { dbVersion: 0 };
            poolDbVersion = vData.dbVersion || 0;
            bank = await loadFreshCategoryBank(state.activeCategory);
          } catch (e) {
            console.warn('Izohlarni tiklab bo\'lmadi:', e?.message);
          }

          const reconciled = reconcileReviewDataWithBank(state.activeCategory, state, bank);
          if (reconciled.changed) {
            updateState((prev) => {
              const latest = reconcileReviewDataWithBank(state.activeCategory, prev, bank);
              if (!latest.changed) return {};
              return {
                spacedCards: latest.spacedCards,
                stats: {
                  ...(prev.stats || {}),
                  [state.activeCategory]: {
                    ...(prev.stats?.[state.activeCategory] || {}),
                    mistakes: latest.mistakes,
                  },
                },
              };
            });
          }

          const mistakesSource = reconciled.mistakes || [];
          const catTopicIds = new Set(topicsOfCategory(state.activeCategory, pedAudience).map(t => t.id));
          const inActiveCat = (t) => (Array.isArray(t.category)
            ? t.category.includes(state.activeCategory)
            : t.category === state.activeCategory);
          // Mavzu NOMI 28 fanda takrorlanadi ("Pedagogik mahorat", "Kasb standarti") —
          // avval aniq `topicId` bo'yicha, yo'q bo'lsa `TOPICS.some` bo'yicha tekshiramiz!
          const filteredMistakes = mistakesSource.filter(m => {
            if (m.topicId === -1 || m.isPartnerSet) return true;
            if (m.topicId !== undefined && m.topicId !== null) return catTopicIds.has(m.topicId);
            if (!m.topic) return true;
            const anyMatch = TOPICS.some(t => t.name === m.topic);
            return !anyMatch || TOPICS.some(t => t.name === m.topic && inActiveCat(t));
          });

          const drill = buildMistakeDrill(filteredMistakes, reconciled.spacedCards || []);

          qList = drill.map((m) => {
            const cleanQ = m.question ? m.question.replace(/\s*\(Savol kodi:\s*#[a-zA-Z0-9_-]+\)/gi, '') : '';
            const banked = (m.id && bank.byId?.get(m.id)) ||
              bank.byKey?.get(mistakeKey(m)) ||
              (cleanQ ? bank.byLoose?.get(looseQuestionKey(cleanQ)) : null);

            if (bank.ready && !banked) {
              return null;
            }

            const shared = {
              ...(banked?.id || m.id ? { id: banked?.id || m.id } : {}),
              q: banked?.q || cleanQ,
              topicId: banked?.topicId ?? m.topicId,
              explanation: banked?.explanation || m.explanation || t('test.correctAnswerWas', { answer: m.correct }),
              mnemonic: banked?.mnemonic || m.mnemonic,
              source: banked?.source || m.source,
              image: banked?.image,
              isHtml: banked?.isHtml,
            };
            if (banked?.opts && banked.opts.length > 0 && typeof banked.correct === 'number') {
              return {
                ...shared,
                opts: banked.opts,
                correct: banked.correct,
              };
            }
            if (m.opts && m.opts.length > 0) {
              return {
                ...shared,
                opts: m.opts,
                correct: m.opts.findIndex(o =>
                  o.replace(/^[A-D]\)\s*/, '') === String(m.correct || '').replace(/^[A-D]\)\s*/, '')
                ),
              };
            }
            return {
              ...shared,
              opts: [`A) ${m.correct}`, 'B) —', 'C) —', 'D) —'],
              correct: 0,
            };
          }).filter(q => q && q.correct >= 0).map(q => shuffleQuestionOptions(q));
        }
      } else {
        // 1. Savol bazasi versiyasi — bitta hujjat (settings/version).
        //
        // KESH SEANS DOIRASIDA (sessionStorage), TTL YO'Q. Nega aynan shunday:
        //   · TTL qo'ysak, admin savolni tuzatgandan keyin foydalanuvchi eski
        //     paket bilan TTL tugaguncha qolardi — savol mazmuni bu yerda
        //     muhim, shuning uchun ilova har ochilganda yangisi olinadi;
        //   · lekin BITTA seans ichida TestPage va ExamPage o'rtasida
        //     qatnaganda takror o'qish bekorga edi (ilgari har mount = 1 o'qish,
        //     ExamPage'da esa har imtihon boshlanishida).
        // Kalit ikkala sahifada bir xil, ya'ni kesh ular orasida bo'linadi.
        const vData = (await getSettings('version', { scope: 'session', ttlMs: null }))
          || { dbVersion: 0, urls: {} };
        const remoteVersion = vData.dbVersion || 0;
        poolDbVersion = remoteVersion;
        // `vData.urls` ATAYLAB ishlatilmaydi — ochiq Storage havolalari orqali
        // yuklash yo'li olib tashlangan (audit 2026-08-05, 2-band).

        // v2: old Storage-bundle caches are invalidated; fresh Firestore data will be used
        const cacheKey = `bundle_v2_${state.activeCategory}`;
        const versionKey = `version_v2_${state.activeCategory}`;
        const tierKey = `tier_v2_${state.activeCategory}`;

        // 2. Telefon xotirasidan izlaymiz
        const [localCategoryVersion, localTier] = await Promise.all([
          localforage.getItem(versionKey),
          localforage.getItem(tierKey),
        ]);
        const wantsFull = !isTrialExpired;
        const needsTierUpgrade = wantsFull && localTier === 'free';
        // Oflayn paytda `remoteVersion === 0` bo'ladi — 0 bilan keshni bekor QILMAYMIZ!
        const effectiveVersion = remoteVersion > 0 ? remoteVersion : (localCategoryVersion || 0);
        const versionStale = remoteVersion > 0 && localCategoryVersion !== remoteVersion;
        const bankRef = { cat: state.activeCategory, version: `${effectiveVersion}_${localTier || 'full'}` };
        let bank = (!versionStale && !needsTierUpgrade) ? peekPreparedBank(bankRef) : null;
        let rawList = bank ? null : await localforage.getItem(cacheKey);
        const staleCache = Array.isArray(rawList) && rawList.length > 0 ? rawList : null;

        // 3. Agar telefonda savollar yo'q bo'lsa, versiya eskirgan bo'lsa yoki free→Pro yangilanishi kerak bo'lsa
        if (!bank && (!staleCache || versionStale || needsTierUpgrade)) {
          // auth.currentUser sahifa yuklanishida null bo'lishi mumkin — kuting
          let currentUser = auth.currentUser;
          if (!currentUser) {
            currentUser = await new Promise((resolve) => {
              let settled = false;
              let timerId = null;
              const unsub = auth.onAuthStateChanged(u => {
                if (settled) return;
                settled = true;
                clearTimeout(timerId);
                unsub();
                resolve(u);
              });
              timerId = setTimeout(() => {
                if (settled) return;
                settled = true;
                unsub();
                resolve(null);
              }, 5000);
            });
          }
          if (!currentUser) {
            throw new Error('Foydalanuvchi tizimga kirmagan');
          }
          const token = await currentUser.getIdToken();

          let paywalled = false;
          let throttled = false;
          let apiStatus = null;
          let apiErrorCode = null;
          let fetchedTier = wantsFull ? 'full' : 'free';

          {
            try {
              const res = await fetch(`/api/get-questions?category=${encodeURIComponent(state.activeCategory)}`, {
                headers: {
                  Authorization: `Bearer ${token}`,
                  'X-Device-Id': getOrCreateDeviceId(),
                }
              });
              if (!res.ok) {
                apiStatus = res.status;
                apiErrorCode = `api_${res.status}`;
                if (res.status === 403) {
                  paywalled = true;
                  failure = 'paywall';
                  showToast(t('test.toastPremiumRequired'), 'error');
                  setShowPremiumModal(true);
                }
                if (res.status === 429) {
                  throttled = true;
                  failure = 'network';
                  showToast(t('test.toastServerBusy'), 'error');
                }
                throw new Error('Server error: ' + res.status);
              }
              const contentType = res.headers.get('content-type') || '';
              if (!contentType.includes('application/json')) {
                apiErrorCode = 'api_not_json';
                throw new Error('API JSON qaytarmadi (dev muhitida normal holat)');
              }
              fetchedTier = res.headers.get('x-zehin-access') === 'free-sample' ? 'free' : 'full';
              rawList = await res.json();
            } catch (err) {
              if (!apiErrorCode) apiErrorCode = 'network';
              console.warn("API bundle yuklanmadi:", err.message);
              // Tarmoq uzilgan (403 bo'lmagan) holatda mavjud oflayn keshni saqlab qolamiz!
              rawList = (!paywalled && staleCache) ? staleCache : [];
            }
          }

          if (rawList && rawList.length > 0 && rawList !== staleCache) {
            await localforage.setItem(cacheKey, rawList);
            if (remoteVersion > 0) await localforage.setItem(versionKey, remoteVersion);
            await localforage.setItem(tierKey, fetchedTier);
            bankRef.version = `${effectiveVersion}_${fetchedTier}`;
          }

          // 🔄 FALLBACK (Circuit Breaker bilan): faqat paket yo'q (404) yoki
          // dev muhitida (`api_not_json`), seansda fan boshiga max 1 marta.
          // Server 5xx / tarmoq uzilishida ommaviy ~3 000 o'qishga tushilmaydi!
          if ((!rawList || rawList.length === 0) && canUseFirestoreFallback(state.activeCategory, { paywalled, throttled, apiStatus, apiErrorCode })) {
            markFirestoreFallbackUsed(state.activeCategory);
            console.warn("Bundle mavjud emas — Firestore dan fan bo'yicha bir martalik zaxira o'qilmoqda...");
            try {
              const qRef = collection(db, 'questions');
              const snap = await getDocs(query(qRef, where('category', '==', state.activeCategory)));
              rawList = snap.docs.map(d => ({ id: d.id, ...d.data() }))
                .filter(q => q.status !== 'retired');
              console.log(`✅ Firestore dan ${rawList.length} ta savol yuklandi (1 ta so'rov)`);
              if (rawList.length > 0) {
                await localforage.setItem(cacheKey, rawList);
                await localforage.setItem(versionKey, remoteVersion);
              }
            } catch (fsErr) {
              if (fsErr?.code === 'permission-denied') {
                paywalled = true;
                failure = 'paywall';
                showToast(t('test.toastPremiumRequired'), 'error');
                setShowPremiumModal(true);
              } else if (fsErr?.code === 'resource-exhausted') {
                console.error('Firestore kvotasi tugagan:', fsErr);
                failure = 'network';
                showToast(t('test.toastServerBusy'), 'error');
              } else {
                console.error("Firestore fallback xatosi:", fsErr);
                failure = 'network';
              }
              rawList = [];
            }
          } else if ((!rawList || rawList.length === 0) && !paywalled && !throttled && !failure) {
            failure = 'network';
            showToast(t('test.toastServerBusy'), 'error');
          }
        }

        // Fan filtri, matn tozalash va takror kaliti — bankda, bo'laklab va
        // fan+versiya uchun BIR MARTA. Bo'lim filtri undan keyin qo'llanadi:
        // tozalash savolning bo'limi va fanini o'zgartirmaydi, ya'ni to'plam
        // aynan oldingidek chiqadi (questionBank.test.js).
        if (!bank) bank = await getPreparedBank(bankRef, rawList || []);
        if (currentReq !== generateReqRef.current) return;
        rawList = bank;

        // Agar ma'lum bir mavzu tanlangan bo'lsa, JavaScript yordamida tezkor filter qilamiz
        if (topicId !== -1) {
          const topicObj = TOPICS.find(t => t.id === topicId);
          const expectedCategory = topicObj ? topicObj.category : state.activeCategory;
          rawList = rawList.filter(q => q.topicId === topicId && q.category === expectedCategory);
        } else {
          rawList = rawList.filter(q => q.category === state.activeCategory);
        }

        // Aralash mashq (reja «mixed» qadami): faqat tanlangan bir necha
        // bo'lim savollari qoladi — bloklab emas, aralashtirib mashq qilish uchun
        if (topicSubset && topicSubset.length > 0) {
          rawList = rawList.filter(q => topicSubset.includes(q.topicId));
        }

        // BAZADAGI XATOLIKLARNI OLDINI OLISH: Faqat joriy fan mavzularini qoldiramiz
        // pedmahorat umumiy fan: faqat tanlangan yo'nalish bo'limlari (data/pedAudience)
        const validTopicIds = topicsOfCategory(state.activeCategory).map(t => t.id);
        
        rawList = rawList.filter(q => validTopicIds.includes(q.topicId));

        // Dublikat savollarni tozalaymiz (kirish kontekst qismlarini hisobga
        // olmagan holda). Kalit har savol uchun bankda allaqachon hisoblangan.
        rawList = dedupQuestions(rawList);

        // 🧠 SMART SORT — aqlli savol tanlash
        // Kirish diagnostikasi (placement) bo'lsa, dastlabki 15 ta savol fanning
        // barcha bo'limlaridan tekis (round-robin) tanlanadi.
        if (isPlacementRef.current && topicId === -1) {
          const placementSet = selectPlacementQuestions(rawList, validTopicIds, PLACEMENT_QUESTION_COUNT);
          const placementIds = new Set(placementSet.map(q => q.id || q.q));
          const restSorted = smartSort(
            rawList.filter(q => !placementIds.has(q.id || q.q)),
            {
              topicStats: state.topicStats,
              spacedCards: state.spacedCards || [],
              mistakes: (state.stats?.[state.activeCategory]?.mistakes) || [],
              activeCategory: state.activeCategory,
              batchSize: rawList.length,
              topicId,
              repetitionLimit: state.repetitionLimit ?? 0,
            }
          );
          qList = [...placementSet, ...restSorted];
        } else {
          qList = smartSort(rawList, {
            topicStats: state.topicStats,
            spacedCards: state.spacedCards || [],
            mistakes: (state.stats?.[state.activeCategory]?.mistakes) || [],
            activeCategory: state.activeCategory,
            batchSize: rawList.length,
            topicId,
            repetitionLimit: state.repetitionLimit ?? 0
          });
        }
      }

      let finalPool = qList;
      if (diffFilter !== 'ALL') {
        finalPool = qList.filter(q => q.difficulty === diffFilter);
      }

      if (currentReq === generateReqRef.current) {
        setFullPool(finalPool);
        // Sabab faqat hovuz BO'SH qolgandagina ma'noli.
        setEmptyReason(finalPool.length === 0 ? failure : null);

        // ── Kontent bo'shlig'i signali (2026-08-31) ──
        // «Ko'proq savol kerak» tugmasini bo'sh ekranni ko'rganlarning ozgina
        // qismi bosadi — qolgani shunchaki ortga qaytadi. Ya'ni so'rovlar
        // talabning qiyshiq namunasi. Shu sababli HODISANING O'ZI yoziladi:
        // mavzu rostdan bo'sh chiqdimi yoki odam uni tugatib qo'ydimi.
        // Kvota qulflari (kuniga/haftasiga bir marta) contentGaps.js da.
        if (user && mode !== 'mistakes') {
          const tier = computeTrialStatus(userDoc || {}).status === 'premium' ? 'pro' : 'trial';
          const gapInfo = {
            category: state.activeCategory,
            categoryName: SUBJECTS.find(sub => sub.id === state.activeCategory)?.name || state.activeCategory,
            topicId,
            topicName,
          };
          if (finalPool.length === 0 && !failure) {
            reportEmptyTopic(user, tier, gapInfo);
          } else if (finalPool.length > 0) {
            // «Tugatgan» mezoni: berilgan javoblar soni hovuz hajmiga yetgan.
            // Takror javoblar ham sanaladi, ya'ni bu ANIQ o'lchov emas — lekin
            // yo'nalishi to'g'ri: shuncha javob bergan odam yangi savolni
            // deyarli ko'rmayapti va takrordan charchay boshlaydi.
            const answered = topicId === -1
              ? topicsOfCategory(state.activeCategory).reduce((sum, tp) => sum + (state.topicStats?.[tp.id]?.answered || 0), 0)
              : (state.topicStats?.[topicId]?.answered || 0);
            if (answered >= finalPool.length) {
              reportExhaustedTopic(user, tier, gapInfo);
            }
          }
        }

        // ── Hovuzni BIR MARTA yozamiz ──
        // Bu yerdagi yozuv og'ir (CHQBT'da ~2.4 MB), lekin u seans boshida
        // BITTA marta bo'ladi — javob bosilganda emas. Shtamp sessiya yozuvini
        // shu hovuzga bog'laydi.
        //
        // ⚠️ 2026-09-11 — yozuv endi BO'SH VAQTDA. IndexedDB `put` qiymatni
        // asosiy oqimda sinxron nusxalaydi (o'lchov: kompyuterda 12–20 ms,
        // telefonda ~100 ms) va bu aynan birinchi savol chiziladigan paytga
        // to'g'ri kelardi. Ilova fonga o'tsa kutmasdan yoziladi (pastdagi
        // `visibilitychange`), testdan chiqilsa bekor qilinadi.
        const uid = user?.uid;
        if (uid && finalPool.length > 0) {
          const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          poolStampRef.current = stamp;
          pendingPoolRef.current = {
            uid,
            record: {
              uid,
              stamp,
              dbVersion: poolDbVersion,
              activeCategory: state.activeCategory,
              mode,
              topicId,
              topicSubset,
              pool: finalPool,
            },
          };
          const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 300));
          idle(() => flushPendingPool(pendingPoolRef), { timeout: 2000 });
        } else {
          poolStampRef.current = null;
          pendingPoolRef.current = null;
        }

        // Analitika: yangi test sessiyasi boshlandi (bo'lim navigatsiyasida emas — bu effekt
        // faqat fan/mavzu/rejim o'zgarganda ishlaydi)
        if (finalPool.length > 0) {
          AnalyticsEvents.testStart(topicName, mode);
        }
      }
    } catch (error) {
      console.error("Firestore Error:", error);
      if (currentReq === generateReqRef.current) {
        showToast(t('test.toastLoadError'), 'error');
        // Hovuz ATAYLAB bo'shatiladi: aks holda oldingi fanning savollari
        // ekranda qolib ketardi. Sabab — "aloqa/server", chunki bu yerga
        // faqat kutilmagan uzilish tushadi (token olinmadi, tarmoq uzildi).
        setFullPool([]);
        setEmptyReason('network');
      }
    } finally {
      if (currentReq === generateReqRef.current) {
        setIsGenerating(false);
      }
    }
  };

  const generateQuestions = () => {
    generateFullPool();
  };

  const handleSelect = (qIndex, optIdx) => {
    if (answers[qIndex] !== undefined) return;

    // 7+3 sinov muddati tugagan va Pro olmagan foydalanuvchi kuniga qat'iy 50 ta savol ishlay oladi
    if (isFreeDailyLimitReached(isTrialExpired, state.dailyGoal)) {
      setShowPremiumModal(true);
      return;
    }

    const elapsed = Math.min(QUESTION_TIMER_SECONDS, Math.round((Date.now() - questionStartTimeRef.current) / 1000));
    questionTimesRef.current[qIndex] = (questionTimesRef.current[qIndex] || 0) + elapsed;

    if (!preCountedRef.current[qIndex]) {
      preCountedRef.current[qIndex] = true;
      recordDailyQuestionAnswered();
    }

    setAnswers(prev => ({ ...prev, [qIndex]: optIdx }));
    const q = questions[qIndex];
    vibrate(q.correct === optIdx ? 12 : [20, 30, 20]);

    if (q.correct === optIdx) {
      const newCombo = comboCount + 1;
      setComboCount(newCombo);

      const MOTIVATIONS = [
        { min: 1, words: t('test.motiv.t1', { returnObjects: true }) },
        { min: 3, words: t('test.motiv.t3', { returnObjects: true }) },
        { min: 5, words: t('test.motiv.t5', { returnObjects: true }) },
        { min: 10, words: t('test.motiv.t10', { returnObjects: true }) },
      ];
      const tier = [...MOTIVATIONS].reverse().find(m => newCombo >= m.min);
      const word = (tier && Array.isArray(tier.words)) ? tier.words[Math.floor(Math.random() * tier.words.length)] : t('test.motivFallback');
      setMotivationText(newCombo >= 3 ? t('test.motivCombo', { word, combo: newCombo }) : word);
      clearTimeout(motivationTimerRef.current);
      motivationTimerRef.current = setTimeout(() => setMotivationText(''), 2000);

      // Konfetti — har to'g'ri javobda emas, faqat katta combo bosqichlarida (5, 10, 15...)
      if (newCombo >= 5 && newCombo % 5 === 0 && !prefersReducedMotion()) {
        confetti({
          particleCount: newCombo >= 10 ? 200 : 120,
          spread: 90,
          origin: { y: 0.7 },
          colors: newCombo >= 10 ? ['#FFD700', '#FFA500', '#FF4500'] : ['#34D399', '#10B981', '#ffffff']
        });
      }
    } else {
      setComboCount(0);
      setMotivationText('');
    }

    if (user?.isPremium) {
      setTimeout(() => {
        explanationRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 400);
    }
  };

  const handleObjection = async (text, reason) => {
    const qObj = questions[currentQ];
    const ok = await addObjection(topicId, state.activeCategory, qObj, text, reason, {
      userAnswer: answers[currentQ],
      source: 'test',
    });
    if (!ok) return false;
    setShowObjectionModal(false);
    showToast(t('test.toastObjectionThanks'), 'success');
    return true;
  };

  const handleFlashcardKnown = (known) => {
    setFcKnown(prev => ({ ...prev, [currentQ]: known }));
    if (currentQ < questions.length - 1) {
      setCurrentQ(prev => prev + 1);
      setFcFlipped(false);
    } else {
      const knownCount = Object.values({ ...fcKnown, [currentQ]: known }).filter(Boolean).length;
      showToast(t('test.toastFlashcardDone', { known: knownCount, total: questions.length }), 'info');
    }
  };

  // ── Sessiyani avtomatik saqlash (debounce 400 ms) ──
  // Avval bu effekt har javob/o'tishda DARHOL ishga tushar va yozuvga butun
  // `fullPool` kirardi. Endi yozuv yengil (~2–5 KB) va 400 ms ichida ketma-ket
  // kelgan o'zgarishlar bitta yozuvga yig'iladi: tez javob berayotgan
  // foydanaluvchi asosiy oqimni bloklamaydi.
  useEffect(() => {
    if (questions.length === 0 || showResults) return;
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => persistRef.current?.(), 400);
    return () => clearTimeout(saveTimerRef.current);
  }, [answers, currentQ, selectedBatch, comboCount, questions.length, showResults]);

  // Ilova fonga tushganda / yopilganda — debounce'ni KUTMASDAN yozamiz.
  // Mobil PWA foydalanuvchisi ilovani 400 ms ichida yopishi mumkin.
  useEffect(() => {
    // Hovuz sessiyadan OLDIN: tiklashda sessiya shtampi hovuzga mos kelishi shart.
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      flushPendingPool(pendingPoolRef);
      persistRef.current?.();
    };
    const onPageHide = () => { flushPendingPool(pendingPoolRef); persistRef.current?.(); };
    document.addEventListener('visibilitychange', onHide);
    // `pagehide` — iOS Safari'da `visibilitychange` har doim ishonchli emas
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  useEffect(() => {
    setSelectedBatch(0);
    setReqJustSent(false); // mavzu/fan/subset o'zgarsa blok va so'rov holatini tiklash
  }, [topicId, mode, state.activeCategory, topicSubsetKey, pedAudience]);

  const topicObj = TOPICS.find(t => t.id === topicId);
  const topicName = topicId === -1 ? t('test.allSections') : (topicObj?.name || t('test.allSections'));

  // Shu mavzu uchun avval so'rov yuborilganmi (localStorage) yoki shu sessiyada yuborildimi
  const reqAlreadySent = reqJustSent || (user ? hasRequested(user.uid, state.activeCategory, topicId) : false);

  // "Ko'proq savol kerak" — tirik halqa so'rovi (questionRequests)
  const handleRequestMore = async () => {
    if (!user) { showToast(t('test.toastLoginToRequest'), 'error'); return; }
    if (reqSending) return;
    setReqSending(true);
    const categoryName = SUBJECTS.find(s => s.id === state.activeCategory)?.name || state.activeCategory;
    const res = await submitQuestionRequest(user, {
      category: state.activeCategory,
      categoryName,
      topicId,
      topicName,
    });
    if (res.ok) {
      setReqJustSent(true);
      showToast(t('test.toastRequestOk'), 'success');
    } else if (res.reason === 'duplicate') {
      setReqJustSent(true);
      showToast(t('test.toastRequestDup'), 'info');
    } else {
      showToast(t('test.toastRequestErr'), 'error');
    }
    setReqSending(false);
  };

  const handleShowResults = () => {
    if (committedRef.current) return; // ikki marta bosish / sekin tarmoq himoyasi
    committedRef.current = true;
    // Hovuz saqlanadi: natija ekranidan «keyingi blok»ga o'tish mumkin.
    clearSessionProgress();
    setShowResults(true);
    // 🧠 SMART ENGINE: Natijalarni tahlil qilish va bir marta saqlash
    // `examAtMs` — takrorlash oralig'i imtihon sanasidan oshib ketmasin (T-5):
    // 150 kunlik oraliq imtihonga 20 kun qolganda ma'nosiz.
    const results = summarizeTestResults(
      questions, answers, state.spacedCards || [], topicId, questionTimesRef.current,
      { examAtMs: examAtMs() }
    );

    // Add total session time and topicId to results
    const totalSessionTime = Object.values(questionTimesRef.current).reduce((a, b) => a + b, 0);
    results.sessionTime = totalSessionTime;
    results.topicId = topicId;
    results.preCountedDaily = Object.keys(preCountedRef.current).filter(
      (k) => answers[k] !== undefined && answers[k] !== TIMED_OUT
    ).length;

    const commitResult = batchCommitResults(results);
    setAmiDelta(commitResult?.amiDelta || 0);
    setGainedTiers(commitResult?.gained || []);
    setReward({ points: commitResult?.rewardPoints || 0, freezes: commitResult?.rewardFreezes || 0 });

    // ⚠️ AUDIT 2026-08-06, T-14 BAND — bu yerda `fetch('/api/send-result', ...)`
    // turardi, LEKIN `api/send-result.js` fayli mavjud emas (api/ da aynan 12 ta
    // funksiya bor va u ular orasida yo'q). `fetch` 404 da reject QILMAYDI va javob
    // o'qilmasdi, shuning uchun xato hech qayerda ko'rinmasdi: «natijani Telegramga
    // yuborish» hech qachon ishlamagan, har test yakunida esa bekorga so'rov ketardi.
    // O'lik chaqiruv olib tashlandi. Funksiya kerak bo'lsa — Vercel Hobby 12 funksiya
    // chegarasi sababli YANGI endpoint emas, `notify-admin.js` ga `action=result`
    // qo'shilishi kerak (naqsh: `action=delete-request`).
    const correctCount = Object.keys(answers).filter(k => answers[k] === questions[parseInt(k)]?.correct).length;
    AnalyticsEvents.testComplete(topicName, correctCount, questions.length);
  };

  const correctCount = Object.keys(answers).filter(k => answers[k] === questions[parseInt(k)]?.correct).length;

  // ── Nazariya: joriy savolning O'Z mavzusi bo'yicha (aralash testda ham) ──
  const currentTopicId = questions[currentQ]?.topicId ?? topicId;
  const { theory: currentTheory, loading: theoryLoading } = useTheory(currentTopicId);

  // Konspekt kartochkasi imtihon rejimida chiqmaydi (u imtihon simulyatsiyasi)
  // va aralash mashqda ham (topicId -1 — u yerda bitta mavzu yo'q).
  const theoryCardEligible = mode !== 'exam' && topicId >= 0 && questions.length > 0;

  // Mavzuga BIRINCHI kirishda kartochka ochiq, keyingi kirishlarda yig'ilgan.
  // `theoryLoading` kutiladi: zaxira matnda `updatedAt` bo'lmagani uchun
  // kutmasak kartochka bir lahza ochilib, keyin yopilib ko'z oldida sakrardi.
  useEffect(() => {
    if (!theoryCardEligible || theoryLoading || !currentTheory) {
      setTheoryCardOpen(false);
      return;
    }
    setTheoryCardOpen(!isTheorySeen(user?.uid, topicId, currentTheory.updatedAt));
  }, [topicId, theoryCardEligible, theoryLoading, currentTheory, user?.uid]);

  // Mavzu almashsa «belgilandi» qulfi ochiladi
  useEffect(() => { theoryMarkedRef.current = false; }, [topicId]);

  // «O'qildi» — kartochka qo'lda yopilganda yoki birinchi javob berilganda.
  // Ochilishning o'ziga qarab belgilamaymiz: tasodifan kirib darrov chiqqan
  // odam konspektni umuman ko'rmay qolardi.
  const markTheoryRead = useCallback(() => {
    if (theoryMarkedRef.current || !theoryCardEligible || theoryLoading || !currentTheory) return;
    theoryMarkedRef.current = true;
    markTheorySeen(user?.uid, topicId, currentTheory.updatedAt);
  }, [theoryCardEligible, theoryLoading, currentTheory, user?.uid, topicId]);

  useEffect(() => {
    if (Object.keys(answers).length > 0) markTheoryRead();
  }, [answers, markTheoryRead]);

  // Xato javobdan keyin aynan kerakli nazariy band topiladi. Savol matniga
  // TO'G'RI javob ham qo'shiladi — u ko'pincha bandning kalit so'zini beradi.
  const theoryMatch = useMemo(() => {
    const q = questions[currentQ];
    const picked = answers[currentQ];
    if (!q || picked === undefined || picked === q.correct) return null;
    if (!currentTheory || currentTheory.keyPoints.length === 0) return null;
    return matchKeyPoint(`${q.q || ''} ${q.opts?.[q.correct] || ''}`, currentTheory);
  }, [questions, currentQ, answers, currentTheory]);

  // Bepul limit tekshiruvi — faqat yangi blok/kirishda (faol blokning 50-savoli
  // javobi va yakuniy natija ekrani uzilib qolmasligi uchun). Blok ichidagi 51-savol
  // `handleSelect` ichida `PremiumModal` bilan to'xtatiladi.
  if (isFreeLimitReached && !showResults && Object.keys(answers).length === 0) {
    return (
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="limit-container">
        <div className="limit-card">
          <div className="limit-icon">🔒</div>
          <div className="limit-title">{t('test.limitTitle')}</div>
          <div className="limit-text">
            {t('test.limitText')}
          </div>
          <button className="limit-btn-primary" onClick={() => setShowPremiumModal(true)}>
            {t('test.limitActivate')}
          </button>
          <button className="limit-btn-secondary" onClick={goBack}>{t('test.backHomeArrow')}</button>
        </div>
        <PremiumModal isOpen={showPremiumModal} onClose={() => setShowPremiumModal(false)} source="test-limit" />
      </motion.div>
    );
  }

  if (isGenerating) {
    return (
      <div className="test-skeleton-container">
        {/* Header Skeleton */}
        <div className="test-skeleton-header">
           <div className="test-skeleton-line" style={{ width: '40%', height: 24 }} />
           <div className="test-skeleton-line" style={{ width: '20%', height: 24 }} />
        </div>
        {/* Question Text Skeleton */}
        <div className="test-skeleton-box">
          <div className="test-skeleton-line" style={{ width: '100%', height: 22, marginBottom: 12, animationDelay: '0.1s' }} />
          <div className="test-skeleton-line" style={{ width: '80%', height: 22, marginBottom: 24, animationDelay: '0.2s' }} />
          
          {/* Answers Skeletons */}
          {[1,2,3,4].map((i, idx) => (
            <div key={i} className="test-skeleton-line" style={{ width: '100%', height: 56, borderRadius: 16, marginBottom: 10, animationDelay: `0.${3 + idx}s` }} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ maxWidth: 720, margin: '0 auto', padding: '12px 16px 80px' }}>
      {questions.length === 0 && <FreeMonthBanner onPayClick={() => setShowPremiumModal(true)} />}

      {/* Header — fan + mavzu + blok chiplari (Dashboard bilan bir xil), pastida jami savol soni va 15/50 blok hajmi */}
      {(() => {
        const totalBatches = Math.ceil(fullPool.length / activeBatchSize);
        const hasBlocks = mode !== 'mistakes' && totalBatches > 1;
        const rangeStart = selectedBatch * activeBatchSize + 1;
        const rangeEnd = Math.min((selectedBatch + 1) * activeBatchSize, fullPool.length);
        const openBlockPicker = () => setShowBlockPicker(true);
        const canSwitchBatchSize = mode !== 'mistakes' && fullPool.length > QUICK_BATCH_SIZE;
        return (
          <div style={{ paddingBottom: 12, borderBottom: '1px solid var(--border)', marginBottom: 12 }}>
            <SubjectTopicChips
              state={state}
              updateState={updateState}
              SUBJECTS={SUBJECTS}
              TOPICS={TOPICS}
              setTopicId={setTopicId}
              belowRow={fullPool.length > 0 && mode !== 'mistakes' ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 160 }}>
                    <BlockRow
                      label={hasBlocks ? t('selector.blockOf', { n: selectedBatch + 1, total: totalBatches }) : null}
                      hint={hasBlocks
                        ? `${t('test.questionRange', { start: rangeStart, end: rangeEnd })} · ${t('test.totalAvailable', { count: formatCount(fullPool.length) })}`
                        : t('test.totalAvailable', { count: formatCount(fullPool.length) })}
                      onClick={hasBlocks ? openBlockPicker : undefined}
                      ariaLabel={t('test.selectBlock')}
                    />
                  </div>
                  {canSwitchBatchSize && (
                    <div
                      role="group"
                      aria-label={t('test.batchSizeLabel', 'Blok hajmi')}
                      style={{
                        display: 'inline-flex', background: 'var(--bg3)', borderRadius: 10,
                        padding: 2, gap: 2, border: '1px solid var(--border)', flexShrink: 0,
                      }}
                    >
                      {[
                        { size: QUICK_BATCH_SIZE, label: t('test.batchQuick15', '15 tezkor'), icon: true },
                        { size: BATCH_SIZE, label: t('test.batchFull50', '50 blok'), icon: false },
                      ].map(opt => {
                        const active = activeBatchSize === opt.size;
                        return (
                          <button
                            key={opt.size}
                            type="button"
                            onClick={() => handleBatchSizeChange(opt.size)}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 3,
                              padding: '4px 9px', borderRadius: 8, border: 'none',
                              background: active ? 'var(--bg2)' : 'transparent',
                              color: active ? 'var(--accent)' : 'var(--text3)',
                              fontWeight: active ? 800 : 600, fontSize: 'var(--fs-2xs)',
                              cursor: 'pointer', fontFamily: 'inherit',
                              boxShadow: active ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                            }}
                          >
                            {opt.icon && <Zap size={11} />}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}
            />
          </div>
        );
      })()}

      {/* Blok tanlash oynasi (blok chipi orqali) */}
      <AnimatePresence>
        {showBlockPicker && (
          <>
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setShowBlockPicker(false)}
              style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(3px)', zIndex: 1000 }}
            />
            <motion.div
              initial={{ y: '100%', x: '-50%' }} animate={{ y: 0, x: '-50%' }} exit={{ y: '100%', x: '-50%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              style={{
                position: 'fixed', bottom: 0, left: '50%', width: '100%', maxWidth: 720,
                background: 'var(--bg2)', borderTopLeftRadius: 24, borderTopRightRadius: 24,
                border: '1px solid var(--glass-border)', borderBottom: 'none',
                boxShadow: '0 -10px 40px rgba(0,0,0,0.15)', zIndex: 1001,
                display: 'flex', flexDirection: 'column', maxHeight: '70vh', overflow: 'hidden'
              }}
            >
              <div style={{ padding: '20px 20px 14px', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', borderBottom: '1px solid var(--border)' }}>
                <div style={{ minWidth: 0 }}>
                  <h3 style={{ fontSize: 'var(--fs-4xl)', fontWeight: 800, color: 'var(--text)', margin: 0, letterSpacing: '-0.01em' }}>{t('test.selectBlock')}</h3>
                  <div style={{ fontSize: 'var(--fs-md)', color: 'var(--text3)', marginTop: 2 }}>{t('test.totalAvailable', { count: formatCount(fullPool.length) })}</div>
                </div>
                <button onClick={() => setShowBlockPicker(false)} aria-label={t('common.close')} style={{ flexShrink: 0, background: 'var(--bg3)', border: 'none', width: 44, height: 44, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text2)', cursor: 'pointer' }}>
                  <X size={18} />
                </button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px 30px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))', gap: 8 }}>
                  {Array.from({ length: Math.ceil(fullPool.length / activeBatchSize) }).map((_, i) => {
                    const start = i * activeBatchSize + 1;
                    const end = Math.min((i + 1) * activeBatchSize, fullPool.length);
                    const isSel = selectedBatch === i;
                    return (
                      <button
                        key={i}
                        onClick={() => { setSelectedBatch(i); setShowBlockPicker(false); }}
                        style={{
                          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
                          minHeight: 54, borderRadius: 12, border: '1.5px solid',
                          background: isSel ? 'var(--accent)' : 'var(--bg3)',
                          borderColor: isSel ? 'var(--accent)' : 'transparent',
                          color: isSel ? '#fff' : 'var(--text)', cursor: 'pointer', transition: 'all 0.15s'
                        }}
                      >
                        <span style={{ fontSize: 'var(--fs-md)', fontWeight: 800 }}>{t('test.block', { n: i + 1 })}</span>
                        <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 600, opacity: 0.75 }}>{start}–{end}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {questions.length === 0 ? (
        <div className="empty-state-card">
          <div className={`empty-state-glow ${mode === 'mistakes' ? 'success' : emptyReason === 'paywall' ? 'warn' : 'info'}`} />
          <div className="empty-state-content">
            {mode === 'mistakes' ? (
              <>
                <div className="empty-state-icon success float-animation">🏆</div>
                <h3 className="empty-state-title">{t('test.emptyMistakesTitle')}</h3>
                <p className="empty-state-text">
                  {t('test.emptyMistakesText')}
                </p>
                <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
                  <button className="btn btn-outline" onClick={goBack}><ArrowLeft size={16} /> {t('test.changeSubject')}</button>
                </div>
              </>
            ) : emptyReason === 'comingSoon' ? (
              // Fan savollari hali joylanmagan — «savol so'rash» emas, muddat va muqobil
              <ComingSoonNotice category={state.activeCategory} variant="plain" onBack={goBack} />
            ) : emptyReason === 'paywall' ? (
              // Savollar BOR, lekin bu hisob uchun yopiq. Ilgari bu holat ham
              // "Mavzu tayyorlanmoqda" deb ko'rsatilardi va odam savol so'rardi.
              <>
                <div className="empty-state-icon warn float-animation">🔒</div>
                <h3 className="empty-state-title">{t('test.emptyPaywallTitle')}</h3>
                <p className="empty-state-text">
                  {t('test.emptyPaywallText')}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center' }}>
                  <button className="btn btn-primary" style={{ width: '220px' }} onClick={() => setShowPremiumModal(true)}>{t('test.emptyPaywallBtn')}</button>
                  <button className="btn btn-outline" style={{ width: '220px' }} onClick={goBack}><ArrowLeft size={16} /> {t('test.chooseOtherSubject')}</button>
                </div>
              </>
            ) : emptyReason === 'network' ? (
              // Server band (429), kvota tugagan yoki aloqa yo'q — savol
              // yetishmasligi EMAS. Yagona to'g'ri harakat: qayta urinish.
              <>
                <div className="empty-state-icon info float-animation">📡</div>
                <h3 className="empty-state-title">{t('test.emptyNetworkTitle')}</h3>
                <p className="empty-state-text">
                  {t('test.emptyNetworkText')}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center' }}>
                  <button className="btn btn-primary" style={{ width: '220px' }} onClick={() => generateFullPool()}><RefreshCw size={16} /> {t('test.emptyNetworkBtn')}</button>
                  <button className="btn btn-outline" style={{ width: '220px' }} onClick={goBack}><ArrowLeft size={16} /> {t('test.chooseOtherSubject')}</button>
                </div>
              </>
            ) : (
              <>
                <div className="empty-state-icon info float-animation">⏳</div>
                <h3 className="empty-state-title">{t('test.emptyInfoTitle')}</h3>
                <p className="empty-state-text">
                  {t('test.emptyInfoText')}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center' }}>
                  {reqAlreadySent ? (
                    <div style={{ width: '220px', padding: '12px', borderRadius: '14px', background: 'var(--green-bg)', color: 'var(--green)', fontWeight: 700, fontSize: 'var(--fs-md)', textAlign: 'center', border: '1px solid rgba(16,185,129,0.25)' }}>
                      {t('test.requestSent')}
                    </div>
                  ) : (
                    <button className="btn btn-primary" style={{ width: '220px' }} onClick={handleRequestMore} disabled={reqSending}>{reqSending ? t('test.requestSending') : t('test.needMore')}</button>
                  )}
                  {topicId !== -1 && (
                    <button className="btn btn-outline" style={{ width: '220px' }} onClick={() => setTopicId(-1)}>{t('test.allTopicsBtn')}</button>
                  )}
                  <button className="btn btn-outline" style={{ width: '220px' }} onClick={goBack}><ArrowLeft size={16} /> {t('test.chooseOtherSubject')}</button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : mode === 'flashcard' ? (
        <FlashcardView 
          questions={questions}
          currentQ={currentQ}
          setCurrentQ={setCurrentQ}
          fcFlipped={fcFlipped}
          setFcFlipped={setFcFlipped}
          fcKnown={fcKnown}
          handleFlashcardKnown={handleFlashcardKnown}
          setShowObjectionModal={setShowObjectionModal}
        />
      ) : (
        <div className="exam-mode-container">
          {!showResults ? (
            <>
              {/* 🎯 KIRISH DIAGNOSTIKASI BANNERI (faqat Onboardingdan keyingi 1-sessiyada, ixtiyoriy o'tkazib yuborish bilan) */}
              {isPlacement && (
                <div style={{
                  background: 'var(--blue-bg)',
                  border: '1.5px solid var(--accent)',
                  borderRadius: 16,
                  padding: '12px 14px',
                  marginBottom: 14,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 800, color: 'var(--accent)' }}>
                      🎯 {t('placement.bannerTitle', 'Kirish diagnostikasi · 15 ta savol (~5 daqiqa)')}
                    </div>
                    <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)', marginTop: 2, lineHeight: 1.4 }}>
                      {t('placement.bannerDesc', "Barcha bo'limlardan saralangan savollar — joriy darajangiz va shaxsiy rejangizni aniqlaydi.")}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      isPlacementRef.current = false;
                      setIsPlacement(false);
                      clearSavedSession();
                      navigate('/dashboard');
                    }}
                    style={{
                      padding: '6px 11px', borderRadius: 9,
                      background: 'var(--bg2)', border: '1px solid var(--border)',
                      color: 'var(--text3)', fontSize: 'var(--fs-xs)', fontWeight: 700,
                      cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0,
                    }}
                  >
                    {t('placement.skipBtn', "O'tkazib yuborish →")}
                  </button>
                </div>
              )}

              {/* Repetition Informational Banner */}
              {(state.repetitionLimit ?? 0) > 0 && showRepetitionBanner && (
                <motion.div 
                  initial={{ opacity: 0, y: -10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0 }}
                  style={{
                    background: 'var(--blue-bg)',
                    border: '1px solid rgba(14, 151, 224, 0.25)',
                    borderRadius: '16px',
                    padding: '12px 16px',
                    marginBottom: '16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    backdropFilter: 'blur(10px)',
                    boxShadow: '0 4px 12px rgba(0,0,0,0.03)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1 }}>
                    <div style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '10px',
                      background: 'var(--blue-bg)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--blue)',
                      flexShrink: 0
                    }}>
                      <RefreshCw size={16} />
                    </div>
                    <div style={{ fontSize: 'var(--fs-sm)', lineHeight: '1.4', color: 'var(--text2)' }}>
                      <strong style={{ color: 'var(--text)' }}>{t('test.repetitionActive')}</strong> {t('test.repetitionText', { pct: state.repetitionLimit ?? 0 })}
                    </div>
                  </div>
                  <button
                    onClick={handleDismissBanner}
                    aria-label={t('common.close')}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--text3)',
                      cursor: 'pointer',
                      width: '36px',
                      height: '36px',
                      padding: 0,
                      borderRadius: '50%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      transition: 'background 0.2s'
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(0,0,0,0.05)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                  >
                    <X size={16} />
                  </button>
                </motion.div>
              )}
              {/* Konspekt — to'siq emas, savol ustidagi ixcham qator.
                  Yig'ilgan holatda ham turadi: test davomida konspektga
                  yagona doimiy kirish nuqtasi shu. */}
              {theoryCardEligible && !theoryLoading && (
                <TheoryPreCard
                  theory={currentTheory}
                  open={theoryCardOpen}
                  onToggle={() => {
                    if (theoryCardOpen) markTheoryRead();
                    setTheoryCardOpen(v => !v);
                  }}
                  onOpenFull={() => { markTheoryRead(); setShowTheoryModal(true); }}
                />
              )}
              <QuestionBox
                questions={questions}
                currentQ={currentQ}
                answers={answers}
                topicId={topicId}
                topicName={topicName}
                mode={mode}
                timerMode={timerMode}
                setTimerMode={setTimerMode}
                QUESTION_TIMER_SECONDS={QUESTION_TIMER_SECONDS}
                accumulateTime={accumulateTime}
                onTimeExpire={handleTimeExpire}
                motivationText={motivationText}
                comboCount={comboCount}
                state={state}
                handleSelect={handleSelect}
                explanationRef={explanationRef}
                activeReviewTab={activeReviewTab}
                setActiveReviewTab={setActiveReviewTab}
                saveCustomMnemonic={saveCustomMnemonic}
                setShowObjectionModal={setShowObjectionModal}
                onPremiumClick={() => setShowPremiumModal(true)}
                theoryMatch={theoryMatch}
                onOpenTheory={() => setShowTheoryModal(true)}
              />
              {mode !== 'flashcard' && (
                <QuestionNavigator
                  questions={questions}
                  answers={answers}
                  currentQ={currentQ}
                  open={navOpen}
                  onToggle={() => setNavOpen(v => !v)}
                  onJump={(i) => { accumulateTime(); setCurrentQ(i); }}
                />
              )}

              <div className="q-nav" style={{ display: 'flex', justifyContent: 'space-between', marginTop: '16px' }}>
                <button disabled={currentQ === 0} className="btn btn-outline" onClick={() => { accumulateTime(); setCurrentQ(prev => prev - 1); }}>{t('common.back')}</button>
                {(Object.keys(answers).length === questions.length || currentQ === questions.length - 1) ? (
                  <button className="btn btn-primary" onClick={() => {
                    accumulateTime();
                    // Oxirgi savolda javobsiz savollar qolgan bo'lsa — avval tasdiq so'raymiz,
                    // aks holda foydalanuvchi tugmani bosolmay "qamalib" qolardi.
                    if (Object.keys(answers).length < questions.length) {
                      setShowFinishConfirm(true);
                    } else {
                      handleShowResults();
                    }
                  }}>{t('test.viewResults')}</button>
                ) : (
                  /* «Keyingi» — bu ekrandagi ASOSIY harakat. Ilgari u
                     «Orqaga» bilan bir xil `btn-outline` edi: ilovaning eng
                     ko'p takrorlanadigan ekranida oldinga yo'l hech qanday
                     vizual ustunlikka ega emasdi. */
                  <button className="btn btn-primary" onClick={() => { accumulateTime(); setCurrentQ(prev => prev + 1); }}>{t('test.next')}</button>
                )}
              </div>
            </>
          ) : (
            <TestResults
              correctCount={correctCount}
              amiDelta={amiDelta}
              gained={gainedTiers}
              reward={reward}
              questionsLength={questions.length}
              topicName={topicName}
              state={state}
              setMode={setMode}
              questions={questions}
              answers={answers}
              isPlacement={isPlacement}
              onExitPlacement={() => {
                isPlacementRef.current = false;
                setIsPlacement(false);
                navigate('/dashboard');
              }}
              onOpenPlan={() => {
                isPlacementRef.current = false;
                setIsPlacement(false);
                navigate('/analysis?tab=plan');
              }}
              onPracticeTopic={(tid) => {
                if (isFreeLimitReached) { setShowPremiumModal(true); return; }
                isPlacementRef.current = false;
                setIsPlacement(false);
                // `topicSubset: null` — aralash mashqning eski filtri qolib ketmasin
                updateState({ topicId: tid, testMode: 'exam', topicSubset: null });
              }}
              onRetryBlockMistakes={correctCount < questions.length ? () => {
                if (isFreeLimitReached) { setShowPremiumModal(true); return; }
                const wrongList = questions
                  .filter((q, idx) => answers[idx] !== q?.correct)
                  .map((q) => shuffleQuestionOptions(q));
                if (wrongList.length === 0) return;
                setQuestions(wrongList);
                setCurrentQ(0);
                setFcFlipped(false);
                setAnswers({});
                setNavOpen(false);
                questionTimesRef.current = {};
                committedRef.current = false;
                setShowResults(false);
                setComboCount(0);
                setMotivationText('');
              } : null}
              generateQuestions={generateQuestions}
              showToast={showToast}
              nextBatchLabel={(() => {
                const totalBatches = Math.ceil(fullPool.length / activeBatchSize);
                if (selectedBatch >= totalBatches - 1) return null;
                const start = (selectedBatch + 1) * activeBatchSize + 1;
                const end = Math.min((selectedBatch + 2) * activeBatchSize, fullPool.length);
                return `${start}–${end}`;
              })()}
              onNextBatch={selectedBatch < Math.ceil(fullPool.length / activeBatchSize) - 1 ? () => {
                setSelectedBatch(prev => prev + 1);
                setShowResults(false);
              } : null}
            />
          )}
        </div>
      )}

      {/* E'TIROZ MODALI */}
      <ObjectionModal
        isOpen={showObjectionModal}
        onClose={() => setShowObjectionModal(false)}
        question={questions[currentQ]}
        questionText={questions[currentQ]?.q}
        userAnswer={answers[currentQ]}
        showCorrectAnswer={mode === 'flashcard' ? fcFlipped : answers[currentQ] !== undefined}
        alreadyReported={Boolean(hasReported?.(questions[currentQ]))}
        onSubmit={handleObjection}
      />

      <PremiumModal
        isOpen={showPremiumModal}
        onClose={() => setShowPremiumModal(false)}
        source="test-inline"
      />

      {/* Konspekt — xato javobdan keyin aynan mos band ajratilgan holda */}
      <TheoryModal
        open={showTheoryModal}
        onClose={() => setShowTheoryModal(false)}
        topicId={currentTopicId}
        topicName={TOPICS.find(x => x.id === currentTopicId)?.name || topicName}
        highlight={theoryMatch?.index ?? null}
      />

      {/* Javobsiz savollar qolganda yakunlash tasdig'i */}
      <ConfirmDialog
        open={showFinishConfirm}
        title={t('test.finishTitle')}
        text={t('test.finishUnanswered', { count: questions.length - Object.keys(answers).length })}
        confirmLabel={t('test.finishAnyway')}
        onConfirm={() => { setShowFinishConfirm(false); handleShowResults(); }}
        onCancel={() => setShowFinishConfirm(false)}
      />
    </motion.div>
  );
};

export default TestPage;
