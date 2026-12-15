import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    _map: map,
  };
}

describe('haptics.js — vibratsiya yagona manbasi', () => {
  let localStore;

  beforeEach(() => {
    localStore = makeStorage();
    vi.stubGlobal('localStorage', localStore);
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('o‘chirilganda zehin-vibration=off yoziladi va eski iqro-vibration o‘chiriladi', async () => {
    localStore.setItem('iqro-vibration', 'on');
    const { isVibrationEnabled, setVibrationEnabled, vibrate } = await import('../utils/haptics.js');
    expect(isVibrationEnabled()).toBe(true);

    setVibrationEnabled(false);
    expect(localStore.getItem('zehin-vibration')).toBe('off');
    expect(localStore.getItem('iqro-vibration')).toBe(null);
    expect(isVibrationEnabled()).toBe(false);

    const vibSpy = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate: vibSpy });
    expect(vibrate(200)).toBe(false);
    expect(vibSpy).not.toHaveBeenCalled();

    setVibrationEnabled(true);
    expect(vibrate(15)).toBe(true);
    expect(vibSpy).toHaveBeenCalledWith(15);
  });

  it('SplashVideo va TestPage vibratsiya uchun haptics modulidan foydalanadi', () => {
    const splashSrc = fs.readFileSync(path.resolve('src/components/shared/SplashVideo.jsx'), 'utf8');
    expect(splashSrc).toContain("from '../../utils/haptics'");
    expect(splashSrc).not.toContain('VIBRATION_KEY');
    expect(splashSrc).toContain('vibrate(200)');

    const testSrc = fs.readFileSync(path.resolve('src/pages/TestPage.jsx'), 'utf8');
    expect(testSrc).toContain("from '../utils/haptics'");
    expect(testSrc).toContain('vibrate(q.correct === optIdx');
  });
});

describe('Dashboard — tartib, 72h urgency va kunlik reja', () => {
  const dashSrc = fs.readFileSync(path.resolve('src/pages/Dashboard.jsx'), 'utf8');

  it('72 soatlik urgency rejimida qolgan soatlarni ko‘rsatadi ("0 kun" emas)', () => {
    expect(dashSrc).toContain('isUrgency');
    expect(dashSrc).toContain("t('dashboard.trialUrgencyHours'");
  });

  it('Dashboardda Bugungi reja 1-qadami (useNextPlanStep) va shoshilinch StreakRiskCard tepada chiqadi', () => {
    expect(dashSrc).toContain('useNextPlanStep');
    expect(dashSrc).toContain('stepText(nextPlan.step, t)');
    expect(dashSrc).toContain('risk && risk.urgent');
    expect(dashSrc).toContain('risk && !risk.urgent');
  });

  it('ikki xil referral banneri ustma-ust chiqmaydi va imtihon sanasi dublikat bo‘lmaydi', () => {
    expect(dashSrc).toContain('showReferralBanner && !refCountdown.active');
    expect(dashSrc).toContain('pace={examBannerVisible && exam.hasDate ? null : pace}');
    expect(dashSrc).not.toContain("cat === 'art'");
  });
});

describe('Sozlamalar — Telegram delete, parol, push, qurilmalar va validatsiya', () => {
  const settingsSrc = fs.readFileSync(path.resolve('src/pages/SettingsPage.jsx'), 'utf8');
  const deleteSrc = fs.readFileSync(path.resolve('src/components/profile/ConfirmDeleteModal.jsx'), 'utf8');
  const passSrc = fs.readFileSync(path.resolve('src/components/profile/PasswordModal.jsx'), 'utf8');
  const editSrc = fs.readFileSync(path.resolve('src/components/profile/EditProfileModal.jsx'), 'utf8');
  const drawerSrc = fs.readFileSync(path.resolve('src/components/ProfileDrawer.jsx'), 'utf8');

  it('Telegram parolsiz hisoblarda hisobni o‘chirish Telegram tasdiqlash yoki auth_time bilan ishlaydi', () => {
    expect(settingsSrc).toContain('isTelegramAuth');
    expect(settingsSrc).toContain('checkIsRecentAuth');
    expect(settingsSrc).toContain('if (!opts?.viaTelegram)');
    expect(settingsSrc).toContain("data?.error === 'requires_recent_login'");
    expect(deleteSrc).toContain("authMode === 'telegram'");
    expect(deleteSrc).toContain('handleStartTelegramReauth');
  });

  it('PasswordModal zaxira parol va requires_recent_login tiklash tugmasini qo‘llaydi', () => {
    expect(settingsSrc).toContain('setBackupPassword');
    expect(passSrc).toContain('needsRecentLogin');
    expect(passSrc).toContain('handleTelegramReauthAndSave');
    expect(passSrc).toContain('onRelogin');
  });

  it('Push holati fcmTokens borligini tekshiradi, til almashganda pushLang sinxronlanadi', () => {
    expect(settingsSrc).toContain('hasPushToken = Array.isArray(userDoc?.fcmTokens) && userDoc.fcmTokens.length > 0');
    expect(settingsSrc).toContain('pushHealthy');
    expect(settingsSrc).toContain('pushNeedsToken');
    expect(settingsSrc).toContain('{ pushLang: id }');
  });

  it('Sozlamalarda Imtihon sanasi, Faol qurilmalar (remove-device) va Ilovani yangilash mavjud', () => {
    expect(settingsSrc).toContain('ExamDateModal');
    expect(settingsSrc).toContain('/api/check-user?action=remove-device');
    expect(settingsSrc).toContain('useAppUpdate');
    expect(settingsSrc).toContain('handleCheckUpdate');
  });

  it('Profil tahrirlashda bo‘sh ism saqlanib ketmaydi', () => {
    expect(editSrc).toContain('nameEmpty');
    expect(settingsSrc).toContain("t('modals.errNameRequired'");
    expect(drawerSrc).toContain("t('modals.errNameRequired'");
  });
});

describe('Pastdan chiqadigan bildirishnomalar — InterruptHost, Toast va NotificationBell', () => {
  const hostSrc = fs.readFileSync(path.resolve('src/components/interrupts/InterruptHost.jsx'), 'utf8');
  const toastSrc = fs.readFileSync(path.resolve('src/context/ToastContext.jsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.resolve('src/components/Header.jsx'), 'utf8');
  const bellSrc = fs.readFileSync(path.resolve('src/components/NotificationBell.jsx'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('src/App.jsx'), 'utf8');

  it('InterruptHost darhol (0ms) chiqmaydi, ustuvorlik to‘g‘ri va push/install da Kerak emas bor', () => {
    expect(hostSrc).toContain('INTERRUPT_DELAY_MS = 3500');
    expect(hostSrc).toContain("document.querySelector('.splash-video-overlay, .modal-overlay, [role=\"dialog\"]')");
    expect(hostSrc).toContain('showPill = updateReady && isOnline');
    expect(hostSrc).toContain('INSTALL_MAX_ASKS');
    expect(hostSrc).toContain('snooze(current.id, current.snoozeMs(), uid)');

    const updIdx = hostSrc.indexOf("id: 'update'");
    const strIdx = hostSrc.indexOf("id: 'streak'");
    const subIdx = hostSrc.indexOf("id: 'subscription'");
    expect(updIdx).toBeGreaterThan(-1);
    expect(strIdx).toBeGreaterThan(updIdx);
    expect(subIdx).toBeGreaterThan(strIdx);
  });

  it('Toast yengil muddatli, bosib yopiladigan va foreground pushda harakat tugmali', () => {
    expect(toastSrc).toContain('dismissToast');
    expect(toastSrc).toContain('2800');
    expect(headerSrc).not.toContain('themeSwitched');
    expect(headerSrc).toContain('onClick={dismissToast}');
    expect(headerSrc).toContain('toast.actionLabel && toast.onAction');
    expect(appSrc).toContain("actionLabel: tRef.current('common.view'");
  });

  it('NotificationBell 1.2s da o‘qilmaganlarni o‘chirib yubormaydi (yopilganda belgilaydi)', () => {
    expect(bellSrc).toContain('openedAtRef');
    expect(bellSrc).not.toContain('setTimeout');
  });
});
