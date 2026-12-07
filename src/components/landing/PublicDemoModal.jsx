import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, CheckCircle2, XCircle, Sparkles, TrendingUp, ArrowRight, Calculator, BookOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DEMO_SUBJECTS, DEMO_QUESTIONS, estimateDemoOutcome } from '../../data/demoQuestions';
import { TOIFA_SALARY } from '../../config';
import { useModalA11y } from '../../hooks/useModalA11y';
import { useModalBackButton } from '../profile/useModalBackButton';

const fmtMoney = (n) =>
  new Intl.NumberFormat('fr-FR').format(Math.round(Number(n) || 0)).replace(/,/g, ' ');

const SALARY_TIERS = [
  { id: '2-toifa', title: 'Ikkinchi toifa (56–69 ball)', gain: TOIFA_SALARY.gains['2-toifa'], badge: '+15% stavka farqi' },
  { id: '1-toifa', title: 'Birinchi toifa (70–85 ball)', gain: TOIFA_SALARY.gains['1-toifa'], badge: '+30% stavka farqi' },
  { id: 'oliy', title: 'Oliy toifa (86–100 ball)', gain: TOIFA_SALARY.gains.oliy, badge: "+45% stavka + Vazir jamg'armasi (+70%) imkoniyati" },
  { id: 'sertifikat', title: 'Milliy sertifikat (B+ / A / A+)', gain: TOIFA_SALARY.gains.sertifikat, badge: '+50% har oylik ustama (3 yil davomida)' },
];

export default function PublicDemoModal({ open, onClose, onStartSignup, initialTab = 'quiz' }) {
  const { t } = useTranslation();
  const dialogRef = useModalA11y(open, onClose);
  useModalBackButton(open, onClose);

  const [tab, setTab] = useState(initialTab); // 'quiz' | 'roi'
  const [subjectId, setSubjectId] = useState('pedmahorat');
  const [qIdx, setQIdx] = useState(0);
  const [answers, setAnswers] = useState({});
  const [done, setDone] = useState(false);
  const [selectedRoiTier, setSelectedRoiTier] = useState('oliy');

  if (!open) return null;

  const pack = DEMO_QUESTIONS[subjectId] || DEMO_QUESTIONS.pedmahorat;
  const currentQ = pack[qIdx];
  const picked = answers[qIdx];
  const correctCount = pack.reduce((sum, q, i) => sum + (answers[i] === q.correct ? 1 : 0), 0);
  const outcome = estimateDemoOutcome(correctCount, pack.length);

  const handleSubjectSwitch = (nextId) => {
    setSubjectId(nextId);
    setQIdx(0);
    setAnswers({});
    setDone(false);
  };

  const handlePick = (optIdx) => {
    if (picked !== undefined) return;
    setAnswers((prev) => ({ ...prev, [qIdx]: optIdx }));
  };

  const handleNext = () => {
    if (qIdx + 1 >= pack.length) {
      setDone(true);
    } else {
      setQIdx((prev) => prev + 1);
    }
  };

  const activeTierObj = SALARY_TIERS.find((x) => x.id === selectedRoiTier) || SALARY_TIERS[2];

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        style={{
          position: 'fixed', inset: 0, zIndex: 10000,
          background: 'rgba(0,0,0,0.72)', backdropFilter: 'blur(8px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14,
        }}
      >
        <motion.div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={t('demo.title', 'Zehin interaktiv namuna')}
          tabIndex={-1}
          initial={{ scale: 0.94, y: 16 }}
          animate={{ scale: 1, y: 0 }}
          exit={{ scale: 0.94, y: 16 }}
          onClick={(e) => e.stopPropagation()}
          style={{
            background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 24,
            width: '100%', maxWidth: 520, maxHeight: '92vh', overflowY: 'auto',
            padding: '18px 18px 22px', boxShadow: '0 24px 60px rgba(0,0,0,0.35)',
            fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif", color: 'var(--text)',
          }}
        >
          {/* Yuqori sarlavha va yopish */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
            <div>
              <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 900, color: 'var(--text)' }}>
                {t('demo.title', 'Zehin imkoniyatlarini sinab ko\'ring')}
              </div>
              <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', fontWeight: 600 }}>
                {t('demo.subtitle', "Ro'yxatdan o'tmasdan 5 ta real savol va ustama hisobi")}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close', 'Yopish')}
              style={{
                width: 38, height: 38, borderRadius: 12, border: '1px solid var(--border)',
                background: 'var(--bg3)', color: 'var(--text2)', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              }}
            >
              <X size={18} />
            </button>
          </div>

          {/* 2 ta Tab: Demo-test | Ustama kalkulyatori */}
          <div style={{ display: 'flex', background: 'var(--bg3)', borderRadius: 12, padding: 3, gap: 3, marginBottom: 14 }}>
            {[
              { id: 'quiz', icon: BookOpen, label: t('demo.tabQuiz', '5 savollik sinov') },
              { id: 'roi', icon: Calculator, label: t('demo.tabRoi', 'Ustama kalkulyatori') },
            ].map((tb) => {
              const Icon = tb.icon;
              const active = tab === tb.id;
              return (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => setTab(tb.id)}
                  style={{
                    flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    padding: '9px 8px', borderRadius: 10, border: 'none', cursor: 'pointer',
                    fontFamily: 'inherit', fontSize: 'var(--fs-xs)', fontWeight: 800,
                    background: active ? 'var(--bg2)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text3)',
                    boxShadow: active ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
                  }}
                >
                  <Icon size={14} /> {tb.label}
                </button>
              );
            })}
          </div>

          {tab === 'quiz' ? (
            <div>
              {/* Fan tanlash chiplari */}
              <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 8, marginBottom: 12 }}>
                {DEMO_SUBJECTS.map((sub) => {
                  const active = sub.id === subjectId;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => handleSubjectSwitch(sub.id)}
                      style={{
                        whiteSpace: 'nowrap', padding: '6px 11px', borderRadius: 999,
                        border: active ? '1.5px solid var(--accent)' : '1px solid var(--border)',
                        background: active ? 'var(--blue-bg)' : 'var(--bg3)',
                        color: active ? 'var(--accent)' : 'var(--text2)',
                        fontSize: 'var(--fs-2xs)', fontWeight: active ? 800 : 600,
                        cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0,
                      }}
                    >
                      {sub.label}
                    </button>
                  );
                })}
              </div>

              {!done && currentQ ? (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 800, color: 'var(--accent)' }}>
                      {t('test.questionNum', { current: qIdx + 1, total: pack.length })}
                    </span>
                    <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', fontWeight: 700 }}>
                      VM 572 · Attestatsiya namunasi
                    </span>
                  </div>
                  <div style={{ height: 5, background: 'var(--bg3)', borderRadius: 3, overflow: 'hidden', marginBottom: 14 }}>
                    <div style={{ height: '100%', width: `${((qIdx + 1) / pack.length) * 100}%`, background: 'var(--accent)', transition: 'width 0.25s' }} />
                  </div>

                  <div style={{ fontSize: 'var(--fs-base)', fontWeight: 700, lineHeight: 1.45, color: 'var(--text)', marginBottom: 14 }}>
                    {currentQ.q}
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {currentQ.opts.map((opt, idx) => {
                      const isCorrectOpt = idx === currentQ.correct;
                      const isPickedOpt = picked === idx;
                      let bg = 'var(--bg3)';
                      let border = '1.5px solid var(--border)';
                      if (picked !== undefined) {
                        if (isCorrectOpt) {
                          bg = 'rgba(22,163,74,0.12)';
                          border = '1.5px solid var(--green)';
                        } else if (isPickedOpt) {
                          bg = 'rgba(220,38,38,0.12)';
                          border = '1.5px solid var(--red)';
                        }
                      }
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handlePick(idx)}
                          style={{
                            display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left',
                            padding: '11px 13px', borderRadius: 13, background: bg, border,
                            color: 'var(--text)', fontSize: 'var(--fs-sm)', fontWeight: 600,
                            lineHeight: 1.4, cursor: picked !== undefined ? 'default' : 'pointer',
                            fontFamily: 'inherit',
                          }}
                        >
                          <span style={{
                            width: 26, height: 26, borderRadius: 8, flexShrink: 0,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontWeight: 800, fontSize: 'var(--fs-xs)',
                            background: picked !== undefined && isCorrectOpt ? 'var(--green)' : picked !== undefined && isPickedOpt ? 'var(--red)' : 'var(--bg2)',
                            color: picked !== undefined && (isCorrectOpt || isPickedOpt) ? '#fff' : 'var(--text2)',
                          }}>
                            {picked !== undefined && isCorrectOpt ? <CheckCircle2 size={14} /> : picked !== undefined && isPickedOpt ? <XCircle size={14} /> : ['A', 'B', 'C', 'D'][idx]}
                          </span>
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>

                  {picked !== undefined && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      style={{
                        marginTop: 12, padding: '12px 14px', borderRadius: 14,
                        background: 'var(--bg3)', border: '1px solid var(--border)',
                        fontSize: 'var(--fs-xs)', lineHeight: 1.5, color: 'var(--text2)',
                      }}
                    >
                      <div style={{ fontWeight: 800, color: picked === currentQ.correct ? 'var(--green)' : 'var(--red)', marginBottom: 4 }}>
                        {picked === currentQ.correct ? '✓ To\'g\'ri javob!' : '✗ Ilmiy izoh:'}
                      </div>
                      <div>{currentQ.explanation}</div>
                      {currentQ.mnemonic && (
                        <div style={{ marginTop: 8, paddingTop: 7, borderTop: '1px dashed var(--border)', color: 'var(--accent)', fontWeight: 700 }}>
                          💡 Eslab qolish kaliti: {currentQ.mnemonic}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={handleNext}
                        style={{
                          marginTop: 12, width: '100%', padding: '12px', borderRadius: 12,
                          background: 'var(--cta)', color: '#fff', border: 'none',
                          fontWeight: 800, fontSize: 'var(--fs-md)', cursor: 'pointer',
                          fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                        }}
                      >
                        {qIdx + 1 >= pack.length ? "Diagnostik xulosani ko'rish" : 'Keyingi savol'} <ArrowRight size={16} />
                      </button>
                    </motion.div>
                  )}
                </div>
              ) : (
                /* 5 ta savol tugagach chiqadigan konversiya ekrani */
                <div style={{ textAlign: 'center', padding: '10px 4px 4px' }}>
                  <div style={{
                    display: 'inline-flex', alignItems: 'center', gap: 6,
                    padding: '5px 12px', borderRadius: 999, background: 'var(--blue-bg)',
                    color: 'var(--accent)', fontSize: 'var(--fs-2xs)', fontWeight: 800, marginBottom: 10,
                  }}>
                    <Sparkles size={13} /> DASTLABKI DIAGNOSTIKA NATIJASI
                  </div>
                  <div style={{ fontSize: 'var(--fs-8xl)', fontWeight: 900, color: outcome.color, lineHeight: 1 }}>
                    ~{outcome.projected100} <span style={{ fontSize: 'var(--fs-lg)', color: 'var(--text3)', fontWeight: 700 }}>/ 100 ball</span>
                  </div>
                  <div style={{ fontSize: 'var(--fs-md)', fontWeight: 800, color: 'var(--text)', marginTop: 6 }}>
                    {outcome.correct}/{outcome.total} to'g'ri · {outcome.tierLabel}
                  </div>

                  <div style={{
                    marginTop: 14, padding: '12px 14px', borderRadius: 14,
                    background: 'var(--green-bg)', border: '1px solid rgba(16,185,129,0.28)',
                    textAlign: 'left', fontSize: 'var(--fs-xs)', color: 'var(--text2)', lineHeight: 1.5,
                  }}>
                    <div style={{ fontWeight: 800, color: 'var(--green)', marginBottom: 3 }}>
                      📈 Oliy toifa sizga har oy +{fmtMoney(outcome.oliyMonthly)} so'm qo'shadi
                    </div>
                    <div>
                      Bu yiliga <strong>+{fmtMoney(outcome.oliyYearly)} so'm</strong> qo'shimcha maosh degani. To'liq 50 savollik rasmiy imtihon simulyatori, 254 ta mavzu konspekti va shaxsiy zaif mavzular rejasini hozir <strong>7 kun bepul</strong> oching!
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      try {
                        if (subjectId !== 'pedmahorat') {
                          localStorage.setItem('zehin_demo_subject', subjectId);
                        }
                      } catch { /* ignore */ }
                      onStartSignup?.(subjectId);
                    }}
                    style={{
                      marginTop: 16, width: '100%', padding: '14px', borderRadius: 14,
                      background: 'var(--cta)', color: '#fff', border: 'none',
                      fontSize: 'var(--fs-lg)', fontWeight: 800, cursor: 'pointer',
                      fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                      boxShadow: '0 6px 20px rgba(14,151,224,0.3)',
                    }}
                  >
                    7 kun bepul boshlash <ArrowRight size={17} />
                  </button>
                  <button
                    type="button"
                    onClick={() => { setQIdx(0); setAnswers({}); setDone(false); }}
                    style={{
                      marginTop: 8, background: 'transparent', border: 'none',
                      color: 'var(--text3)', fontSize: 'var(--fs-xs)', fontWeight: 700,
                      cursor: 'pointer', fontFamily: 'inherit', padding: '6px 10px',
                    }}
                  >
                    Qaytadan yechish yoki boshqa fanni tanlash
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Tab 2: Oylik Ustama (ROI) Kalkulyatori */
            <div>
              <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text2)', marginBottom: 10, fontWeight: 600 }}>
                Maqsad qilgan malaka toifangiz yoki sertifikat darajasini tanlang:
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
                {SALARY_TIERS.map((tr) => {
                  const active = tr.id === selectedRoiTier;
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => setSelectedRoiTier(tr.id)}
                      style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                        padding: '12px 14px', borderRadius: 14, textAlign: 'left',
                        border: active ? '2px solid var(--accent)' : '1.5px solid var(--border)',
                        background: active ? 'var(--blue-bg)' : 'var(--bg3)',
                        cursor: 'pointer', fontFamily: 'inherit',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 800, color: 'var(--text)' }}>{tr.title}</div>
                        <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text3)', marginTop: 2 }}>{tr.badge}</div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div style={{ fontSize: 'var(--fs-md)', fontWeight: 900, color: 'var(--green)' }}>
                          +{fmtMoney(tr.gain)}
                        </div>
                        <div style={{ fontSize: 'var(--fs-3xs)', color: 'var(--text3)', fontWeight: 700 }}>so'm / oyiga</div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div style={{
                padding: '14px 16px', borderRadius: 16,
                background: 'var(--green-bg)', border: '1.5px solid rgba(16,185,129,0.3)',
                marginBottom: 14,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <TrendingUp size={17} style={{ color: 'var(--green)' }} />
                  <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 800, color: 'var(--green)', textTransform: 'uppercase' }}>
                    1 YILLIK QO'SHIMCHA DAROMAD FOYDASI
                  </span>
                </div>
                <div style={{ fontSize: 'var(--fs-4xl)', fontWeight: 900, color: 'var(--text)', lineHeight: 1.15 }}>
                  +{fmtMoney(activeTierObj.gain * 12)} so'm / yil
                </div>
                <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text2)', marginTop: 4, lineHeight: 1.45 }}>
                  5 yillik attestatsiya davrida bu <strong>+{fmtMoney(activeTierObj.gain * 60)} so'm</strong> qo'shimcha daromad beradi.
                </div>
              </div>

              <button
                type="button"
                onClick={() => onStartSignup?.(subjectId)}
                style={{
                  width: '100%', padding: '14px', borderRadius: 14,
                  background: 'var(--cta)', color: '#fff', border: 'none',
                  fontSize: 'var(--fs-lg)', fontWeight: 800, cursor: 'pointer',
                  fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                }}
              >
                Tayyorgarlikni 7 kun bepul boshlash <ArrowRight size={17} />
              </button>
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
