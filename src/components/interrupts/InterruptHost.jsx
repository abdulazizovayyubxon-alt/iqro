/**
 * InterruptHost — tizim boshlaydigan oynalar NAVBATI.
 *
 * MUAMMO: "kechiktirsa bo'ladigan e'tibor" naqshi bir nechta joyda kerak
 * (obuna tugashi, yangilanish, zanjir xavfi, push ruxsati, o'rnatish). Har biri
 * mustaqil chiqsa, foydalanuvchi ilovani ochganda ketma-ket 3 ta oyna uradi va
 * refleks bilan ✕ bosadigan bo'lib qoladi — HAMMASINING kuchi yo'qoladi.
 *
 * QOIDALAR (barchasi shu yerda, tarqoq emas):
 *   1. Test/imtihon/takrorlash sahifasida HECH QANDAY oyna chiqmaydi.
 *   2. Ilova ochilishi bilan 0ms da yuzga urilmaydi — SplashVideo va modallar
 *      o'tgach (3.5 soniya tinchlikdan keyin) chiqadi.
 *   3. Bir ochilishda FAQAT BITTA oyna. Qolganlari keyingi safarga suriladi.
 *   4. Ustuvorlik pastdagi ro'yxat tartibida: birinchi mos kelgani g'olib.
 */

import React, { useState, useEffect, useMemo, useCallback, useContext, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Crown, RefreshCw, Flame, Bell, Smartphone, Send } from 'lucide-react';

import ActionSheet from '../shared/ActionSheet';
import { AppContext } from '../../context/AppContext';
import { ToastContext } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { useAppUpdate } from '../../hooks/useAppUpdate';
import { isPlayBuild, CHANNEL_URL } from '../../config';
import { getTodayAnswered, parseFirestoreDate } from '../../utils/dailyGoal';
import { getReferralDiscountCountdown } from '../../services/referral';
import { pushPermission, enablePush } from '../../services/push';
import { canInstall, promptInstall, isStandalone, onInstallAvailability } from '../../services/installPrompt';
import {
  isSnoozed, snooze, askCount, bumpAsk,
  isDismissedForever, dismissForever,
  shownThisSession, markShownThisSession, msUntilTomorrow,
  HOUR, DAY,
} from '../../services/interrupts';

// Yangilash sahifani qayta yuklaydi, obuna/zanjir esa boshqa sahifaga o'tkazadi
const BLOCKED_ROUTES = ['/test', '/exam', '/review'];

// Birinchi kirishda foydalanuvchi ekranni ko'rib olishi uchun tinch kutish vaqti
const INTERRUPT_DELAY_MS = 3500;
const INTERRUPT_RETRY_MS = 3000;
const INTERRUPT_MAX_RETRIES = 3;

// Zanjir oynasi faqat kechqurun — kun davomida "bugun bajarmadingiz" deyish
// erta va bezovta, kechqurun esa bu haqiqiy oxirgi imkoniyat eslatmasi.
const STREAK_HOUR = 18;
// Qisqa zanjirni yo'qotish og'riqli emas — 3 kundan boshlab eslatamiz
const STREAK_MIN = 3;

// Push ruxsati bir martalik imkoniyat: brauzer so'roviga "yo'q" desa qaytarib
// bo'lmaydi. Shuning uchun avval O'ZIMIZ tushuntiramiz va uch martadan ortiq
// so'ramaymiz — aks holda bezovtalik ruxsatni butunlay yo'qotadi.
const PUSH_MAX_ASKS = 3;
const INSTALL_MAX_ASKS = 3;
// Ilovani endigina ochgan odamga eslatma taklif qilish ma'nosiz — avval
// foydani ko'rsin. Eng kamida shuncha savol javoblangan bo'lishi kerak.
const PUSH_MIN_ANSWERED = 10;

// Telegram kanal taklifi:
// Kamida 5 ta savol ishlagan bo'lishi kerak.
// 3 xil matn rotatsiyasi va 7 kun -> 10 kun -> 20 kun oraliqli ko'rsatuv (1 oyda max 3 marta).
const TG_MIN_ANSWERED = 5;
const TG_MAX_ASKS = 3;
const TG_INTERVALS = [7 * DAY, 10 * DAY, 20 * DAY];

// ── Jim tabletka (yangilanish kechiktirilganda tepada qoladi) ─────────────────

const PILL_CSS = `
@keyframes ih_slideIn {
  from { opacity: 0; transform: translateY(-40px) scale(0.95); }
  to   { opacity: 1; transform: translateY(0)    scale(1);    }
}
`;

const PILL = {
  wrapper: {
    position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 68px)', left: '50%', transform: 'translateX(-50%)',
    zIndex: 999, display: 'flex', justifyContent: 'center',
    pointerEvents: 'none', width: '100%',
  },
  card: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px',
    padding: '12px 24px', borderRadius: '99px',
    fontSize: 'var(--fs-md)', fontWeight: 600,
    background: 'rgba(14, 151, 224, 0.97)', color: '#fff',
    border: '1px solid rgba(255,255,255,0.25)',
    backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
    boxShadow: '0 10px 30px rgba(0,0,0,0.1)',
    animation: 'ih_slideIn 0.35s cubic-bezier(0.34,1.56,0.64,1)',
    pointerEvents: 'auto', maxWidth: '90vw', textAlign: 'center',
  },
  btn: {
    display: 'flex', alignItems: 'center', gap: '4px',
    padding: '6px 14px', borderRadius: '99px',
    background: '#fff', color: '#0B79B8', border: 'none',
    fontSize: 'var(--fs-sm)', fontWeight: 800, cursor: 'pointer',
    flexShrink: 0, fontFamily: 'inherit',
  },
};

export default function InterruptHost() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, userDoc } = useAuth();
  const uid = user?.uid || null;
  const { state } = useContext(AppContext);
  const { showToast } = useContext(ToastContext);
  const { updateReady, applyUpdate, applying } = useAppUpdate();

  const [busy, setBusy] = useState(false);
  const [installable, setInstallable] = useState(canInstall);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  // `current` — ko'rsatilayotgan holat, `open` — oynaning ochiqligi. Ikkalasi
  // ALOHIDA: yopilish animatsiyasi davomida kontent hali kerak bo'ladi.
  const [current, setCurrent] = useState(null);
  const [open, setOpen] = useState(false);
  // Sessiya chegarasi bir marta qo'llanadi. Hisob almashganda (logout -> login)
  // yangi foydalanuvchi uchun qaytadan tekshirilishi uchun uid bilan sinxronlaymiz.
  const pickedForUidRef = useRef(null);

  useEffect(() => {
    if (pickedForUidRef.current !== uid) {
      pickedForUidRef.current = null;
      setCurrent(null);
      setOpen(false);
    }
  }, [uid]);

  // `beforeinstallprompt` React'dan oldin otilishi mumkin — xizmat uni ushlab
  // turadi, biz shunchaki holat o'zgarishini kuzatamiz
  useEffect(() => onInstallAvailability(setInstallable), []);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const inBlockedRoute = BLOCKED_ROUTES.some((p) => location.pathname.startsWith(p));

  // ── Shartlar uchun hisoblangan qiymatlar ───────────────────────────────────

  const daysToExpiry = useMemo(() => {
    const expDate = parseFirestoreDate(user?.premiumExpire);
    if (!expDate) return null;
    return Math.ceil((expDate.getTime() - Date.now()) / DAY);
  }, [user?.premiumExpire]);

  const totalAnswered = useMemo(() => {
    const stats = state?.topicStats || {};
    return Object.values(stats).reduce((sum, ts) => sum + (ts?.answered || 0), 0);
  }, [state?.topicStats]);

  const goalDoneToday = state?.dailyGoal?.date === new Date().toDateString()
    && !!state?.dailyGoal?.completed;

  const refCountdown = useMemo(
    () => (!user?.isTruePremium ? getReferralDiscountCountdown(userDoc) : { active: false }),
    [user?.isTruePremium, userDoc]
  );

  // Obuna oynasining shaxsiylashtirilgan 4 holati:
  //   1) pullik obuna 0–3 kunda tugaydi (`subExpiringSoon`)
  //   2) do'st taklifidan tushgan -50% chegirma 48 soat ichida kuyadi (`refExpiringSoon`)
  //   3) 72 soatlik urgency chegirma oynasi (`isUrgency`)
  //   4) sinov muddati tugagan (`subExpired`, faqat haftada 1 marta)
  const subExpiringSoon = !!user?.isTruePremium && daysToExpiry !== null
    && daysToExpiry >= 0 && daysToExpiry <= 3;
  const refExpiringSoon = !user?.isTruePremium && refCountdown.active
    && !refCountdown.isLegacy && (refCountdown.daysLeft ?? 99) <= 2;
  const isUrgency = !user?.isTruePremium && user?.trialStatus === 'urgency';
  const subExpired = !user?.isTruePremium && user?.trialStatus === 'expired';

  // Telegram taklifi matnining varianti.
  // Kanalning O'ZI obunachiga ham kerak (yangiliklar, bazaga qo'shilgan
  // savollar), shuning uchun taklif yashirilmaydi — chorlov sababi almashadi.
  const tgVariant = useCallback(() => ((user?.isTruePremium || isPlayBuild())
    ? 'pro'
    : `v${Math.max(0, askCount('tg_channel', uid) - 1) % 3}`), [user?.isTruePremium, uid]);

  // ── Holatlar — USTUVORLIK TARTIBIDA ────────────────────────────────────────

  const INTERRUPTS = useMemo(() => [
    // 1. Ilova yangilanishi — foydalanuvchi yangi tuzatish va savollardan qolib ketmasin
    {
      id: 'update',
      show: () => updateReady,
      snoozeMs: () => 6 * HOUR,
      icon: RefreshCw,
      title: () => t('interrupts.update.title'),
      body: () => t('interrupts.update.body'),
      cta: () => t('interrupts.update.cta'),
      busyLabel: () => t('interrupts.update.busy'),
      run: () => { applyUpdate(); return 'keep-open'; },
    },

    // 2. Zanjir bugun uziladi — soat 18:00 dan keyin 3+ kunlik zanjirni saqlab qolish
    {
      id: 'streak',
      show: () => (state?.dailyStreak || 0) >= STREAK_MIN
        && !goalDoneToday
        && new Date().getHours() >= STREAK_HOUR,
      snoozeMs: () => msUntilTomorrow(),
      icon: Flame,
      title: () => t('interrupts.streak.title', { days: state?.dailyStreak || 0 }),
      body: () => t('interrupts.streak.body', {
        left: Math.max(1, (state?.dailyGoal?.target || 20) - getTodayAnswered(state?.dailyGoal)),
      }),
      cta: () => t('interrupts.streak.cta'),
      run: () => { navigate('/test'); },
    },

    // 3. Shaxsiylashtirilgan obuna eslatmasi (urgency / chegirma kuyishi — kunlik, oddiy tugagan — haftalik)
    {
      id: 'subscription',
      show: () => !isPlayBuild() && (subExpiringSoon || refExpiringSoon || isUrgency || subExpired),
      snoozeMs: () => ((subExpiringSoon || refExpiringSoon || isUrgency) ? DAY : 7 * DAY),
      icon: Crown,
      title: () => {
        if (subExpiringSoon) return t('interrupts.sub.titleSoon');
        if (refExpiringSoon) return t('interrupts.sub.titleRefExpiring', "Do'stingiz sovg'a qilgan -50% chegirma kuyish arafasida");
        if (isUrgency) return t('interrupts.sub.titleUrgency', 'Imtiyozli chegirma vaqti tugamoqda');
        return t('interrupts.sub.titleEnded');
      },
      body: () => {
        if (subExpiringSoon) {
          return t('interrupts.sub.bodySoon', { days: Math.max(0, daysToExpiry ?? 0) });
        }
        if (refExpiringSoon) {
          return t('interrupts.sub.bodyRefExpiring', {
            hours: Math.max(1, refCountdown.hoursLeft || 1),
            defaultValue: "Birinchi to'lovda 30 000 so'mgacha chegirmangiz tugashiga {{hours}} soat qoldi. Hoziroq faollashtirib tejang.",
          });
        }
        if (isUrgency) {
          return t('interrupts.sub.bodyUrgency', {
            hours: Math.max(1, Math.ceil((user?.urgencyMs || 0) / HOUR)),
            defaultValue: "Sinov muddati yakunlandi — siz uchun maxsus taklif yana {{hours}} soat amal qiladi.",
          });
        }
        return t('interrupts.sub.bodyEnded');
      },
      cta: () => t('interrupts.sub.cta'),
      run: () => { navigate('/premium'); },
    },

    // 4. Telegram kanal taklifi — 3 xil matn rotatsiyasi va 7d -> 10d -> 20d oraliqli ko'rsatuv.
    {
      id: 'tg_channel',
      variant: 'telegram',
      show: () => totalAnswered >= TG_MIN_ANSWERED
        && askCount('tg_channel', uid) < TG_MAX_ASKS,
      snoozeMs: () => {
        const count = askCount('tg_channel', uid);
        const idx = Math.max(0, Math.min(count - 1, TG_INTERVALS.length - 1));
        return TG_INTERVALS[idx] || (20 * DAY);
      },
      icon: Send,
      channelSub: () => t('interrupts.tg.channelSub'),
      title: () => t(`interrupts.tg.${tgVariant()}.title`),
      body: () => t(`interrupts.tg.${tgVariant()}.body`),
      leadBefore: () => t(`interrupts.tg.${tgVariant()}.leadBefore`),
      leadHighlight: () => t(`interrupts.tg.${tgVariant()}.leadHighlight`),
      leadAfter: () => t(`interrupts.tg.${tgVariant()}.leadAfter`),
      bullets: () => t(`interrupts.tg.${tgVariant()}.bullets`, { returnObjects: true }),
      cta: () => t(`interrupts.tg.${tgVariant()}.cta`),
      neverLabel: () => t('interrupts.never'),
      canNever: true,
      onShow: () => bumpAsk('tg_channel', uid),
      run: () => {
        if (typeof window !== 'undefined') {
          window.open(CHANNEL_URL, '_blank', 'noopener,noreferrer');
        }
        dismissForever('tg_channel', uid);
      },
    },

    // 5. Push ruxsati — avval tushuntirish, keyin brauzer so'rovi + «Kerak emas» imkoniyati
    {
      id: 'push',
      show: () => pushPermission() === 'default'
        && totalAnswered >= PUSH_MIN_ANSWERED
        && askCount('push', uid) < PUSH_MAX_ASKS,
      snoozeMs: () => 5 * DAY,
      icon: Bell,
      title: () => t('interrupts.push.title'),
      body: () => t('interrupts.push.body'),
      cta: () => t('interrupts.push.cta'),
      busyLabel: () => t('interrupts.push.busy'),
      neverLabel: () => t('interrupts.never'),
      canNever: true,
      onShow: () => bumpAsk('push', uid),
      run: async () => {
        const res = await enablePush(user);
        if (!res?.ok && res?.reason !== 'denied') {
          showToast(t('settings.toasts.pushError') + (res?.detail ? ` (${res.detail})` : ''), 'error');
        }
      },
    },

    // 6. Ilovani o'rnatish taklifi — max 3 marta va «Kerak emas» bilan
    {
      id: 'install',
      show: () => installable
        && !isStandalone()
        && askCount('install', uid) < INSTALL_MAX_ASKS,
      snoozeMs: () => 7 * DAY,
      icon: Smartphone,
      title: () => t('interrupts.install.title'),
      body: () => t('interrupts.install.body'),
      cta: () => t('interrupts.install.cta'),
      neverLabel: () => t('interrupts.never'),
      canNever: true,
      onShow: () => bumpAsk('install', uid),
      run: async () => { await promptInstall(); },
    },
  ], [
    t, navigate, user, uid, daysToExpiry, subExpiringSoon, refExpiringSoon,
    refCountdown.hoursLeft, isUrgency, subExpired, tgVariant, updateReady, applyUpdate,
    state?.dailyStreak, state?.dailyGoal, goalDoneToday, totalAnswered, installable, showToast,
  ]);

  const interruptsRef = useRef(INTERRUPTS);
  interruptsRef.current = INTERRUPTS;

  // ── G'olibni tanlash (3.5 soniya tinch kechikish + splash/modal to'qnashuvsiz) ──
  useEffect(() => {
    if (pickedForUidRef.current === uid || !uid || inBlockedRoute || shownThisSession(uid)) {
      return undefined;
    }

    let cancelled = false;
    let timerId = null;
    let retries = 0;

    const tryPick = () => {
      if (cancelled || pickedForUidRef.current === uid || shownThisSession(uid)) return;

      const hasBlockingOverlay = typeof document !== 'undefined' && Boolean(
        document.querySelector('.splash-video-overlay, .modal-overlay, [role="dialog"]')
      );
      if (hasBlockingOverlay) {
        if (retries < INTERRUPT_MAX_RETRIES) {
          retries += 1;
          timerId = setTimeout(tryPick, INTERRUPT_RETRY_MS);
        }
        return;
      }

      const next = interruptsRef.current.find(
        (it) => !isDismissedForever(it.id, uid) && !isSnoozed(it.id, uid) && it.show()
      );
      if (!next) return;

      pickedForUidRef.current = uid;
      markShownThisSession(uid);
      next.onShow?.();
      setCurrent(next);
      setOpen(true);
    };

    timerId = setTimeout(tryPick, INTERRUPT_DELAY_MS);
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [uid, inBlockedRoute, INTERRUPTS]);

  // Oyna ochiq turganda foydalanuvchi testni boshlab yuborsa — snooze yozib yopamiz
  useEffect(() => {
    if (inBlockedRoute && open && current) {
      snooze(current.id, current.snoozeMs(), uid);
      setOpen(false);
    } else if (inBlockedRoute) {
      setOpen(false);
    }
  }, [inBlockedRoute, open, current, uid]);

  const handlePrimary = useCallback(async () => {
    if (!current) return;
    setBusy(true);
    try {
      const result = await current.run();
      // 'keep-open' — sahifa qayta yuklanadi, oyna spinner bilan turaveradi
      if (result === 'keep-open') return;
    } catch { /* harakat bajarilmadi — oyna baribir yopiladi */ }
    snooze(current.id, current.snoozeMs(), uid);
    setBusy(false);
    setOpen(false);
  }, [current, uid]);

  const handleDismiss = useCallback(() => {
    if (!current) return;
    snooze(current.id, current.snoozeMs(), uid);
    setOpen(false);
  }, [current, uid]);

  const handleNever = useCallback(() => {
    if (!current) return;
    dismissForever(current.id, uid);
    setOpen(false);
  }, [current, uid]);

  // Yangilanish oynasi chiqmagan bo'lsa (kechiktirilgan yoki sessiya chegarasi)
  // — jim tabletka qoladi (faqat onlayn holatda: OfflineIndicator bilan to'qnashmasin).
  const showPill = updateReady && isOnline && !inBlockedRoute && !(open && current?.id === 'update');

  return (
    <>
      {current && (
        <ActionSheet
          open={open}
          variant={current.variant}
          icon={current.icon}
          channelSub={current.channelSub?.()}
          title={current.title()}
          body={current.body()}
          leadBefore={current.leadBefore?.()}
          leadHighlight={current.leadHighlight?.()}
          leadAfter={current.leadAfter?.()}
          bullets={current.bullets?.()}
          primaryLabel={current.cta()}
          busyLabel={current.busyLabel?.()}
          neverLabel={current.neverLabel?.()}
          busy={busy || applying}
          onPrimary={handlePrimary}
          onDismiss={handleDismiss}
          onNever={current.canNever ? handleNever : undefined}
        />
      )}

      {showPill && (
        <>
          <style>{PILL_CSS}</style>
          <div style={PILL.wrapper}>
            <div style={PILL.card}>
              <span style={{ flex: 1, lineHeight: 1.5 }}>{t('offline.updateReady')}</span>
              <button style={PILL.btn} onClick={applyUpdate} disabled={applying}>
                <RefreshCw size={12} />
                {t('offline.update')}
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
