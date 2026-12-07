/**
 * OnboardingPage.jsx — O'qituvchining 3 qadamli shaxsiy kirish sozlamasi
 * Qadamlar tartibi: 1) Fan (30 ta rasmiy fan) → 2) Maqsad (Toifa / Milliy sert.) → 3) Kunlik vaqt
 * Desktop: markazlashgan karta | Mobil: to'liq ekran
 */
import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { ArrowLeft, CheckCircle, Search } from 'lucide-react';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { getFreshQuestionMeta, formatCount } from '../utils/settingsCache';
import { useAuth } from '../context/AuthContext';
import { useIsMobile } from '../hooks/useIsMobile';
import BrandLogo from '../components/shared/BrandLogo';
import { comingSoonWhen } from '../utils/comingSoon';
import { SUBJECTS as DATA_SUBJECTS, isComingSoon, isTestModeSubject } from '../data/mockData';
import { supportsMilliyCert } from '../utils/milliySertifikat';
import {
  writeContract,
  ONBOARDING_TOIFA,
  targetScoreFor,
  targetQuestions,
  questionsForMinutes,
  DAILY_MINUTE_OPTIONS,
  queuePendingOnboarding,
  flushPendingOnboarding,
  normalizeOnboardingSearch,
} from '../services/studyContract';
import { examTotal } from '../config';

// Tema-xavfsiz: tun/sepia da --accent avtomatik o'zgaradi
const PRIMARY = 'var(--accent)';

// Qisqa harf/belgi nishoni: fanlar ro'yxati mockData.js SUBJECTS dan olinadi (30 ta rasmiy fan).
const SUBJECT_BADGES = {
  chqbt: 'Q',
  art: 'S',
  tarix: 'T',
  sport: 'J',
  boshlangich: 'B',
  info: 'I',
  mtt: 'M',
  mtt_rahbar: 'D',
  til: 'O',
  biologiya: 'Bi',
  geografiya: 'Ge',
  mtt_logoped: 'Lo',
  mtt_psixolog: 'Ps',
  kimyo: 'Ki',
  rus_tili: 'Ru',
  ingliz: 'En',
  mtt_jismoniy: 'Jt',
  matematika: 'Ma',
  tarbiya: 'Tr',
  pedmahorat: 'PM',
  fizika: 'Fi',
  texnologiya_dizayn: 'TD',
  texnologiya_servis: 'TS',
  huquq: 'Hq',
  musiqa: 'Mu',
  iqtisod: 'Iq',
  maktab_logoped: 'ML',
  defektologiya: 'Df',
  mtt_musiqa: 'MM',
  maktab_psixolog: 'MP',
};

const SUBJECTS = DATA_SUBJECTS.map((s) => ({
  id: s.id,
  rawName: s.name,
  group: s.group || 'school',
  badge: SUBJECT_BADGES[s.id] || s.name.slice(0, 2),
}));

const LOADING_MS = 1500;
const SELECT_DELAY_MS = 180;

const GOALS = [
  { id: 'second_category', badge: '🥈' },
  { id: 'first_category',  badge: '🥇' },
  { id: 'highest_category',badge: '🏆' },
  { id: 'national_cert',   badge: '🎖️', requiresMilliyCert: true },
  { id: 'professional',    badge: '🎯' },
];

// Reja sahifasidagi byudjet tugmalari bilan bir manbadan (studyContract.js)
const TIMES = DAILY_MINUTE_OPTIONS.map(m => ({ id: String(m), badge: String(m) }));

// ── Qadam komponentlari ──
function renderListItem(item, selected, onSelect, ss) {
  const isActive = selected === item.id;
  return (
    <motion.button
      key={item.id}
      type="button"
      style={{
        ...ss.listItem,
        border: isActive ? `2px solid ${PRIMARY}` : '1px solid var(--border)',
        background: isActive ? 'var(--blue-bg)' : 'var(--bg2)',
        boxShadow: isActive ? '0 8px 22px rgba(14, 151, 224, 0.16)' : '0 2px 8px rgba(0,0,0,0.01)',
      }}
      onClick={() => onSelect(item.id)}
      whileHover={{ y: -2, boxShadow: '0 8px 20px rgba(0,0,0,0.03)' }}
      whileTap={{ scale: 0.98 }}
    >
      <div style={{
        ...ss.badge,
        background: isActive ? PRIMARY : 'var(--bg3)',
        color: isActive ? '#fff' : 'var(--text3)',
        boxShadow: isActive ? '0 4px 12px rgba(14, 151, 224, 0.22)' : 'none',
      }}>
        {item.badge}
      </div>
      <div style={ss.listItemText}>
        <span style={{ fontSize: 'var(--fs-xl)', fontWeight: 700, color: 'var(--text)' }}>{item.title}</span>
        <span style={{ fontSize: 'var(--fs-md)', color: 'var(--text3)', marginTop: 2 }}>{item.desc}</span>
        {item.meta && (
          <span style={{
            fontSize: 'var(--fs-xs)',
            color: item.metaTone === 'soon' ? 'var(--amber)' : (item.metaTone === 'test' ? '#d97706' : 'var(--green)'),
            fontWeight: 700,
            marginTop: 3
          }}>
            {item.metaTone === 'test' ? `🧪 ${item.meta}` : item.meta}
          </span>
        )}
      </div>
      {isActive && <CheckCircle size={20} style={{ color: PRIMARY, flexShrink: 0 }} />}
    </motion.button>
  );
}

function ListStep({
  title,
  subtitle,
  items,
  selected,
  onSelect,
  onContinuePreselected,
  isMobile,
  searchable,
  searchPlaceholder,
  groups,
}) {
  const { t } = useTranslation();
  const ss = getStyles(isMobile);
  const [query, setQuery] = useState('');
  const normQ = searchable ? normalizeOnboardingSearch(query) : '';
  const visibleItems = searchable && normQ
    ? items.filter((it) => {
        const hay = normalizeOnboardingSearch(`${it.title} ${it.desc || ''} ${it.rawName || ''} ${it.id || ''}`);
        return hay.includes(normQ);
      })
    : items;

  const selectedObj = searchable && selected ? items.find(it => it.id === selected) : null;

  return (
    <>
      <h1 style={ss.title}>{title}</h1>
      {subtitle && <p style={ss.subtitle}>{subtitle}</p>}

      {/* Demo-Vitrinadan yoki ortga qaytishdan tayyor tanlangan fan bo'lsa —
          30 ta fan ostida ko'rinmay qolmasligi uchun eng tepada tezkor davom etish tugmasi chiqadi */}
      {selectedObj && onContinuePreselected && !normQ && (
        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={() => onContinuePreselected(selectedObj.id)}
          style={{
            width: '100%',
            padding: '13px 16px',
            marginBottom: 12,
            borderRadius: 14,
            border: `1.5px solid ${PRIMARY}`,
            background: 'var(--blue-bg)',
            color: PRIMARY,
            fontWeight: 800,
            fontSize: 'var(--fs-md)',
            cursor: 'pointer',
            fontFamily: 'inherit',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left' }}>
            <CheckCircle size={18} style={{ flexShrink: 0 }} />
            <span>{t('onboarding.continueSelectedSubject', { subject: selectedObj.title })}</span>
          </span>
        </motion.button>
      )}

      {searchable && (
        <div style={ss.searchWrap}>
          <Search size={18} style={ss.searchIcon} />
          <input
            style={ss.searchInput}
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            autoComplete="off"
          />
        </div>
      )}
      {visibleItems.length === 0 && (
        <p style={ss.searchEmpty}>{t('onboarding.searchEmpty')}</p>
      )}
      <div style={ss.list}>
        {(groups && !normQ)
          ? groups.map(g => {
              const groupItems = visibleItems.filter(it => it.group === g.id);
              if (!groupItems.length) return null;
              return (
                <React.Fragment key={g.id}>
                  <div style={ss.groupHeader}>{g.label}</div>
                  {groupItems.map(item => renderListItem(item, selected, onSelect, ss))}
                </React.Fragment>
              );
            })
          : visibleItems.map(item => renderListItem(item, selected, onSelect, ss))}
      </div>
    </>
  );
}

function LoadingStep({ isMobile }) {
  const { t } = useTranslation();
  const LOADING_STEPS = t('onboarding.loading', { returnObjects: true });
  const [stepIdx, setStepIdx] = React.useState(0);
  const [progress, setProgress] = React.useState(0);
  const ss = getStyles(isMobile);

  React.useEffect(() => {
    const TICKS = 50;
    const prog = setInterval(
      () => setProgress(p => Math.min(p + 100 / TICKS, 100)),
      LOADING_MS / TICKS,
    );
    const step = setInterval(
      () => setStepIdx(i => Math.min(i + 1, LOADING_STEPS.length - 1)),
      LOADING_MS / Math.max(1, LOADING_STEPS.length),
    );
    return () => { clearInterval(prog); clearInterval(step); };
  }, [LOADING_STEPS.length]);

  return (
    <div style={{ textAlign: 'center', padding: '40px 0' }}>
      <div style={ss.loaderCircle}>
        <div style={ss.loaderInner}>
          <span style={{ fontSize: 'var(--fs-7xl)' }}>✦</span>
        </div>
      </div>

      <h2 style={{ fontSize: 'var(--fs-4xl)', fontWeight: 800, color: 'var(--text)', margin: '24px 0 8px' }}>
        {t('onboarding.loadingTitle')}
      </h2>
      <p style={{ fontSize: 'var(--fs-base)', color: 'var(--text3)', marginBottom: 28 }}>
        {t('onboarding.loadingSubtitle')}
      </p>

      <div style={{ background: 'var(--border)', borderRadius: 4, height: 6, marginBottom: 6, overflow: 'hidden' }}>
        <motion.div
          animate={{ width: `${progress}%` }}
          style={{ height: '100%', background: PRIMARY, borderRadius: 4 }}
        />
      </div>
      <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', textAlign: 'right', marginBottom: 24 }}>{Math.round(progress)}%</p>

      <div style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {LOADING_STEPS.map((text, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {i < stepIdx ? (
              <CheckCircle size={20} style={{ color: PRIMARY, flexShrink: 0 }} />
            ) : i === stepIdx ? (
              <div style={ss.spinnerSmall} />
            ) : (
              <div style={{ width: 20, height: 20, borderRadius: '50%', border: '2px solid var(--border)', flexShrink: 0 }} />
            )}
            <span style={{ fontSize: 'var(--fs-base)', color: i <= stepIdx ? PRIMARY : 'var(--text3)', fontWeight: i === stepIdx ? 600 : 400 }}>
              {text}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function WelcomeStep({ goal, time, subject, subjectMeta, isMobile }) {
  const { t } = useTranslation();
  const goalObj = GOALS.find(g => g.id === goal);
  const timeObj = TIMES.find(x => x.id === time);
  const subjObj = SUBJECTS.find(s => s.id === subject);
  const ss = getStyles(isMobile);
  const toifaVal = goalObj ? ONBOARDING_TOIFA[goalObj.id] : null;
  const totalQ = examTotal(subject || 'chqbt', toifaVal);
  const dailyQ = time ? questionsForMinutes(Number(time)) : null;
  const qCount = subjectMeta?.[subject]?.count || 0;

  return (
    <div style={{ textAlign: 'center', padding: '10px 0 16px' }}>
      <div style={{ fontSize: 'var(--fs-hero-lg)', marginBottom: 12 }}>🎉</div>
      <h1 style={{ ...ss.title, textAlign: 'center', fontSize: 'var(--fs-8xl)', fontWeight: 900, marginBottom: 6 }}>{t('onboarding.doneTitle')}</h1>
      <p style={{ ...ss.subtitle, textAlign: 'center', fontSize: 'var(--fs-lg)', color: 'var(--text3)', marginBottom: 20 }}>{t('onboarding.doneSubtitle')}</p>

      <div style={{
        background: 'var(--bg2)',
        border: '1px solid var(--border)',
        borderRadius: 20,
        padding: '20px 18px',
        marginBottom: 18,
        textAlign: 'left',
        boxShadow: 'var(--sh-md)'
      }}>
        {subjObj && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16, borderBottom: '1px solid var(--border)', paddingBottom: 14 }}>
            <div style={{
              width: 38, height: 38, borderRadius: 12,
              background: 'var(--blue-bg)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 'var(--fs-base)', fontWeight: 800, color: 'var(--accent)', flexShrink: 0,
            }}>
              {subjObj.badge}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 }}>
                {t('onboarding.yourSubject')}
              </span>
              <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, color: 'var(--text)' }}>
                {t(`onboarding.subjects.${subjObj.id}.title`)}
              </span>
              {qCount > 0 && (
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--green)', fontWeight: 700, marginTop: 2 }}>
                  {t('onboarding.meta', { count: formatCount(qCount) })}
                </span>
              )}
            </div>
          </div>
        )}

        {goalObj && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16, borderBottom: '1px solid var(--border)', paddingBottom: 14 }}>
            <div style={{
              width: 38, height: 38, borderRadius: 12,
              background: 'var(--blue-bg)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 'var(--fs-2xl)', color: 'var(--accent)', flexShrink: 0,
            }}>
              {goalObj.badge}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 }}>{t('onboarding.yourCategory')}</span>
              <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, color: 'var(--text)' }}>{t(`onboarding.goals.${goalObj.id}.title`)}</span>
              <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--accent)', fontWeight: 700, marginTop: 3 }}>
                {t('onboarding.goalTarget', {
                  count: targetQuestions(targetScoreFor(toifaVal), totalQ),
                  total: totalQ,
                })}
              </span>
            </div>
          </div>
        )}

        {timeObj && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16, borderBottom: '1px solid var(--border)', paddingBottom: 14 }}>
            <div style={{
              width: 38, height: 38, borderRadius: 12,
              background: 'rgba(16, 185, 129, 0.12)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 'var(--fs-2xl)', color: '#10B981', flexShrink: 0,
            }}>
              ⏱
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 }}>{t('onboarding.dailyPlan')}</span>
              <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, color: 'var(--text)' }}>{t(`onboarding.times.${timeObj.id}.title`)}</span>
              {dailyQ && (
                <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', fontWeight: 600, marginTop: 2 }}>
                  {t('onboarding.dailyQuestionsHint', { count: dailyQ })}
                </span>
              )}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div style={{
            width: 38, height: 38, borderRadius: 12,
            background: 'rgba(245, 158, 11, 0.12)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 'var(--fs-2xl)', color: '#F59E0B', flexShrink: 0,
          }}>
            ⭐
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 2 }}>{t('onboarding.trialPeriod')}</span>
            <span style={{ fontSize: 'var(--fs-lg)', fontWeight: 700, color: 'var(--text)' }}>{t('onboarding.trialValue')}</span>
          </div>
        </div>
      </div>

      <div style={{
        background: 'linear-gradient(90deg, rgba(14, 151, 224, 0.08) 0%, rgba(14, 151, 224, 0.03) 100%)',
        border: '1px solid rgba(14, 151, 224, 0.15)',
        borderRadius: 14,
        padding: '13px 16px',
        fontSize: 'var(--fs-md)',
        color: 'var(--text2)',
        marginBottom: 8,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        lineHeight: 1.4
      }}>
        <span style={{ fontSize: 'var(--fs-xl)' }}>🎯</span>
        <span style={{ textAlign: 'left' }}>{t('onboarding.motivation')}</span>
      </div>
    </div>
  );
}

// ── Asosiy komponent ──
export default function OnboardingPage({ onComplete, onSubjectChosen }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isMobile = useIsMobile();
  const ss = getStyles(isMobile);
  const contentRef = useRef(null);

  // Qadamlar: 0=fan (30 ta rasmiy fan) → 1=maqsad (toifa/sert.) → 2=vaqt → 3=loading → 4=tabrik
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [subject, setSubject] = useState(() => {
    try {
      const fromDemo = localStorage.getItem('zehin_demo_subject');
      if (fromDemo && DATA_SUBJECTS.some(s => s.id === fromDemo && !s.comingSoon)) {
        return fromDemo;
      }
    } catch { /* ignore */ }
    return null;
  });
  const [goal, setGoal] = useState(null);
  const [time, setTime] = useState(null);
  const [, setSaving] = useState(false);
  const [syncPending, setSyncPending] = useState(false);

  // Qadam almashganda ichki scroll va oyna scrollini har doim tepaga qaytaramiz
  useEffect(() => {
    window.scrollTo?.(0, 0);
    if (contentRef.current) {
      try { contentRef.current.scrollTo({ top: 0, behavior: 'instant' }); }
      catch { contentRef.current.scrollTop = 0; }
    }
  }, [step]);

  // Tarmoq qaytganda navbatdagi yozuvni yuborishga urinamiz
  useEffect(() => {
    if (!syncPending || !user?.uid) return;
    const retry = () => {
      flushPendingOnboarding(user.uid).then(ok => { if (ok) setSyncPending(false); });
    };
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [syncPending, user?.uid]);

  // Tanlangan fan DARHOL ilova holatiga qo'llanadi; Milliy sertifikat yo'q fanga o'tilsa moslanadi
  useEffect(() => {
    if (!subject) return;
    onSubjectChosen?.(subject);
    if (goal === 'national_cert' && !supportsMilliyCert(subject)) {
      setGoal(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject]);

  const [questionMeta, setQuestionMeta] = useState(null);
  useEffect(() => {
    let cancelled = false;
    getFreshQuestionMeta().then(data => {
      if (!cancelled && data) setQuestionMeta(data);
    });
    return () => { cancelled = true; };
  }, []);

  const availableGoals = GOALS.filter(g => !g.requiresMilliyCert || !subject || supportsMilliyCert(subject));
  const goalsItems = availableGoals.map(g => ({ ...g, title: t(`onboarding.goals.${g.id}.title`), desc: t(`onboarding.goals.${g.id}.desc`) }));
  const timesItems = TIMES.map(tm => ({ ...tm, title: t(`onboarding.times.${tm.id}.title`), desc: t(`onboarding.times.${tm.id}.desc`) }));
  const subjectsWithMeta = SUBJECTS.map(s => {
    const m = questionMeta?.[s.id];
    const group = s.group || 'school';
    const base = { ...s, group, title: t(`onboarding.subjects.${s.id}.title`), desc: t(`onboarding.subjects.${s.id}.desc`) };
    if (isTestModeSubject(s.id)) {
      const cnt = m?.count > 0 ? ` · ${t('onboarding.meta', { count: formatCount(m.count) })}` : '';
      return { ...base, meta: `${t('common.testModeBadge', 'Test rejimida')}${cnt}`, metaTone: 'test' };
    }
    if (isComingSoon(s.id)) return { ...base, meta: t('onboarding.metaComingSoon', { when: comingSoonWhen(t) }), metaTone: 'soon' };
    return m?.count > 0 ? { ...base, meta: t('onboarding.meta', { count: formatCount(m.count) }) } : base;
  });

  const SUBJECT_GROUPS = [
    { id: 'common', label: t('onboarding.commonGroup', 'Barcha pedagoglar uchun') },
    { id: 'school', label: t('onboarding.schoolGroup', 'Maktab fanlari') },
    { id: 'mtt', label: t('onboarding.mttGroup', 'Maktabgacha · MTT') },
  ];

  const TOTAL_STEPS = 3; // 0, 1, 2
  const progress = step >= 3 ? 1 : (step + 1) / (TOTAL_STEPS + 1);
  const selectTimerRef = useRef(null);
  const finishingRef = useRef(false);

  useEffect(() => () => {
    if (selectTimerRef.current) clearTimeout(selectTimerRef.current);
  }, []);

  const goBack = () => {
    if (selectTimerRef.current) {
      clearTimeout(selectTimerRef.current);
      selectTimerRef.current = null;
    }
    setDir(-1);
    setStep(s => Math.max(0, s - 1));
  };

  const handleFinish = async (finalTimeVal) => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    setSaving(true);
    setStep(3);
    const minutes = (typeof finalTimeVal === 'string' ? finalTimeVal : time);
    const toifa = ONBOARDING_TOIFA[goal] || null;

    // Lokal o'quv shartnomasi yangilanadi (`skipRemote: true` — pastda YAGONA setDoc bilan birga yozamiz!)
    const contract = writeContract({ toifa, dailyMinutes: minutes }, user?.uid, { skipRemote: true });
    try { localStorage.removeItem('zehin_demo_subject'); } catch { /* ignore */ }

    if (user?.uid) {
      const payload = {
        onboardingDone: true,
        onboardingSubject: subject || '',
        teacherCategory: toifa || '',
        subject: subject || '',
        studyDailyMinutes: contract.dailyMinutes ?? null,
        studyTargetScore: contract.targetScore ?? null,
      };
      try {
        await Promise.race([
          setDoc(doc(db, 'users', user.uid), payload, { merge: true }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('write-timeout')), 6000)),
        ]);
      } catch (e) {
        console.error("Onboarding yozuvi bajarilmadi, navbatga qo'yildi:", e);
        setSyncPending(true);
        queuePendingOnboarding(user.uid, payload);
      }
    }
    setTimeout(() => { setStep(4); setSaving(false); }, LOADING_MS);
  };

  const stepData = [
    {
      key: 'subject',
      title: t('onboarding.subjectTitle'),
      subtitle: t('onboarding.subjectSubtitle'),
      items: subjectsWithMeta,
      val: subject,
      set: setSubject,
      searchable: true,
      groups: SUBJECT_GROUPS,
    },
    {
      key: 'goal',
      title: t('onboarding.goalTitle'),
      subtitle: t('onboarding.goalSubtitle'),
      items: goalsItems,
      val: goal,
      set: setGoal,
    },
    {
      key: 'time',
      title: t('onboarding.timeTitle'),
      subtitle: t('onboarding.timeSubtitle'),
      items: timesItems,
      val: time,
      set: setTime,
    },
  ];

  const handleSelect = (val) => {
    if (step > 2 || finishingRef.current) return;
    const currentStep = step;
    stepData[currentStep].set(val);
    if (selectTimerRef.current) clearTimeout(selectTimerRef.current);
    selectTimerRef.current = setTimeout(() => {
      selectTimerRef.current = null;
      if (currentStep === 2) {
        handleFinish(val);
      } else {
        setDir(1);
        setStep(currentStep + 1);
      }
    }, SELECT_DELAY_MS);
  };

  return (
    <div style={ss.pageOuter}>
      <div style={ss.page}>
        {/* Header */}
        {step < 3 && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px 8px',
          }}>
            {step > 0 ? (
              <motion.button type="button" whileTap={{ scale: 0.9 }} style={ss.backBtn} onClick={goBack} aria-label="Orqaga">
                <ArrowLeft size={22} />
              </motion.button>
            ) : <div style={{ width: 36 }} />}

            <div style={{
              display: 'inline-flex', alignItems: 'center',
              padding: '10px 22px', borderRadius: 999,
              background: 'var(--blue-bg)',
            }}>
              <BrandLogo size={34} />
            </div>

            <div style={{ width: 36 }} />
          </div>
        )}

        {/* Progress bar */}
        {step < 3 && (
          <div style={ss.progressTrack}>
            <motion.div
              animate={{ width: `${progress * 100}%` }}
              transition={{ duration: 0.4, ease: 'easeInOut' }}
              style={ss.progressFill}
            />
          </div>
        )}

        {/* Content */}
        <div ref={contentRef} style={ss.content}>
          <motion.div
            key={step}
            initial={{ x: dir > 0 ? 32 : -32, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
          >
            {step < 3 && (
              <ListStep
                key={stepData[step].key}
                title={stepData[step].title}
                subtitle={stepData[step].subtitle}
                items={stepData[step].items}
                selected={stepData[step].val}
                onSelect={handleSelect}
                onContinuePreselected={step === 0 ? handleSelect : null}
                isMobile={isMobile}
                searchable={stepData[step].searchable}
                searchPlaceholder={t('onboarding.searchPlaceholder')}
                groups={stepData[step].groups}
              />
            )}
            {step === 3 && <LoadingStep isMobile={isMobile} />}
            {step === 4 && (
              <>
                <WelcomeStep
                  goal={goal}
                  time={time}
                  subject={subject}
                  subjectMeta={questionMeta}
                  isMobile={isMobile}
                />
                {syncPending && (
                  <p style={{
                    fontSize: 'var(--fs-sm)', color: 'var(--text3)',
                    textAlign: 'center', margin: '0 0 12px', lineHeight: 1.45,
                  }}>
                    {t('onboarding.syncPending', "Sozlamalar shu qurilmada saqlandi va internet qaytganda avtomatik sinxronlanadi.")}
                  </p>
                )}
              </>
            )}
          </motion.div>
        </div>

        {/* Footer */}
        {step === 4 && (
          <div style={ss.footer}>
            <motion.button
              type="button"
              style={ss.primaryBtn}
              onClick={() => onComplete(subject, { skipPlacement: false })}
              whileTap={{ scale: 0.98 }}
            >
              {t('onboarding.startBtn')}
            </motion.button>
            <button
              type="button"
              style={ss.secondaryBtn}
              onClick={() => onComplete(subject, { skipPlacement: true })}
            >
              {t('onboarding.goDashboardBtn')}
            </button>
          </div>
        )}
      </div>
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
  progressTrack: { height: 4, background: 'var(--border)', flexShrink: 0 },
  progressFill: { height: '100%', background: 'var(--accent)', borderRadius: '0 2px 2px 0' },
  header: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '16px 20px 0',
  },
  backBtn: {
    background: 'none', border: 'none', cursor: 'pointer',
    color: 'var(--text)', padding: 6, display: 'flex', alignItems: 'center',
    borderRadius: 8,
  },
  content: { flex: 1, padding: '24px 20px 16px', overflowY: 'auto' },
  title: { fontSize: 'var(--fs-6xl)', fontWeight: 800, lineHeight: 1.25, marginBottom: 8, color: 'var(--text)' },
  subtitle: { fontSize: 'var(--fs-base)', color: 'var(--text3)', marginBottom: 20, lineHeight: 1.5 },
  list: { display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 },
  groupHeader: { fontSize: 'var(--fs-xs)', fontWeight: 800, letterSpacing: 0.6, color: 'var(--text3)', textTransform: 'uppercase', margin: '14px 2px 2px' },
  searchWrap: { position: 'relative', marginTop: 4, marginBottom: 4 },
  searchIcon: {
    position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)',
    color: 'var(--text3)', pointerEvents: 'none',
  },
  searchInput: {
    width: '100%', padding: '13px 16px 13px 42px', fontSize: 'var(--fs-lg)',
    border: '1.5px solid var(--border)', borderRadius: 14,
    background: 'var(--bg3)', color: 'var(--text)', fontFamily: 'inherit',
    outline: 'none', boxSizing: 'border-box',
  },
  searchEmpty: { textAlign: 'center', color: 'var(--text3)', fontSize: 'var(--fs-base)', padding: '24px 0' },
  listItem: {
    display: 'flex', alignItems: 'center', gap: 14,
    padding: '16px 18px', borderRadius: 18,
    cursor: 'pointer', textAlign: 'left', width: '100%',
    fontFamily: 'inherit', transition: 'all 0.2s ease',
    boxShadow: '0 2px 8px rgba(0,0,0,0.01)',
  },
  badge: {
    width: 40, height: 40, borderRadius: 12, flexShrink: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 'var(--fs-base)', fontWeight: 800, transition: 'all 0.18s',
  },
  listItemText: { flex: 1, display: 'flex', flexDirection: 'column' },
  footer: {
    padding: '12px 20px calc(16px + env(safe-area-inset-bottom))',
    borderTop: '1px solid var(--border)', background: isMobile ? 'var(--bg2)' : 'transparent',
    display: 'flex', flexDirection: 'column', gap: 8,
  },
  primaryBtn: {
    width: '100%', padding: '15px 16px', borderRadius: 16,
    background: 'var(--grad-primary)', color: '#fff',
    border: 'none', fontWeight: 700, fontSize: 'var(--fs-lg)',
    cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.2s',
    boxShadow: '0 8px 20px rgba(14, 151, 224, 0.28)',
  },
  secondaryBtn: {
    width: '100%', padding: '10px 14px', borderRadius: 12,
    background: 'transparent', color: 'var(--text3)',
    border: 'none', fontWeight: 700, fontSize: 'var(--fs-md)',
    cursor: 'pointer', fontFamily: 'inherit',
  },
  loaderCircle: {
    width: 90, height: 90, borderRadius: '50%',
    border: '3px solid var(--blue-bg)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    margin: '0 auto',
    boxShadow: '0 0 0 12px var(--blue-bg)',
    animation: 'skeletonPulse 2.5s ease infinite',
  },
  loaderInner: {
    width: 60, height: 60, borderRadius: '50%',
    background: 'var(--grad-primary)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    color: '#fff',
    boxShadow: '0 4px 12px rgba(14, 151, 224, 0.25)',
  },
  spinnerSmall: {
    width: 20, height: 20, borderRadius: '50%',
    border: '2px solid var(--blue-bg)',
    borderTopColor: 'var(--accent)',
    animation: 'spin 0.8s linear infinite',
    flexShrink: 0,
  },
});
