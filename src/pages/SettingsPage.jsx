/**
 * SettingsPage.jsx — Sozlamalar sahifasi (/settings)
 * Bo'limlar: Ko'rinish, Hisob, O'rganish, Ilova, Ma'lumot, Hisob amallari.
 */
import React, { useState, useEffect, useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowLeft, Moon, Sun, BookOpen, BookMarked, Type, Edit3, LogOut,
  ChevronRight, ArrowUpRight, Shield, Download, Brain, KeyRound, Crown,
  Receipt, FileText, Bell, Languages, MessageCircle, Info, Trash2,
  Smartphone, Activity, AlertCircle, CalendarDays, CalendarClock,
  Calendar, RefreshCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { AppContext } from '../context/AppContext';
import { ToastContext } from '../context/ToastContext';
import { PWAContext } from '../context/PWAContext';
import { db, auth } from '../firebase';
import { doc, setDoc } from 'firebase/firestore';
import { updateProfile, reauthenticateWithCredential, EmailAuthProvider } from 'firebase/auth';
import { APP_VERSION, SUPPORT_URL } from '../config';
import { enablePush, pushPermission } from '../services/push';
import { isCountdownEnabled, COUNTDOWN_KEY, COUNTDOWN_EVENT } from '../utils/examDate';
import { buildUserSearchTokens } from '../utils/userSearch';
import { ageFromBirthDate } from '../utils/age';
import { getOrCreateDeviceId } from '../utils/phone';
import { isVibrationEnabled, setVibrationEnabled, vibrate } from '../utils/haptics';
import { useExamCountdown } from '../hooks/useExamDaysLeft';
import { useAppUpdate } from '../hooks/useAppUpdate';
import { writeContract } from '../services/studyContract';
import { useModalBackButton } from '../components/profile/useModalBackButton';
import SettingsSheet from '../components/shared/SettingsSheet';
import ExamDateModal from '../components/ExamDateModal';
import EditProfileModal from '../components/profile/EditProfileModal';
import PasswordModal from '../components/profile/PasswordModal';
import RepetitionModal from '../components/profile/RepetitionModal';
import GuideModal from '../components/profile/GuideModal';
import PrivacyModal from '../components/profile/PrivacyModal';
import ConfirmLogoutModal from '../components/profile/ConfirmLogoutModal';
import BrandLogo from '../components/shared/BrandLogo';
import ConfirmDeleteModal from '../components/profile/ConfirmDeleteModal';
import './ProfilePage.css';

const FONT_SCALES = [
  { label: 'S', value: 0.9 },
  { label: 'M', value: 1 },
  { label: 'L', value: 1.1 },
  { label: 'XL', value: 1.25 },
];

function RowIcon({ tone = 'accent', children }) {
  return <div className={`pp-menu-icon${tone === 'accent' ? '' : ` is-${tone}`}`}>{children}</div>;
}

function RowText({ label, sublabel, labelTone, sublabelTone }) {
  if (!sublabel) {
    return <span className={`pp-menu-label${labelTone ? ` is-${labelTone}` : ''}`}>{label}</span>;
  }
  return (
    <div className="pp-menu-text">
      <span className={`pp-menu-label${labelTone ? ` is-${labelTone}` : ''}`}>{label}</span>
      <span className={`pp-menu-sublabel${sublabelTone ? ` is-${sublabelTone}` : ''}`}>{sublabel}</span>
    </div>
  );
}

function ActionRow({ icon, tone, label, sublabel, labelTone, sublabelTone, right, danger, external, onClick, disabled }) {
  const Arrow = external ? ArrowUpRight : ChevronRight;
  return (
    <button className={`pp-menu-item${danger ? ' danger' : ''}`} onClick={onClick} disabled={disabled}>
      <RowIcon tone={tone}>{icon}</RowIcon>
      <RowText label={label} sublabel={sublabel} labelTone={labelTone} sublabelTone={sublabelTone} />
      {right ?? <Arrow size={18} className={`pp-menu-arrow${external ? ' is-external' : ''}`} />}
    </button>
  );
}

function ChoiceRow({ icon, tone, label, sublabel, options, value, onSelect }) {
  return (
    <div className="pp-menu-item sp-row--choice">
      <div className="sp-row-head">
        <RowIcon tone={tone}>{icon}</RowIcon>
        <RowText label={label} sublabel={sublabel} />
      </div>
      <div className="pp-segment-container" role="group" aria-label={label}>
        {options.map(opt => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onSelect(opt.id)}
            aria-pressed={value === opt.id}
            className={`pp-segment-btn ${value === opt.id ? 'active' : ''}`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function SwitchRow({ icon, tone, label, sublabel, checked, onToggle }) {
  return (
    <div className="pp-menu-item">
      <RowIcon tone={tone}>{icon}</RowIcon>
      <RowText label={label} sublabel={sublabel} />
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onToggle}
        className={`sp-switch${checked ? ' on' : ''}`}
      />
    </div>
  );
}

export default function SettingsPage({ theme, toggleTheme }) {
  const { t, i18n } = useTranslation();
  const {
    user,
    userDoc,
    logout,
    changePassword,
    updateUserData,
    startTelegramVerification,
    pollTelegramVerification,
    completeTelegramPasswordlessAuth,
  } = useAuth();
  const { state, updateState } = useContext(AppContext);
  const { showToast } = useContext(ToastContext);
  const { isInstallable, installApp } = useContext(PWAContext);
  const navigate = useNavigate();
  const exam = useExamCountdown();
  const { updateReady, applyUpdate, applying } = useAppUpdate();

  // Modal holatlari
  const [showEdit, setShowEdit] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [showRepetitionModal, setShowRepetitionModal] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showExamDateModal, setShowExamDateModal] = useState(false);
  const [showDevicesModal, setShowDevicesModal] = useState(false);
  const [removingDeviceId, setRemovingDeviceId] = useState(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', age: '', gender: '', birthDate: '', subject: '', teacherCategory: '' });
  const [saving, setSaving] = useState(false);

  // Push bildirishnomalar holati
  const [pushStatus, setPushStatus] = useState(() => pushPermission());
  const [pushBusy, setPushBusy] = useState(false);

  const handleEnablePush = async () => {
    if (pushStatus === 'denied') { showToast(t('settings.toasts.pushBlocked'), 'error'); return; }
    setPushBusy(true);
    const res = await enablePush(user);
    setPushBusy(false);
    setPushStatus(pushPermission());
    if (res.ok) showToast(t('settings.toasts.pushEnabled'), 'success');
    else if (res.reason === 'no_vapid') showToast(t('settings.toasts.pushNoVapid'), 'info');
    else if (res.reason === 'denied') showToast(t('settings.toasts.pushDenied'), 'error');
    else if (res.reason === 'unsupported') showToast(t('settings.toasts.pushUnsupported'), 'error');
    else showToast(t('settings.toasts.pushError') + (res.detail ? ` (${res.detail})` : ''), 'error');
  };

  const [dailyReminder, setDailyReminder] = useState(true);
  const [billingNotify, setBillingNotify] = useState(true);

  useEffect(() => {
    if (!userDoc) return;
    setDailyReminder(userDoc.dailyReminder !== false);
    setBillingNotify(userDoc.billingNotifyOptOut !== true);
  }, [userDoc]);

  const toggleDailyReminder = async () => {
    const next = !dailyReminder;
    setDailyReminder(next);
    try {
      await setDoc(doc(db, 'users', user.uid), { dailyReminder: next }, { merge: true });
      showToast(next ? t('settings.toasts.reminderOn') : t('settings.toasts.reminderOff'), 'success');
    } catch {
      setDailyReminder(!next);
      showToast(t('settings.toasts.pushError'), 'error');
    }
  };

  const toggleBillingNotify = async () => {
    const next = !billingNotify;
    setBillingNotify(next);
    try {
      await setDoc(doc(db, 'users', user.uid), { billingNotifyOptOut: !next }, { merge: true });
      showToast(next ? t('settings.toasts.billingNotifyOn') : t('settings.toasts.billingNotifyOff'), 'success');
    } catch {
      setBillingNotify(!next);
      showToast(t('settings.toasts.pushError'), 'error');
    }
  };

  const [fontScale, setFontScale] = useState(() => {
    const saved = parseFloat(localStorage.getItem('zehin-font-scale') || localStorage.getItem('iqro-font-scale'));
    return saved && saved >= 0.8 && saved <= 1.5 ? saved : 1;
  });
  const applyFontScale = (v) => {
    setFontScale(v);
    localStorage.setItem('zehin-font-scale', String(v));
    localStorage.removeItem('iqro-font-scale');
    document.documentElement.style.setProperty('--fs-scale', String(v));
  };

  const [countdownOn, setCountdownOn] = useState(() => isCountdownEnabled());
  const toggleCountdown = () => {
    const next = !countdownOn;
    setCountdownOn(next);
    localStorage.setItem(COUNTDOWN_KEY, next ? 'on' : 'off');
    window.dispatchEvent(new Event(COUNTDOWN_EVENT));
    showToast(next ? t('settings.countdownOn') : t('settings.countdownOff'), 'success');
  };

  // Vibratsiya sozlamasi — yagona manba utils/haptics.js
  const [vibrationOn, setVibrationOn] = useState(() => isVibrationEnabled());
  const toggleVibration = () => {
    const newVal = !vibrationOn;
    setVibrationOn(newVal);
    setVibrationEnabled(newVal);
    if (newVal) vibrate(25);
    showToast(newVal ? t('settings.vibrationOn') : t('settings.vibrationOff'), 'success');
  };

  // Android "orqaga" tugmasi modallarni yopadi
  const anyModalOpen = showEdit || showPasswordModal || showRepetitionModal
    || showGuideModal || showPrivacy || showLogoutConfirm || showDeleteConfirm
    || showExamDateModal || showDevicesModal;
  useModalBackButton(anyModalOpen, () => {
    setShowEdit(false);
    setShowPasswordModal(false);
    setShowRepetitionModal(false);
    setShowGuideModal(false);
    setShowPrivacy(false);
    setShowLogoutConfirm(false);
    setShowDeleteConfirm(false);
    setShowExamDateModal(false);
    setShowDevicesModal(false);
  });

  // Profil ma'lumotlari (tahrir formasi uchun)
  useEffect(() => {
    if (!user || !userDoc) return;
    const d = userDoc;
    const dn = d.displayName || user.displayName || '';
    setEditForm({
      firstName: d.firstName ?? (dn.split(' ')[0] || ''),
      lastName: d.lastName ?? (dn.split(' ').slice(1).join(' ') || ''),
      age: d.age || '',
      gender: d.gender || '',
      birthDate: d.birthDate || '',
      subject: d.subject || '',
      teacherCategory: d.teacherCategory || '',
    });
  }, [user, userDoc]);

  if (!user) return null;

  const isTelegramAuth = userDoc?.authMethod === 'telegram';
  const userPhone = userDoc?.phone || user?.phoneNumber || ((user?.email && /^\d{9,15}@/.test(user.email)) ? user.email.split('@')[0] : '');
  const hasPushToken = Array.isArray(userDoc?.fcmTokens) && userDoc.fcmTokens.length > 0;
  const pushHealthy = pushStatus === 'granted' && hasPushToken;
  const pushNeedsToken = pushStatus === 'granted' && !hasPushToken;
  const activeDevices = Array.isArray(userDoc?.activeDevices) ? userDoc.activeDevices : [];
  const currentDeviceId = getOrCreateDeviceId();

  const checkIsRecentAuth = async () => {
    try {
      const current = auth.currentUser;
      if (!current) return false;
      const res = await current.getIdTokenResult();
      const authTime = Number(res?.claims?.auth_time || 0);
      return authTime > 0 && (Math.floor(Date.now() / 1000) - authTime) < 540;
    } catch {
      return false;
    }
  };

  const startTelegramReauth = async () => {
    if (!userPhone) return { ok: false, error: 'no_phone' };
    return startTelegramVerification(userPhone, 'auth', userDoc?.displayName || user?.displayName || '');
  };

  const finishTelegramReauth = async (token) => {
    return completeTelegramPasswordlessAuth({ token, name: userDoc?.displayName || user?.displayName || '' });
  };

  const handleSave = async () => {
    const displayName = `${editForm.firstName || ''} ${editForm.lastName || ''}`.trim();
    if (!displayName) {
      showToast(t('modals.errNameRequired', 'Ismingizni kiriting'), 'error');
      return;
    }
    setSaving(true);
    try {
      await setDoc(doc(db, 'users', user.uid), {
        displayName,
        firstName: editForm.firstName || '',
        lastName: editForm.lastName || '',
        age: ageFromBirthDate(editForm.birthDate) ?? '',
        gender: editForm.gender || '',
        birthDate: editForm.birthDate || '',
        subject: editForm.subject || '',
        teacherCategory: editForm.teacherCategory || '',
        searchTokens: buildUserSearchTokens({
          displayName, email: userDoc?.email || user.email, shortId: userDoc?.shortId,
        }),
      }, { merge: true });
      if (displayName && auth.currentUser) {
        try { await updateProfile(auth.currentUser, { displayName }); } catch (e) { console.warn('updateProfile:', e); }
      }
      updateUserData({
        ...(displayName ? { displayName } : {}),
        firstName: editForm.firstName || '',
        lastName: editForm.lastName || '',
        gender: editForm.gender || '',
        birthDate: editForm.birthDate || '',
        subject: editForm.subject || '',
        teacherCategory: editForm.teacherCategory || '',
      });
      if (editForm.subject && editForm.subject !== 'multi' && editForm.subject !== state.activeCategory) {
        updateState({ activeCategory: editForm.subject, topicId: -1 });
      }
      writeContract({ toifa: editForm.teacherCategory || null }, user.uid);
      showToast(t('profile.profileSaved'), 'success');
      setShowEdit(false);
    } catch (e) {
      showToast(t('settings.toasts.generalError'), 'error');
    }
    setSaving(false);
  };

  const handleLogout = async () => {
    try { await logout(); navigate('/'); } catch { showToast(t('settings.toasts.logoutError'), 'error'); }
  };

  const handleDeleteAccount = async (password, opts = {}) => {
    if (deleting) return { error: 'busy' };
    setDeleting(true);
    try {
      const current = auth.currentUser;
      if (!current) return { error: 'not_signed_in' };

      // ── 1. Qayta autentifikatsiya (parolli hisoblarda; Telegram auth_time serverda tekshiriladi) ──
      if (!opts?.viaTelegram) {
        try {
          const credential = EmailAuthProvider.credential(current.email, password);
          await reauthenticateWithCredential(current, credential);
        } catch (e) {
          if (
            e.code === 'auth/wrong-password' ||
            e.code === 'auth/invalid-credential' ||
            e.code === 'auth/invalid-login-credentials'
          ) {
            return { error: 'wrong_password' };
          }
          if (e.code === 'auth/too-many-requests') {
            showToast(t('settings.toasts.deleteAccountTooMany'), 'error');
            return { error: 'too_many' };
          }
          throw e;
        }
      }

      // ── 2. Serverda to'liq tozalash ──
      const idToken = await current.getIdToken(true);
      const res = await fetch('/api/notify-admin?action=delete-me', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({}),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error('api_unavailable');
      }
      const data = await res.json();
      if (res.status === 401 && data?.error === 'requires_recent_login') {
        return { error: 'requires_recent_login' };
      }
      if (!res.ok || !data.ok) throw new Error(data.error || `http_${res.status}`);

      // ── 3. Lokal izlarni tozalash ──
      try {
        localStorage.removeItem(`iqro_state_${user.uid}`);
        localStorage.removeItem(`iqro_onboarding_${user.uid}`);
        localStorage.removeItem(`zehin_exam_guide_seen_v2_${user.uid}`);
        localStorage.removeItem(`zehin_exam_banner_snooze_${user.uid}`);
        localStorage.removeItem(`zehin_dismissed_ref_banner_${user.uid}`);
      } catch { /* ignore */ }
      await logout().catch(() => {});
      showToast(t('settings.toasts.deleteAccountSuccess'), 'success');
      navigate('/');
      return {};
    } catch (e) {
      console.error('Hisobni o\'chirish xatosi:', e);
      showToast(t('settings.toasts.deleteAccountError'), 'error');
      return { error: 'failed' };
    } finally {
      setDeleting(false);
    }
  };

  const handleRemoveDevice = async (deviceId) => {
    if (!deviceId || removingDeviceId) return;
    setRemovingDeviceId(deviceId);
    try {
      const current = auth.currentUser;
      const idToken = await current?.getIdToken?.();
      if (!idToken) throw new Error('no_token');
      const res = await fetch('/api/check-user?action=remove-device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'failed');
      updateUserData({ activeDevices: activeDevices.filter((d) => d && d.id !== deviceId) });
      showToast(t('settings.devicesRemoved', 'Qurilma chiqarildi'), 'success');
    } catch {
      showToast(t('settings.toasts.generalError'), 'error');
    } finally {
      setRemovingDeviceId(null);
    }
  };

  const handleCheckUpdate = async () => {
    if (updateReady) {
      applyUpdate();
      return;
    }
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.update();
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            setTimeout(() => window.location.reload(), 600);
            return;
          }
        }
      }
      showToast(t('settings.upToDate', "Eng so'nggi versiyadasiz ✓"), 'success');
    } catch {
      showToast(t('settings.upToDate', "Eng so'nggi versiyadasiz ✓"), 'info');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const activeLang = i18n.resolvedLanguage || i18n.language;
  const dateLocale = activeLang === 'ru' ? 'ru-RU' : activeLang === 'en' ? 'en-US' : 'uz-UZ';

  return (
    <motion.div className="pp" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
      {/* ═══ SARLAVHA ═══ */}
      <div className="sp-head">
        <button
          onClick={() => navigate('/dashboard')}
          aria-label={t('settings.back')}
          className="pp-back-btn"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="sp-head-text">
          <h1 className="sp-title">{t('settings.title')}</h1>
          <div className="sp-subtitle">{user.displayName || t('settings.userFallback')}</div>
        </div>
      </div>

      {/* ═══ YORDAM VA ALOQA ═══ */}
      <div className="pp-support-card">
        <div className="pp-support-icon">
          <MessageCircle size={22} />
        </div>
        <div className="pp-support-body">
          <div className="pp-support-title">{t('settings.helpTitle')}</div>
          <div className="pp-support-text">{t('settings.helpText')}</div>
        </div>
        <button onClick={() => window.open(SUPPORT_URL, '_blank')} className="pp-support-btn">
          {t('settings.helpCta')}
        </button>
      </div>

      <div className="sp-sections">
        {/* ═══ KO'RINISH ═══ */}
        <section className="sp-section">
          <div className="pp-section-label">{t('settings.sections.appearance')}</div>
          <div className="pp-group">
            <ChoiceRow
              icon={<Languages size={20} />}
              label={t('lang.label')}
              value={activeLang}
              onSelect={(id) => {
                i18n.changeLanguage(id);
                if (user?.uid && hasPushToken) {
                  setDoc(doc(db, 'users', user.uid), { pushLang: id }, { merge: true }).catch(() => {});
                }
              }}
              options={[
                { id: 'uz', label: "O'zbekcha" },
                { id: 'ru', label: 'Русский' },
                { id: 'en', label: 'English' },
              ]}
            />

            <ChoiceRow
              icon={theme === 'dark' ? <Moon size={20} /> : theme === 'sepia' ? <BookOpen size={20} /> : <Sun size={20} />}
              label={t('settings.themeMode')}
              value={theme}
              onSelect={toggleTheme}
              options={['light', 'sepia', 'dark'].map(id => ({ id, label: t(`theme.${id}`) }))}
            />

            <ChoiceRow
              icon={<Type size={20} />}
              label={t('settings.fontSize')}
              sublabel={t('settings.fontSizeHint')}
              value={fontScale}
              onSelect={applyFontScale}
              options={FONT_SCALES.map(f => ({ id: f.value, label: f.label }))}
            />

            <SwitchRow
              icon={<CalendarDays size={20} />}
              label={t('settings.examCountdown')}
              sublabel={t('settings.examCountdownHint')}
              checked={countdownOn}
              onToggle={toggleCountdown}
            />

            <ActionRow
              icon={<Calendar size={20} />}
              label={t('settings.examDate', 'Imtihon sanasi')}
              sublabel={exam.hasDate
                ? (exam.isToday ? t('exam.today') : t('exam.daysLeft', { count: exam.daysLeft }))
                : t('settings.examDateNotSet', 'Belgilanmagan')}
              onClick={() => setShowExamDateModal(true)}
            />
          </div>
        </section>

        {/* ═══ HISOB ═══ */}
        <section className="sp-section">
          <div className="pp-section-label">{t('settings.sections.account')}</div>
          <div className="pp-group">
            <ActionRow
              icon={<Edit3 size={20} />}
              label={t('settings.editProfile')}
              onClick={() => setShowEdit(true)}
            />
            <ActionRow
              icon={<KeyRound size={20} />}
              label={isTelegramAuth
                ? t('settings.setBackupPassword', "Zaxira parol o'rnatish")
                : t('settings.changePassword')}
              sublabel={isTelegramAuth
                ? t('settings.setBackupPasswordHint', 'Telegramsiz ham kirish uchun ixtiyoriy')
                : undefined}
              onClick={() => setShowPasswordModal(true)}
            />
            <ActionRow
              icon={<Smartphone size={20} />}
              label={t('settings.devices', 'Faol qurilmalar')}
              sublabel={t('settings.devicesCount', {
                count: activeDevices.length,
                max: 2,
                defaultValue: '{{count}} / {{max}} ta qurilma faol',
              })}
              onClick={() => setShowDevicesModal(true)}
            />
            <ActionRow
              icon={<Crown size={20} />}
              tone="amber"
              label={t('settings.premium')}
              sublabel={user.isTruePremium
                ? (user.premiumExpire
                    ? t('settings.premiumActiveUntil', { date: new Date(user.premiumExpire).toLocaleDateString(dateLocale) })
                    : t('settings.premiumUnlimited'))
                : t('settings.premiumHint')}
              sublabelTone={user.isTruePremium ? 'green' : undefined}
              external
              onClick={() => navigate('/premium')}
            />
          </div>
        </section>

        {/* ═══ O'RGANISH ═══ */}
        <section className="sp-section">
          <div className="pp-section-label">{t('settings.sections.learning')}</div>
          <div className="pp-group">
            <ActionRow
              icon={<Activity size={20} />}
              label={t('settings.analysis')}
              sublabel={t('settings.analysisHint')}
              external
              onClick={() => navigate('/analysis')}
            />

            <ActionRow
              icon={<AlertCircle size={20} />}
              tone="red"
              label={t('settings.errors')}
              sublabel={t('settings.errorsHint')}
              external
              onClick={() => navigate('/errors')}
            />

            <ActionRow
              icon={<Brain size={20} />}
              label={t('settings.smartReview')}
              onClick={() => setShowRepetitionModal(true)}
            />

            <ActionRow
              icon={<Bell size={20} />}
              label={t('settings.push')}
              sublabel={pushHealthy ? t('settings.pushOn')
                : pushNeedsToken ? t('settings.pushReconnectHint', 'Ruxsat berilgan, lekin ulanish yakunlanmagan — qayta ulash uchun bosing')
                : pushStatus === 'denied' ? t('settings.pushBlocked')
                : t('settings.pushHint')}
              onClick={handleEnablePush}
              disabled={pushBusy}
              right={
                <span className={`sp-pill${pushHealthy ? ' is-on' : pushStatus === 'denied' ? ' is-off' : ''}`}>
                  {pushBusy ? '…'
                    : pushHealthy ? t('settings.pushEnabled')
                    : pushNeedsToken ? t('settings.pushReconnect', 'Qayta ulash')
                    : t('settings.pushEnable')}
                </span>
              }
            />

            {pushHealthy && (
              <SwitchRow
                icon={<CalendarClock size={20} />}
                label={t('settings.dailyReminder')}
                sublabel={t('settings.dailyReminderHint')}
                checked={dailyReminder}
                onToggle={toggleDailyReminder}
              />
            )}

            <SwitchRow
              icon={<Receipt size={20} />}
              label={t('settings.billingNotify')}
              sublabel={t('settings.billingNotifyHint')}
              checked={billingNotify}
              onToggle={toggleBillingNotify}
            />
          </div>
        </section>

        {/* ═══ ILOVA ═══ */}
        <section className="sp-section">
          <div className="pp-section-label">{t('settings.sections.app')}</div>
          <div className="pp-group">
            {isInstallable && (
              <ActionRow
                icon={<Download size={20} />}
                label={t('settings.installPWA')}
                onClick={installApp}
              />
            )}
            <SwitchRow
              icon={<Smartphone size={20} />}
              label={t('settings.vibration')}
              sublabel={t('settings.vibrationHint')}
              checked={vibrationOn}
              onToggle={toggleVibration}
            />
            <ActionRow
              icon={<BookMarked size={20} />}
              label={t('settings.guide')}
              onClick={() => setShowGuideModal(true)}
            />
            <ActionRow
              icon={<RefreshCw size={20} />}
              tone={updateReady ? 'amber' : 'accent'}
              label={updateReady
                ? t('settings.updateReady', 'Yangi versiya tayyor')
                : t('settings.checkUpdate', 'Ilovani yangilash')}
              sublabel={updateReady
                ? t('settings.updateReadyHint', 'Ilovani yangilash uchun bosing')
                : t('settings.checkUpdateHint', 'Yangi savollar va yangilanishlarni tekshirish')}
              disabled={applying || checkingUpdate}
              onClick={handleCheckUpdate}
            />
          </div>
        </section>

        {/* ═══ MA'LUMOT VA HUQUQIY ═══ */}
        <section className="sp-section">
          <div className="pp-section-label">{t('settings.sections.info')}</div>
          <div className="pp-group">
            <ActionRow
              icon={<Shield size={20} />}
              label={t('settings.privacy')}
              onClick={() => setShowPrivacy(true)}
            />
            <ActionRow
              icon={<FileText size={20} />}
              label={t('settings.terms')}
              external
              onClick={() => navigate('/terms')}
            />
            <ActionRow
              icon={<Info size={20} />}
              label={t('settings.about')}
              sublabel={t('settings.aboutHint')}
              external
              onClick={() => navigate('/about')}
            />
          </div>
        </section>

        {/* ═══ HISOB AMALLARI ═══ */}
        <section className="sp-section">
          <div className="pp-section-label">{t('settings.sections.accountActions')}</div>
          <div className="pp-group">
            <ActionRow
              icon={<LogOut size={20} />}
              tone="muted"
              label={t('settings.logout')}
              onClick={() => setShowLogoutConfirm(true)}
            />
          </div>
          <div className="pp-group sp-group--detached">
            <ActionRow
              icon={<Trash2 size={20} />}
              tone="muted"
              label={t('settings.deleteAccount')}
              sublabel={t('settings.deleteAccountHint')}
              danger
              onClick={() => setShowDeleteConfirm(true)}
            />
          </div>
        </section>

        {/* ═══ VERSIYA ═══ */}
        <div className="sp-version">
          <BrandLogo size="var(--fs-4xl)" /> · {t('settings.version', { version: APP_VERSION })}
        </div>
      </div>

      {/* ═══ MODALLAR ═══ */}
      {showEdit && (
        <EditProfileModal
          form={editForm}
          setForm={setEditForm}
          saving={saving}
          onSave={handleSave}
          onClose={() => setShowEdit(false)}
        />
      )}
      {showPasswordModal && (
        <PasswordModal
          changePassword={changePassword}
          showToast={showToast}
          isTelegramAuth={isTelegramAuth}
          userPhone={userPhone}
          startTelegramReauth={userPhone ? startTelegramReauth : null}
          pollTelegramVerification={pollTelegramVerification}
          finishTelegramReauth={finishTelegramReauth}
          onRelogin={handleLogout}
          onClose={() => setShowPasswordModal(false)}
        />
      )}
      {showRepetitionModal && (
        <RepetitionModal
          value={state.repetitionLimit ?? 0}
          onChange={(v) => { updateState({ repetitionLimit: v }); showToast(t('settings.toasts.saved'), 'success'); }}
          onClose={() => setShowRepetitionModal(false)}
        />
      )}
      {showGuideModal && (
        <GuideModal showToast={showToast} onClose={() => setShowGuideModal(false)} />
      )}
      {showPrivacy && <PrivacyModal onClose={() => setShowPrivacy(false)} />}
      {showLogoutConfirm && (
        <ConfirmLogoutModal onLogout={handleLogout} onClose={() => setShowLogoutConfirm(false)} />
      )}
      {showDeleteConfirm && (
        <ConfirmDeleteModal
          deleting={deleting}
          isPremium={user?.isTruePremium}
          premiumExpire={user?.premiumExpire}
          isTelegramAuth={isTelegramAuth}
          userPhone={userPhone}
          checkIsRecentAuth={checkIsRecentAuth}
          startTelegramReauth={userPhone ? startTelegramReauth : null}
          pollTelegramVerification={pollTelegramVerification}
          finishTelegramReauth={finishTelegramReauth}
          onConfirm={handleDeleteAccount}
          onClose={(intent) => {
            setShowDeleteConfirm(false);
            if (intent === 'logout') setShowLogoutConfirm(true);
            else if (intent === 'support') window.open(SUPPORT_URL, '_blank', 'noopener,noreferrer');
          }}
        />
      )}
      {showExamDateModal && (
        <ExamDateModal
          open={showExamDateModal}
          initialDays={exam.hasDate ? exam.daysLeft : ''}
          onClose={() => setShowExamDateModal(false)}
          onSaved={() => {
            exam.refresh();
            showToast(t('header.examModal.saved'), 'success');
          }}
        />
      )}
      {showDevicesModal && (
        <SettingsSheet
          icon={<Smartphone size={20} />}
          title={t('settings.devices', 'Faol qurilmalar')}
          sublabel={t('settings.devicesCount', {
            count: activeDevices.length,
            max: 2,
            defaultValue: '{{count}} / {{max}} ta qurilma faol',
          })}
          onClose={() => setShowDevicesModal(false)}
          footer={
            <button type="button" className="ss-btn is-cta" onClick={() => setShowDevicesModal(false)}>
              {t('common.close')}
            </button>
          }
        >
          {activeDevices.length === 0 ? (
            <p className="ss-p">{t('settings.devicesEmpty', "Hozircha bog'langan qurilmalar ro'yxati bo'sh.")}</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {activeDevices.map((dev) => {
                const isCurrent = dev?.id === currentDeviceId;
                const seenText = dev?.lastSeenAt
                  ? new Date(dev.lastSeenAt).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
                  : '';
                return (
                  <div
                    key={dev.id}
                    className="ss-block"
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between',
                      padding: '12px 13px', borderRadius: 12,
                      border: isCurrent ? '1.5px solid var(--accent)' : '1px solid var(--border)',
                      background: isCurrent ? 'var(--blue-bg)' : 'var(--bg2)',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 'var(--fs-md)', fontWeight: 700, color: 'var(--text)', overflowWrap: 'break-word' }}>
                        {dev?.label || t('settings.devicesUnknown', 'Qurilma')}
                      </div>
                      <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--text3)', marginTop: 2 }}>
                        {isCurrent ? t('settings.devicesCurrent', 'Joriy qurilma') : ''}
                        {isCurrent && seenText ? ' · ' : ''}
                        {seenText}
                      </div>
                    </div>
                    {!isCurrent && (
                      <button
                        type="button"
                        className="ss-btn is-danger ss-btn--sm"
                        style={{ flex: 'none' }}
                        disabled={removingDeviceId === dev.id}
                        onClick={() => handleRemoveDevice(dev.id)}
                      >
                        {removingDeviceId === dev.id ? '…' : t('settings.devicesRemove', 'Chiqarish')}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </SettingsSheet>
      )}
    </motion.div>
  );
}
