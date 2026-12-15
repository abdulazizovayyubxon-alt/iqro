import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyRound, Eye, EyeOff, Send, LogOut } from 'lucide-react';
import SettingsSheet from '../shared/SettingsSheet';
import { validatePassword } from '../../utils/passwordPolicy';

/**
 * Parolni o'zgartirish / Zaxira parol o'rnatish — barcha forma holati shu komponent ichida.
 */
export default function PasswordModal({
  changePassword,
  showToast,
  onClose,
  isTelegramAuth = false,
  userPhone = '',
  startTelegramReauth = null,
  pollTelegramVerification = null,
  finishTelegramReauth = null,
  onRelogin = null,
}) {
  const { t } = useTranslation();
  const [newPassword, setNewPassword] = useState('');
  const [newPassword2, setNewPassword2] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [changingPass, setChangingPass] = useState(false);
  const [passError, setPassError] = useState('');
  const [needsRecentLogin, setNeedsRecentLogin] = useState(false);
  const [tgWaiting, setTgWaiting] = useState(false);
  const pollRef = useRef(null);

  const stopPoll = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => () => stopPoll(), []);

  const handleChangePassword = async () => {
    const policyError = validatePassword(newPassword);
    if (policyError) {
      setPassError(policyError);
      return;
    }
    if (newPassword !== newPassword2) {
      setPassError(t('modals.errMismatch'));
      return;
    }
    setChangingPass(true);
    setPassError('');
    setNeedsRecentLogin(false);
    const result = await changePassword(newPassword);
    setChangingPass(false);

    if (result.success) {
      showToast(t('modals.passSuccess'), 'success');
      onClose();
    } else {
      switch (result.error) {
        case 'weak_password':
          setPassError(t('modals.errWeak'));
          break;
        case 'requires_recent_login':
          setNeedsRecentLogin(true);
          setPassError(t('modals.errRecent'));
          break;
        default:
          setPassError(t('modals.errGeneric'));
      }
    }
  };

  const handleTelegramReauthAndSave = async () => {
    if (!startTelegramReauth || !pollTelegramVerification || !finishTelegramReauth) return;
    setChangingPass(true);
    setPassError('');
    stopPoll();
    try {
      const startRes = await startTelegramReauth();
      if (!startRes?.ok || !startRes?.token) {
        setChangingPass(false);
        setPassError(t('modals.errGeneric'));
        return;
      }
      if (startRes.botUrl && typeof window !== 'undefined') {
        window.open(startRes.botUrl, '_blank', 'noopener,noreferrer');
      }
      setTgWaiting(true);
      setChangingPass(false);

      const startedAt = Date.now();
      pollRef.current = setInterval(async () => {
        if (Date.now() - startedAt > 5 * 60 * 1000) {
          stopPoll();
          setTgWaiting(false);
          setPassError(t('modals.errGeneric'));
          return;
        }
        const pollRes = await pollTelegramVerification(startRes.token);
        if (pollRes?.status === 'verified') {
          stopPoll();
          setChangingPass(true);
          setTgWaiting(false);
          const doneRes = await finishTelegramReauth(startRes.token);
          if (doneRes?.success) {
            const retryRes = await changePassword(newPassword);
            setChangingPass(false);
            if (retryRes?.success) {
              showToast(t('modals.passSuccess'), 'success');
              onClose();
              return;
            }
          }
          setChangingPass(false);
          setPassError(t('modals.errGeneric'));
        } else if (pollRes?.status === 'expired' || pollRes?.status === 'rejected') {
          stopPoll();
          setTgWaiting(false);
          setPassError(t('modals.errGeneric'));
        }
      }, 2500);
    } catch {
      setChangingPass(false);
      setTgWaiting(false);
      setPassError(t('modals.errGeneric'));
    }
  };

  // ATAYLAB komponent EMAS, balki JSX qaytaruvchi funksiya: fokus sakramasligi uchun.
  const eyeBtn = () => (
    <button
      type="button"
      className="ss-eye"
      onClick={() => setShowNewPass(p => !p)}
      aria-label={t(showNewPass ? 'modals.passHide' : 'modals.passShow')}
    >
      {showNewPass ? <EyeOff size={18} /> : <Eye size={18} />}
    </button>
  );

  return (
    <SettingsSheet
      icon={<KeyRound size={20} />}
      title={isTelegramAuth ? t('modals.passBackupTitle', "Zaxira parol o'rnatish") : t('modals.passTitle')}
      sublabel={t('modals.passHint')}
      onClose={onClose}
      busy={changingPass}
      footer={
        <>
          <button type="button" className="ss-btn" onClick={() => { stopPoll(); onClose(); }} disabled={changingPass}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="ss-btn is-cta"
            onClick={handleChangePassword}
            disabled={changingPass}
          >
            {changingPass ? t('modals.passSaving') : t('modals.passSave')}
          </button>
        </>
      }
    >
      <p className="ss-p">
        {isTelegramAuth
          ? t('modals.passBackupDesc', "Telegram orqali kirish doim ishlaydi. Xohlasangiz Telegramsiz kirish uchun zaxira parol ham o'rnatishingiz mumkin.")
          : t('modals.passDesc')}
      </p>

      <div className="ss-block">
        <div className="pp-field">
          <label htmlFor="sp-pass-new">{t('modals.passNewLabel')}</label>
          <div className="ss-input-wrap">
            <input
              id="sp-pass-new"
              type={showNewPass ? 'text' : 'password'}
              autoComplete="new-password"
              value={newPassword}
              onChange={e => { setPassError(''); setNeedsRecentLogin(false); setNewPassword(e.target.value); }}
              placeholder={t('modals.passNewPh')}
            />
            {eyeBtn()}
          </div>
        </div>

        <div className="pp-field">
          <label htmlFor="sp-pass-repeat">{t('modals.passRepeatLabel')}</label>
          <div className="ss-input-wrap">
            <input
              id="sp-pass-repeat"
              type={showNewPass ? 'text' : 'password'}
              autoComplete="new-password"
              value={newPassword2}
              onChange={e => { setPassError(''); setNeedsRecentLogin(false); setNewPassword2(e.target.value); }}
              placeholder={t('modals.passRepeatPh')}
              onKeyDown={e => e.key === 'Enter' && handleChangePassword()}
            />
            {eyeBtn()}
          </div>
        </div>

        {/* Xato maydonlar OSTIDA */}
        {passError && (
          <div className="ss-note is-error" role="alert">{passError}</div>
        )}

        {needsRecentLogin && (
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {userPhone && startTelegramReauth ? (
              <button
                type="button"
                className="ss-btn is-cta ss-btn--sm"
                onClick={handleTelegramReauthAndSave}
                disabled={changingPass}
              >
                <Send size={15} />
                {tgWaiting
                  ? t('modals.deleteTgWaiting', 'Telegram tasdiqlashi kutilmoqda…')
                  : t('modals.passTgVerifyAndSave', 'Telegram orqali tasdiqlab saqlash')}
              </button>
            ) : null}
            {typeof onRelogin === 'function' && (
              <button
                type="button"
                className="ss-btn ss-btn--sm"
                onClick={() => { stopPoll(); onClose(); onRelogin(); }}
              >
                <LogOut size={15} />
                {t('modals.passReloginBtn', 'Hisobdan chiqib qayta kirish')}
              </button>
            )}
          </div>
        )}
      </div>
    </SettingsSheet>
  );
}
