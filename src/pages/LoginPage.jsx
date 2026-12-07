import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { motion } from 'framer-motion';
import { ArrowLeft, Eye, EyeOff, ShieldCheck, RefreshCw } from 'lucide-react';

import { useIsMobile } from '../hooks/useIsMobile';
import { useAppUpdate } from '../hooks/useAppUpdate';
import BrandLogo from '../components/shared/BrandLogo';
import PublicDemoModal from '../components/landing/PublicDemoModal';
import { SUPPORT_URL } from '../config';
import { prefersReducedMotion } from '../utils/motion';
import { getPendingReferralCode, previewReferralCode } from '../services/referral';
import { isValidUzPhone, isValidDisplayName } from '../utils/phone';

const STEPS = {
  PHONE: 'phone',
  CHECKING: 'checking',  // Fonda raqam ro'yxatdan o'tganmi tekshiriladi
  AUTH: 'auth',          // Parol kiritish + (kerak bo'lsa) ro'yxatdan o'tish — bitta moslashuvchan ekran
};

const PRIMARY = 'var(--accent)';

export default function LoginPage() {
  const { t } = useTranslation();
  const {
    signInWithPhone,
    authError, setAuthError, checkLockout,
    tgAuthEnabled,
    checkUserInfo,
    startTelegramVerification,
    pollTelegramVerification,
    completeVerifiedRegistration,
    completeVerifiedPasswordReset,
  } = useAuth();

  const isMobile = useIsMobile();
  const s = getStyles(isMobile);

  // ── Yangi versiya taklifi ────────────────────────────────────────────────
  //
  // ⚠️ 2026-08-29 — NEGA AYNAN SHU YERDA HAM KERAK:
  // Ilova PWA, `registerType: 'prompt'` va `skipWaiting: false` (vite.config.js).
  // Ya'ni yangi versiya o'rnatiladi-yu, "waiting" holatida turadi va ESKI
  // service worker eski `index.html` ni keshdan berishda davom etadi. Yangilash
  // taklifi esa `InterruptHost` ichida edi, u App.jsx da `if (!user) return
  // <LoginPage />` dan KEYIN turadi — demak tizimga KIRA OLMAGAN odam uni hech
  // qachon ko'rmasdi.
  //
  // Aynan shu odamlar muhim: kirish ekranida qotib qolgan foydalanuvchi eski
  // buzuq versiyani ko'rib turaveradi va uni yangilashning yo'li yo'q edi
  // (ilovani butunlay yopib qayta ochishdan boshqa). Tugma shuning uchun shu
  // yerda ham bor.
  const { updateReady, applyUpdate, applying } = useAppUpdate();

  const [step, setStep] = useState(STEPS.PHONE);
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'register'
  const [phone, setPhone] = useState('+998');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [tgEnabledHere, setTgEnabledHere] = useState(false);
  // tgSession: { purpose: 'register'|'reset', token, botUrl, botUsername, status: 'loading'|'pending'|'verified'|'expired' }
  const [tgSession, setTgSession] = useState(null);
  const [resetNewPass, setResetNewPass] = useState('');
  const [tgHint, setTgHint] = useState('');
  const [lockoutTimer, setLockoutTimer] = useState(null);
  const [featureIdx, setFeatureIdx] = useState(0);
  // Foydalanuvchi formaga tegdimi (karuselni to'xtatish uchun)
  const [userEngaged, setUserEngaged] = useState(false);
  // Xato bo'lganda fokus AYNAN muammoli maydonga qaytishi uchun
  const phoneRef = useRef(null);
  const nameRef = useRef(null);
  const passRef = useRef(null);
  const tgBtnRef = useRef(null);
  const autoSubmitLockRef = useRef(false);
  const latestRegFieldsRef = useRef({ name: '', password: '' });
  latestRegFieldsRef.current = { name, password };

  // ⚠️ Reklama karuseli — nima o'zgardi (2026-09-09):
  //   · Ilgari u SHARTSIZ, 3 soniyada bir aylanardi. Har aylanish 0.3s chiqish
  //     + 0.3s kirish animatsiyasi, ya'ni siklning ~20% i xira holatda o'tardi:
  //     raqam kiritayotgan odamning ko'z qirasida doim nimadir qimirlardi.
  //   · Endi foydalanuvchi maydonga tegishi bilan (raqam terish yoki fokus)
  //     karusel butunlay to'xtaydi — diqqat vazifaga qaytadi.
  //   · Tizimda "harakatni kamaytirish" yoqilgan bo'lsa umuman aylanmaydi:
  //     bu framer-motion animatsiyasi, CSS'dagi global reduce qoidasi
  //     JS bilan boshqariladigan animatsiyani to'xtatmaydi.
  useEffect(() => {
    if (step !== STEPS.PHONE) return undefined;
    if (userEngaged || prefersReducedMotion()) return undefined;
    const int = setInterval(() => {
      setFeatureIdx(prev => (prev + 1) % 3);
    }, 3000);
    return () => clearInterval(int);
  }, [step, userEngaged]);

  const FEATURES = [
    { icon: '🚀', title: t('login.f1Title'), desc: t('login.f1Desc') },
    { icon: '🧠', title: t('login.f2Title'), desc: t('login.f2Desc') },
    { icon: '📵', title: t('login.f3Title'), desc: t('login.f3Desc') }
  ];

  const pendingRefCode = useMemo(() => getPendingReferralCode(), []);
  const hasPendingRef = Boolean(pendingRefCode);
  const [refPreviewName, setRefPreviewName] = useState(null);

  useEffect(() => {
    if (!pendingRefCode) return undefined;
    let alive = true;
    previewReferralCode(pendingRefCode).then((res) => {
      if (alive && res?.ok && res.referrerFirstName) {
        setRefPreviewName(res.referrerFirstName);
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [pendingRefCode]);

  useEffect(() => {
    const sync = () => {
      const st = checkLockout();
      setLockoutTimer(st.locked ? Math.ceil(st.remainingMs / 1000) : null);
      return st.locked;
    };
    if (!sync()) return undefined;
    const interval = setInterval(() => {
      if (!sync()) clearInterval(interval);
    }, 1000);
    return () => clearInterval(interval);
  }, [checkLockout, authError]);

  const handlePhoneChange = (e) => {
    // Raqam terila boshladi — reklama karuseli to'xtaydi (yuqoridagi izoh)
    setUserEngaged(true);
    setAuthError('');
    // Faqat raqamlarni olamiz — `+998` ustiga `+998901234567` paste qilinganda buzilmasin
    let digits = e.target.value.replace(/\D/g, '');
    if (digits.startsWith('998998') && digits.length >= 15) {
      digits = digits.slice(3);
    }
    if (!digits.startsWith('998')) {
      digits = '998' + digits;
    }
    const v = '+' + digits.slice(0, 12);
    setPhone(v);
  };

  // ── Xato qaysi maydonga tegishli ────────────────────────────────────────
  // ⚠️ Ilgari BARCHA xatolar formaning eng ostida, «Hisobingiz bormi? Kirish»
  // qatoridan ham keyin — muammoli maydondan ~250px pastda chiqardi. Maydonning
  // o'zida na qizil chegara, na `aria-invalid` bor edi, fokus ham qaytmasdi.
  // Endi maydonga tegishli xatolar AYNI maydon ostida turadi; qolganlari
  // (server/tarmoq xatolari) avvalgidek umumiy joyda qoladi.
  const errorField = useMemo(() => {
    if (!authError) return null;
    if (authError === t('login.errPhone') || authError === t('login.errEnterPhone')) return 'phone';
    if (authError === t('login.errName')) return 'name';
    if (authError === t('login.errPassword') || authError === t('login.errEnterPass')) return 'password';
    return null;
  }, [authError, t]);

  // Xato chiqqach fokusni o'sha maydonga qaytaramiz — odam qayerni
  // tuzatishi kerakligini qidirmasin.
  useEffect(() => {
    if (!errorField) return;
    const el = errorField === 'phone' ? phoneRef.current
      : errorField === 'name' ? nameRef.current
      : passRef.current;
    el?.focus?.();
  }, [errorField, authError]);

  const isPhoneValid = () => isValidUzPhone(phone);

  const effectiveTgEnabled = tgEnabledHere || tgAuthEnabled;

  const initTgVerification = async (purpose) => {
    setAuthError('');
    setTgHint('');
    setTgSession({ purpose, token: null, botUrl: '', status: 'loading' });
    const res = await startTelegramVerification(phone, purpose);
    if (!res.ok) {
      if (res.error === 'already_registered') {
        setTgSession(null);
        setAuthMode('login');
        setForgotOpen(true);
        setAuthError(t('login.errAlreadyReg'));
        return;
      }
      if (res.error === 'user_not_found') {
        setTgSession(null);
        setAuthMode('register');
        setForgotOpen(false);
        setAuthError(t('login.errNotReg'));
        return;
      }
      if (res.error === 'tg_not_configured') {
        setTgEnabledHere(false);
        setTgSession(null);
        return;
      }
      setTgSession({ purpose, token: null, botUrl: '', status: 'expired' });
      setAuthError(t('login.tgTimeout'));
      return;
    }
    setTgSession({
      purpose,
      token: res.token,
      botUrl: res.botUrl,
      botUsername: res.botUsername,
      status: 'pending',
    });
  };

  // Yangi ro'yxatdan o'tish ekraniga o'tilganda Telegram tasdiq havolasini avtomatik tayyorlaymiz
  useEffect(() => {
    if (step !== STEPS.AUTH || authMode !== 'register' || !effectiveTgEnabled) return;
    if (tgSession && tgSession.purpose === 'register') return;
    initTgVerification('register');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, authMode, effectiveTgEnabled]);

  // Telegram tasdiq holatini fonda va ilovaga qaytilganda darhol tekshirish
  useEffect(() => {
    if (!tgSession?.token || tgSession.status !== 'pending') return undefined;
    let cancelled = false;

    const checkStatus = async () => {
      const res = await pollTelegramVerification(tgSession.token);
      if (cancelled || !res.ok) return;
      if (res.status === 'verified') {
        setTgHint('');
        setAuthError('');
        setTgSession(prev => (prev && prev.token === tgSession.token ? { ...prev, status: 'verified' } : prev));

        // Agar foydalanuvchi Telegramga o'tishdan OLDIN ism-familiya va parolni to'ldirib
        // qo'ygan bo'lsa — qaytganda ortiqcha tugma bosmasdan avtomatik ro'yxatdan o'tkazamiz!
        if (tgSession.purpose === 'register' && !autoSubmitLockRef.current) {
          const curName = latestRegFieldsRef.current.name;
          const curPass = latestRegFieldsRef.current.password;
          if (isValidDisplayName(curName) && curPass && curPass.length >= 6) {
            autoSubmitLockRef.current = true;
            setLoading(true);
            try {
              const regRes = await completeVerifiedRegistration({
                token: tgSession.token,
                name: curName.trim(),
                password: curPass,
              });
              if (regRes && !regRes.success && regRes.hasCustomPassword) {
                setTgSession(null);
                setAuthMode('login');
                setForgotOpen(true);
                setAuthError(t('login.errAlreadyReg'));
              } else if (regRes && !regRes.success && regRes.verificationExpired) {
                setTgSession(null);
                await initTgVerification('register');
              }
            } catch {
              setAuthError(t('login.errRegisterFail'));
            } finally {
              autoSubmitLockRef.current = false;
              setLoading(false);
            }
          } else if (!isValidDisplayName(curName)) {
            setTimeout(() => nameRef.current?.focus?.(), 80);
          } else {
            setTimeout(() => passRef.current?.focus?.(), 80);
          }
        }
      } else if (res.status === 'expired' || res.status === 'consumed') {
        setTgSession(prev => (prev && prev.token === tgSession.token ? { ...prev, status: 'expired' } : prev));
      }
    };

    const interval = setInterval(checkStatus, 2500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkStatus();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', checkStatus);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', checkStatus);
    };
  }, [tgSession?.token, tgSession?.status, pollTelegramVerification, setAuthError]);

  const handleManualTgCheck = async () => {
    if (!tgSession?.token) {
      await initTgVerification(tgSession?.purpose || 'register');
      return;
    }
    setLoading(true);
    setTgHint('');
    const res = await pollTelegramVerification(tgSession.token);
    setLoading(false);
    if (res.ok && res.status === 'verified') {
      setTgSession(prev => (prev ? { ...prev, status: 'verified' } : prev));
    } else if (res.ok && (res.status === 'expired' || res.status === 'consumed')) {
      setTgSession(prev => (prev ? { ...prev, status: 'expired' } : prev));
      setAuthError(t('login.tgTimeout'));
    } else {
      setTgHint(t('login.tgNotYet'));
    }
  };

  // ── TELEFON RAQAM KIRITILGANDA ──
  const handlePhoneNext = async () => {
    setAuthError('');
    setTgHint('');
    setTgSession(null);
    if (!isPhoneValid()) {
      setAuthError(t('login.errPhone'));
      return;
    }
    setStep(STEPS.CHECKING);
    try {
      const info = await checkUserInfo(phone);
      setTgEnabledHere(Boolean(info.tgEnabled));
      setAuthMode(info.exists ? 'login' : 'register');
    } catch (e) {
      console.warn('Raqamni tekshirishda xatolik:', e);
      setAuthMode('login'); // zaxira: parol ekrani (havoladan ro'yxatga o'tsa bo'ladi)
    } finally {
      setStep(STEPS.AUTH);
    }
  };

  // Login ↔ Register rejimini almashtirish (AUTH ekranidagi havola)
  const switchAuthMode = (mode) => {
    setAuthError('');
    setTgHint('');
    setForgotOpen(false);
    setPassword('');
    setResetNewPass('');
    setTgSession(null);
    setAuthMode(mode);
  };

  // ── DAVOM ETISH / KIRISH / RO'YXATDAN O'TISH TUGMASI ──
  const handleContinue = async () => {
    if (step === STEPS.CHECKING || loading) return;
    setAuthError('');

    if (step === STEPS.PHONE) {
      await handlePhoneNext();
      return;
    }

    // ── AUTH ekrani (Ism-familiya + Parol + Telegram tasdiq — hammasi 1 ta oynada) ──
    if (authMode === 'register') {
      if (!isValidDisplayName(name)) {
        setAuthError(t('login.errName'));
        return;
      }
      if (!password || password.length < 6) {
        setAuthError(t('login.errPassword'));
        return;
      }

      let activeToken = tgSession?.token || null;
      if (effectiveTgEnabled) {
        if (!tgSession || tgSession.purpose !== 'register' || tgSession.status === 'expired') {
          await initTgVerification('register');
          setTgHint(t('login.tgNotYet'));
          return;
        }
        if (tgSession.status !== 'verified') {
          setLoading(true);
          setTgHint('');
          const pollRes = await pollTelegramVerification(tgSession.token);
          setLoading(false);
          if (pollRes.ok && pollRes.status === 'verified') {
            activeToken = tgSession.token;
            setTgSession(prev => (prev ? { ...prev, status: 'verified' } : prev));
          } else if (pollRes.ok && (pollRes.status === 'expired' || pollRes.status === 'consumed')) {
            setTgSession(prev => (prev ? { ...prev, status: 'expired' } : prev));
            setAuthError(t('login.tgTimeout'));
            return;
          } else {
            setTgHint(t('login.tgNotYet'));
            tgBtnRef.current?.focus?.();
            tgBtnRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
            return;
          }
        }
      }

      setLoading(true);
      try {
        const res = effectiveTgEnabled && activeToken
          ? await completeVerifiedRegistration({ token: activeToken, name: name.trim(), password })
          : await signInWithPhone(name.trim(), phone, password, true, '', '');
        if (res && !res.success && res.hasCustomPassword) {
          setTgSession(null);
          setAuthMode('login');
          setForgotOpen(true);
          setAuthError(t('login.errAlreadyReg'));
        } else if (res && !res.success && res.verificationExpired) {
          setTgSession(null);
          await initTgVerification('register');
        }
      } catch (e) {
        console.error("Register xatosi:", e);
        setAuthError(t('login.errRegisterFail'));
      } finally {
        setLoading(false);
      }
      return;
    }

    // authMode === 'login'
    if (!password) { setAuthError(t('login.errEnterPass')); return; }
    setLoading(true);
    try {
      const res = await signInWithPhone('', phone, password, false);
      if (res && !res.success && res.notRegistered) {
        setAuthMode('register');
        setForgotOpen(false);
        setAuthError(t('login.errNotReg'));
      }
    } catch (e) {
      console.error("Login xatosi:", e);
      setAuthError(t('login.errLoginFail'));
    } finally {
      setLoading(false);
    }
  };

  const handleResetSave = async () => {
    if (!tgSession?.token || tgSession.purpose !== 'reset' || tgSession.status !== 'verified') return;
    if (!resetNewPass || resetNewPass.length < 6) {
      setAuthError(t('login.errPassword'));
      return;
    }
    setLoading(true);
    setAuthError('');
    try {
      const res = await completeVerifiedPasswordReset({
        token: tgSession.token,
        newPassword: resetNewPass,
      });
      if (res && !res.success && res.verificationExpired) {
        setTgSession(null);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleBack = () => {
    setAuthError('');
    setTgHint('');
    setForgotOpen(false);
    setPassword('');
    setResetNewPass('');
    setTgSession(null);
    if (step === STEPS.AUTH) {
      setStep(STEPS.PHONE);
      setAuthMode('login');
    }
  };

  // ── Parolni unutdim → @zehinuz direkt chati ──
  // Foydalanuvchi parolini O'ZI tiklay olmaydi: Firebase Auth emaili soxta
  // (`<telefon>@iqro.uz` — AuthContext.jsx `phoneToEmail`), demak tiklash xati
  // boradigan pochta qutisi yo'q. Yagona yo'l — admin vaqtinchalik parol beradi
  // (admin paneli → foydalanuvchi ⋮ → «Parolni tiklash»).
  //
  // ⚠️ 2026-08-29 — NEGA IKKI QADAM:
  // Ilgari bu bitta `<a>` edi: bosilishi bilan Telegram OCHILARDI, ko'rsatma
  // esa ilova ekranida qolib ketardi. Odam Telegramda bo'sh chat oldida turib,
  // nima yozishni bilmay, tugmada o'qigan yagona so'zni yozardi — «Parol».
  // Direktga aynan shunday xabarlar oqimi shundan edi.
  //
  // Endi birinchi bosishda EKRANDA ko'rsatma va o'z raqami chiqadi, Telegram
  // esa ikkinchi, ataylab bosiladigan qadam. Chat matnini oldindan to'ldirib
  // bo'lmaydi — `t.me` da DM uchun bunday parametr yo'q (`?text=` faqat
  // `t.me/share/url` bilan ishlaydi va u chat TANLAGICHINI ochadi).
  //
  // Telegramga o'tish tugma emas, HAQIQIY `<a href>`: Play ilovasi (TWA)
  // ichida `window.open` ba'zan jimgina bloklanadi.
  const [forgotOpen, setForgotOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('demo') === '1';
    } catch {
      return false;
    }
  });

  const handleForgotPassword = () => {
    setAuthError('');
    setForgotOpen(true);
  };

  const progressMap = {
    [STEPS.PHONE]: 0.45,
    [STEPS.CHECKING]: 0.7,
    [STEPS.AUTH]: 1,
  };
  const progress = progressMap[step] || 0.4;

  return (
    <div style={s.pageOuter}>
      <div style={{ ...s.page, zIndex: 1 }}>

        {/* Yangi versiya — butun chiziq bosiladi (telefonda nishonga olish oson) */}
        {updateReady && (
          <button type="button" style={s.updateBar} onClick={applyUpdate} disabled={applying}>
            <RefreshCw size={14} className={applying ? 'spin' : ''} />
            <span style={s.updateBarText}>{t('offline.updateReady')}</span>
            <span style={s.updateBarCta}>{t('offline.update')}</span>
          </button>
        )}

        {/* Progress bar */}
          <div style={s.progressTrack}>
            <motion.div
              animate={{ width: `${progress * 100}%` }}
              transition={{ duration: 0.4, ease: 'easeInOut' }}
              style={s.progressFill}
            />
          </div>

        {/* Header — faqat orqaga qaytish tugmasi */}
          <div style={s.header}>
            {step === STEPS.AUTH ? (
              <motion.button whileTap={{ scale: 0.9 }} style={s.backBtn} onClick={handleBack}>
                <ArrowLeft size={22} />
              </motion.button>
            ) : <div style={{ width: 48 }} />}
            <div style={s.logoTint}>
              <BrandLogo size={34} />
            </div>
            {/* Bo'sh joylar orqaga tugmasi kengligida (48px) — aks holda parol
                bosqichida logo markazdan 6px siljirdi. */}
            <div style={{ width: 48 }} />
          </div>

        {/* ── Content ──
            ⚠️ 2026-08-29 — BU YERDA `AnimatePresence mode="wait"` BO'LMASIN.
            Bosqichlar (PHONE → CHECKING → AUTH) shu qobiq bilan almashardi,
            `mode="wait"` esa YANGI bolani faqat ESKISINING chiqish animatsiyasi
            TUGAGACH ulaydi. Animatsiya `requestAnimationFrame`ga tayanadi:
            brauzer tabi fonga o'tsa yoki telefon sekin bo'lsa, rAF to'xtaydi —
            chiqish hech qachon tugamaydi va ekran RAQAM bosqichida QOTIB
            qoladi, pastdagi tugma esa allaqachon «Kirish»/«Hisob yaratish»
            deb turadi va hech narsa qilmaydi. Sinovda 100% takrorlandi.
            Endi bosqichlar oddiy shart bilan almashadi — animatsiyasiz, lekin
            HAR DOIM ishlaydi. */}
        <div style={s.content}>
          <div style={s.contentInner}>

              {/* ── STEP: PHONE ── */}
              {step === STEPS.PHONE && (
                <>
                  {/* ⚠️ BU YERDA HAM `AnimatePresence mode="wait"` BO'LMASIN —
                      yuqoridagi bosqichlar izohidagi AYNI sabab. Karusel unda
                      qolib ketgandi va oqibati jonli tekshiruvda ko'rindi:
                      brauzer tabi fonga o'tsa (yoki telefonda boshqa ilovaga
                      chiqilsa) rAF to'xtaydi → chiqish animatsiyasi tugamaydi →
                      slayd 0.48 shaffoflikda QOTIB qoladi va boshqa umuman
                      almashmaydi. Ya'ni ekranda doimiy yarim so'ngan matn.
                      Endi `AnimatePresence` yo'q: `key` o'zgarganda eski blok
                      darhol yo'qoladi, yangisi kirish animatsiyasi bilan keladi.
                      Chiqish animatsiyasi yo'q, lekin HAR DOIM ishlaydi. */}
                  <div style={{ marginBottom: 24, minHeight: 80, display: 'flex', alignItems: 'center' }} aria-hidden="true">
                      <div
                        key={featureIdx}
                        className="login-feature"
                        style={{ display: 'flex', alignItems: 'center', gap: 16 }}
                      >
                        <div style={{ fontSize: 'var(--fs-12xl)', filter: 'drop-shadow(0 4px 12px rgba(0,0,0,0.1))' }}>
                          {FEATURES[featureIdx].icon}
                        </div>
                        <div>
                          {/* ⚠️ Ilgari bu <h1> edi — ya'ni sahifaning ASOSIY
                              sarlavhasi har 3 soniyada o'zgarib turadigan reklama
                              matni bo'lardi, sahifaning haqiqiy maqsadi
                              ("Telefon raqamingiz") esa oddiy label bo'lib qolardi.
                              Endi bu dekorativ blok; sahifa sarlavhasi quyida. */}
                          <div style={{ ...s.title, marginBottom: 6, fontSize: 'var(--fs-5xl)', lineHeight: 1.1 }}>{FEATURES[featureIdx].title}</div>
                          <p style={{ ...s.subtitle, marginBottom: 0, fontSize: 'var(--fs-md)', lineHeight: 1.4 }}>{FEATURES[featureIdx].desc}</p>
                        </div>
                      </div>
                  </div>
                  {/* Ko'rsatma — ilgari bu ekranda UMUMAN matn yo'q edi: faqat
                      aylanuvchi reklama va yalang'och `+998`. Yangi odam nima
                      bo'layotganini (hisob YARATILISHINI va parolni O'ZI o'ylab
                      topishini) bilmasdi. */}
                  {hasPendingRef && (
                    <div style={{
                      marginBottom: 14, padding: '11px 14px', borderRadius: 12,
                      background: 'var(--green-bg)', border: '1.5px solid var(--green)',
                      color: 'var(--green)', fontSize: 'var(--fs-sm)', fontWeight: 700, lineHeight: 1.45,
                    }}>
                      {refPreviewName
                        ? `🎁 Hamkasbingiz ${refPreviewName} sizga birinchi to'lovda -50% (30 000 so'mgacha) chegirma sovg'a qildi!`
                        : t('login.referralActiveBanner')}
                    </div>
                  )}
                  <h1 style={s.stepTitle} id="login-phone-label">{t('login.phoneTitle')}</h1>
                  <div style={s.phoneWrap}>
                    <input
                      id="login-phone-input"
                      ref={phoneRef}
                      style={errorField === 'phone'
                        ? { ...s.phoneInput, borderBottom: '2.5px solid var(--red)' }
                        : s.phoneInput}
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      aria-labelledby="login-phone-label"
                      aria-invalid={errorField === 'phone' || undefined}
                      aria-describedby={errorField === 'phone' ? 'err-phone' : undefined}
                      value={phone}
                      onChange={handlePhoneChange}
                      onFocus={() => setUserEngaged(true)}
                      placeholder="+998 00 000 00 00"
                      onKeyDown={e => e.key === 'Enter' && handlePhoneNext()}
                    />
                  </div>
                  {errorField === 'phone' && <p id="err-phone" role="alert" style={s.fieldError}>{authError}</p>}
                  <p style={s.phoneHelp}>{t('login.phoneSubtitle')}</p>

                  {/* Interaktiv Vitrina — yangi mehmon ro'yxatdan o'tmasdan 5 ta savol va ustama kalkulyatorini sinab ko'ra oladi */}
                  <button
                    type="button"
                    onClick={() => setDemoOpen(true)}
                    style={{
                      marginTop: 18, width: '100%', padding: '12px 14px', borderRadius: 14,
                      background: 'var(--blue-bg)', border: '1.5px dashed var(--accent)',
                      color: 'var(--text)', cursor: 'pointer', fontFamily: 'inherit',
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                      textAlign: 'left',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 800, color: 'var(--accent)' }}>
                        🎯 {t('demo.loginCtaTitle', "Avval 5 ta real savolni sinab ko'ring")}
                      </div>
                      <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text2)', marginTop: 2, fontWeight: 600 }}>
                        {t('demo.loginCtaSub', "Ro'yxatdan o'tmasdan · Ilmiy izohlar va oylik ustama kalkulyatori")}
                      </div>
                    </div>
                    <span style={{
                      padding: '5px 10px', borderRadius: 9, background: 'var(--accent)',
                      color: '#fff', fontSize: 'var(--fs-2xs)', fontWeight: 800, flexShrink: 0,
                    }}>
                      {t('demo.loginCtaBtn', 'Sinash →')}
                    </span>
                  </button>
                </>
              )}

              {/* ── STEP: CHECKING — fonda raqam tekshirilmoqda ── */}
              {step === STEPS.CHECKING && (
                <>
                  <h1 style={s.title}>{t('login.checking')}</h1>
                  <p style={s.subtitle}>
                    <strong style={{ color: 'var(--text)', fontWeight: 700 }}>{phone}</strong>
                  </p>
                  <div style={{ display: 'flex', justifyContent: 'center', padding: '32px 0' }}>
                    <div style={{ width: 44, height: 44, border: `3px solid var(--border)`, borderTopColor: PRIMARY, borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
                  </div>
                </>
              )}

              {/* ── STEP: AUTH — kirish yoki ro'yxatdan o'tish (bitta ekran) ── */}
              {step === STEPS.AUTH && authMode === 'login' && (
                <>
                  <h1 style={s.title}>{t('login.loginTitle')}</h1>
                  <p style={s.subtitle}>
                    <strong style={{ color: 'var(--text)', fontWeight: 700 }}>{phone}</strong> {t('login.loginSubtitleSuffix')}
                  </p>

                  <div style={{ position: 'relative', marginBottom: 12 }}>
                    <input
                      id="login-password-input"
                      ref={passRef}
                      style={{
                        ...s.input,
                        marginBottom: 0,
                        paddingRight: 52,
                        ...(errorField === 'password' ? { borderColor: 'var(--red)' } : {}),
                      }}
                      type={showPass ? 'text' : 'password'}
                      placeholder={t('login.passwordPlaceholder')}
                      aria-invalid={errorField === 'password' || undefined}
                      aria-describedby={errorField === 'password' ? 'err-login-password' : undefined}
                      value={password}
                      onChange={e => { setAuthError(''); setPassword(e.target.value); }}
                      autoFocus
                      onKeyDown={e => e.key === 'Enter' && handleContinue()}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass(!showPass)}
                      style={s.eyeBtn}
                      tabIndex={-1}
                      aria-label={showPass ? t('common.hide', 'Yashirish') : t('common.show', "Ko'rsatish")}
                    >
                      {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {errorField === 'password' && <p id="err-login-password" role="alert" style={s.fieldError}>{authError}</p>}

                  {!forgotOpen ? (
                    <button type="button" style={s.forgotBtn} onClick={handleForgotPassword}>
                      {t('login.forgot')}
                    </button>
                  ) : (
                    <div style={s.forgotPanel}>
                      {effectiveTgEnabled ? (
                        <>
                          {(!tgSession || tgSession.purpose !== 'reset') && (
                            <>
                              <p style={s.forgotHint}>{t('login.tgResetDesc')}</p>
                              <button
                                type="button"
                                style={{ ...s.telegramBtn, marginBottom: 10 }}
                                onClick={() => initTgVerification('reset')}
                              >
                                {t('login.tgResetStartBtn')}
                              </button>
                            </>
                          )}

                          {tgSession?.purpose === 'reset' && tgSession.status === 'loading' && (
                            <p style={s.forgotHint}>{t('login.tgPreparing')}</p>
                          )}

                          {tgSession?.purpose === 'reset' && tgSession.status === 'pending' && (
                            <>
                              <p style={s.forgotHint}>{t('login.tgWaiting')}</p>
                              <a
                                href={tgSession.botUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ ...s.telegramBtn, marginBottom: 10 }}
                              >
                                {t('login.tgOpenBotBtn')}
                              </a>
                              <button
                                type="button"
                                style={{ ...s.outlineBtn, padding: '12px', fontSize: 'var(--fs-md)' }}
                                onClick={handleManualTgCheck}
                                disabled={loading}
                              >
                                {t('login.tgCheckNowBtn')}
                              </button>
                              {tgHint && <p style={{ ...s.forgotNote, color: 'var(--amber, #d97706)', fontWeight: 600 }}>{tgHint}</p>}
                            </>
                          )}

                          {tgSession?.purpose === 'reset' && tgSession.status === 'expired' && (
                            <button
                              type="button"
                              style={{ ...s.telegramBtn, marginBottom: 10 }}
                              onClick={() => initTgVerification('reset')}
                            >
                              {t('login.tgRestartBtn')}
                            </button>
                          )}

                          {tgSession?.purpose === 'reset' && tgSession.status === 'verified' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                              <div style={{
                                padding: '8px 12px', borderRadius: 10,
                                background: 'var(--green-bg)', color: 'var(--green)',
                                fontSize: 'var(--fs-sm)', fontWeight: 700,
                              }}>
                                {t('login.tgVerifiedBadge')}
                              </div>
                              <label style={s.fieldLabel} htmlFor="reset-new-pass-input">
                                {t('login.tgResetNewPassLabel')}
                              </label>
                              <input
                                id="reset-new-pass-input"
                                style={{ ...s.input, marginBottom: 0 }}
                                type={showPass ? 'text' : 'password'}
                                autoComplete="new-password"
                                placeholder={t('login.passwordCreatePlaceholder')}
                                value={resetNewPass}
                                onChange={e => { setAuthError(''); setResetNewPass(e.target.value); }}
                                onKeyDown={e => e.key === 'Enter' && handleResetSave()}
                                autoFocus
                              />
                              <button
                                type="button"
                                style={{ ...s.primaryBtn, marginBottom: 0, padding: '14px' }}
                                onClick={handleResetSave}
                                disabled={loading}
                              >
                                {loading ? t('login.pleaseWait') : t('login.tgResetSaveBtn')}
                              </button>
                            </div>
                          )}

                          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                            <a
                              href={SUPPORT_URL}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ color: 'var(--text3)', fontSize: 'var(--fs-xs)', textDecoration: 'underline' }}
                            >
                              {t('login.tgSupportFallback')}
                            </a>
                          </div>
                        </>
                      ) : (
                        <>
                          <p style={s.forgotHint}>{t('login.forgotStep1')}</p>
                          <div style={s.forgotPhone}>{phone}</div>
                          <a
                            href={SUPPORT_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={s.telegramBtn}
                          >
                            {t('login.forgotOpenTelegram')}
                          </a>
                          <p style={s.forgotNote}>{t('login.forgotStep2')}</p>
                        </>
                      )}
                    </div>
                  )}

                  {/* Yangi foydalanuvchi uchun havola */}
                  <div style={s.switchRow}>
                    <span style={{ color: 'var(--text3)' }}>{t('login.noAccount')}</span>
                    <button type="button" style={s.switchLink} onClick={() => switchAuthMode('register')}>
                      {t('login.createAccount')}
                    </button>
                  </div>
                </>
              )}

              {step === STEPS.AUTH && authMode === 'register' && (
                <>
                  {hasPendingRef && (
                    <div style={{
                      marginBottom: 12, padding: '10px 13px', borderRadius: 12,
                      background: 'var(--green-bg)', border: '1.5px solid var(--green)',
                      color: 'var(--green)', fontSize: 'var(--fs-xs)', fontWeight: 700, lineHeight: 1.4,
                    }}>
                      {refPreviewName
                        ? `🎁 ${refPreviewName} sovg'a qilgan -50% chegirmangiz tasdiqlashdan so'ng avtomatik faollashadi!`
                        : "🎁 Ro'yxatdan o'tishni yakunlasangiz -50% do'st chegirmangiz avtomatik faollashadi!"}
                    </div>
                  )}
                  <h1 style={s.title}>{t('login.registerTitle')}</h1>
                  <p style={{ ...s.subtitle, marginBottom: isMobile ? 14 : 20 }}>
                    <strong style={{ color: 'var(--text)', fontWeight: 700 }}>{phone}</strong>{' '}
                    {t('login.registerSubtitleSuffix')}
                  </p>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '6px' }}>
                    <div>
                      <label style={s.fieldLabel} htmlFor="register-name-input">{t('login.nameLabel')}</label>
                      <input
                        id="register-name-input"
                        ref={nameRef}
                        style={{
                          ...s.input,
                          marginBottom: 0,
                          ...(errorField === 'name' ? { borderColor: 'var(--red)' } : {}),
                        }}
                        type="text"
                        autoComplete="name"
                        aria-invalid={errorField === 'name' || undefined}
                        aria-describedby={errorField === 'name' ? 'err-name' : undefined}
                        placeholder={t('login.namePlaceholder')}
                        value={name}
                        onChange={e => { setAuthError(''); setName(e.target.value); }}
                        autoFocus
                      />
                      {errorField === 'name' && <p id="err-name" role="alert" style={s.fieldError}>{authError}</p>}
                    </div>

                    <div>
                      <label style={s.fieldLabel} htmlFor="register-pass-input">{t('login.passwordLabel')}</label>
                      <div style={{ position: 'relative' }}>
                        <input
                          id="register-pass-input"
                          ref={passRef}
                          style={{
                            ...s.input,
                            marginBottom: 0,
                            paddingRight: 52,
                            ...(errorField === 'password' ? { borderColor: 'var(--red)' } : {}),
                          }}
                          type={showPass ? 'text' : 'password'}
                          autoComplete="new-password"
                          aria-invalid={errorField === 'password' || undefined}
                          aria-describedby={errorField === 'password' ? 'err-pass' : undefined}
                          placeholder={t('login.passwordCreatePlaceholder')}
                          value={password}
                          onChange={e => { setAuthError(''); setPassword(e.target.value); }}
                          onKeyDown={e => e.key === 'Enter' && handleContinue()}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPass(!showPass)}
                          style={s.eyeBtn}
                          tabIndex={-1}
                          aria-label={showPass ? t('common.hide', 'Yashirish') : t('common.show', "Ko'rsatish")}
                        >
                          {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                      {errorField === 'password' && <p id="err-pass" role="alert" style={s.fieldError}>{authError}</p>}
                      <p style={s.passwordNote}>{t('login.passwordRemember')}</p>
                    </div>

                    {/* Telegram tasdiqlash — alohida oyna EMAS, aynan shu oynaning ichida ixcham blok */}
                    {effectiveTgEnabled && (
                      tgSession?.status === 'verified' ? (
                        <div style={{
                          padding: '11px 14px', borderRadius: 14,
                          background: 'var(--green-bg)', border: '1.5px solid var(--green)',
                          color: 'var(--green)', fontSize: 'var(--fs-sm)', fontWeight: 700,
                        }}>
                          {t('login.tgVerifiedBadge')}
                        </div>
                      ) : (
                        <div style={{
                          ...s.forgotPanel,
                          marginTop: 2,
                          padding: '12px 14px',
                          border: tgHint ? '1.5px solid var(--amber, #d97706)' : '1px solid var(--border)',
                        }}>
                          {(!tgSession || tgSession.status === 'loading') && (
                            <p style={{ ...s.forgotHint, marginBottom: 0, fontSize: 'var(--fs-sm)' }}>
                              {t('login.tgPreparing')}
                            </p>
                          )}

                          {tgSession?.status === 'pending' && (
                            <>
                              <p style={{ ...s.forgotHint, fontSize: 'var(--fs-sm)', marginBottom: 8 }}>
                                {t('login.tgVerifyDesc')}
                              </p>
                              <a
                                ref={tgBtnRef}
                                href={tgSession.botUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{ ...s.telegramBtn, padding: '12px 14px', fontSize: 'var(--fs-md)' }}
                              >
                                {t('login.tgOpenBotBtn')}
                              </a>
                              {tgHint && (
                                <p role="alert" style={{ ...s.forgotNote, marginTop: 8, color: 'var(--amber, #d97706)', fontWeight: 700 }}>
                                  {tgHint}
                                </p>
                              )}
                            </>
                          )}

                          {tgSession?.status === 'expired' && (
                            <button
                              type="button"
                              style={{ ...s.telegramBtn, padding: '12px 14px', fontSize: 'var(--fs-md)' }}
                              onClick={() => initTgVerification('register')}
                            >
                              {t('login.tgRestartBtn')}
                            </button>
                          )}
                        </div>
                      )
                    )}
                  </div>

                  {/* Mavjud foydalanuvchi uchun havola */}
                  <div style={s.switchRow}>
                    <span style={{ color: 'var(--text3)' }}>{t('login.haveAccount')}</span>
                    <button type="button" style={s.switchLink} onClick={() => switchAuthMode('login')}>
                      {t('login.signIn')}
                    </button>
                  </div>
                </>
              )}

              {/* Umumiy xato — server/tarmoq kabi biror maydonga tegishli
                  BO'LMAGAN holatlar. Maydon xatolari yuqorida, o'z maydoni
                  ostida chiqadi (errorField izohiga qarang). */}
              {authError && !errorField && (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                  <p role="alert" style={s.errorText}>
                    {authError}
                  </p>
                </div>
              )}
          </div>
        </div>

        {/* Footer */}
        <div style={s.footer}>
          <motion.button
            id="login-submit-btn"
            style={{
              ...s.primaryBtn,
              opacity: loading || step === STEPS.CHECKING || lockoutTimer ? 0.6 : 1
            }}
            onClick={handleContinue}
            disabled={loading || step === STEPS.CHECKING || !!lockoutTimer}
            whileTap={{ scale: 0.98 }}
          >
            {loading || step === STEPS.CHECKING ? t('login.pleaseWait')
              : lockoutTimer ? t('login.wait', { sec: lockoutTimer })
              : step === STEPS.PHONE ? t('login.continuePhone')
              : authMode === 'register' ? t('login.createAccountBtn') : t('login.signIn')}
          </motion.button>


          {/* Trust Badges & Policies */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', marginTop: '24px' }}>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', textAlign: 'center', maxWidth: 280, lineHeight: 1.5 }}>
              {t('login.policyP1')} <Link to="/privacy" style={{color: 'var(--accent2)', textDecoration: 'none', fontWeight: 600}}>{t('login.privacyLink')}</Link> {t('login.policyMid')} <Link to="/terms" style={{color: 'var(--accent2)', textDecoration: 'none', fontWeight: 600}}>{t('login.termsLink')}</Link>{t('login.policyP2')}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', opacity: 0.6 }}>
              <ShieldCheck size={16} color="var(--text)" />
              <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text)', fontWeight: 500 }}>{t('login.dataSecure')}</span>
            </div>
          </div>
        </div>
      </div>

      <PublicDemoModal
        open={demoOpen}
        onClose={() => setDemoOpen(false)}
        onStartSignup={() => {
          setDemoOpen(false);
          setTimeout(() => phoneRef.current?.focus(), 120);
        }}
      />
    </div>
  );
}

// ── Styles ──
const getStyles = (isMobile) => ({
  pageOuter: {
    minHeight: isMobile ? '100dvh' : '100vh',
    background: isMobile ? 'var(--bg)' : 'radial-gradient(circle at top left, var(--bg) 0%, var(--bg3) 100%)',
    display: isMobile ? 'block' : 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: isMobile ? 0 : '40px 20px',
    fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
    color: 'var(--text)',
  },
  page: {
    width: '100%',
    maxWidth: 460,
    minHeight: isMobile ? '100dvh' : 'auto',
    background: isMobile ? 'var(--bg2)' : 'var(--glass-bg)',
    backdropFilter: isMobile ? 'none' : 'blur(20px)',
    WebkitBackdropFilter: isMobile ? 'none' : 'blur(20px)',
    border: isMobile ? 'none' : '1px solid var(--glass-border)',
    borderRadius: isMobile ? 0 : 24,
    boxShadow: isMobile ? 'none' : '0 24px 80px rgba(0,0,0,0.06)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  // Yangilash chizig'i — eng tepada, progress'dan ham yuqorida: bu ilovaning
  // O'ZI haqidagi xabar, kirish oqimining bir qadami emas.
  updateBar: {
    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
    padding: '10px 16px', border: 'none', borderRadius: 0,
    background: 'var(--blue-bg)', color: 'var(--accent2)',
    fontFamily: 'inherit', fontSize: 'var(--fs-md)', fontWeight: 600,
    cursor: 'pointer', textAlign: 'left', flexShrink: 0,
    borderBottom: '1px solid var(--border)',
  },
  updateBarText: { flex: 1, lineHeight: 1.4 },
  updateBarCta: {
    fontWeight: 800, textDecoration: 'underline', textUnderlineOffset: 3,
    whiteSpace: 'nowrap',
  },
  progressTrack: { height: 4, background: 'var(--border)', flexShrink: 0 },
  progressFill: { height: '100%', background: 'var(--accent)', borderRadius: '0 2px 2px 0' },
  header: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: isMobile ? '16px 16px 0' : '20px 20px 0',
  },
  // 2026-09-12: logo 22px edi — brend kitobining 24px minimumidan ham past.
  // To'q navy blok ham sinab ko'rildi — och sahifada og'ir va qo'pol ko'rindi.
  // Endi yumshoq havorang plashka: `--blue-bg` temaga o'zi moslashadi, logo
  // rangi ham avtomatik (kunduzi navy, tunda oq — tungi ko'rinish).
  // Padding ≥ 1X («i» nuqtasi diametri) — himoya maydoni.
  logoTint: {
    display: 'inline-flex', alignItems: 'center',
    padding: '10px 22px', borderRadius: 999,
    background: 'var(--blue-bg)',
  },
  backBtn: {
    background: 'none', border: 'none', cursor: 'pointer',
    color: 'var(--text)', width: '48px', height: '48px',
    display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '12px',
    transition: 'background 0.2s',
  },
  // `margin: auto 0` (contentInner) bilan birgalikda: kontent kalta bo'lsa
  // vertikal markazga tushadi, uzun bo'lsa (klaviatura ochiq, xatolar bor)
  // odatdagidek tepadan skroll qilinadi va HECH NARSA qirqilmaydi.
  // Ilgari blok doim tepaga yopishardi va telefon ekranida forma bilan
  // pastdagi tugma orasida ~350px bo'sh joy qolardi.
  content: { flex: 1, padding: isMobile ? '16px 20px 8px' : '28px 24px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column' },
  contentInner: { margin: 'auto 0', width: '100%' },
  title: { fontSize: 'var(--fs-8xl)', fontWeight: 800, lineHeight: 1.2, marginBottom: 8, color: 'var(--text)' },
  subtitle: { fontSize: 'var(--fs-lg)', color: 'var(--text3)', lineHeight: 1.6, marginBottom: isMobile ? 16 : 28 },
  phoneWrap: { marginBottom: 8 },
  phoneInput: {
    width: '100%', fontSize: 'var(--fs-8xl)', fontWeight: 800,
    color: 'var(--text)', border: 'none', outline: 'none',
    background: 'transparent', fontFamily: 'inherit',
    caretColor: PRIMARY, letterSpacing: 1,
    paddingBottom: 8, borderBottom: `2.5px solid ${PRIMARY}`,
  },
  input: {
    width: '100%', padding: '16px 18px', fontSize: 'var(--fs-input)',
    border: '1.5px solid var(--border)', borderRadius: 16,
    background: 'var(--bg3)', color: 'var(--text)', fontFamily: 'inherit',
    outline: 'none', marginBottom: 12, transition: 'all 0.25s ease',
    boxSizing: 'border-box',
    boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.01)',
  },
  eyeBtn: {
    position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)',
    background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text3)',
    width: '48px', height: '48px', display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  forgotBtn: {
    background: 'none', border: 'none', color: 'var(--accent2)',
    fontSize: 'var(--fs-base)', fontWeight: 600, cursor: 'pointer',
    fontFamily: 'inherit', marginTop: '6px', padding: '12px 0px',
    textDecoration: 'underline', textUnderlineOffset: 3,
    display: 'inline-block', minHeight: '44px',
  },
  // Ko'rsatma — XATO EMAS, shuning uchun qizil `errorText` ishlatilmaydi:
  // yordam so'ragan odamga qizil matn "nimadir buzildi" deb ko'rinadi.
  forgotHint: {
    marginTop: 0, marginBottom: 10, fontSize: 'var(--fs-md)',
    color: 'var(--text2)', lineHeight: 1.5, fontWeight: 500,
  },
  // Tiklash paneli — Telegramga o'tishdan OLDIN ko'rinadigan qadam.
  forgotPanel: {
    marginTop: 10, padding: '14px 16px',
    background: 'var(--bg3)', border: '1px solid var(--border)',
    borderRadius: 16,
  },
  // Foydalanuvchi Telegramga aynan shu raqamni yuborishi kerak — shuning
  // uchun u ko'chirib olsa bo'ladigan darajada yirik va ajratilgan.
  forgotPhone: {
    fontSize: 'var(--fs-3xl)', fontWeight: 800, color: 'var(--text)',
    letterSpacing: 0.5, marginBottom: 12, userSelect: 'all',
  },
  forgotNote: {
    marginTop: 10, marginBottom: 0, fontSize: 'var(--fs-sm)',
    color: 'var(--text3)', lineHeight: 1.5,
  },
  // Raqam maydoni ostidagi tushuntirish — yangi odam uchun asosiy ko'rsatma.
  phoneHelp: {
    marginTop: 10, marginBottom: 0, fontSize: 'var(--fs-md)',
    color: 'var(--text3)', lineHeight: 1.5,
  },
  passwordNote: {
    marginTop: 8, marginBottom: 0, fontSize: 'var(--fs-sm)',
    color: 'var(--text3)', lineHeight: 1.45,
  },
  errorText: { marginTop: 10, fontSize: 'var(--fs-md)', color: 'var(--red)', fontWeight: 500 },
  // Maydon ostidagi xato — muammoli maydonga TEGIB turadi
  fieldError: { margin: '6px 0 12px', fontSize: 'var(--fs-md)', color: 'var(--red)', fontWeight: 600, lineHeight: 1.4 },
  // Bosqich sarlavhasi: sahifaning HAQIQIY h1'i (aylanuvchi reklama emas)
  stepTitle: {
    fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--text2)',
    marginBottom: 6, marginTop: 0, display: 'block',
  },
  footer: { 
    padding: isMobile 
      ? '12px 20px calc(12px + env(safe-area-inset-bottom))' 
      : '16px 24px calc(24px + env(safe-area-inset-bottom))', 
    borderTop: '1px solid var(--border)', 
    background: isMobile ? 'var(--bg2)' : 'transparent' 
  },
  primaryBtn: {
    width: '100%', padding: '16px', borderRadius: 16,
    /* a11y: accent (~3.2:1) o'rniga --cta — oq matn bilan har temada ≥4.5:1 */
    background: 'var(--cta)', color: '#fff', border: 'none',
    fontWeight: 700, fontSize: 'var(--fs-xl)', cursor: 'pointer',
    fontFamily: 'inherit', transition: 'all 0.2s', marginBottom: isMobile ? 8 : 12,
    boxShadow: '0 4px 15px rgba(14, 151, 224, 0.2)',
  },
  orRow: { display: 'flex', alignItems: 'center', gap: 12, marginBottom: isMobile ? 8 : 12 },
  orLine: { flex: 1, height: 1, background: 'var(--border)' },
  orText: { fontSize: 'var(--fs-md)', color: 'var(--text3)', fontWeight: 500 },
  outlineBtn: {
    width: '100%', padding: '16px', borderRadius: 16,
    border: '1.5px solid var(--border)', background: 'var(--bg2)',
    color: 'var(--text)', fontWeight: 600, fontSize: 'var(--fs-lg)',
    cursor: 'pointer', fontFamily: 'inherit',
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
    marginBottom: isMobile ? 0 : 10, transition: 'all 0.2s',
    boxShadow: '0 2px 8px rgba(0,0,0,0.02)',
  },
  // Telegram — ikkinchi darajali, lekin azure rangi bilan sezilarli.
  // `<a>` sifatida ishlatiladi (TWA'da `window.open` bloklanishi mumkin),
  // shuning uchun havola tagchizig'i o'chiriladi.
  telegramBtn: {
    width: '100%', padding: '15px', borderRadius: 16,
    border: '1.5px solid var(--accent)', background: 'var(--blue-bg)',
    color: 'var(--accent2)', fontWeight: 700, fontSize: 'var(--fs-lg)',
    cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'none',
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
    transition: 'all 0.2s', boxSizing: 'border-box',
  },
  // ── AUTH step styles ──
  fieldLabel: {
    fontSize: 'var(--fs-md)', fontWeight: 600, color: 'var(--text2)',
    marginBottom: '6px', display: 'block',
  },
  switchRow: {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    gap: 6, marginTop: 18, fontSize: 'var(--fs-base)', flexWrap: 'wrap',
  },
  switchLink: {
    background: 'none', border: 'none', color: 'var(--accent2)',
    fontSize: 'var(--fs-base)', fontWeight: 700, cursor: 'pointer',
    fontFamily: 'inherit', padding: '4px 2px',
    textDecoration: 'underline', textUnderlineOffset: 3,
  },
});
