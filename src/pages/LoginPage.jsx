import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { motion } from 'framer-motion';
import { Eye, EyeOff, ShieldCheck, RefreshCw, CheckCircle2, KeyRound, MessageCircle } from 'lucide-react';

import { useIsMobile } from '../hooks/useIsMobile';
import { useAppUpdate } from '../hooks/useAppUpdate';
import BrandLogo from '../components/shared/BrandLogo';
import PublicDemoModal from '../components/landing/PublicDemoModal';
import { SUPPORT_URL } from '../config';
import { getPendingReferralCode, previewReferralCode } from '../services/referral';
import { isValidUzPhone, isValidDisplayName, cleanUzPhone } from '../utils/phone';
import { validatePassword } from '../utils/passwordPolicy';

const TelegramIcon = ({ size = 19 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.894 8.221l-1.97 9.28c-.145.658-.537.818-1.084.508l-3-2.21-1.447 1.394c-.16.16-.295.295-.605.295l.213-3.053 5.56-5.023c.242-.213-.054-.333-.373-.12L7.17 13.54l-2.95-.924c-.64-.203-.658-.64.136-.954l11.57-4.46c.538-.194 1.006.131.837.948z" />
  </svg>
);

export default function LoginPage() {
  const { t } = useTranslation();
  const {
    signInWithPhone,
    authError,
    setAuthError,
    checkLockout,
    checkUserInfo,
    startTelegramVerification,
    pollTelegramVerification,
    completeTelegramPasswordlessAuth,
    completeVerifiedPasswordReset,
  } = useAuth();

  const isMobile = useIsMobile();
  const s = getStyles(isMobile);
  const { updateReady, applyUpdate, applying } = useAppUpdate();

  const [phone, setPhone] = useState('+998');
  const [name, setName] = useState('');
  // accountState: 'idle' | 'checking' | 'existing' | 'new'
  const [accountState, setAccountState] = useState('idle');
  // tgSession: { purpose: 'auth'|'reset', forPhone, token, botUrl, botUsername, isNewUser, status: 'loading'|'pending'|'verified'|'expired' }
  const [tgSession, setTgSession] = useState(null);
  const [tgOpened, setTgOpened] = useState(false);
  const [tgAvailable, setTgAvailable] = useState(!import.meta.env.DEV);
  const [loading, setLoading] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);

  // Zaxira parol rejimi (Admin va Telegrami yo'q 1% foydalanuvchilar uchun)
  const [usePasswordMode, setUsePasswordMode] = useState(Boolean(import.meta.env.DEV));
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetNewPass, setResetNewPass] = useState('');
  const [lockoutTimer, setLockoutTimer] = useState(null);
  const [fieldErrTarget, setFieldErrTarget] = useState(null); // 'phone' | 'name' | 'password' | null

  const phoneRef = useRef(null);
  const nameRef = useRef(null);
  const passRef = useRef(null);
  const autoSubmitLockRef = useRef(false);
  const latestNameRef = useRef('');
  latestNameRef.current = name;

  // ── Do'st taklifi (Social Proof) ──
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

  // ── Parol qulfi taymeri ──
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
    setAuthError('');
    setFieldErrTarget(null);
    let digits = e.target.value.replace(/\D/g, '');
    if (digits.startsWith('998998') && digits.length >= 15) {
      digits = digits.slice(3);
    }
    if (!digits.startsWith('998')) {
      digits = '998' + digits;
    }
    const nextPhone = '+' + digits.slice(0, 12);
    setPhone(nextPhone);

    const cleaned = cleanUzPhone(nextPhone);
    if (!cleaned || tgSession?.forPhone !== cleaned) {
      setTgSession(null);
      setTgOpened(false);
      autoSubmitLockRef.current = false;
      if (!cleaned) setAccountState('idle');
    }
  };

  // ── 9 ta raqam to'liq kiritilgan zahoti fonda hisob bormi tekshiramiz va bot havolasini tayyorlaymiz ──
  const prepareAuthSession = useCallback(async (targetPhone) => {
    const cleaned = cleanUzPhone(targetPhone);
    if (!cleaned) return null;

    setAccountState('checking');
    if (import.meta.env.DEV) {
      const info = await checkUserInfo(targetPhone);
      setAccountState(info.exists ? 'existing' : 'new');
      setTgAvailable(false);
      setUsePasswordMode(true);
      return null;
    }

    setTgSession({ purpose: 'auth', forPhone: cleaned, token: null, botUrl: '', status: 'loading' });
    const res = await startTelegramVerification(targetPhone, 'auth', latestNameRef.current);
    if (!res.ok) {
      if (res.error === 'tg_not_configured') {
        const info = await checkUserInfo(targetPhone);
        setAccountState(info.exists ? 'existing' : 'new');
        setTgAvailable(false);
        setUsePasswordMode(true);
        setTgSession(null);
        return null;
      }
      setAccountState('idle');
      setTgSession({ purpose: 'auth', forPhone: cleaned, token: null, botUrl: '', status: 'expired' });
      return null;
    }

    setTgAvailable(true);
    setAccountState(res.isNewUser ? 'new' : 'existing');
    const sessionObj = {
      purpose: 'auth',
      forPhone: cleaned,
      token: res.token,
      botUrl: res.botUrl,
      botUsername: res.botUsername,
      isNewUser: Boolean(res.isNewUser),
      status: 'pending',
    };
    setTgSession(sessionObj);
    return sessionObj;
  }, [checkUserInfo, startTelegramVerification]);

  useEffect(() => {
    if (!isValidUzPhone(phone)) return undefined;
    const cleaned = cleanUzPhone(phone);
    if (tgSession && tgSession.forPhone === cleaned && tgSession.purpose === 'auth') return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) prepareAuthSession(phone);
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [phone, tgSession, prepareAuthSession]);

  // ── Telegram bot tasdig'ini fonda va ilovaga qaytilganda darhol tekshirish ──
  const finalizePasswordlessLogin = useCallback(async (tokenToUse, overrideName = '') => {
    if (!tokenToUse || autoSubmitLockRef.current) return;
    autoSubmitLockRef.current = true;
    setLoading(true);
    const effectiveName = String(overrideName || latestNameRef.current || '').trim();
    const res = await completeTelegramPasswordlessAuth({
      token: tokenToUse,
      name: effectiveName,
    });
    if (!res.success) {
      setLoading(false);
      autoSubmitLockRef.current = false;
      if (res.nameRequired) {
        setTgAvailable(true);
        setUsePasswordMode(false);
        setAccountState('new');
        setTgSession(prev => ({
          ...(prev || {}),
          purpose: 'auth',
          token: tokenToUse,
          isNewUser: true,
          status: 'verified',
        }));
        setFieldErrTarget('name');
        setTimeout(() => nameRef.current?.focus(), 60);
      } else if (res.verificationExpired) {
        setTgSession(null);
        setTgOpened(false);
        if (isValidUzPhone(phone)) {
          prepareAuthSession(phone);
        }
      }
    }
  }, [completeTelegramPasswordlessAuth, phone, prepareAuthSession]);

  // ── Telegram botdagi «🌐 Brauzerda Zehin'ga o'tish →» tugmasi (?tg_token=...) orqali 1-bosishda kirish ──
  const magicTokenHandledRef = useRef(false);
  useEffect(() => {
    if (magicTokenHandledRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const urlToken = String(params.get('tg_token') || '').trim();
    if (!/^[a-f0-9]{24,40}$/.test(urlToken)) return;

    magicTokenHandledRef.current = true;
    // Bir martalik tokenni brauzer tarixida va skrinshotlarda qoldirmaslik uchun URL'dan tozalaymiz (?ref= bo'lsa saqlanadi)
    params.delete('tg_token');
    const qs = params.toString();
    const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
    try {
      window.history.replaceState({}, '', cleanUrl);
    } catch {
      /* ignore */
    }

    setTgAvailable(true);
    setUsePasswordMode(false);
    setTgSession({
      purpose: 'auth',
      forPhone: '',
      token: urlToken,
      botUrl: '',
      isNewUser: false,
      status: 'verified',
    });
    finalizePasswordlessLogin(urlToken);
  }, [finalizePasswordlessLogin]);

  useEffect(() => {
    if (!tgSession?.token || tgSession.status !== 'pending') return undefined;
    let cancelled = false;

    const checkStatus = async () => {
      const res = await pollTelegramVerification(tgSession.token);
      if (cancelled || !res.ok) return;
      if (res.status === 'verified') {
        const purpose = tgSession.purpose;
        const verifiedToken = tgSession.token;
        const autoName = String(latestNameRef.current || res.suggestedName || '').trim();
        if (!latestNameRef.current && res.suggestedName) {
          setName(res.suggestedName);
          latestNameRef.current = res.suggestedName;
        }
        setTgSession(prev => (prev ? { ...prev, status: 'verified' } : prev));
        if (purpose === 'auth') {
          if (tgSession.isNewUser && !isValidDisplayName(autoName)) {
            setAccountState('new');
            setFieldErrTarget('name');
            setAuthError(t('login.errName'));
            setTimeout(() => nameRef.current?.focus(), 60);
          } else {
            finalizePasswordlessLogin(verifiedToken, autoName);
          }
        }
      } else if (res.status === 'expired' || res.status === 'consumed') {
        setTgSession(prev => (prev ? { ...prev, status: 'expired' } : prev));
      }
    };

    const interval = setInterval(checkStatus, 2200);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') checkStatus();
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [tgSession?.token, tgSession?.status, tgSession?.purpose, tgSession?.isNewUser, pollTelegramVerification, finalizePasswordlessLogin, t]);

  // ── Asosiy Telegram tugmasi bosilganda tekshiruv ──
  const handleTelegramCtaClick = async (e) => {
    setAuthError('');
    setFieldErrTarget(null);

    // Agar botdan allaqachon tasdiqlab qaytgan bo'lsa (?tg_token= yoki polling orqali) —
    // telefon qayta talab qilinmaydi, faqat (zarur bo'lsa) ism tekshirilib darhol kiritiladi!
    if (tgSession?.purpose === 'auth' && tgSession.status === 'verified' && tgSession.token) {
      e.preventDefault();
      if (accountState === 'new' && !isValidDisplayName(name.trim())) {
        setFieldErrTarget('name');
        setAuthError(t('login.errName'));
        nameRef.current?.focus();
        return;
      }
      await finalizePasswordlessLogin(tgSession.token, name.trim());
      return;
    }

    if (!isValidUzPhone(phone)) {
      e.preventDefault();
      setFieldErrTarget('phone');
      setAuthError(t('login.errPhone'));
      phoneRef.current?.focus();
      return;
    }

    // Agar bot havolasi tayyor bo'lsa, `<a href target="_blank">` o'zi bloklanmasdan ochadi!
    // (Ism kiritish majburiy emas — Telegram profilidan o'zi avtomatik olinadi!)
    if (tgSession?.purpose === 'auth' && tgSession.status === 'pending' && tgSession.botUrl) {
      setTgOpened(true);
      return;
    }

    // Hali tayyorlanayotgan yoki muddati tugagan bo'lsa — yangisini olib yo'naltiramiz
    e.preventDefault();
    setLoading(true);
    const fresh = await prepareAuthSession(phone);
    setLoading(false);
    if (fresh?.botUrl) {
      setTgOpened(true);
      window.open(fresh.botUrl, '_blank', 'noopener,noreferrer');
    } else if (!authError) {
      setAuthError(t('login.tgTimeout'));
    }
  };

  // ── Zaxira: Parol orqali kirish (Admin yoki Telegram'siz foydalanuvchi) ──
  const handlePasswordSubmit = async () => {
    if (loading || lockoutTimer) return;
    setAuthError('');
    setFieldErrTarget(null);

    if (!isValidUzPhone(phone)) {
      setFieldErrTarget('phone');
      setAuthError(t('login.errPhone'));
      phoneRef.current?.focus();
      return;
    }

    if (accountState === 'new' && !tgAvailable) {
      if (!isValidDisplayName(name.trim())) {
        setFieldErrTarget('name');
        setAuthError(t('login.errName'));
        nameRef.current?.focus();
        return;
      }
      const pwErr = validatePassword(password);
      if (pwErr) {
        setFieldErrTarget('password');
        setAuthError(pwErr);
        passRef.current?.focus();
        return;
      }
      setLoading(true);
      await signInWithPhone(name.trim(), phone, password, true);
      setLoading(false);
      return;
    }

    if (!password) {
      setFieldErrTarget('password');
      setAuthError(t('login.errEnterPass'));
      passRef.current?.focus();
      return;
    }

    setLoading(true);
    await signInWithPhone('', phone, password, false);
    setLoading(false);
  };

  // ── Zaxira parolni Telegram bot orqali yangilash ──
  const handleStartReset = async () => {
    setAuthError('');
    if (!isValidUzPhone(phone)) {
      setFieldErrTarget('phone');
      setAuthError(t('login.errPhone'));
      phoneRef.current?.focus();
      return;
    }
    const cleaned = cleanUzPhone(phone);
    setTgSession({ purpose: 'reset', forPhone: cleaned, token: null, botUrl: '', status: 'loading' });
    const res = await startTelegramVerification(phone, 'reset');
    if (!res.ok) {
      setTgSession(null);
      if (res.error === 'user_not_found') {
        setAuthError(t('login.errNotReg'));
      } else if (res.error === 'cannot_reset_admin') {
        setAuthError("Admin paroli bu yo'l bilan tiklanmaydi.");
      } else {
        setAuthError(t('login.tgTimeout'));
      }
      return;
    }
    setTgSession({
      purpose: 'reset',
      forPhone: cleaned,
      token: res.token,
      botUrl: res.botUrl,
      botUsername: res.botUsername,
      status: 'pending',
    });
  };

  const handleSaveResetPassword = async () => {
    if (!tgSession?.token || loading) return;
    const pwErr = validatePassword(resetNewPass);
    if (pwErr) {
      setAuthError(pwErr);
      return;
    }
    setLoading(true);
    await completeVerifiedPasswordReset({ token: tgSession.token, newPassword: resetNewPass });
    setLoading(false);
  };

  const showNameField = accountState === 'new';
  const isVerifiedReady = tgSession?.purpose === 'auth' && tgSession.status === 'verified';
  const activeBotUrl = (tgSession?.purpose === 'auth' && tgSession.status === 'pending' && tgSession.botUrl)
    ? tgSession.botUrl
    : '#';

  return (
    <div style={s.pageOuter}>
      <div style={s.page}>
        {updateReady && (
          <button type="button" onClick={applyUpdate} disabled={applying} style={s.updateBar}>
            <RefreshCw size={14} className={applying ? 'spin' : ''} />
            <span style={s.updateBarText}>{t('offline.updateReady')}</span>
            <span style={s.updateBarCta}>{t('offline.update')}</span>
          </button>
        )}

        <div style={s.content}>
          <div style={s.contentInner}>
            {/* ── Brend sarlavhasi (ixcham va toza) ── */}
            <div style={{ textAlign: 'center', marginBottom: 22 }}>
              <div style={s.logoTint}>
                <BrandLogo size={34} />
              </div>
              <h1 style={s.heroTitle}>
                {showNameField ? "Xush kelibsiz!" : "Tizimga kirish"}
              </h1>
              <p style={s.heroSub}>
                Attestatsiya va Milliy sertifikatga aqlli tayyorgarlik
              </p>
            </div>

            {/* ── Do'st sovg'asi (Social Proof, faqat ?ref= bilan kelganda) ── */}
            {hasPendingRef && accountState !== 'existing' && (
              <div style={s.refBanner}>
                {refPreviewName
                  ? `🎁 ${refPreviewName} sizga -50% (30 000 so'mgacha) chegirma sovg'a qildi!`
                  : t('login.referralActiveBanner')}
              </div>
            )}

            {/* ── Asosiy Yagona Forma Kartasi ── */}
            <div style={s.formCard}>
              {/* 1. Telefon raqami */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                  <label style={s.fieldLabel} htmlFor="login-phone-input">
                    {t('login.phoneTitle', 'Telefon raqamingiz')}
                  </label>
                  {accountState === 'checking' && (
                    <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', fontWeight: 600 }}>Tekshirilmoqda…</span>
                  )}
                  {accountState === 'existing' && (
                    <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--green)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <CheckCircle2 size={12} /> Hisob topildi
                    </span>
                  )}
                  {accountState === 'new' && (
                    <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--accent)', fontWeight: 700 }}>
                      ✨ Yangi hisob
                    </span>
                  )}
                </div>

                <input
                  id="login-phone-input"
                  ref={phoneRef}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="+998 90 123 45 67"
                  value={phone}
                  onChange={handlePhoneChange}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && usePasswordMode) handlePasswordSubmit();
                  }}
                  aria-invalid={fieldErrTarget === 'phone' || undefined}
                  style={{
                    ...s.input,
                    fontSize: 'var(--fs-2xl)',
                    fontWeight: 800,
                    letterSpacing: 0.8,
                    ...(fieldErrTarget === 'phone' ? { borderColor: 'var(--red)' } : {}),
                  }}
                />
              </div>

              {/* 2. Ism va familiya — faqat YANGI raqam kiritilganda shu oynaning o'zida ochiladi */}
              {showNameField && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18 }}
                  style={{ marginTop: 12 }}
                >
                  <label style={s.fieldLabel} htmlFor="register-name-input">
                    {t('login.nameLabel', 'Ism va familiya')}
                  </label>
                  <input
                    id="register-name-input"
                    ref={nameRef}
                    type="text"
                    autoComplete="name"
                    placeholder={t('login.namePlaceholder', 'Masalan: Malika Karimova (ixtiyoriy — Telegramdan olinadi)')}
                    value={name}
                    onChange={(e) => {
                      setAuthError('');
                      setFieldErrTarget(null);
                      setName(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && isVerifiedReady) finalizePasswordlessLogin(tgSession.token);
                    }}
                    aria-invalid={fieldErrTarget === 'name' || undefined}
                    style={{
                      ...s.input,
                      ...(fieldErrTarget === 'name' ? { borderColor: 'var(--red)' } : {}),
                    }}
                  />
                </motion.div>
              )}

              {/* ── ASOSIY REJIM: Parolsiz Telegram orqali 1 bosishda kirish ── */}
              {!usePasswordMode && tgAvailable && (
                <div style={{ marginTop: 16 }}>
                  <a
                    id="login-telegram-cta"
                    href={activeBotUrl}
                    target={activeBotUrl !== '#' ? '_blank' : undefined}
                    rel="noopener noreferrer"
                    onClick={handleTelegramCtaClick}
                    style={{
                      ...s.primaryTelegramBtn,
                      opacity: loading ? 0.65 : 1,
                      pointerEvents: loading ? 'none' : 'auto',
                    }}
                  >
                    <TelegramIcon size={20} />
                    <span>
                      {loading
                        ? t('login.pleaseWait', 'Kuting...')
                        : isVerifiedReady
                          ? 'Davom etish →'
                          : showNameField
                            ? 'Telegram orqali boshlash'
                            : 'Telegram orqali kirish'}
                    </span>
                  </a>

                  {/* Bot ochilgandan keyingi sokin 1 qatorli yo'riqnoma */}
                  {tgOpened && tgSession?.purpose === 'auth' && tgSession.status === 'pending' && (
                    <div style={s.waitingPill}>
                      <span>⏳</span>
                      <span>
                        Telegramda <strong>«📱 Telefon raqamni tasdiqlash»</strong> tugmasini bosing — sahifa o&apos;zi avtomatik ochiladi
                        {tgSession.botUsername ? ` (@${tgSession.botUsername})` : ''}.
                      </span>
                    </div>
                  )}

                  {isVerifiedReady && (
                    <div style={s.verifiedPill}>
                      ✅ Raqamingiz tasdiqlandi! {showNameField && !isValidDisplayName(name) ? "Ismingizni yozib «Davom etish»ni bosing." : "Tizimga kirilmoqda…"}
                    </div>
                  )}
                </div>
              )}

              {/* ── ZAXIRA REJIM: Parol orqali kirish (Admin / Telegram yo'q holat) ── */}
              {usePasswordMode && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  style={{ marginTop: 12 }}
                >
                  <label style={s.fieldLabel} htmlFor="login-password-input">
                    {showNameField && !tgAvailable ? t('login.passwordLabel', 'Parol yarating') : 'Parolingiz'}
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="login-password-input"
                      ref={passRef}
                      type={showPass ? 'text' : 'password'}
                      autoComplete={showNameField && !tgAvailable ? 'new-password' : 'current-password'}
                      placeholder={showNameField && !tgAvailable ? t('login.passwordCreatePlaceholder') : t('login.passwordPlaceholder', 'Parolni kiriting')}
                      value={password}
                      onChange={(e) => {
                        setAuthError('');
                        setFieldErrTarget(null);
                        setPassword(e.target.value);
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && handlePasswordSubmit()}
                      style={{
                        ...s.input,
                        paddingRight: 48,
                        ...(fieldErrTarget === 'password' ? { borderColor: 'var(--red)' } : {}),
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass(!showPass)}
                      style={s.eyeBtn}
                      tabIndex={-1}
                      aria-label={showPass ? 'Yashirish' : "Ko'rsatish"}
                    >
                      {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>

                  <button
                    id="login-submit-btn"
                    type="button"
                    onClick={handlePasswordSubmit}
                    disabled={loading || !!lockoutTimer}
                    style={{
                      ...s.primaryBtn,
                      marginTop: 12,
                      opacity: loading || lockoutTimer ? 0.6 : 1,
                    }}
                  >
                    {loading
                      ? t('login.pleaseWait', 'Kuting...')
                      : lockoutTimer
                        ? t('login.wait', { sec: lockoutTimer })
                        : showNameField && !tgAvailable
                          ? t('login.createAccountBtn', 'Hisob yaratish')
                          : t('login.signIn', 'Kirish')}
                  </button>

                  {/* Parolni tiklash (Bot yoki @zehinuz direct orqali) */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
                    {tgAvailable && (
                      <button
                        type="button"
                        onClick={() => { setUsePasswordMode(false); setForgotOpen(false); setAuthError(''); }}
                        style={s.linkBtn}
                      >
                        ← Parolsiz Telegram orqali kirish
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setForgotOpen((v) => !v);
                        setAuthError('');
                      }}
                      style={s.linkBtn}
                    >
                      {t('login.forgot', 'Parolni unutdingizmi?')}
                    </button>
                  </div>

                  {forgotOpen && (
                    <div style={s.resetBox}>
                      {tgAvailable ? (
                        <>
                          {(!tgSession || tgSession.purpose !== 'reset') && (
                            <button type="button" onClick={handleStartReset} style={s.secondaryTgBtn}>
                              <TelegramIcon size={16} /> Telegram botda yangi parol o&apos;rnatish
                            </button>
                          )}
                          {tgSession?.purpose === 'reset' && tgSession.status === 'pending' && (
                            <a href={tgSession.botUrl} target="_blank" rel="noopener noreferrer" style={s.secondaryTgBtn}>
                              <TelegramIcon size={16} /> Botni ochib tasdiqlash
                            </a>
                          )}
                          {tgSession?.purpose === 'reset' && tgSession.status === 'verified' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              <input
                                type={showPass ? 'text' : 'password'}
                                placeholder="Yangi parol (kamida 8 belgi)"
                                value={resetNewPass}
                                onChange={(e) => setResetNewPass(e.target.value)}
                                style={s.input}
                              />
                              <button type="button" onClick={handleSaveResetPassword} disabled={loading} style={s.primaryBtn}>
                                Saqlash va kirish
                              </button>
                            </div>
                          )}
                        </>
                      ) : null}
                      <a
                        href={SUPPORT_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: tgAvailable ? 8 : 0, fontSize: 'var(--fs-xs)', color: 'var(--accent2)', fontWeight: 600 }}
                      >
                        <MessageCircle size={13} /> Yoki Telegram direct (@zehinuz) ga yozish
                      </a>
                    </div>
                  )}
                </motion.div>
              )}

              {/* Xato xabari — ixcham, aniq bitta joyda */}
              {authError && (
                <p role="alert" style={s.errorBanner}>
                  {authError}
                </p>
              )}
            </div>

            {/* ── Mehmon Demo: Ro'yxatdan o'tmasdan 5 ta savolni yechib ko'rish ── */}
            <button
              type="button"
              onClick={() => setDemoOpen(true)}
              style={s.demoBtn}
            >
              <span>🎯 {t('demo.loginCtaTitle', "Avval 5 ta real savolni sinab ko'ring")}</span>
              <span style={s.demoBadge}>{t('demo.loginCtaBtn', 'Sinash →')}</span>
            </button>

            {/* ── Pastki ixcham yordamchi qator: Zaxira parol + Telegram direct ── */}
            <div style={s.helperRow}>
              {!usePasswordMode && tgAvailable && (
                <>
                  <button
                    type="button"
                    onClick={() => { setUsePasswordMode(true); setAuthError(''); }}
                    style={s.helperLink}
                  >
                    <KeyRound size={13} /> Parol orqali kirish
                  </button>
                  <span style={{ color: 'var(--border)' }}>•</span>
                </>
              )}
              <a
                href={SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                style={s.helperLink}
              >
                <MessageCircle size={13} /> Yordam (@zehinuz)
              </a>
            </div>

            {/* ── Shartlar va Xavfsizlik ── */}
            <div style={s.legalFooter}>
              <div>
                {t('login.policyP1')}{' '}
                <Link to="/privacy" style={s.legalLink}>{t('login.privacyLink')}</Link>{' '}
                {t('login.policyMid')}{' '}
                <Link to="/terms" style={s.legalLink}>{t('login.termsLink')}</Link>
                {t('login.policyP2')}
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: 6, opacity: 0.7 }}>
                <ShieldCheck size={14} />
                <span>{t('login.dataSecure')}</span>
              </div>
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

const getStyles = (isMobile) => ({
  pageOuter: {
    minHeight: isMobile ? '100dvh' : '100vh',
    background: isMobile ? 'var(--bg)' : 'radial-gradient(circle at top left, var(--bg) 0%, var(--bg3) 100%)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: isMobile ? 0 : '32px 20px',
    fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
    color: 'var(--text)',
  },
  page: {
    width: '100%',
    maxWidth: 440,
    minHeight: isMobile ? '100dvh' : 'auto',
    background: isMobile ? 'var(--bg)' : 'var(--glass-bg)',
    backdropFilter: isMobile ? 'none' : 'blur(20px)',
    WebkitBackdropFilter: isMobile ? 'none' : 'blur(20px)',
    border: isMobile ? 'none' : '1px solid var(--glass-border)',
    borderRadius: isMobile ? 0 : 24,
    boxShadow: isMobile ? 'none' : '0 24px 70px rgba(0,0,0,0.07)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  updateBar: {
    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
    padding: '10px 16px', border: 'none',
    background: 'var(--blue-bg)', color: 'var(--accent2)',
    fontFamily: 'inherit', fontSize: 'var(--fs-sm)', fontWeight: 600,
    cursor: 'pointer', textAlign: 'left', flexShrink: 0,
    borderBottom: '1px solid var(--border)',
  },
  updateBarText: { flex: 1, lineHeight: 1.4 },
  updateBarCta: { fontWeight: 800, textDecoration: 'underline', whiteSpace: 'nowrap' },
  content: {
    flex: 1,
    padding: isMobile
      ? '24px 18px calc(20px + env(safe-area-inset-bottom))'
      : '32px 26px 28px',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
  },
  contentInner: { margin: 'auto 0', width: '100%' },
  logoTint: {
    display: 'inline-flex', alignItems: 'center',
    padding: '9px 20px', borderRadius: 999,
    background: 'var(--blue-bg)', marginBottom: 14,
  },
  heroTitle: {
    fontSize: 'var(--fs-6xl)',
    fontWeight: 800,
    color: 'var(--text)',
    margin: '0 0 4px',
    lineHeight: 1.2,
  },
  heroSub: {
    fontSize: 'var(--fs-sm)',
    color: 'var(--text3)',
    margin: 0,
    lineHeight: 1.45,
  },
  refBanner: {
    marginBottom: 14,
    padding: '10px 13px',
    borderRadius: 14,
    background: 'var(--green-bg)',
    border: '1.5px solid var(--green)',
    color: 'var(--green)',
    fontSize: 'var(--fs-xs)',
    fontWeight: 700,
    lineHeight: 1.45,
    textAlign: 'center',
  },
  formCard: {
    background: 'var(--bg2)',
    border: '1.5px solid var(--border)',
    borderRadius: 20,
    padding: isMobile ? '18px 16px' : '20px 18px',
    boxShadow: '0 6px 24px rgba(15, 27, 45, 0.04)',
  },
  fieldLabel: {
    fontSize: 'var(--fs-xs)',
    fontWeight: 700,
    color: 'var(--text2)',
    display: 'block',
    marginBottom: 6,
  },
  input: {
    width: '100%',
    padding: '14px 15px',
    fontSize: 'var(--fs-input)',
    border: '1.5px solid var(--border)',
    borderRadius: 14,
    background: 'var(--bg3)',
    color: 'var(--text)',
    fontFamily: 'inherit',
    outline: 'none',
    transition: 'border-color 0.2s ease',
    boxSizing: 'border-box',
  },
  eyeBtn: {
    position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)',
    background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text3)',
    width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  primaryTelegramBtn: {
    width: '100%',
    padding: '15px 18px',
    borderRadius: 15,
    background: 'var(--cta)',
    color: '#fff',
    border: 'none',
    fontWeight: 800,
    fontSize: 'var(--fs-lg)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    textDecoration: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    boxSizing: 'border-box',
    boxShadow: '0 6px 18px rgba(14, 151, 224, 0.25)',
    transition: 'transform 0.15s ease, opacity 0.2s ease',
  },
  primaryBtn: {
    width: '100%',
    padding: '14px 18px',
    borderRadius: 14,
    background: 'var(--cta)',
    color: '#fff',
    border: 'none',
    fontWeight: 800,
    fontSize: 'var(--fs-lg)',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  waitingPill: {
    marginTop: 10,
    padding: '10px 12px',
    borderRadius: 12,
    background: 'var(--blue-bg)',
    border: '1px solid rgba(14,151,224,0.25)',
    color: 'var(--text2)',
    fontSize: 'var(--fs-xs)',
    lineHeight: 1.45,
    display: 'flex',
    alignItems: 'flex-start',
    gap: 8,
  },
  verifiedPill: {
    marginTop: 10,
    padding: '10px 12px',
    borderRadius: 12,
    background: 'var(--green-bg)',
    border: '1px solid var(--green)',
    color: 'var(--green)',
    fontSize: 'var(--fs-xs)',
    fontWeight: 700,
    lineHeight: 1.45,
  },
  errorBanner: {
    margin: '12px 0 0',
    padding: '9px 12px',
    borderRadius: 11,
    background: 'rgba(239, 68, 68, 0.09)',
    border: '1px solid rgba(239, 68, 68, 0.3)',
    color: 'var(--red)',
    fontSize: 'var(--fs-xs)',
    fontWeight: 700,
    lineHeight: 1.4,
  },
  linkBtn: {
    background: 'none',
    border: 'none',
    padding: '4px 0',
    color: 'var(--accent2)',
    fontSize: 'var(--fs-xs)',
    fontWeight: 700,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  resetBox: {
    marginTop: 10,
    padding: '12px',
    borderRadius: 12,
    background: 'var(--bg3)',
    border: '1px solid var(--border)',
  },
  secondaryTgBtn: {
    width: '100%',
    padding: '11px 12px',
    borderRadius: 11,
    border: '1.5px solid var(--accent)',
    background: 'var(--blue-bg)',
    color: 'var(--accent2)',
    fontSize: 'var(--fs-xs)',
    fontWeight: 800,
    cursor: 'pointer',
    fontFamily: 'inherit',
    textDecoration: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    boxSizing: 'border-box',
  },
  demoBtn: {
    marginTop: 14,
    width: '100%',
    padding: '12px 14px',
    borderRadius: 15,
    background: 'var(--bg2)',
    border: '1.5px dashed var(--border)',
    color: 'var(--text2)',
    fontSize: 'var(--fs-xs)',
    fontWeight: 700,
    cursor: 'pointer',
    fontFamily: 'inherit',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  demoBadge: {
    padding: '4px 10px',
    borderRadius: 8,
    background: 'var(--blue-bg)',
    color: 'var(--accent)',
    fontSize: 'var(--fs-2xs)',
    fontWeight: 800,
    flexShrink: 0,
  },
  helperRow: {
    marginTop: 16,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    flexWrap: 'wrap',
  },
  helperLink: {
    background: 'none',
    border: 'none',
    padding: '4px 2px',
    color: 'var(--text3)',
    fontSize: 'var(--fs-xs)',
    fontWeight: 600,
    cursor: 'pointer',
    fontFamily: 'inherit',
    textDecoration: 'none',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
  },
  legalFooter: {
    marginTop: 18,
    textAlign: 'center',
    fontSize: 'var(--fs-2xs)',
    color: 'var(--text3)',
    lineHeight: 1.5,
  },
  legalLink: {
    color: 'var(--accent2)',
    textDecoration: 'none',
    fontWeight: 600,
  },
});
