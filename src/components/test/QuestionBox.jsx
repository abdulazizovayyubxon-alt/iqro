import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { MessageCircle, Crown, BookOpen, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import SafeHtml from '../shared/SafeHtml';
import QuestionWatermark from '../shared/QuestionWatermark';
import QuestionMedia from '../QuestionMedia';
import TimerPill from './TimerPill';
import { questionKey, TIMED_OUT } from '../../engine/SmartQuestionEngine';
import { mistakeKey } from '../../engine/mistakeQueue';
import { normalizeDifficulty } from '../../utils/milliySertifikat';
import { useAuth } from '../../context/AuthContext';
import { useObjections } from '../../context/ObjectionContext';

const FONT_SCALES = [1, 1.15, 1.3, 1.45];
// Settings (--fs-scale) va savol ichidagi Aa shkalasi birga ko'payib ekrandan chiqmasligi uchun yuqori chegara
const qFontSize = (token, scale, maxPx) => (scale > 1 ? `min(calc(var(${token}) * ${scale}), ${maxPx}px)` : `var(${token})`);

/**
 * PersonalNote — savol ostidagi shaxsiy izoh maydoni.
 *
 * ⚠️ AUDIT 2026-08-17 — nega alohida komponent:
 *   Avval `textarea` to'g'ridan-to'g'ri global holatga yozardi:
 *       onChange={(e) => saveCustomMnemonic(qHash, e.target.value)}
 *   `saveCustomMnemonic` esa `AppContext` state'ini o'zgartiradi va context
 *   qiymati `state` ga bog'liq — ya'ni HAR BOSILGAN HARFDA butun ilova daraxti
 *   (Header, BottomNav, Sidebar, TestPage, QuestionBox...) qayta render
 *   bo'lardi. Uzun izoh yozganda klaviatura kechikar, harflar tushib qolardi.
 *   Ustiga-ustak bulutga yozish debounce'i (3 s) har harfda qayta siljib,
 *   yozuv oxirigacha kechikardi.
 *
 *   Endi matn MAHALLIY state'da yashaydi, global holatga esa fokus ketganda
 *   (`onBlur`) yoki 800 ms tinchlikdan keyin bir marta yoziladi.
 */
export function PersonalNote({ qHash, legacyHash, saved, onSave }) {
  const { t } = useTranslation();
  const stored = saved?.[qHash] ?? (legacyHash ? saved?.[legacyHash] : '') ?? '';
  const [draft, setDraft] = useState(stored);
  const timerRef = useRef(null);
  const latestRef = useRef({ qHash, draft, stored, onSave });
  latestRef.current = { qHash, draft, stored, onSave };

  // Savol almashganda oldingi yozilmagan qoralamani saqlab qolamiz (800ms debounce uzilmasin)
  useEffect(() => {
    setDraft(saved?.[qHash] ?? (legacyHash ? saved?.[legacyHash] : '') ?? '');
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
        const cur = latestRef.current;
        if (cur.draft !== cur.stored) cur.onSave(cur.qHash, cur.draft);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qHash]);

  const commit = (value) => {
    clearTimeout(timerRef.current);
    const currentSaved = saved?.[qHash] ?? (legacyHash ? saved?.[legacyHash] : '') ?? '';
    if (value !== currentSaved) onSave(qHash, value);
  };

  const handleChange = (e) => {
    const value = e.target.value;
    setDraft(value);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => commit(value), 800);
  };

  return (
    <div style={{ textAlign: 'left' }}>
      <label htmlFor={`note-${qHash || 'active'}`} style={{ display: 'block', fontSize: 'var(--fs-sm)', fontWeight: '700', color: 'var(--text3)', marginBottom: '6px' }}>
        {t('test.personalNote')}
      </label>
      <textarea
        id={`note-${qHash || 'active'}`}
        placeholder={t('test.personalNotePlaceholder')}
        value={draft}
        onChange={handleChange}
        style={{ width: '100%', minHeight: '80px', background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: '12px', padding: '10px 12px', color: 'var(--text)', fontSize: 'var(--fs-input)', fontFamily: 'inherit', resize: 'vertical', outline: 'none', transition: 'border-color 0.2s', lineHeight: '1.5', boxSizing: 'border-box' }}
        onFocus={(e) => { e.target.style.borderColor = 'var(--accent)'; }}
        onBlur={(e) => { e.target.style.borderColor = 'var(--border)'; commit(draft); }}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
        <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>
          {draft.trim() ? t('test.noteSaved') : t('test.noteHint')}
        </span>
      </div>
    </div>
  );
}

const QuestionBox = ({
  questions,
  currentQ,
  answers,
  topicId,
  topicName,
  mode,
  timerMode,
  setTimerMode,
  QUESTION_TIMER_SECONDS,
  accumulateTime,
  onTimeExpire,
  motivationText,
  comboCount,
  state,
  handleSelect,
  explanationRef,
  activeReviewTab,
  setActiveReviewTab,
  saveCustomMnemonic,
  setShowObjectionModal,
  onPremiumClick,
  // Xato javob uchun topilgan nazariy band (null = mos band yo'q)
  theoryMatch = null,
  onOpenTheory = null
}) => {
  const { user } = useAuth();
  const { hasReported } = useObjections() || {};
  const { t } = useTranslation();
  const isPremium = user?.isPremium || false;
  const isUsefulMnemonic = (text) => text && !["Kalit so'zga e'tibor bering va javobni vizuallashtiring.", "Kalit so'zga e'tibor bering va javobni vizuallashtiring"].includes(text.trim());

  const [fontScale, setFontScale] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('zehin-q-font-scale') || localStorage.getItem('iqro-q-font-scale'));
      return FONT_SCALES.includes(saved) ? saved : 1;
    } catch { return 1; }
  });
  const cycleFontScale = () => {
    const idx = FONT_SCALES.indexOf(fontScale);
    const next = FONT_SCALES[(idx + 1) % FONT_SCALES.length];
    setFontScale(next);
    try {
      localStorage.setItem('zehin-q-font-scale', String(next));
      localStorage.removeItem('iqro-q-font-scale');
    } catch { /* ignore */ }
  };

  const currentQuestion = questions[currentQ];
  const currentQKey = useMemo(() => questionKey(currentQuestion), [currentQuestion]);
  const legacyQHash = useMemo(() => (currentQuestion?.q || '').substring(0, 100), [currentQuestion]);

  const { isSpaced, isWeak } = useMemo(() => {
    if (!currentQKey) return { isSpaced: false, isWeak: false };
    const spaced = (state.spacedCards || []).some(card => (card.q ? questionKey(card) : card.qHash) === currentQKey);
    const weak = (state.stats?.[state.activeCategory]?.mistakes || [])
      .some(m => !m.retiredAt && mistakeKey(m) === currentQKey);
    return { isSpaced: spaced, isWeak: weak };
  }, [currentQKey, state.spacedCards, state.stats, state.activeCategory]);

  return (
    <AnimatePresence mode="wait">
      <motion.div key={currentQ} initial={{ x: 20, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: -20, opacity: 0 }} transition={{ duration: 0.2 }} style={{ position: 'relative', overflow: 'hidden', background: 'var(--bg2)', border: '1.5px solid var(--border)', borderRadius: 20, padding: '20px 16px' }}>
        <QuestionWatermark />

        {/* ── Sarlavha qatori: savol raqami + qiyinlik + mavzu + shrift + e'tiroz ── */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div className="q-num">{t('test.questionNum', { current: currentQ + 1, total: questions.length })}</div>
            {(questions[currentQ].difficulty !== undefined || questions[currentQ].srsDifficulty !== undefined) && (() => {
              const normDiff = normalizeDifficulty(questions[currentQ].difficulty, null);
              const srsD = questions[currentQ].srsDifficulty;
              const isHard = (typeof srsD === 'number' && srsD >= 3) || normDiff === 'Y3';
              const isMed = !isHard && ((typeof srsD === 'number' && srsD >= 1) || normDiff === 'Y2');
              return (
                <span style={{
                  width: '8px', height: '8px', borderRadius: '50%',
                  display: 'inline-block', flexShrink: 0, opacity: 0.7,
                  background: isHard ? 'var(--red)' : isMed ? 'var(--amber)' : 'var(--green)',
                }} title={isHard ? t('test.difficultyHard') : isMed ? t('test.difficultyMedium') : t('test.difficultyEasy')} />
              );
            })()}
            {topicId >= 0 && <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--blue)', fontWeight: '600', background: 'var(--blue-bg)', padding: '2px 8px', borderRadius: '6px' }}>{topicName}</div>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              onClick={cycleFontScale}
              title={t('settings.fontSize', "Matn o'lchami")}
              aria-label={t('settings.fontSize', "Matn o'lchami")}
              style={{
                background: fontScale > 1 ? 'var(--blue-bg)' : 'var(--bg3)',
                color: fontScale > 1 ? 'var(--accent)' : 'var(--text2)',
                border: `1px solid ${fontScale > 1 ? 'var(--accent)' : 'var(--border)'}`,
                borderRadius: '20px',
                padding: '4px 10px',
                minHeight: '32px',
                fontSize: 'var(--fs-xs)',
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '3px',
              }}
            >
              Aa{fontScale > 1 ? ` ${Math.round(fontScale * 100)}%` : ''}
            </button>
            {(() => {
              const objSent = Boolean(hasReported?.(currentQuestion));
              return (
                <button
                  type="button"
                  className={'objection-btn' + (objSent ? ' is-sent' : '')}
                  style={{ position: 'relative', top: 'auto', right: 'auto', margin: 0 }}
                  onClick={() => setShowObjectionModal(true)}
                >
                  {objSent ? <Check size={14} /> : <MessageCircle size={14} />}
                  {objSent ? t('objection.sentShort') : t('test.objection')}
                </button>
              );
            })()}
          </div>
        </div>

        {/* Progress chizig'i — «SAVOL 3 / 40» matni yolg'iz o'zi yetarli
            emas: u ikkilamchi kulrangda va odam 40 savollik to'plamning
            qayerida turganini bir qarashda ko'rmasdi. `aria-hidden` —
            ayni ma'lumot yuqoridagi matnda allaqachon bor, skrinrider uni
            ikki marta o'qimasin.
            ⚠️ 2026-09-12: bu yerda IKKITA chiziq chiqib qolgan edi. 09-09
            UX auditi `.q-progress` ni savol matni ustiga qo'shgan, shu joydagi
            eski inline chiziq (javob berilganlar soni bo'yicha) esa qolib
            ketgan. Bittasi qoldi — raqam ostida, ExamPage dagi kabi. */}
        <div className="q-progress" aria-hidden="true">
          <span style={{ width: `${((currentQ + 1) / questions.length) * 100}%` }} />
        </div>

        {/* ── Motivatsiya matni ── */}
        {motivationText && (
          <motion.div initial={{ opacity: 0, scale: 0.8, y: -10 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0 }} style={{ textAlign: 'center', fontWeight: '800', fontSize: comboCount >= 10 ? 'var(--fs-3xl)' : comboCount >= 5 ? 'var(--fs-2xl)' : 'var(--fs-xl)', color: comboCount >= 5 ? 'var(--amber)' : 'var(--green)', padding: '4px 0', marginBottom: '4px' }}>{motivationText}</motion.div>
        )}

        {/* ── Taymer / Sekundomer (wall-clock, TimerPill) ── */}
        {mode === 'exam' && answers[currentQ] === undefined && (
          <TimerPill
            timerMode={timerMode}
            duration={QUESTION_TIMER_SECONDS}
            onExpire={onTimeExpire}
            onToggle={() => {
              accumulateTime();
              setTimerMode(
                timerMode === 'countdown' ? 'stopwatch'
                : timerMode === 'stopwatch' ? 'off'
                : 'countdown'
              );
            }}
          />
        )}
        {answers[currentQ] === TIMED_OUT && <div style={{ color: 'var(--amber)', fontSize: 'var(--fs-md)', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '12px' }}>{t('test.timeUp')}</div>}

        {/* ── Aqlli Badglar (Takrorlash & Zaif Nuqta) ── */}
        {(isSpaced || isWeak) && (
          <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
            {isSpaced && (
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: '800', color: 'var(--accent2)', background: 'var(--blue-bg)', padding: '4px 10px', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '4px', border: '1px solid var(--accent)' }}>
                {t('test.badgeReview')}
              </span>
            )}
            {isWeak && (
              <span style={{ fontSize: 'var(--fs-xs)', fontWeight: '800', color: 'var(--text2)', background: 'var(--amber-bg)', padding: '4px 10px', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '4px', border: '1px solid var(--amber)' }}>
                {t('test.badgeWeak')}
              </span>
            )}
          </div>
        )}

        {/* ── Mualliflik / Manba Badgisi ── */}
        {(questions[currentQ].author || questions[currentQ].source) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
            <span
              style={{
                fontSize: 'var(--fs-2xs)',
                fontWeight: 800,
                color: 'var(--accent)',
                background: 'var(--blue-bg)',
                padding: '3px 9px',
                borderRadius: 7,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                border: '1px solid rgba(14,151,224,0.25)',
              }}
            >
              ✍️ {questions[currentQ].author ? `Muallif: ${questions[currentQ].author}` : `Manba: ${questions[currentQ].source}`}
            </span>
          </div>
        )}

        <QuestionMedia question={questions[currentQ]} />
        {questions[currentQ].isHtml
          ? <SafeHtml html={questions[currentQ].q} className="q-text" style={fontScale > 1 ? { fontSize: qFontSize('--fs-question', fontScale, 28) } : undefined} />
          : <div className="q-text" style={{ whiteSpace: 'pre-line', ...(fontScale > 1 ? { fontSize: qFontSize('--fs-question', fontScale, 28) } : {}) }}>{questions[currentQ].q}</div>}
        {/* ⚠️ AUDIT 2026-08-17 — variantlar `<div onClick>` edi.
            Oqibati: klaviatura bilan javob berish mumkin emas (Tab/Enter
            ishlamaydi), skrinriderda bosiladigan element deb o'qilmaydi va
            tanlangan variant yordamchi texnologiyaga bildirilmaydi. Google Play
            Pre-launch report'ning "Accessibility" bo'limi ham shu ni belgilaydi.
            `ExamPage` da bu allaqachon to'g'ri (`<button>`), bu fayl qolib ketgan.
            Endi radio-guruh semantikasi: vizual ko'rinish O'ZGARMAYDI. */}
        <div
          className="options"
          role="radiogroup"
          aria-label={t('test.questionNum', { current: currentQ + 1, total: questions.length })}
        >
          {questions[currentQ].opts.map((opt, i) => {
            const answered = answers[currentQ] !== undefined;
            const correctIdx = questions[currentQ].correct;
            const isSelected = answers[currentQ] === i;
            let bg = '';
            if (answered) {
              if (i === correctIdx) bg = 'correct';
              else if (isSelected) bg = 'wrong';
              else bg = 'disabled';
            }
            return (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={isSelected}
                // `disabled` ATAYLAB ishlatilmaydi: javob berilgandan keyin ham
                // foydalanuvchi variantlar ustida klaviatura bilan yurib, to'g'ri
                // javobni o'qiy olishi kerak. Bosish esa `handleSelect` ichida
                // baribir e'tiborsiz qoladi (javob qulflangan).
                aria-disabled={answered}
                className={`option ${bg} ${!answered ? 'hoverable' : ''}`}
                onClick={() => handleSelect(currentQ, i)}
                style={{ cursor: answered ? 'default' : 'pointer' }}
              >
                <span className="opt-letter" aria-hidden="true" style={fontScale > 1 ? { fontSize: qFontSize('--fs-lg', fontScale, 22) } : undefined}>{['A', 'B', 'C', 'D'][i]}</span>
                <span className="opt-text" style={fontScale > 1 ? { fontSize: qFontSize('--fs-option', fontScale, 23) } : undefined}>{opt.replace(/^[A-D]\)\s*/, '')}</span>
              </button>
            );
          })}
        </div>
        
        {answers[currentQ] !== undefined && (
          <motion.div
            ref={explanationRef}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            style={{
              marginTop: '16px',
              background: 'var(--bg2)',
              border: '1.5px solid var(--border)',
              borderRadius: '20px',
              overflow: 'hidden',
              transition: 'all 0.3s ease'
            }}
          >
            {/* Tab Headers */}
            <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', background: 'var(--bg3)' }}>
              <button
                onClick={() => setActiveReviewTab('analysis')}
                style={{ flex: 1, padding: '12px', border: 'none', background: activeReviewTab === 'analysis' ? 'var(--bg2)' : 'transparent', color: activeReviewTab === 'analysis' ? 'var(--text)' : 'var(--text3)', fontSize: 'var(--fs-md)', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', borderBottom: activeReviewTab === 'analysis' ? '2.5px solid var(--accent)' : 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', transition: 'all 0.2s' }}
              >
                <span>{t('test.tabAnalysis')}</span>
              </button>
              <button
                onClick={() => setActiveReviewTab('notes')}
                style={{ flex: 1, padding: '12px', border: 'none', background: activeReviewTab === 'notes' ? 'var(--bg2)' : 'transparent', color: activeReviewTab === 'notes' ? 'var(--text)' : 'var(--text3)', fontSize: 'var(--fs-md)', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', borderBottom: activeReviewTab === 'notes' ? '2.5px solid var(--accent)' : 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', position: 'relative', transition: 'all 0.2s' }}
              >
                <span>{t('test.tabNotes')}</span>
                {(state.customMnemonics?.[currentQKey] || state.customMnemonics?.[legacyQHash]) && (
                  <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--green)', position: 'absolute', top: '12px', right: '20px' }} />
                )}
              </button>
            </div>

            {/* Tab Content */}
            <div style={{ padding: '16px', textAlign: 'left', position: 'relative', minHeight: !isPremium ? '240px' : 'auto' }}>
              
              {/* Blur Container */}
              <div
                aria-hidden={!isPremium || undefined}
                inert={!isPremium ? '' : undefined}
                style={{
                  filter: !isPremium ? 'blur(6px)' : 'none',
                  opacity: !isPremium ? 0.3 : 1,
                  pointerEvents: !isPremium ? 'none' : 'auto',
                  userSelect: !isPremium ? 'none' : 'auto',
                  transition: 'all 0.3s ease'
                }}
              >
                {activeReviewTab === 'analysis' && (
                  <div>
                    {/* Uch holat: to'g'ri / xato / VAQT TUGADI.
                        Oxirgisi «xato» EMAS — u statistikaga ham kirmaydi
                        (audit 2026-08-19, T-10), shuning uchun uni qizil
                        «Xato» deb ko'rsatish foydalanuvchini chalg'itardi. */}
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '800',
                      fontSize: 'var(--fs-base)', marginBottom: '12px',
                      color: answers[currentQ] === questions[currentQ].correct ? 'var(--green)'
                        : answers[currentQ] === TIMED_OUT ? 'var(--amber)'
                        : 'var(--red)',
                    }}>
                      <span>
                        {answers[currentQ] === questions[currentQ].correct ? t('test.correct')
                          : answers[currentQ] === TIMED_OUT ? t('test.timeUp')
                          : t('test.wrong')}
                      </span>
                    </div>

                    {answers[currentQ] !== questions[currentQ].correct && answers[currentQ] >= 0 && (
                      <div style={{ marginBottom: '12px', padding: '10px 12px', background: 'rgba(239, 68, 68, 0.05)', border: '1px solid rgba(239, 68, 68, 0.1)', borderRadius: '12px', fontSize: 'var(--fs-md)', lineHeight: '1.5' }}>
                        <div style={{ marginBottom: '4px' }}>
                          <span style={{ color: 'var(--text3)' }}>{t('test.youChose')}</span>{' '}
                          <span style={{ color: 'var(--red)', fontWeight: '600' }}>{questions[currentQ].opts[answers[currentQ]]?.replace(/^[A-D]\)\s*/, '')}</span>
                        </div>
                        <div>
                          <span style={{ color: 'var(--text3)' }}>{t('test.correctAnswer')}</span>{' '}
                          <span style={{ color: 'var(--green)', fontWeight: '600' }}>{questions[currentQ].opts[questions[currentQ].correct]?.replace(/^[A-D]\)\s*/, '')}</span>
                        </div>
                      </div>
                    )}

                    <div style={{ color: 'var(--text2)', fontSize: qFontSize('--fs-explain', fontScale, 22), overflowWrap: 'anywhere', lineHeight: 'var(--lh-relaxed)', whiteSpace: 'pre-line' }}>
                      {typeof questions[currentQ].explanation === 'string' && questions[currentQ].explanation.trim().startsWith('<')
                        ? <SafeHtml html={questions[currentQ].explanation} />
                        : questions[currentQ].explanation}
                    </div>

                    {/* Nazariyaga o'tish — faqat MOS band topilganda. Mos band
                        bo'lmasa tugma umuman chiqmaydi: noto'g'ri joyga olib
                        borgan «o'qing» tugmasi foydadan ko'ra ziyon qiladi. */}
                    {onOpenTheory && theoryMatch && (
                      <button
                        onClick={onOpenTheory}
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: 6,
                          marginTop: 12, padding: '8px 13px', borderRadius: 11,
                          border: '1px solid var(--border)', background: 'var(--bg2)',
                          color: 'var(--accent)', fontSize: 'var(--fs-sm)', fontWeight: 700,
                          cursor: 'pointer', fontFamily: 'inherit',
                        }}
                      >
                        <BookOpen size={14} />
                        {t('theory.readThis')}
                      </button>
                    )}

                    {questions[currentQ].source && (
                      <div className="q-source">{t('test.source', { source: questions[currentQ].source })}</div>
                    )}
                  </div>
                )}

                {activeReviewTab === 'notes' && (
                  <div>
                    {isUsefulMnemonic(questions[currentQ].mnemonic) && (
                      <div style={{ background: 'rgba(245, 158, 11, 0.04)', border: '1px dashed var(--amber)', borderRadius: '12px', padding: '12px', display: 'flex', gap: '10px', marginBottom: '14px', textAlign: 'left' }}>
                        <div style={{ fontSize: 'var(--fs-2xl)' }}>💡</div>
                        <div style={{ fontSize: qFontSize('--fs-md', fontScale, 19), overflowWrap: 'anywhere', color: 'var(--text2)', lineHeight: '1.5' }}>
                          <strong>{t('test.recommendedMnemonic')}</strong><br />
                          {questions[currentQ].mnemonic}
                        </div>
                      </div>
                    )}

                    <PersonalNote
                      qHash={currentQKey}
                      legacyHash={legacyQHash}
                      saved={state.customMnemonics}
                      onSave={saveCustomMnemonic}
                    />
                  </div>
                )}
              </div>

              {/* Paywall Overlay */}
              {!isPremium && (
                <div style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '24px 16px',
                  background: 'color-mix(in srgb, var(--bg2) 40%, transparent)',
                  backdropFilter: 'blur(3px)',
                  textAlign: 'center',
                  borderRadius: '12px',
                  zIndex: 2,
                }}>
                  <div style={{
                    background: 'var(--bg2)',
                    border: '1.5px solid var(--border)',
                    boxShadow: '0 8px 32px rgba(0,0,0,0.12)',
                    padding: '24px 20px',
                    borderRadius: '20px',
                    maxWidth: '340px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                  }}>
                    <div style={{
                      width: '48px', height: '48px', borderRadius: '50%',
                      background: 'var(--amber)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: '12px',
                      boxShadow: '0 4px 12px rgba(245, 158, 11, 0.3)',
                    }}>
                      <Crown size={22} color="#fff" />
                    </div>
                    <h4 style={{ margin: '0 0 6px 0', fontSize: 'var(--fs-lg)', fontWeight: 800, color: 'var(--text)' }}>
                      {t('test.paywallTitle')}
                    </h4>
                    <p style={{ margin: '0 0 16px 0', fontSize: 'var(--fs-sm)', color: 'var(--text3)', lineHeight: '1.5' }}>
                      {t('test.paywallText')}
                    </p>
                    <button
                      onClick={onPremiumClick}
                      style={{
                        background: 'var(--cta)',
                        color: '#fff',
                        border: 'none',
                        padding: '10px 20px',
                        borderRadius: '12px',
                        fontSize: 'var(--fs-md)',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        boxShadow: '0 4px 12px rgba(14, 151, 224, 0.25)',
                        fontFamily: 'inherit',
                      }}
                    >
                      <span>{t('test.paywallCta')}</span>
                      <Crown size={12} />
                    </button>
                  </div>
                </div>
              )}

            </div>
          </motion.div>
        )}
      </motion.div>
    </AnimatePresence>
  );
};

export default QuestionBox;
