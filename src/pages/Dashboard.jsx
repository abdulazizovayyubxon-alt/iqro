import React, { useContext, useEffect, useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AppContext } from '../context/AppContext';
import { ToastContext } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { useTrialExpiry } from '../hooks/useTrialExpiry';
import GiftBox from '../components/shared/GiftBox';
import PremiumModal from '../components/PremiumModal';
import PartnerJoinCard from '../components/PartnerJoinCard';
import { TOPICS, SUBJECTS, isComingSoon, isTestModeSubject } from '../data/mockData';
import { topicsOfCategory, usePedAudience } from '../data/pedAudience';
import PedAudienceToggle from '../components/PedAudienceToggle';
import ComingSoonNotice from '../components/ComingSoonNotice';
import { reconcileAchievements, nextMilestones } from '../data/tracks';
import NextMilestoneLine from '../components/achievements/NextMilestoneLine';
import StreakRiskCard from '../components/achievements/StreakRiskCard';
import { streakRisk } from '../utils/streakRisk';
import ReadinessCard from '../components/diagnostics/ReadinessCard';
import ExamDateModal from '../components/ExamDateModal';
import { dueCardCount } from '../engine/SmartQuestionEngine';
import { computeDiagnostics, buildPace } from '../engine/DiagnosticsEngine';
import { useTopicTotals } from '../hooks/useTopicTotals';
import { useExamCountdown } from '../hooks/useExamDaysLeft';
import { useNextPlanStep } from '../hooks/useNextPlanStep';
import { stepText } from '../engine/stepText';
import {
  Play, Brain, GraduationCap,
  ChevronRight, Clock, Target,
  X, Zap, History, BookOpen
} from 'lucide-react';
import TheoryModal from '../components/theory/TheoryModal';
import SubjectTopicChips, { BlockRow } from '../components/SubjectTopicChips';
import { motion } from 'framer-motion';
import localforage from 'localforage';
import { EXAM_LABEL, BATCH_SIZE, EXAM_SESSION_KEY, examSessionKey, isPlayBuild, examDurationMin, examTotal } from '../config';
import { sessionHasTime, sessionSecondsLeft, formatExamTime } from '../utils/examClock';
import { useStudyContract } from '../hooks/useStudyContract';
import { targetQuestions } from '../services/studyContract';
import { getSettings, getFreshQuestionMeta, resolveQuestionCount, formatCount } from '../utils/settingsCache';
import { getTodayAnswered, FREE_DAILY_LIMIT } from '../utils/dailyGoal';
import { readScopedStorage, writeScopedStorage, removeScopedStorage } from '../utils/userStorage';
import { getReferralDiscountCountdown } from '../services/referral';

// Kunlik narx = to'liq narx / (oy × 30). Firestore settings/premium'dagi tariflardan
// eng arzon kunlik qiymat olinadi; hujjat bo'lmasa 6-oylik default (180 000 / 180 = 1 000).
const DEFAULT_PRICE_FROM = Math.round(180000 / (6 * 30));
const perDayOf = (p) => (p?.price > 0 && p?.durationMonths > 0)
  ? Math.round(p.price / (p.durationMonths * 30)) : null;
// MM:SS yoki HH:MM:SS — nusxa emas, ExamPage bilan AYNI funksiya.
// (Avval bu yerda o'z nusxasi turardi; ikkita nusxa ikki xil formatga
// ajrab ketishi mumkin va X-9 aynan shunday ajralishdan kelib chiqqan.)
const fmtClock = formatExamTime;

const Dashboard = () => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { user, userDoc } = useAuth();
  const { state, updateState } = useContext(AppContext);
  // pedmahorat umumiy fan: bo'limlar va tayyorlik tanlangan yo'nalishdan olinadi
  const pedAudience = usePedAudience();
  const { showToast } = useContext(ToastContext);
  const { isTrialExpired, daysLeft: trialDaysLeft, isUrgency, urgencyMs } = useTrialExpiry();
  const nextPlan = useNextPlanStep();
  const todayAnsweredCount = getTodayAnswered(state.dailyGoal);
  const isFreeLimitReached = isTrialExpired && todayAnsweredCount >= FREE_DAILY_LIMIT;
  const questionsLeft = Math.max(0, FREE_DAILY_LIMIT - todayAnsweredCount);
  const [showPremiumModal, setShowPremiumModal] = useState(false);
  const [theoryTopic, setTheoryTopic] = useState(null); // { id, name } | null
  const exam = useExamCountdown();
  const [showExamModal, setShowExamModal] = useState(false);
  // Sanoq banneri «abadiy yopish» emas, 7 kunga uxlatiladi — muddat yaqinlashsa
  // yana ko'rinadi. Oxirgi 14 kunda umuman yopilmaydi (ENG kerakli payt).
  const [examSnoozedUntil, setExamSnoozedUntil] = useState(
    () => Number(readScopedStorage('zehin_exam_banner_snooze', user?.uid, ['iqro_exam_banner_snooze']) || 0)
  );
  const [showReferralBanner, setShowReferralBanner] = useState(true);
  const [questionMeta, setQuestionMeta] = useState(null);
  const [priceFrom, setPriceFrom] = useState(DEFAULT_PRICE_FROM);
  const [resumeSession, setResumeSession] = useState(null);

  // Tayyorlik darajasi — sof diagnostika (DiagnosticsEngine); bazadagi savol
  // soni og'irlik uchun ishlatiladi, kesh bo'lmasa bo'limlar teng hisoblanadi.
  const topicTotals = useTopicTotals(state.activeCategory);
  // Maqsad endi hammaga bir xil emas — o'quv shartnomasidan (toifa bo'yicha)
  const { targetScore, toifa } = useStudyContract();
  const diag = useMemo(
    () => computeDiagnostics(state, {
      topicTotals,
      goalScore: targetScore,
      examQuestions: examTotal(state.activeCategory, toifa),
      toifa,
    }),
    [state, topicTotals, targetScore, toifa, pedAudience]
  );

  // Keyingi bosqich — yutuqlar bo'limiga sokin kirish nuqtasi (sof hisob)
  const nextMs = useMemo(() => {
    const { live } = reconcileAchievements(state, state.achievements);
    return nextMilestones(state, live)[0] || null;
  }, [state]);

  // Zanjir bugun uzilish arafasidami — yo'qotish ogohlantirishi (sof hisob)
  const risk = useMemo(() => streakRisk(state), [state]);

  // Fan bo'yicha savol soni (ishonch badge) — AdminPage / sync skriptlari yozadi.
  // Avval `version` (sessionStorage) tekshiriladi: dbVersion oshgan bo'lsa
  // `settingsCache` eski 6 soatlik `questionMeta` keshini avtomatik tozalaydi.
  useEffect(() => {
    let cancelled = false;
    getFreshQuestionMeta().then(data => {
      if (!cancelled && data) setQuestionMeta(data);
    });
    return () => { cancelled = true; };
  }, []);

  // Obuna bannerida ko'rsatiladigan "kuniga … so'm dan" — eng arzon kunlik tarif.
  // Firestore'da hujjat/tariflar bo'lmasa default (DEFAULT_PRICE_FROM) qoladi;
  // PremiumModal ham xuddi shu hujjatni o'qigani uchun banner va modal mos bo'ladi.
  //
  // ⚠️ BU YERDA KESH XAVFSIZ, PremiumModal'da EMAS: bu raqam faqat bannerda
  // KO'RSATILADI. To'lov summasi esa PremiumModal'da yaratiladi va
  // api/payment-webhook.js uni settings/premium bilan solishtiradi — o'sha
  // yerda eski narx to'lovni rad ettirardi (settingsCache.js izohiga qarang).
  useEffect(() => {
    let cancelled = false;
    getSettings('premium').then(data => {
      if (cancelled) return;
      const plans = data?.plans;
      if (!Array.isArray(plans) || plans.length === 0) return;
      const perDays = plans.map(perDayOf).filter(v => v != null);
      if (perDays.length) setPriceFrom(Math.min(...perDays));
    });
    return () => { cancelled = true; };
  }, []);

  // Tugallanmagan imtihon (ExamPage localforage'ga yozadi) — "Davom etish" kartasi.
  //
  // ⚠️ AUDIT 2026-08-17, X-9 BAND — bu shart `s.timeLeft > 0` edi, ya'ni ESKI
  // formatga bog'lanib qolgan. ExamPage 2026-08-17 dan beri qoldiq soniyani
  // emas, `deadlineMs` (mutlaq nuqta) saqlaydi — `s.timeLeft` endi `undefined`,
  // `undefined > 0` esa `false`. Natijada bu banner HECH QACHON ko'rinmay
  // qolgan va tugallanmagan imtihonga qaytishning asosiy yo'li o'lgan
  // (`fmtClock(undefined)` ham NaN chiqarardi).
  // Endi vaqt mantiqi YAGONA manbadan — `utils/examClock.js` dan olinadi,
  // ya'ni format yana o'zgarsa bu joy o'z-o'zidan to'g'ri qoladi.
  //
  // ⚠️ AUDIT 2026-08-17, X-10 BAND — egalik sharti `(!s.uid || s.uid === user?.uid)`
  // edi: `uid` YO'Q sessiya ISTALGAN hisobga ko'rsatilardi (javoblar soni bilan).
  // Bu AYNAN T-21 bandi — ExamPage va TestPage da yopilgan, bu yerda qolgan
  // uchinchi takrori. Endi egalik QAT'IY.
  useEffect(() => {
    let cancelled = false;
    const uid = user?.uid;
    if (!uid) { setResumeSession(null); return; }

    (async () => {
      // X-7: progress yozuvida savollar massivi YO'Q, faqat `total`.
      // Eski yagona kalit — migratsiya uchun zaxira (ExamPage ochilganda
      // ko'chiriladi; Dashboard undan oldin ochilishi mumkin).
      const fresh = await localforage.getItem(examSessionKey(uid));
      const s = fresh || await localforage.getItem(EXAM_SESSION_KEY);
      if (cancelled) return;
      const total = s?.total ?? (Array.isArray(s?.questions) ? s.questions.length : 0);
      const valid = s && total > 0
        && !!s.uid && s.uid === uid
        && sessionHasTime(s);
      setResumeSession(valid ? { ...s, total } : null);
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [user?.uid]);

  useEffect(() => {
    setExamSnoozedUntil(
      Number(readScopedStorage('zehin_exam_banner_snooze', user?.uid, ['iqro_exam_banner_snooze']) || 0)
    );
    setShowReferralBanner(
      readScopedStorage('zehin_dismissed_ref_banner', user?.uid, ['iqro_dismissed_ref_banner']) !== '1'
    );
  }, [user?.uid]);

  // Kunlik sur'at — «N kun · kuniga ~M savol». buildPace sana yo'q bo'lsa yoki
  // natija bo'lmasa ataylab null qaytaradi (taxminiy raqam yolg'on bo'lardi).
  const pace = useMemo(
    () => buildPace(diag, state, { daysLeft: exam.daysLeft }),
    [diag, state, exam.daysLeft]
  );

  const refCountdown = useMemo(
    () => (!user?.isTruePremium && !isPlayBuild() ? getReferralDiscountCountdown(userDoc) : { active: false }),
    [user?.isTruePremium, userDoc]
  );

  // ═══ REFERRAL WELCOME TOAST ═══
  useEffect(() => {
    if (!user?.uid) return;
    const flag = readScopedStorage('zehin_referral_welcome', user.uid, ['iqro_referral_welcome']);
    if (flag === 'true') {
      removeScopedStorage('zehin_referral_welcome', user.uid, ['iqro_referral_welcome']);
      setTimeout(() => {
        showToast(t('dashboard.referralWelcome'), 'success');
      }, 1500);
    }
  }, [user?.uid, showToast, t]);

  const handleNav = (topicId, mode) => {
    if (isFreeLimitReached) { setShowPremiumModal(true); return; }
    updateState({ topicId, testMode: mode });
    navigate('/test');
  };

  // Saqlangan imtihonni davom ettirish — ExamPage /exam ochilganda sessiyani avtomatik
  // tiklaydi (faqat s.cat joriy faol fanga teng bo'lsa). Sessiya boshqa fanники bo'lsa,
  // avval o'sha fanga o'tkazamiz, aks holda /exam yangi imtihon boshlab yuborardi.
  const handleResume = () => {
    if (resumeSession?.cat && resumeSession.cat !== cat) {
      updateState({ activeCategory: resumeSession.cat });
    }
    navigate('/exam');
  };

  const cat = state.activeCategory;
  // Joriy mavzu ("Dars Testi" tezkor harakati uchun) — -1 = barcha mavzular
  const activeTopicId = state.topicId ?? -1;
  const activeTopic = TOPICS.find(tp => tp.id === activeTopicId);


  const dueCards = dueCardCount(state.spacedCards, Date.now(), cat);

  const quickActions = [
    {
      id: 'test', icon: Play, label: t('dashboard.actionTest'),
      desc: (activeTopicId !== -1 && activeTopic) ? activeTopic.name : t('dashboard.actionTestDesc'),
      color: 'var(--blue)', bg: 'var(--blue-bg)',
      onClick: () => handleNav(activeTopicId, 'exam'),
    },
    {
      id: 'exam', icon: GraduationCap, label: t('dashboard.actionExam'), desc: t('dashboard.actionExamDesc', { count: examTotal(cat, toifa), min: examDurationMin(cat, toifa) }),
      color: 'var(--accent)', bg: 'var(--blue-bg)',
      onClick: () => { if (isFreeLimitReached) { setShowPremiumModal(true); return; } navigate('/exam'); },
    },
    {
      id: 'review', icon: Brain, label: t('dashboard.actionReview'), desc: dueCards > 0 ? t('dashboard.actionReviewWaiting', { count: dueCards }) : t('dashboard.actionReviewEmpty'),
      color: 'var(--green)', bg: 'var(--green-bg)',
      badge: dueCards > 0 ? dueCards : null,
      onClick: () => navigate('/review'),
    },
    // {
    //   id: 'mistakes', icon: Zap, label: t('dashboard.actionMistakes'), desc: t('dashboard.actionMistakesDesc', { count: filteredMistakesCount }),
    //   color: 'var(--amber)', bg: 'var(--amber-bg)',
    //   onClick: () => handleNav(-1, 'mistakes'),
    // },
  ];

  const categoryTopics = topicsOfCategory(cat, pedAudience);
  const canDismissExamBanner = !exam.hasDate || exam.daysLeft > 14;
  const examBannerVisible = exam.enabled && !(canDismissExamBanner && Date.now() < examSnoozedUntil);
  const nextPlanInfo = !isComingSoon(cat) && nextPlan.step && nextPlan.total > 0
    ? stepText(nextPlan.step, t)
    : null;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="dashboard-page">

      {/* ── HAMKOR GURUHIGA QO'SHILISH TAKLIFI ──
          Faqat `?promo=KOD` havolasi bilan kelganlarga, bir marta ko'rinadi.
          Eng tepada: onboarding tugagach ko'rinadigan birinchi narsa shu
          bo'lishi kerak — pastroqda bo'lsa, kartaga qadar aylantirmagan odam
          guruhga hech qachon qo'shilmasdi. */}
      <PartnerJoinCard />

      {/* ── FAN + MAVZU + BLOK CHIPLARI (test sahifasi bilan bir xil) ── */}
      <div style={{ marginBottom: 16 }}>
        <SubjectTopicChips
          state={state}
          updateState={updateState}
          SUBJECTS={SUBJECTS}
          TOPICS={TOPICS}
          belowRow={(() => {
            // Bo'lim tanlangan bo'lsa o'sha bo'limdagi savollar soni,
            // aks holda fanning jami savollar soni ko'rsatiladi (Onboarding, SmartBottomSheet va TestPage bilan 100% mos).
            const metaCount = resolveQuestionCount(questionMeta, topicTotals, cat, activeTopicId, categoryTopics);
            if (!metaCount) return null;
            const blockCount = Math.ceil(metaCount / BATCH_SIZE);
            const hint = t('test.totalAvailable', { count: formatCount(metaCount) });
            // Bitta blok bo'lsa — bosilmaydigan axborot qatori
            if (blockCount <= 1) return <BlockRow hint={hint} />;
            return (
              <BlockRow
                label={t('selector.blockOf', { n: 1, total: blockCount })}
                hint={hint}
                ariaLabel={t('test.selectBlock')}
                onClick={() => {
                  if (isFreeLimitReached) { setShowPremiumModal(true); return; }
                  updateState({ testMode: 'exam' });
                  navigate('/test', { state: { openBlocks: true } });
                }}
              />
            );
          })()}
        />
      </div>

      {/* ── PEDMAHORAT YO'NALISHI — umumiy fan: maktab o'qituvchisi yoki MTT pedagogi.
          Bo'limlar, imtihon va tayyorlik shu tanlovga qarab olinadi (data/pedAudience). */}
      {cat === 'pedmahorat' && (
        <div style={{ marginTop: -6, marginBottom: 16 }}>
          <PedAudienceToggle category={cat} onChange={() => updateState({ topicId: -1 })} />
        </div>
      )}

      {/* ── «TEZ ORADA» FAN — savollari hali joylanmagan (mockData `comingSoon`) ──
          Chiplar ostida, birinchi ko'rinadigan joyda: bu fanda test ham, imtihon
          ham ishlamaydi — karta muddatni va hozir nima qilish mumkinligini aytadi. */}
      {isComingSoon(cat) && (
        <div style={{ marginBottom: 16 }}>
          <ComingSoonNotice category={cat} />
        </div>
      )}

      {/* ── TEST REJIMIDAGI FAN OGOHLANTIRISHI ── */}
      {isTestModeSubject(cat) && (() => {
        const subjObj = SUBJECTS.find(s => s.id === cat);
        const subjName = t(`onboarding.subjects.${cat}.title`, subjObj?.name || cat);
        const count = resolveQuestionCount(questionMeta, topicTotals, cat, -1, categoryTopics) || 500;
        return (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 12,
            padding: '12px 16px', borderRadius: 14, marginBottom: 16,
            background: 'rgba(245, 158, 11, 0.08)',
            border: '1px solid rgba(245, 158, 11, 0.28)',
            color: 'var(--text)',
          }}>
            <span style={{ fontSize: 'var(--fs-2xl)', flexShrink: 0 }}>🧪</span>
            <div style={{ flex: 1, fontSize: 'var(--fs-sm)', lineHeight: 1.4 }}>
              <strong style={{ color: 'var(--amber)' }}>
                {t('common.testModeTitle', { subject: subjName })}
              </strong>
              <div style={{ color: 'var(--text2)', marginTop: 2 }}>
                {t('common.testModeDesc', { count: formatCount(count) })}
              </div>
            </div>
          </div>
        );
      })()}



      {/* ── TUGALLANMAGAN IMTIHONNI DAVOM ETTIRISH ── */}
      {resumeSession && (
        <motion.button
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          whileHover={{ scale: 1.01, y: -2 }}
          whileTap={{ scale: 0.98 }}
          className="dashboard-resume-banner"
          onClick={handleResume}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <div style={{ background: 'var(--blue-bg)', borderRadius: 10, padding: '8px 10px', flexShrink: 0, display: 'flex' }}>
              <History size={20} style={{ color: 'var(--accent)' }} />
            </div>
            <div style={{ textAlign: 'left', minWidth: 0 }}>
              <div style={{ fontSize: 'var(--fs-base)', fontWeight: 800, color: 'var(--text)' }}>{t('exam.resumeTitle')}</div>
              <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {t('exam.resumeInfo', {
                  answered: Object.keys(resumeSession.answers || {}).length,
                  total: resumeSession.total,
                  // Qoldiq vaqt deadline'dan HOZIR hisoblanadi: banner ekranda
                  // turgan vaqt ham imtihon vaqtidan ketadi (X-9).
                  time: fmtClock(sessionSecondsLeft(resumeSession))
                })}
              </div>
            </div>
          </div>
          <div className="dashboard-resume-btn">{t('exam.resume')}</div>
        </motion.button>
      )}

      {/* ── IMTIHON SANOQI ──
          Sana ishonchli bo'lganda qolgan kunlarni ko'rsatadi; sana yo'q bo'lsa
          belgilash taklif qilinadi. Yopish — abadiy emas, 7 kunga. */}
      {(() => {
        if (!examBannerVisible) return null;

        const snooze = (e) => {
          e.stopPropagation();
          const until = Date.now() + 7 * 86400000;
          writeScopedStorage('zehin_exam_banner_snooze', user?.uid, String(until), ['iqro_exam_banner_snooze']);
          setExamSnoozedUntil(until);
        };

        // ── Sana yo'q: sokin taklif (raqam o'ylab topilmaydi) ──
        if (!exam.hasDate) {
          return (
            <div className="glass-panel" style={{ position: 'relative', padding: '14px 16px', marginBottom: 16 }}>
              <button
                aria-label={t('dashboard.bannerClose')}
                style={{ position: 'absolute', top: 2, right: 2, background: 'transparent', border: 'none', width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text3)', cursor: 'pointer', borderRadius: '50%' }}
                onClick={snooze}
              >
                <X size={16} />
              </button>
              <div style={{ display: 'flex', alignItems: 'center', gap: 11, paddingRight: 34 }}>
                <div style={{ flexShrink: 0, width: 38, height: 38, borderRadius: 11, background: 'var(--blue-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Clock size={19} style={{ color: 'var(--accent)' }} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--fs-base)', fontWeight: 800, color: 'var(--text)' }}>{t('exam.setDateTitle')}</div>
                  <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', marginTop: 2, lineHeight: 1.45 }}>{t('exam.setDateDesc')}</div>
                </div>
              </div>
              <button
                onClick={() => setShowExamModal(true)}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  width: '100%', marginTop: 12, padding: '10px 12px', borderRadius: 12,
                  border: '1px solid var(--border)', background: 'var(--bg2)',
                  color: 'var(--accent)', fontWeight: 700, fontSize: 'var(--fs-md)',
                  cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                {t('exam.setDateCta')} <ChevronRight size={15} />
              </button>
            </div>
          );
        }

        // ── Sana bor: sanoq ──
        const soon = exam.tone !== 'calm';
        return (
          <div className="dashboard-exam-banner" style={{ cursor: 'pointer' }} onClick={() => setShowExamModal(true)}>
            {canDismissExamBanner && (
              <button
                aria-label={t('dashboard.bannerClose')}
                style={{ position: 'absolute', top: 4, right: 4, background: 'transparent', border: 'none', width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', cursor: 'pointer', borderRadius: '50%' }}
                onClick={snooze}
              >
                <X size={18} />
              </button>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ background: 'rgba(255,255,255,0.2)', borderRadius: 10, padding: '8px 10px' }}>
                <Clock size={20} color="#fff" />
              </div>
              <div>
                <div style={{ fontSize: 'var(--fs-md)', color: 'rgba(255,255,255,0.75)', fontWeight: 500 }}>
                  {exam.isPersonal ? t('exam.yourDate') : (exam.label || EXAM_LABEL)}
                </div>
                <div style={{ fontSize: 'var(--fs-2xl)', fontWeight: 800, color: '#fff' }}>
                  {exam.isToday ? t('exam.today') : t('exam.daysLeft', { count: exam.daysLeft })}
                </div>
              </div>
            </div>
            <div className="dashboard-exam-goal">
              <Target size={14} />
              <span>
                {soon && pace?.perDay
                  ? t('pace.perDay', { count: pace.perDay })
                  : t('dashboard.goal', { count: targetQuestions(targetScore, examTotal(cat, toifa)), total: examTotal(cat, toifa) })}
              </span>
            </div>
          </div>
        );
      })()}

      {/* ── OBUNA (PREMIUM) BANNER — asosiy harakat tugmalari ustida ── */}
      {!user?.isTruePremium && (
        <motion.button
          whileHover={{ scale: 1.01, y: -2 }}
          whileTap={{ scale: 0.98 }}
          className="dashboard-trial-banner"
          onClick={() => setShowPremiumModal(true)}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ background: 'rgba(255,255,255,0.2)', borderRadius: 10, padding: '8px 10px', flexShrink: 0, display: 'flex' }}>
              <Zap size={20} color="#fff" />
            </div>
            <div style={{ textAlign: 'left' }}>
              <div style={{ fontSize: 'var(--fs-base)', fontWeight: 800, color: '#fff' }}>
                {isUrgency && urgencyMs > 0
                  ? t('dashboard.trialUrgencyHours', { hours: Math.max(1, Math.ceil(urgencyMs / 3600000)) })
                  : isTrialExpired
                    ? t('dashboard.trialFreeLeft', { count: questionsLeft })
                    : (trialDaysLeft !== null ? t('dashboard.trialDaysLeft', { days: trialDaysLeft }) : t('dashboard.trialNoData'))}
              </div>
              <div style={{ fontSize: 'var(--fs-sm)', color: 'rgba(255,255,255,0.85)', marginTop: 2 }}>
                {/* Play build'da narx ko'rsatilmaydi — PremiumModal.jsx izohiga qarang */}
                {t('dashboard.trialUnlimited')}{priceFrom && !isPlayBuild() ? ` · ${t('dashboard.trialPriceFrom', { amount: new Intl.NumberFormat('fr-FR').format(priceFrom) })}` : ''}
              </div>
            </div>
          </div>
          <div className="dashboard-trial-btn">{t('common.activate')}</div>
        </motion.button>
      )}

      {/* ── SHOSHILINCH ZANJIR XAVFI (kechqurun eng yuqoriga chiqadi) ── */}
      {risk && risk.urgent && (
        <div style={{ marginBottom: 14 }}>
          <StreakRiskCard risk={risk} onStart={() => handleNav(-1, 'exam')} compact />
        </div>
      )}

      {/* ── BUGUNGI REJA — 1-QADAM (bir bosishda boshlash) ── */}
      {nextPlanInfo && (
        <div
          className="glass-panel"
          style={{
            padding: '13px 15px',
            marginBottom: 14,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            border: '1.5px solid rgba(14,151,224,0.24)',
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{
              fontSize: 'var(--fs-2xs)', fontWeight: 800, textTransform: 'uppercase',
              letterSpacing: 0.4, color: 'var(--accent)', marginBottom: 2,
            }}>
              {t('dashboard.todayPlanBadge', { done: nextPlan.doneCount, total: nextPlan.total })}
            </div>
            <div style={{
              fontSize: 'var(--fs-md)', fontWeight: 800, color: 'var(--text)',
              lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>
              {nextPlanInfo.title}
            </div>
            {nextPlanInfo.desc && (
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2, lineHeight: 1.35 }}>
                {nextPlanInfo.desc}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              if (isFreeLimitReached) { setShowPremiumModal(true); return; }
              nextPlan.startStep(nextPlan.step);
            }}
            style={{
              flexShrink: 0, padding: '9px 13px', borderRadius: 11, border: 'none',
              background: 'var(--cta)', color: '#fff', fontSize: 'var(--fs-sm)',
              fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
            }}
          >
            {nextPlanInfo.cta || t('dashboard.startStep', 'Boshlash')}
          </button>
        </div>
      )}

      {/* ── TEZKOR HARAKATLAR ── */}
      <div className="dashboard-section-label">{t('dashboard.quickStart')}</div>
      <div className="dashboard-actions-grid">
        {quickActions.map((action) => {
          const Icon = action.icon;
          return (
            <motion.button
              key={action.id}
              whileHover={{ scale: 1.01, y: -2 }}
              whileTap={{ scale: 0.98 }}
              className="dashboard-action-card"
              style={{ 
                background: action.bg, 
                borderColor: action.id === 'test' ? 'var(--blue)' : 'var(--glass-border)',
                boxShadow: action.id === 'test' ? '0 0 0 2px var(--blue)' : '0 2px 8px rgba(0,0,0,0.01)'
              }}
              onClick={action.onClick}
            >
              {/* Asosiy harakatga e'tibor tortadigan halqa.
                  Ilgari bu `boxShadow` ni CHEKSIZ animatsiya qilardi: box-shadow
                  kompozitsiya qilinmaydi, ya'ni Dashboard ochiq turganda har
                  kadrda kartani QAYTA BO'YASHGA majbur qilardi. Endi alohida
                  qatlam faqat transform/opacity bilan harakatlanadi — bu ikkalasi
                  GPU'da bajariladi va asosiy oqimni band qilmaydi. */}
              {action.id === 'test' && (
                <motion.span
                  aria-hidden
                  initial={{ opacity: 0.35, scale: 1 }}
                  animate={{ opacity: 0, scale: 1.035 }}
                  transition={{ repeat: Infinity, duration: 1.5, ease: 'easeOut' }}
                  style={{
                    position: 'absolute', inset: 0, borderRadius: 'inherit',
                    border: '2px solid var(--blue)', pointerEvents: 'none',
                  }}
                />
              )}
              <div className="dashboard-action-icon" style={{ background: action.color }}>
                <Icon size={20} color="#fff" />
                {action.badge && (
                  <span className="dashboard-action-badge">{action.badge}</span>
                )}
              </div>
              <div style={{ textAlign: 'left', flex: 1 }}>
                <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, color: 'var(--text)' }}>{action.label}</div>
                <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', marginTop: 2 }}>{action.desc}</div>
              </div>
              <ChevronRight size={18} style={{ color: 'var(--text3)', flexShrink: 0 }} />
            </motion.button>
          );
        })}
      </div>

      {/* ── REFERRAL BANNER (Do'stlarni Taklif Qilish) ──
          ⚠️ 2026-09-09 da IKKI narsa tuzatildi:
          1) O'RNI. Ilgari u tezkor harakatlar USTIDA turardi. Eng yomon
             holatda uning tepasida yana 4 ta blok bo'lardi (hamkor taklifi,
             fan chiplari, tugallanmagan imtihon, imtihon sanoqi, obuna) va
             «Tezkor boshlash» sarlavhasi 375×667 ekranda umuman ko'rinmasdi.
             Taklif — eng shoshilmas element, shuning uchun u asosiy
             harakatlardan KEYIN turadi.
          2) YOPISH TUGMASI. U `position:absolute` bilan bannerning ustiga
             qo'yilgan 44×44 ko'rinmas zona edi va «Taklif qilish» tugmasining
             yuqori-o'ng burchagi bilan 27×19px (CTA maydonining 16%) ustma-ust
             tushardi: sahifaga o'tmoqchi bo'lgan odam bannerni YO'QOTARDI.
             Endi ikkalasi bitta flex qatorda — ustma-ust tushishi mumkin emas. */}
      {refCountdown.active && (
        <motion.button
          type="button"
          whileTap={{ scale: 0.985 }}
          onClick={() => setShowPremiumModal(true)}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '13px 15px',
            marginBottom: 12,
            borderRadius: 16,
            cursor: 'pointer',
            fontFamily: 'inherit',
            textAlign: 'left',
            background: refCountdown.phase === 'urgency'
              ? 'linear-gradient(135deg, rgba(245,158,11,0.14), rgba(239,68,68,0.08))'
              : 'linear-gradient(135deg, rgba(16,185,129,0.13), rgba(14,151,224,0.08))',
            border: `1.5px solid ${refCountdown.phase === 'urgency' ? 'var(--amber)' : 'var(--green)'}`,
          }}
        >
          <span style={{ fontSize: 'var(--fs-3xl)', flexShrink: 0, lineHeight: 1 }}>🎁</span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 'var(--fs-sm)', fontWeight: 800, color: 'var(--text)' }}>
              {userDoc?.referredByName
                ? `${userDoc.referredByName} sovg'a qilgan -50% chegirma faol!`
                : "Do'st taklifi: -50% chegirma faol (30 000 so'mgacha)"}
            </span>
            <span style={{
              display: 'block',
              fontSize: 'var(--fs-xs)',
              fontWeight: 700,
              marginTop: 2,
              color: refCountdown.phase === 'urgency' ? 'var(--amber)' : 'var(--green)',
            }}>
              {refCountdown.isLegacy
                ? "Birinchi Pro to'lovingizda avtomatik ayiriladi →"
                : refCountdown.daysLeft <= 2
                  ? `⏳ Chegirma kuyishiga ${refCountdown.hoursLeft} soat qoldi — foydalanib qoling →`
                  : `⏳ Chegirma muddati: ${refCountdown.daysLeft} kun qoldi — tariflarni ko'rish →`}
            </span>
          </span>
          <ChevronRight size={18} style={{ color: 'var(--text3)', flexShrink: 0 }} />
        </motion.button>
      )}

      {showReferralBanner && !refCountdown.active && (
        <div className="dashboard-referral-banner">
          <motion.button
            whileTap={{ scale: 0.98 }}
            className="dashboard-referral-main"
            aria-label={t('dashboard.referralBtn')}
            onClick={() => navigate('/referral')}
          >
            <GiftBox size={30} style={{ flexShrink: 0 }} />
            <span style={{ textAlign: 'left', minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 'var(--fs-base)', fontWeight: 800, color: 'var(--text)' }}>
                {t('dashboard.referralTitle')}
              </span>
              <span style={{ display: 'block', fontSize: 'var(--fs-sm)', color: 'var(--text2)', marginTop: 2, fontWeight: 500 }}>
                {t('dashboard.referralSubtitle')}
              </span>
            </span>
            {/* 96px kenglikdagi «Taklif qilish» chipi o'rniga chevron:
                375px ekranda chip sarlavhani uch qatorga bo'lib yuborardi.
                Butun banner baribir bosiladi va bu `.dashboard-action-card`
                bilan bir xil naqsh. Tugmaning nomi `aria-label` da qoladi. */}
            <ChevronRight size={18} style={{ color: 'var(--text3)', flexShrink: 0 }} />
          </motion.button>
          <button
            type="button"
            className="dashboard-referral-close"
            aria-label={t('dashboard.bannerClose')}
            onClick={() => { setShowReferralBanner(false); writeScopedStorage('zehin_dismissed_ref_banner', user?.uid, '1', ['iqro_dismissed_ref_banner']); }}
          >
            <X size={18} color="var(--amber)" />
          </button>
        </div>
      )}

      {/* ── TAYYORLIK DARAJASI — diagnostika (Tahlil sahifasiga kirish nuqtasi) ── */}
      <div style={{ marginTop: 14 }}>
        <ReadinessCard
          diag={diag}
          compact
          pace={examBannerVisible && exam.hasDate ? null : pace}
          onOpen={() => navigate('/analysis')}
          onTopic={(topicId) => handleNav(topicId, 'exam')}
        />
      </div>

      {/* ── ZANJIR XAVFI (kunduzgi sokin eslatma; shoshilinch holat tepada ko'rinadi) ── */}
      {risk && !risk.urgent && (
        <div style={{ marginTop: 14 }}>
          <StreakRiskCard risk={risk} onStart={() => handleNav(-1, 'exam')} compact />
        </div>
      )}

      {/* ── KEYINGI BOSQICH — yutuqlar bo'limiga kirish nuqtasi ── */}
      {nextMs && (
        <div className="glass-panel" style={{ padding: '12px 14px', marginTop: 14 }}>
          <NextMilestoneLine milestone={nextMs} onClick={() => navigate('/achievements')} />
        </div>
      )}

      {/* ── BO'LIMLAR XARITASI ── */}
      <div className="dashboard-section-label">{t('dashboard.sectionsMap')}</div>
      <div className="dashboard-topics-grid">
        {categoryTopics.map((topic) => {
          const ts = state.topicStats[topic.id];
          const hasStats = ts && ts.answered > 0;
          const pct = hasStats ? Math.round((ts.correct / ts.answered) * 100) : 0;
          const color = !hasStats ? 'var(--text3)' : pct >= 70 ? 'var(--green)' : pct >= 40 ? 'var(--amber)' : 'var(--red)';
          const r = 28, circ = 2 * Math.PI * r;

          return (
            <motion.div
              key={topic.id}
              role="button"
              tabIndex={0}
              whileHover={{ scale: 1.02, y: -2 }}
              whileTap={{ scale: 0.98 }}
              className="dashboard-topic-card"
              style={{ position: 'relative' }}
              onClick={() => handleNav(topic.id, 'exam')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleNav(topic.id, 'exam');
                }
              }}
            >
              <button
                type="button"
                aria-label={t('theory.open', 'Konspektni ochish')}
                title={t('theory.open', 'Konspektni ochish')}
                onClick={(e) => {
                  e.stopPropagation();
                  setTheoryTopic({ id: topic.id, name: topic.name });
                }}
                style={{
                  position: 'absolute', top: 8, right: 8,
                  width: 28, height: 28, borderRadius: 8,
                  background: 'var(--bg3)', border: '1px solid var(--border)',
                  color: 'var(--text3)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  cursor: 'pointer', padding: 0, zIndex: 2,
                }}
              >
                <BookOpen size={13} />
              </button>
              {/* Donut */}
              <div style={{ position: 'relative', width: 64, height: 64, margin: '0 auto 8px' }}>
                <svg width={64} height={64} viewBox="0 0 64 64">
                  <circle cx={32} cy={32} r={r} fill="none" stroke="var(--bg3)" strokeWidth={4} />
                  {hasStats && (
                    <circle cx={32} cy={32} r={r} fill="none" style={{ stroke: color }} strokeWidth={4}
                      strokeDasharray={`${(pct / 100) * circ} ${circ}`}
                      strokeLinecap="round" transform="rotate(-90 32 32)" />
                  )}
                </svg>
                <div style={{
                  position: 'absolute', inset: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: hasStats ? 'var(--fs-md)' : 'var(--fs-2xl)', fontWeight: 800, color,
                }}>
                  {hasStats ? `${pct}%` : topic.icon}
                </div>
              </div>
              <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text)', textAlign: 'center', lineHeight: 1.3 }}>
                {topic.name}
              </div>
              <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', marginTop: 3 }}>
                {hasStats ? t('dashboard.topicQuestions', { count: ts.answered }) : t('dashboard.topicNotStarted')}
              </div>
            </motion.div>
          );
        })}
      </div>

      <ExamDateModal
        open={showExamModal}
        initialDays={exam.hasDate ? exam.daysLeft : ''}
        onClose={() => setShowExamModal(false)}
        onSaved={() => {
          exam.refresh();
          showToast(t('header.examModal.saved'), 'success');
        }}
      />

      <PremiumModal isOpen={showPremiumModal} onClose={() => setShowPremiumModal(false)} source="dashboard" />
      <TheoryModal
        open={!!theoryTopic}
        onClose={() => setTheoryTopic(null)}
        topicId={theoryTopic?.id}
        topicName={theoryTopic?.name}
      />
    </motion.div>
  );
};

export default Dashboard;
