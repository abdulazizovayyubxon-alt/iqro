import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  X, CheckCircle2, HelpCircle, ChevronDown, ChevronUp,
  Bell, Send, Loader2, AlertCircle, Type, Clock, ImageOff, MessageSquare
} from 'lucide-react';
import SafeHtml from './SafeHtml';
import { useModalA11y } from '../../hooks/useModalA11y';
import { useModalBackButton } from '../profile/useModalBackButton';

/**
 * ObjectionModal — Savolga e'tiroz bildirish oynasi (mobil Bottom Sheet + desktop Modal)
 * Ishlatiladi: TestPage, ExamPage, SmartReviewPage, ErrorNotebookPage
 */
const REASONS = [
  { id: 'wrong_answer', Icon: AlertCircle },
  { id: 'typo', Icon: Type },
  { id: 'ambiguous', Icon: HelpCircle },
  { id: 'outdated', Icon: Clock },
  { id: 'image', Icon: ImageOff },
  { id: 'other', Icon: MessageSquare },
];

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const stripPrefix = (s) => String(s || '').replace(/^[A-F][).]\s*/i, '');
const looksLikeHtml = (s) => typeof s === 'string' && /<[a-z][\s\S]*>/i.test(s);

const ObjectionModal = ({
  isOpen,
  onClose,
  questionText,
  question = null,
  userAnswer = null,
  showCorrectAnswer = false,
  alreadyReported = false,
  onSubmit,
}) => {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [reason, setReason] = useState('other');
  const [submitting, setSubmitting] = useState(false);
  const [expandQ, setExpandQ] = useState(false);
  const [showOpts, setShowOpts] = useState(false);

  const safeClose = () => {
    if (!submitting) onClose?.();
  };

  const dialogRef = useModalA11y(isOpen, safeClose);
  useModalBackButton(isOpen, safeClose);

  const rawQ = question?.q || question?.question || questionText || '';
  const opts = Array.isArray(question?.opts)
    ? question.opts
    : (Array.isArray(question?.options) ? question.options : []);
  const isHtml = Boolean(question?.isHtml) || looksLikeHtml(rawQ);
  const isLongQ = rawQ.length > 170 || (rawQ.match(/\n/g) || []).length >= 3;

  // Orqa fon sahifasi modal ochiqligida surilib ketmasligi uchun scroll qulfi
  useEffect(() => {
    if (!isOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  // Boshqa savolga o'tilganda qoralamani tozalaymiz (xato bo'lib yopilmagan holatda saqlanadi)
  useEffect(() => {
    setText('');
    setReason('other');
    setSubmitting(false);
    setExpandQ(false);
    setShowOpts(false);
  }, [rawQ]);

  if (!isOpen) return null;

  // Aniq to'g'ri variant indeksini topish (Test/Exam/ErrorNotebook formatlari uchun)
  let correctIdx = -1;
  if (showCorrectAnswer && opts.length > 0 && question?.correct !== undefined && question?.correct !== null) {
    if (typeof question.correct === 'number') {
      correctIdx = question.correct;
    } else if (typeof question.correct === 'string') {
      const target = stripPrefix(question.correct).trim();
      correctIdx = opts.findIndex((o) => stripPrefix(o).trim() === target);
    }
  }

  let userIdx = -1;
  if (showCorrectAnswer && opts.length > 0 && userAnswer !== undefined && userAnswer !== null) {
    if (typeof userAnswer === 'number' && userAnswer >= 0) {
      userIdx = userAnswer;
    } else if (typeof userAnswer === 'string') {
      const target = stripPrefix(userAnswer).trim();
      userIdx = opts.findIndex((o) => stripPrefix(o).trim() === target);
    }
  }

  const trimmed = text.trim();
  const isOptionalTextReason = reason === 'image';
  const canSubmit = !submitting && (isOptionalTextReason || trimmed.length >= 3);

  const handleSelectReason = (id) => {
    setReason(id);
    if (id === 'wrong_answer' && opts.length > 0) {
      setShowOpts(true);
    }
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const result = await onSubmit(trimmed, reason);
      if (result !== false) {
        setText('');
        setReason('other');
        setExpandQ(false);
        setShowOpts(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSubmit) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const dynamicPlaceholder = t(`objection.placeholders.${reason}`, {
    defaultValue: t('objection.placeholder'),
  });

  const modalNode = (
    <div className="obj-overlay" onClick={safeClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('objection.title')}
        tabIndex={-1}
        className="obj-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobil tutqich chiziqchasi */}
        <div className="obj-grabber" aria-hidden="true"><span /></div>

        {/* ── 1. Qotirilgan Sarlavha ── */}
        <div className="obj-header">
          <div className="obj-header-text">
            <h3 className="obj-title">{t('objection.title')}</h3>
            <p className="obj-subtitle">{t('objection.subtitle')}</p>
          </div>
          <button
            type="button"
            className="obj-close-btn"
            onClick={safeClose}
            disabled={submitting}
            aria-label={t('common.close', 'Yopish')}
          >
            <X size={18} />
          </button>
        </div>

        {/* ── 2. Scroll bo'luvchi Asosiy Qism ── */}
        <div className="obj-body">
          {alreadyReported ? (
            <div className="obj-already-box">
              <div className="obj-already-icon">
                <CheckCircle2 size={28} />
              </div>
              <div className="obj-already-title">{t('objection.alreadySentTitle')}</div>
              <div className="obj-already-desc">{t('objection.alreadySentDesc')}</div>
            </div>
          ) : (
            <>
              {/* Savol va variantlar ixcham kartasi */}
              {rawQ && (
                <div className="obj-q-card">
                  <div className="obj-q-top">
                    <span className="obj-q-badge">{t('objection.questionLabel')}</span>
                    <div className="obj-q-toggles">
                      {opts.length > 0 && (
                        <button
                          type="button"
                          className="obj-q-link"
                          onClick={() => setShowOpts((v) => !v)}
                        >
                          {showOpts ? t('objection.hideOptions') : t('objection.showOptions')}
                          {showOpts ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        </button>
                      )}
                      {isLongQ && (
                        <button
                          type="button"
                          className="obj-q-link"
                          onClick={() => setExpandQ((v) => !v)}
                        >
                          {expandQ ? t('objection.collapseQuestion') : t('objection.expandQuestion')}
                          {expandQ ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className={'obj-q-preview' + (!expandQ && isLongQ ? ' is-clamped' : '')}>
                    {isHtml ? <SafeHtml html={rawQ} /> : rawQ}
                  </div>

                  {showOpts && opts.length > 0 && (
                    <div className="obj-opts-list">
                      {opts.map((opt, idx) => {
                        const isCorr = showCorrectAnswer && idx === correctIdx;
                        const isWrongPick = showCorrectAnswer && idx === userIdx && userIdx !== correctIdx;
                        const optBody = stripPrefix(opt);
                        return (
                          <div
                            key={idx}
                            className={
                              'obj-opt-item'
                              + (isCorr ? ' is-correct' : '')
                              + (isWrongPick ? ' is-wrong' : '')
                            }
                          >
                            <span className="obj-opt-letter">{LETTERS[idx] || idx + 1}</span>
                            <span className="obj-opt-text">
                              {looksLikeHtml(optBody) ? <SafeHtml html={optBody} /> : optBody}
                            </span>
                            {isCorr && <span className="obj-opt-tag is-correct">✓</span>}
                            {isWrongPick && <span className="obj-opt-tag is-wrong">✗</span>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Muammo turi chiplari */}
              <div className="obj-section-label">{t('objection.reasonLabel')}</div>
              <div className="objection-reasons" role="group" aria-label={t('objection.reasonLabel')}>
                {REASONS.map(({ id, Icon }) => {
                  const active = reason === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={'objection-reason' + (active ? ' is-active' : '')}
                      aria-pressed={active}
                      disabled={submitting}
                      onClick={() => handleSelectReason(id)}
                    >
                      <Icon size={14} strokeWidth={2.2} style={{ flexShrink: 0 }} />
                      <span>{t('objection.reasons.' + id)}</span>
                    </button>
                  );
                })}
              </div>

              {/* Izoh yozish maydoni */}
              <div className="obj-field-wrap">
                <label htmlFor="objection-note-input" className="obj-section-label">
                  {t('objection.noteLabel')}
                  {isOptionalTextReason && (
                    <span className="obj-optional-tag"> ({t('objection.optional')})</span>
                  )}
                </label>
                <textarea
                  id="objection-note-input"
                  className="obj-textarea"
                  rows={3}
                  maxLength={1000}
                  placeholder={dynamicPlaceholder}
                  value={text}
                  disabled={submitting}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={handleKeyDown}
                />
                <div className="obj-field-meta">
                  <span className="obj-hint-text">
                    {!isOptionalTextReason && trimmed.length > 0 && trimmed.length < 3
                      ? t('objection.minCharsHint')
                      : ''}
                  </span>
                  <span className="obj-char-count">{text.length}/1000</span>
                </div>
              </div>

              {/* Bildirishnoma haqida ishonch eslatmasi */}
              <div className="obj-assurance">
                <Bell size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{t('objection.notifyPromise')}</span>
              </div>
            </>
          )}
        </div>

        {/* ── 3. Qotirilgan Pastki Tugmalar ── */}
        <div className="obj-footer">
          {alreadyReported ? (
            <button type="button" className="btn btn-primary obj-btn-full" onClick={safeClose}>
              {t('common.close', 'Yopish')}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-outline obj-btn"
                onClick={safeClose}
                disabled={submitting}
              >
                {t('objection.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary obj-btn obj-btn-submit"
                onClick={handleSubmit}
                disabled={!canSubmit}
              >
                {submitting ? (
                  <>
                    <Loader2 size={16} className="obj-spin" />
                    <span>{t('objection.submitting')}</span>
                  </>
                ) : (
                  <>
                    <Send size={15} />
                    <span>{t('objection.submit')}</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
};

export default ObjectionModal;
