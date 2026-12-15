import React, { useState, useEffect, useContext, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { AppContext } from './context/AppContext';
import { useToast } from './context/ToastContext';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Shield, BookOpen, Clock, Palette, Compass } from 'lucide-react';
import BrandLogo, { ZehinMark } from './components/shared/BrandLogo';
import PullToRefresh, { RefreshRing } from './components/shared/PullToRefresh';
import { trackPageView, startPageTimer } from './services/analytics';
import { setUser, clearUser, captureError } from './services/sentry';
// `services/push` ning O'ZI yengil — `firebase/messaging` SDK'si u yerda
// dinamik yuklanadi (AUDIT 2026-08-17, `services/push.js` sarlavhasiga qarang).
import { enablePush, listenForegroundPush, recordPushState } from './services/push';
import { applyThemeColor, enterSplash, exitSplash, SPLASH_BG } from './utils/statusBar';

// Components (har doim kerak — code split qilinmaydi)
import Header from './components/Header';
import Sidebar from './components/Sidebar';
import OfflineIndicator from './components/OfflineIndicator';
import InterruptHost from './components/interrupts/InterruptHost';
import BottomNav from './components/BottomNav';

// ══════════════════════════════════════════════════════════════
// React.lazy — sahifalar faqat kerak bo'lganda yuklanadi
// Bu bundle'ni ~60% ga kamaytiradi (1.8MB → ~700KB asosiy chunk)
//
// ⚠️ 2026-08-31 — NAVIGATSIYA QOTIB QOLISHI. Har Vercel deploy OLDINGI
// paketni o'chiradi: shu kuni tekshirildi — 40 daqiqa oldin jonli bo'lgan
// `AdminPage-*.js` va `TestPage-*.js` endi 404 qaytardi. Ilova ochiq turgan
// odam (ayniqsa admin — u panelda uzoq o'tiradi) shu paytda hali
// yuklamagan sahifaga o'tsa, `import()` 404 ga uchraydi: manzil o'zgaradi,
// lekin modul kelmaydi — ekran o'zgarmay "qotib qoladi", ortga qaytish ham
// ishlamaydi (u ham xuddi shu chunk'ni so'raydi).
//
// To'g'ri javob — sahifani BIR MARTA qayta yuklash: shunda yangi
// index.html va yangi chunk nomlari olinadi. Qayta yuklash sessiyaga bir
// marta cheklangan (aks holda tarmoq uzilganda cheksiz halqa bo'lardi);
// ikkinchi xatoda ErrorBoundary o'z ekranini ko'rsatadi.
const CHUNK_RELOAD_KEY = 'iqro_chunk_reload';
const chunkFlag = {
  get() { try { return sessionStorage.getItem(CHUNK_RELOAD_KEY); } catch { return null; } },
  set() { try { sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now())); } catch { /* private rejim */ } },
  clear() { try { sessionStorage.removeItem(CHUNK_RELOAD_KEY); } catch { /* private rejim */ } },
};
const lazyPage = (factory) => React.lazy(() => factory().then((mod) => {
  // Muvaffaqiyatli yuklandi — bayroqni tozalaymiz, keyingi deploydan keyin
  // ham qutqaruv ishlashi uchun.
  chunkFlag.clear();
  return mod;
}).catch((err) => {
  if (!chunkFlag.get()) {
    chunkFlag.set();
    window.location.reload();
    // Reload boshlangunga qadar Suspense ushlab turiladi — xato ekrani
    // chaqnab o'tmasin.
    return new Promise(() => {});
  }
  throw err;
}));
// ══════════════════════════════════════════════════════════════
const Dashboard = lazyPage(() => import('./pages/Dashboard'));
const TestPage = lazyPage(() => import('./pages/TestPage'));
const ExamPage = lazyPage(() => import('./pages/ExamPage'));
const SmartReviewPage = lazyPage(() => import('./pages/SmartReviewPage'));
const LeaderboardPage = lazyPage(() => import('./pages/LeaderboardPage'));
const AchievementsPage = lazyPage(() => import('./pages/AchievementsPage'));
const AnalysisPage = lazyPage(() => import('./pages/AnalysisPage'));
const SchoolPage = lazyPage(() => import('./pages/SchoolPage'));
const AdminPage = lazyPage(() => import('./pages/AdminPage'));
const ReferralPage = lazyPage(() => import('./pages/ReferralPage'));
const PremiumPage = lazyPage(() => import('./pages/PremiumPage'));
const SettingsPage = lazyPage(() => import('./pages/SettingsPage'));
const ErrorNotebookPage = lazyPage(() => import('./pages/ErrorNotebookPage'));
const PrivacyPage = lazyPage(() => import('./pages/PrivacyPage'));
const TermsPage = lazyPage(() => import('./pages/TermsPage'));
const DeleteAccountPage = lazyPage(() => import('./pages/DeleteAccountPage'));
const AboutPage = lazyPage(() => import('./pages/AboutPage'));
const PartnerPage = lazyPage(() => import('./pages/PartnerPage'));
const LoginPage = lazyPage(() => import('./pages/LoginPage'));
const OnboardingPage = lazyPage(() => import('./pages/OnboardingPage'));
const ScrollDebugOverlay = lazyPage(() => import('./components/shared/ScrollDebugOverlay'));
const PerfOverlay = lazyPage(() => import('./components/shared/PerfOverlay'));

// ── Topilmadi (404) ─────────────────────────────────────────────
function NotFoundPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <div style={{
      minHeight: '60vh', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', textAlign: 'center',
      padding: '32px 20px', gap: 10,
    }}>
      <Compass size={44} style={{ color: 'var(--text3)', marginBottom: 4 }} aria-hidden="true" />
      <h1 style={{ fontSize: 'var(--fs-h1)', fontWeight: 800, color: 'var(--text)', margin: 0 }}>
        {t('notFound.title')}
      </h1>
      <p style={{ fontSize: 'var(--fs-body)', color: 'var(--text3)', margin: 0, maxWidth: 340, lineHeight: 1.5 }}>
        {t('notFound.desc')}
      </p>
      <button className="btn btn-primary" style={{ marginTop: 14 }} onClick={() => navigate('/dashboard', { replace: true })}>
        {t('notFound.home')}
      </button>
    </div>
  );
}

// ── Chunk'larni oldindan isitish ────────────────────────────────
// MUAMMO: route sahifalarida `exit` animatsiyasi YO'Q, shuning uchun eski
// ekran darhol yo'qoladi. Agar yangi sahifaning chunk'i hali yuklanmagan
// bo'lsa, o'rtada `PageSkeleton` chaqnab o'tadi — ekranlar «bir-biriga
// qoldiq qoldirgandek» ko'rinishi aynan shundan.
//
// Yechim: eng ko'p ishlatiladigan sahifalarni bo'sh vaqtda fonda yuklab
// qo'yamiz. Shunda navigatsiya paytida Suspense umuman qo'zg'almaydi.
// Tartib — foydalanish chastotasi bo'yicha; kamdan-kam ochiladiganlar
// (Admin, Migration, Maktab) ATAYIN ro'yxatda yo'q, ular og'ir va kerak
// bo'lganda yuklangani ma'qul.
const warmChunks = () => {
  const queue = [
    () => import('./pages/Dashboard'),
    () => import('./pages/TestPage'),
    () => import('./pages/ExamPage'),
    () => import('./pages/SmartReviewPage'),
    () => import('./pages/AnalysisPage'),
    () => import('./pages/AchievementsPage'),
    () => import('./pages/LeaderboardPage'),
    () => import('./pages/SettingsPage'),
    () => import('./pages/ErrorNotebookPage'),
  ];
  // Ketma-ket: bir vaqtda 9 ta so'rov tarmoqni bo'g'ib, birinchi ekranning
  // o'zini sekinlashtirardi. Har biri oldingisi tugagach, bo'sh kadrda.
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 300));
  let i = 0;
  const next = () => {
    if (i >= queue.length) return;
    queue[i++]().catch(() => { /* tarmoq yo'q — kerak bo'lganda qayta urinadi */ })
      .then(() => idle(next));
  };
  idle(next);
};

const THEMES = ['light', 'sepia', 'dark'];

const PAGE_NAMES = {
  '/': 'Test',
  '/dashboard': 'Dashboard',
  '/test': 'Test',
  '/exam': 'Imtihon',
  '/review': 'Takrorlash',
  '/leaderboard': 'Reyting',
  '/achievements': 'Yutuqlar',
  '/analysis': 'Tahlil',
  '/school': 'Maktab',
  '/referral': 'Taklif',
  '/errors': 'Xatolar daftari',
  '/partner': 'Hamkorlik',
  '/admin': 'Admin',
  '/settings': 'Sozlamalar',
  '/premium': 'Pro',
  '/about': 'Biz haqimizda',
  '/privacy': 'Maxfiylik siyosati',
  '/terms': 'Foydalanish shartlari',
  '/delete-account': 'Hisobni o\'chirish',
};

// ── Skeleton Loader — sahifa yuklanayotganda chiroyli ko'rinish ──
const PageSkeleton = () => {
  const appContext = useContext(AppContext);
  const activeCategory = appContext?.state?.activeCategory || 'chqbt';
  
  // Icon select based on category
  let WatermarkIcon = Shield;
  let themeColor = 'rgba(14, 151, 224, 0.05)'; // default azure
  
  if (activeCategory === 'til') {
    WatermarkIcon = BookOpen;
    themeColor = 'rgba(16, 185, 129, 0.04)'; // green
  } else if (activeCategory === 'tarix') {
    WatermarkIcon = Clock;
    themeColor = 'rgba(245, 158, 11, 0.04)'; // amber
  } else if (activeCategory === 'art') {
    WatermarkIcon = Palette;
    themeColor = 'rgba(8, 95, 144, 0.04)'; // deep azure
  }

  return (
    <div className="skeleton-page" style={{ position: 'relative', overflow: 'hidden' }}>
      {/* Dynamic Watermark Background */}
      <div style={{
        position: 'absolute',
        bottom: '-30px',
        right: '-30px',
        pointerEvents: 'none',
        zIndex: 0,
        animation: 'skeletonPulse 2.5s infinite ease-in-out',
        color: themeColor,
      }}>
        <WatermarkIcon size={260} style={{ strokeWidth: 1.2 }} />
      </div>

      {/* Sarlavha skeleton */}
      <div className="skeleton-header" style={{ position: 'relative', zIndex: 1 }}>
        <div className="skeleton-line skeleton-w40 skeleton-h24" />
        <div className="skeleton-line skeleton-w20 skeleton-h16" />
      </div>

      {/* Kartalar skeleton */}
      <div className="skeleton-cards" style={{ position: 'relative', zIndex: 1 }}>
        {[1, 2, 3].map(i => (
          <div key={i} className="skeleton-card">
            <div className="skeleton-line skeleton-w60 skeleton-h16" />
            <div className="skeleton-line skeleton-w80 skeleton-h12" />
            <div className="skeleton-line skeleton-w40 skeleton-h12" />
            <div className="skeleton-bar" />
          </div>
        ))}
      </div>

      {/* Kontent skeleton */}
      <div className="skeleton-content" style={{ position: 'relative', zIndex: 1 }}>
        {[1, 2, 3, 4, 5].map(i => (
          <div key={i} className="skeleton-row">
            <div className="skeleton-circle" />
            <div style={{ flex: 1 }}>
              <div className="skeleton-line skeleton-w70 skeleton-h14" />
              <div className="skeleton-line skeleton-w50 skeleton-h10" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// ── ErrorBoundary ────────────────────────────────────────────────────────
// AUDIT 2026-08-05, 22-BAND: avval `hasError` HECH QACHON tozalanmasdi va
// boundary `location`ga bog'lanmagan edi. Natijada bitta sahifadagi xatodan
// keyin BUTUN navigatsiya o'lik qolardi: foydalanuvchi boshqa bo'limga o'tsa
// ham xato ekrani turaverardi, yagona chiqish yo'li — sahifani yangilash.
//
// Endi `resetKey` (route yo'li) o'zgarganda holat tozalanadi: xato bergan
// sahifadan chiqish navigatsiya bilan ham ishlaydi.
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('ErrorBoundary caught an error', error, errorInfo);
    // Xatoni kuzatuvga ham yuboramiz — admin panelida ko'rinadi
    captureError(error, { componentStack: errorInfo?.componentStack?.slice(0, 1000) });
  }
  componentDidUpdate(prevProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', padding: '20px', textAlign: 'center', color: 'var(--text)' }}>
          <div style={{ fontSize: 80, marginBottom: 16 }}>🌿</div>
          <h1 style={{ fontSize: 24, fontWeight: 800, marginBottom: 8 }}>Kechirasiz, kichik nosozlik yuz berdi</h1>
          <p style={{ fontSize: 14, color: 'var(--text3)', maxWidth: 400, marginBottom: 24, lineHeight: 1.5 }}>
            Xavotir olmang, ma'lumotlaringiz xavfsiz. Boshqa bo'limga o'tsangiz ham davom etishingiz mumkin.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button onClick={() => this.setState({ hasError: false, error: null })} style={{ padding: '14px 28px', background: 'var(--accent)', color: '#fff', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 15, cursor: 'pointer' }}>
              Qayta urinish
            </button>
            <button onClick={() => window.location.reload()} style={{ padding: '14px 28px', background: 'transparent', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 12, fontWeight: 700, fontSize: 15, cursor: 'pointer' }}>
              Ilovani yangilash
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function App() {
  const { t } = useTranslation();
  const { user, userDoc, userDocLoaded, loading } = useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const navigateRef = React.useRef(navigate);
  navigateRef.current = navigate;
  const tRef = React.useRef(t);
  tRef.current = t;
  const appContext = useContext(AppContext);
  const [theme, setTheme] = useState('light');
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [onboardingChecked, setOnboardingChecked] = useState(false);
  const onboardingCheckedRef = React.useRef(null);

  // Yangi foydalanuvchimi tekshirish.
  //
  // KVOTA VA TEZLIK OPTIMIZATSIYASI: ilgari bu yerda `getDoc(doc(db, 'users', uid))`
  // chaqirilardi — AuthContext allaqachon o'sha hujjatni o'qigan bo'lsa ham
  // yana bitta ketma-ket o'qish va kutish qo'shardik. Endi `AuthContext` dan
  // keladigan `userDoc` va `userDocLoaded` ishlatiladi.
  //
  // `onboardingCheckedRef` bitta UID uchun faqat BIR MARTA qaror qabul qiladi:
  // Onboarding oxirgi qadamda aynan shu hujjatga `onboardingDone: true` yozadi —
  // agar har snapshotda qayta tekshirilsa, foydalanuvchi "Boshlash" tugmasiga
  // yetib bormasdan OnboardingPage ekrandan olib tashlanardi.
  useEffect(() => {
    if (!user?.uid) {
      onboardingCheckedRef.current = null;
      setOnboardingChecked(true);
      setNeedsOnboarding(false);
      return;
    }
    const uid = user.uid;
    const CACHE_KEY = `iqro_onboarding_${uid}`;
    let cachedOnboarding = null;
    try { cachedOnboarding = localStorage.getItem(CACHE_KEY); } catch { /* private rejim */ }
    if (cachedOnboarding) {
      onboardingCheckedRef.current = uid;
      setNeedsOnboarding(false);
      setOnboardingChecked(true);
      return;
    }
    if (onboardingCheckedRef.current === uid) return;
    if (!userDocLoaded) return;

    onboardingCheckedRef.current = uid;
    // Oflayn yoki kvota tugaganda `userDoc === null` bo'lishi mumkin:
    // bunday holatda mavjud foydalanuvchini qayta onboardingga tiqmaymiz.
    const done = userDoc ? userDoc.onboardingDone === true : true;
    if (userDoc && done) {
      try { localStorage.setItem(CACHE_KEY, '1'); } catch { /* ignore */ }
    }
    setNeedsOnboarding(!done);
    setOnboardingChecked(true);
  }, [user?.uid, userDocLoaded, userDoc]);

  // ── Sahifa kuzatuvi (Analytics) ──
  useEffect(() => {
    const pageName = PAGE_NAMES[location.pathname] || location.pathname;
    trackPageView(pageName, location.pathname);
    startPageTimer(pageName);
    document.title = `${pageName} | Zehin`;
  }, [location.pathname]);

  // ── Route almashganda scroll tepaga qaytadi ──
  // SPA'da brauzer buni o'zi qilmaydi: chuqur scroll holatida boshqa sahifaga
  // o'tilsa (masalan Dashboard pastidan Sozlamalarga), yangi sahifa o'sha
  // chuqurlikda ochilib qolardi. Hujjat ham, ichki konteyner ham tozalanadi.
  useEffect(() => {
    window.scrollTo(0, 0);
    const sc = document.querySelector('.main-content');
    if (sc) {
      // scroll-behavior:smooth CSS'ini chetlab o'tish uchun 'instant'
      try { sc.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }
      catch { sc.scrollTop = 0; }
    }
  }, [location.pathname]);

  // ── Sentry foydalanuvchi konteksti ──
  useEffect(() => {
    if (user?.uid) setUser(user);
    else clearUser();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  // Onboarding yozuvi tarmoq yo'qligi sababli navbatda qolgan bo'lsa —
  // ilova har ishga tushganda qayta yuborishga urinamiz (AUDIT 2026-08-17).
  // Navbat bo'sh bo'lsa OnboardingPage chunk'i yuklanmaydi ham, so'rov ham ketmaydi.
  useEffect(() => {
    if (!user?.uid) return;
    try {
      if (!localStorage.getItem(`zehin_pending_onboarding_${user.uid}`)) return;
    } catch { return; }
    import('./services/studyContract')
      .then(({ flushPendingOnboarding }) => flushPendingOnboarding(user.uid))
      .catch(() => {});
  }, [user?.uid]);

  // Sahifa chunk'larini fonda isitish — navigatsiyada PageSkeleton
  // chaqnamasligi uchun. Faqat tizimga kirgach: login ekranida bu chunk'lar
  // kerak emas va birinchi ekranning tarmog'ini band qilardi.
  useEffect(() => {
    if (!user?.uid) return;
    warmChunks();
  }, [user?.uid]);

  // ── FCM Push notification avto-sinxronizatsiya ──
  // ⚠️ Ruxsat tekshiruvi BUTUN effektni qamrab oladi (AUDIT 2026-08-17).
  // Avval `listenForegroundPush` ruxsatdan QAT'I NAZAR chaqirilardi va u
  // `getMessagingInstance()` orqali messaging SDK'sini yuklardi — ya'ni push
  // yoqmagan foydalanuvchi ham har kirishda o'sha kodni yuklab olardi, hech
  // qanday xabar kelmasligiga qaramay. Ruxsat 'granted' bo'lmasa foreground
  // tinglovchisi ma'nosiz: xabar kelmaydi.
  // ── Push holatini qayd etish (2026-08-19) ──
  // Ruxsatdan QAT'I NAZAR ishlaydi va aynan shuning uchun bor: 357 hisobda
  // token yo'qligi aniqlanganda, sabab «ruxsat bloklangan»mi yoki «oyna
  // umuman chiqmayapti»mi — buni ayta oladigan ma'lumot yo'q edi. Yozuv
  // faqat holat O'ZGARGANDA bo'ladi (services/push.js izohi).
  //
  // ⚠️ 2026-09-14 — ikkala effekt `[user?.uid]` ga bog'langan, `[user]` ga
  // EMAS. Ikkalasi ham users/{uid} hujjatiga yangi `pushStateAt` yozadi,
  // `user` obyekti esa aynan shu hujjat o'zgarganda yangilanadi (AuthContext
  // onSnapshot). `[user]` bilan yozuv → snapshot → yangi `user` → effekt →
  // yana yozuv halqasi hosil bo'lardi: ruxsat berilgan qurilmada token
  // olinsa u to'xtamasdi va `[user]` ga bog'langan hamma narsani qayta
  // ishlatardi («Do'stlarni taklif qilish» sahifasi shundan miltillardi).
  // Funksiyalarga faqat uid kerak.
  useEffect(() => {
    if (!user?.uid) return;
    recordPushState({ uid: user.uid });
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid) return;
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    let cancelled = false;
    let unsub = null;

    enablePush({ uid: user.uid }).catch(() => {});
    listenForegroundPush((payload) => {
      const title = payload?.notification?.title || payload?.data?.title || '';
      const body = payload?.notification?.body || payload?.data?.body || '';
      const text = [title, body].filter(Boolean).join(' — ');
      if (text) {
        const targetUrl = payload?.data?.url;
        showToast(text, 'info', {
          actionLabel: tRef.current('common.view', "Ko'rish"),
          duration: 6000,
          onAction: () => {
            if (targetUrl && typeof targetUrl === 'string' && targetUrl.startsWith('/')) {
              navigateRef.current(targetUrl);
            } else {
              navigateRef.current('/dashboard');
            }
          },
        });
      }
    })
      .then((fn) => {
        // Effekt allaqachon tozalangan bo'lsa tinglovchini darhol bekor qilamiz
        if (typeof fn !== 'function') return;
        if (cancelled) fn();
        else unsub = fn;
      })
      .catch(() => { /* push mavjud emas — ilova baribir ishlaydi */ });

    return () => {
      cancelled = true;
      if (typeof unsub === 'function') unsub();
    };
  }, [user?.uid, showToast]);

  // Tema: light → sepia (o'qish) → dark aylanasi
  const applyTheme = (t) => {
    document.body.classList.remove('dark-theme', 'sepia-theme');
    if (t === 'dark') document.body.classList.add('dark-theme');
    else if (t === 'sepia') document.body.classList.add('sepia-theme');
    // Status-bar rangi — utils/statusBar.js (splash turgan bo'lsa u navy'ni
    // ushlab turadi va tema rangini splash yopilgach qo'llaydi)
    applyThemeColor(t);
  };

  useEffect(() => {
    let savedTheme = null;
    try {
      savedTheme = localStorage.getItem('zehin-theme') || localStorage.getItem('iqro-theme') || localStorage.getItem('chqbt-theme');
    } catch { /* private rejim */ }
    const systemDark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    const validTheme = THEMES.includes(savedTheme) ? savedTheme : (systemDark ? 'dark' : 'light');
    // React STATE'ini sinxronlaymiz. DOM (body class) va shrift o'lchami boot'da
    // index.html'dagi inline skriptlar orqali React'dan OLDIN qo'llanadi
    // (flash'ni oldini olish uchun).
    // Runtime almashinuvi: tema toggleTheme'da, o'lcham SettingsPage'da.
    setTheme(validTheme);
    applyTheme(validTheme);
  }, []);

  const toggleTheme = (target) => {
    const newTheme = THEMES.includes(target)
      ? target
      : THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    setTheme(newTheme);
    try {
      localStorage.setItem('zehin-theme', newTheme);
      localStorage.removeItem('iqro-theme');
      localStorage.removeItem('chqbt-theme');
    } catch { /* private rejim */ }
    applyTheme(newTheme);
  };

  // Firebase sekin javob bersa bu navy ekran SimpleSplash yopilgandan keyin
  // ham turadi — status-bar shu vaqtda ham navy bo'lib qolsin (aks holda
  // tepada bir lahzaga och tasma chiqadi).
  const bootSplashVisible = loading || !onboardingChecked;
  useEffect(() => {
    if (!bootSplashVisible) return;
    enterSplash();
    return () => exitSplash();
  }, [bootSplashVisible]);

  // Firebase yuklanmoqda — index.html splash'ining aynan davomi (brend-kitob:
  // to'q navy fon, oq doira belgi, oq lockup; pastda §7 dagi halqa-indikator)
  if (bootSplashVisible) {
    return (
      <div style={{
        // fixed+inset — 100vh mobil brauzerlarda viewport'dan baland chiqib,
        // splash pastdan qirqilishiga sabab bo'lardi
        position: 'fixed',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        background: SPLASH_BG,
        color: '#ffffff',
        fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
        userSelect: 'none',
        overflow: 'hidden',
      }}>
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
        }}>
          <ZehinMark size={104} variant="navy" />
          <BrandLogo size={51} withMark={false} style={{ color: '#ffffff', marginTop: '30px' }} />
          <p style={{
            fontSize: '11px',
            fontWeight: 700,
            letterSpacing: '0.26em',
            color: '#5E7FA3',
            margin: '16px 0 0',
            whiteSpace: 'nowrap',
            textTransform: 'uppercase'
          }}>
            Attestatsiya platformasi
          </p>
        </div>

        {/* Halqa-indikator (brend-kitob §7) */}
        <div style={{
          position: 'absolute',
          bottom: '40px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 10,
          color: 'rgba(255, 255, 255, 0.7)',
          fontSize: '12px',
          fontWeight: 600
        }}>
          <RefreshRing size={44} spinning />
          yuklanmoqda...
        </div>
      </div>
    );
  }

  // ── Ochiq sahifalar (Auth kerak emas) ──
  if (location.pathname === '/privacy') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <PrivacyPage />
      </Suspense>
    );
  }
  if (location.pathname === '/terms') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <TermsPage />
      </Suspense>
    );
  }
  if (location.pathname === '/delete-account') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <DeleteAccountPage />
      </Suspense>
    );
  }
  if (location.pathname === '/about') {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <AboutPage />
      </Suspense>
    );
  }

  // Tizimga kirmagan foydalanuvchi
  if (!user) {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <LoginPage />
      </Suspense>
    );
  }

  // Yangi foydalanuvchi — Onboarding
  if (needsOnboarding) {
    return (
      <Suspense fallback={<PageSkeleton />}>
        <OnboardingPage
          // Fan TANLANGAN ZAHOTI qo'llanadi — "Boshlash" tugmasini kutmaydi.
          // Shunda foydalanuvchi oxirgi ekranni ko'rmasdan ilovani yopsa ham
          // (yoki oqim boshqa sababdan uzilsa ham) tanlangan fan aynan o'zi
          // bo'lib qoladi va fan tanlash oynasida "Faol" bo'lib turadi.
          onSubjectChosen={(subject) => {
            if (subject) {
              appContext.updateState({ activeCategory: subject, topicId: -1 });
            }
          }}
          onComplete={(subject, opts = {}) => {
            try { localStorage.setItem(`iqro_onboarding_${user.uid}`, '1'); } catch { /* ignore */ }
            appContext.updateState({
              ...(subject ? { activeCategory: subject } : {}),
              topicId: -1,
              testMode: 'exam',
              topicSubset: null,
            });
            setNeedsOnboarding(false);
            if (opts?.skipPlacement) {
              navigate('/dashboard');
            } else {
              // Yangi ro'yxatdan o'tgan ustozni fanning barcha bo'limlarini tekis
              // qamrab oluvchi 15 savollik Kirish Diagnostikasiga yo'naltiramiz.
              navigate('/test', { state: { placement: true, batchSize: 15, freshDrill: true } });
            }
          }}
        />
      </Suspense>
    );
  }

  // Asosiy ilova
  // Pull-to-refresh test/imtihon jarayonida o'chiq — tasodifiy tortish
  // natijasida jarayon yo'qolmasligi uchun
  const ptrOff = ['/test', '/exam', '/review', '/admin']
    .some((p) => location.pathname.startsWith(p));
  return (
    // TASHQI boundary — Header/Sidebar/BottomNav ("chrome") uchun. Avval ular
    // boundary'dan TASHQARIDA edi: shu komponentlardan birida xato bo'lsa
    // foydalanuvchi OQ EKRAN ko'rardi, hech qanday tushuntirishsiz (22-band).
    <ErrorBoundary resetKey={location.pathname}>
    <div className="layout-container">
      <Header theme={theme} toggleTheme={toggleTheme} />
      <OfflineIndicator />
      {/* Tizim boshlaydigan oynalar navbati — bir ochilishda faqat bittasi */}
      <InterruptHost />
      <PullToRefresh disabled={ptrOff} />
      {/* VAQTINCHALIK: #sdebug bilan ochilganda scroll diagnostikasi */}
      {window.location.hash.includes('sdebug') && (
        <Suspense fallback={null}>
          <ScrollDebugOverlay />
        </Suspense>
      )}
      {/* #perf — haqiqiy telefonda silliqlikni o'lchash (FPS/jank/long task) */}
      {window.location.hash.includes('perf') && (
        <Suspense fallback={null}>
          <PerfOverlay />
        </Suspense>
      )}
      <div className="layout-body">
        <Sidebar />
        <main className="main-content">
          {/* resetKey — route o'zgarganda xato holati tozalanadi (22-band) */}
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<PageSkeleton />}>
              {/* ⚠️ 2026-08-31 — `mode="wait"` OLIB TASHLANDI. U chiqayotgan
                  ekranning exit animatsiyasi tugashini kutadi, LEKIN route
                  sahifalarida exit animatsiyasi umuman yo'q (yuqoridagi
                  warmChunks izohiga qarang) — ya'ni foydasi nol edi. Zarari
                  esa bor: kirayotgan sahifa Suspense'ga tushsa (chunk hali
                  yuklanmagan yoki 404), navbat shu yerda tiqilib qolardi va
                  ekran umuman almashmasdi. */}
              <AnimatePresence>
                <Routes location={location} key={location.pathname}>
                  <Route path="/" element={<Navigate to="/dashboard" replace />} />
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/test" element={<TestPage />} />
                  <Route path="/exam" element={<ExamPage />} />
                  <Route path="/review" element={<SmartReviewPage />} />
                  <Route path="/leaderboard" element={<LeaderboardPage />} />
                  <Route path="/achievements" element={<AchievementsPage />} />
                  <Route path="/analysis" element={<AnalysisPage />} />
                  <Route path="/school" element={<SchoolPage />} />
                  <Route path="/admin" element={<AdminPage />} />
                  <Route path="/partner" element={<PartnerPage />} />
                  <Route path="/referral" element={<ReferralPage />} />
                  <Route path="/premium" element={<PremiumPage />} />
                  <Route path="/errors" element={<ErrorNotebookPage />} />
                  <Route path="/settings" element={<SettingsPage theme={theme} toggleTheme={toggleTheme} />} />
                  {/* ⚠️ Ilgari noma'lum manzil JIMGINA /test ga yo'naltirilardi.
                      Odam eski havolani ochsa yoki manzilda xato qilsa, u
                      kutilmagan sahifada paydo bo'lardi va nima bo'lganini
                      bilmasdi (ayniqsa PWA yorliqlari eskirganda). Endi qisqa,
                      tushunarli ekran va bitta aniq chiqish yo'li. */}
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </AnimatePresence>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <BottomNav />
    </div>
    </ErrorBoundary>
  );
}

export default App;
