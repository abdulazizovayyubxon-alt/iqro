import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Lock, Trash2, LogOut, LifeBuoy, CheckCircle2, Send } from 'lucide-react';
import SettingsSheet from '../shared/SettingsSheet';

/**
 * Hisobni o'chirishni tasdiqlash — UCH BOSQICHLI oqim.
 *
 *   1-bosqich  Nima yo'qolishini ANIQ ko'rsatish + xavfsizroq muqobillar;
 *   2-bosqich  Shaxsni qayta tasdiqlash:
 *              - parolli hisoblar: parolni qayta kiritish (yoki Telegramga o'tish)
 *              - parolsiz Telegram hisoblar: so'nggi 9 daqiqada kirilgan bo'lsa
 *                avtomatik tasdiqlanadi, aks holda Telegram bot orqali 1 bosishda tasdiqlash
 *   3-bosqich  Tasdiq so'zini QO'LDA yozish (tasodifiy bosishni imkonsiz qiladi).
 */
const TOTAL_STEPS = 3;

export default function ConfirmDeleteModal({
  deleting,
  onConfirm,
  onClose,
  isPremium,
  premiumExpire,
  isTelegramAuth = false,
  userPhone = '',
  checkIsRecentAuth = null,
  startTelegramReauth = null,
  pollTelegramVerification = null,
  finishTelegramReauth = null,
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState(1);
  const [authMode, setAuthMode] = useState(() => (isTelegramAuth ? 'telegram' : 'password'));
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');

  // Telegram orqali qayta tasdiqlash holati
  const [tgVerified, setTgVerified] = useState(false);
  const [tgBusy, setTgBusy] = useState(false);
  const [tgWaiting, setTgWaiting] = useState(false);
  const [tgBotUrl, setTgBotUrl] = useState('');
  const pollRef = useRef(null);

  const stopPoll = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => () => stopPoll(), []);

  // 2-bosqichga Telegram rejimida kirilganda so'nggi auth_time yangiligini tekshirish
  useEffect(() => {
    if (step !== 2 || authMode !== 'telegram' || tgVerified) return undefined;
    let cancelled = false;
    stopPoll();
    setTgWaiting(false);
    setError('');
    if (typeof checkIsRecentAuth === 'function') {
      checkIsRecentAuth().then((isRecent) => {
        if (!cancelled && isRecent) setTgVerified(true);
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [step, authMode, tgVerified, checkIsRecentAuth]);

  // Tasdiq so'zi tarjima qilinadi — foydalanuvchi o'z tilida yozadi
  const CONFIRM_WORD = t('modals.deleteConfirmWord');
  const typedOk = typed.trim().toLocaleUpperCase() === CONFIRM_WORD.toLocaleUpperCase();

  const losses = [
    t('modals.deleteLoss1'),
    t('modals.deleteLoss2'),
    t('modals.deleteLoss3'),
    t('modals.deleteLoss4'),
  ];

  const handleStartTelegramReauth = async () => {
    if (!startTelegramReauth || !pollTelegramVerification || !finishTelegramReauth) {
      setError(t('modals.deleteFailed'));
      return;
    }
    setError('');
    setTgBusy(true);
    stopPoll();
    try {
      const startRes = await startTelegramReauth();
      if (!startRes?.ok || !startRes?.token) {
        setError(t('modals.deleteFailed'));
        setTgBusy(false);
        return;
      }
      if (startRes.botUrl) {
        setTgBotUrl(startRes.botUrl);
        if (typeof window !== 'undefined') {
          window.open(startRes.botUrl, '_blank', 'noopener,noreferrer');
        }
      }
      setTgWaiting(true);
      setTgBusy(false);

      const startedAt = Date.now();
      pollRef.current = setInterval(async () => {
        if (Date.now() - startedAt > 5 * 60 * 1000) {
          stopPoll();
          setTgWaiting(false);
          setError(t('modals.deleteFailed'));
          return;
        }
        const pollRes = await pollTelegramVerification(startRes.token);
        if (pollRes?.status === 'verified') {
          stopPoll();
          setTgBusy(true);
          const doneRes = await finishTelegramReauth(startRes.token);
          setTgBusy(false);
          setTgWaiting(false);
          if (doneRes?.success) {
            setTgVerified(true);
            setError('');
          } else {
            setError(t('modals.deleteFailed'));
          }
        } else if (pollRes?.status === 'expired' || pollRes?.status === 'rejected') {
          stopPoll();
          setTgWaiting(false);
          setError(t('modals.deleteFailed'));
        }
      }, 2500);
    } catch {
      setTgBusy(false);
      setTgWaiting(false);
      setError(t('modals.deleteFailed'));
    }
  };

  const handleFinal = async () => {
    setError('');
    const res = await onConfirm(password, { viaTelegram: authMode === 'telegram' });
    // onConfirm xato kodini qaytaradi (parol noto'g'ri / qayta kirish kerak)
    if (res?.error === 'wrong_password') {
      setError(t('modals.deleteWrongPassword'));
      setStep(2);
    } else if (res?.error === 'requires_recent_login') {
      setTgVerified(false);
      setError(t('modals.errRecent'));
      setStep(2);
    } else if (res?.error) {
      setError(t('modals.deleteFailed'));
    }
  };

  const stepTitle = step === 1
    ? t('modals.deleteTitle')
    : step === 2
      ? t('modals.deleteStep2Title')
      : t('modals.deleteStep3Title');

  const stepIcon = step === 2 ? <Lock size={20} /> : step === 3 ? <AlertTriangle size={20} /> : <Trash2 size={20} />;

  const step2Ready = authMode === 'telegram' ? tgVerified : password.length >= 6;

  const footer = step === 1 ? (
    <>
      <button type="button" className="ss-btn is-cta" onClick={() => onClose()}>
        {t('modals.deleteKeepAccount')}
      </button>
      <button type="button" className="ss-btn is-danger" onClick={() => setStep(2)}>
        <Trash2 size={15} />
        {t('modals.deleteStep1Continue')}
      </button>
    </>
  ) : step === 2 ? (
    <>
      <button type="button" className="ss-btn" onClick={() => { stopPoll(); setStep(1); }}>
        {t('modals.deleteBack')}
      </button>
      <button
        type="button"
        className="ss-btn is-danger-solid"
        disabled={!step2Ready}
        onClick={() => { stopPoll(); setStep(3); }}
      >
        {t('modals.deleteStep2Continue')}
      </button>
    </>
  ) : (
    <>
      <button type="button" className="ss-btn" onClick={() => setStep(2)} disabled={deleting}>
        {t('modals.deleteBack')}
      </button>
      <button
        type="button"
        className="ss-btn is-danger-solid"
        disabled={!typedOk || deleting}
        onClick={handleFinal}
      >
        {deleting ? t('modals.deleting') : t('modals.deleteConfirm')}
      </button>
    </>
  );

  return (
    <SettingsSheet
      icon={stepIcon}
      tone={step === 1 ? 'muted' : 'red'}
      title={stepTitle}
      sublabel={t('modals.stepOf', { step, total: TOTAL_STEPS })}
      label={t('modals.deleteTitle')}
      onClose={onClose}
      busy={deleting || tgBusy}
      footer={footer}
    >
      {/* Bosqich ko'rsatkichi */}
      <div className="ss-steps" aria-hidden="true">
        {[1, 2, 3].map(i => <i key={i} className={i <= step ? 'is-on' : ''} />)}
      </div>

      {/* ─── 1-BOSQICH: nima yo'qoladi ─── */}
      {step === 1 && (
        <>
          <p className="ss-p">{t('modals.deleteIntro')}</p>

          <div className="ss-block">
            <div className="ss-block-label">{t('modals.deleteLossTitle')}</div>
            <ul className="ss-ul">
              {losses.map((line, i) => <li key={i}>{line}</li>)}
            </ul>
          </div>

          {/* Faol obuna ogohlantirishi */}
          {isPremium && (
            <div className="ss-warn">
              {premiumExpire
                ? t('modals.deletePremiumWarnDate', { date: new Date(premiumExpire).toLocaleDateString('uz-UZ') })
                : t('modals.deletePremiumWarn')}
            </div>
          )}

          <p className="ss-p ss-p--spaced">{t('modals.deleteAlternatives')}</p>

          <div className="ss-alt-row">
            <button type="button" className="ss-btn ss-btn--sm" onClick={() => onClose('logout')}>
              <LogOut size={14} />
              {t('modals.deleteLogoutInstead')}
            </button>
            <button type="button" className="ss-btn ss-btn--sm" onClick={() => onClose('support')}>
              <LifeBuoy size={14} />
              {t('modals.deleteContactSupport')}
            </button>
          </div>
        </>
      )}

      {/* ─── 2-BOSQICH: shaxsni qayta tasdiqlash ─── */}
      {step === 2 && authMode === 'password' && (
        <>
          <p className="ss-p">{t('modals.deleteStep2Text')}</p>
          <div className="ss-block">
            <div className="pp-field">
              <label htmlFor="sp-del-pass">{t('modals.deletePasswordPlaceholder')}</label>
              <input
                id="sp-del-pass"
                type="password"
                autoComplete="current-password"
                placeholder={t('modals.deletePasswordPlaceholder')}
                value={password}
                onChange={(e) => { setPassword(e.target.value); setError(''); }}
              />
            </div>
            {userPhone && startTelegramReauth && (
              <button
                type="button"
                onClick={() => { setError(''); setAuthMode('telegram'); }}
                style={{
                  background: 'none', border: 'none', padding: '4px 0 0',
                  color: 'var(--accent)', fontSize: 'var(--fs-caption)', fontWeight: 700,
                  cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                }}
              >
                {t('modals.deleteTgSwitchBtn', 'Parolni eslamayman — Telegram orqali tasdiqlash')}
              </button>
            )}
            {error && <div className="ss-note is-error" role="alert">{error}</div>}
          </div>
        </>
      )}

      {step === 2 && authMode === 'telegram' && (
        <>
          {tgVerified ? (
            <div className="ss-block" style={{
              padding: '14px', borderRadius: 12,
              background: 'var(--green-bg)', border: '1px solid var(--green)',
              display: 'flex', alignItems: 'flex-start', gap: 10,
            }}>
              <CheckCircle2 size={20} style={{ color: 'var(--green)', flexShrink: 0, marginTop: 2 }} />
              <div>
                <div style={{ fontSize: 'var(--fs-md)', fontWeight: 800, color: 'var(--text)' }}>
                  {t('modals.deleteTgVerifiedTitle', 'Shaxsingiz tasdiqlangan')}
                </div>
                <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text2)', marginTop: 3, lineHeight: 1.45 }}>
                  {t('modals.deleteTgVerifiedDesc', "Oxirgi kirishingiz faol. Keyingi bosqichga o'tishingiz mumkin.")}
                </div>
              </div>
            </div>
          ) : (
            <div className="ss-block">
              <p className="ss-p" style={{ marginBottom: 10 }}>
                {t('modals.deleteTgNeedText', "Xavfsizlik uchun Telegram botimiz orqali hisobingiz egaligini tasdiqlang.")}
              </p>
              <button
                type="button"
                className="ss-btn is-cta"
                onClick={handleStartTelegramReauth}
                disabled={tgBusy}
                style={{ width: '100%' }}
              >
                <Send size={16} />
                {tgWaiting
                  ? t('modals.deleteTgWaiting', 'Telegram tasdiqlashi kutilmoqda…')
                  : t('modals.deleteTgStartBtn', 'Telegram orqali tasdiqlash')}
              </button>
              {tgWaiting && tgBotUrl && (
                <a
                  href={tgBotUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ss-note is-accent"
                  style={{ display: 'inline-block', marginTop: 8 }}
                >
                  {t('modals.deleteTgReopen', 'Bot ochilmagan bo‘lsa, bu yerga bosing →')}
                </a>
              )}
              {!isTelegramAuth && (
                <button
                  type="button"
                  onClick={() => { stopPoll(); setTgWaiting(false); setError(''); setAuthMode('password'); }}
                  style={{
                    background: 'none', border: 'none', padding: '8px 0 0',
                    color: 'var(--text3)', fontSize: 'var(--fs-caption)', fontWeight: 600,
                    cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                  }}
                >
                  {t('modals.deletePassSwitchBtn', 'Parol bilan tasdiqlashga qaytish')}
                </button>
              )}
            </div>
          )}
          {error && <div className="ss-note is-error" role="alert" style={{ marginTop: 10 }}>{error}</div>}
        </>
      )}

      {/* ─── 3-BOSQICH: tasdiq so'zini yozish ─── */}
      {step === 3 && (
        <>
          <p className="ss-p">{t('modals.deleteStep3Text')}</p>
          <div className="ss-block">
            <div className="ss-word">{CONFIRM_WORD}</div>
            <div className="pp-field">
              <input
                type="text"
                className="ss-input-center"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-label={CONFIRM_WORD}
                placeholder={t('modals.deleteTypePlaceholder')}
                value={typed}
                onChange={(e) => { setTyped(e.target.value); setError(''); }}
              />
            </div>
            {error && <div className="ss-note is-error" role="alert">{error}</div>}
          </div>
        </>
      )}
    </SettingsSheet>
  );
}
