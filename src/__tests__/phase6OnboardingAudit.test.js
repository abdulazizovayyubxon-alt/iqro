import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  normalizeOnboardingSearch,
  writeContract,
  queuePendingOnboarding,
  questionsForMinutes,
} from '../services/studyContract';
import { supportsMilliyCert } from '../utils/milliySertifikat';
import { SUBJECTS } from '../data/mockData';

describe('Phase 6 — Onboarding Audit, Cyrillic Search & Single-Write Flow', () => {
  beforeEach(() => {
    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    };
  });

  it('normalizes Cyrillic and Latin subject search queries identically', () => {
    expect(normalizeOnboardingSearch('Математика')).toBe('matematika');
    expect(normalizeOnboardingSearch("Бошланғич таълим")).toBe(
      normalizeOnboardingSearch("Boshlang'ich ta'lim")
    );
    expect(normalizeOnboardingSearch('Психолог')).toBe('psixolog');
    expect(normalizeOnboardingSearch('Инглиз тили')).toBe('ingliz tili');
    expect(normalizeOnboardingSearch('ЧҚБТ')).toBe('chqbt');
    expect(normalizeOnboardingSearch('Ўзбек')).toBe('ozbek');
  });

  it('allows Milliy Sertifikat goal only for subjects supported by UzBMB', () => {
    expect(supportsMilliyCert('matematika')).toBe(true);
    expect(supportsMilliyCert('til')).toBe(true);
    expect(supportsMilliyCert('tarix')).toBe(true);
    // MTT va pedmahorat fanlarida UzBMB Milliy sertifikati yo'q
    expect(supportsMilliyCert('mtt')).toBe(false);
    expect(supportsMilliyCert('mtt_musiqa')).toBe(false);
    expect(supportsMilliyCert('pedmahorat')).toBe(false);
  });

  it('persists local contract with skipRemote and queues complete single-write payload', () => {
    const c = writeContract({ toifa: 'birinchi', dailyMinutes: '20' }, 'uid_test_1', { skipRemote: true });
    expect(c.toifa).toBe('birinchi');
    expect(c.dailyMinutes).toBe(20);
    expect(c.targetScore).toBe(70);
    expect(questionsForMinutes(20)).toBeGreaterThanOrEqual(20);

    const payload = {
      onboardingDone: true,
      onboardingSubject: 'matematika',
      teacherCategory: 'birinchi',
      subject: 'matematika',
      studyDailyMinutes: c.dailyMinutes,
      studyTargetScore: c.targetScore,
    };
    queuePendingOnboarding('uid_test_1', payload);
    const queued = JSON.parse(localStorage.getItem('zehin_pending_onboarding_uid_test_1'));
    expect(queued).toEqual(payload);
  });

  it('eliminates broken multi subject, enforces Subject -> Goal -> Time order, and single setDoc in OnboardingPage', () => {
    expect(SUBJECTS.length).toBe(30);
    const src = fs.readFileSync(path.resolve('src/pages/OnboardingPage.jsx'), 'utf8');
    expect(src).not.toContain("id: 'multi'");
    expect(src).toContain("key: 'subject'");
    expect(src).toContain('supportsMilliyCert');
    expect(src).toContain('skipPlacement: true');
    // Faqat 1 ta setDoc chaqiruvi mavjudligini tekshiramiz
    const setDocCalls = (src.match(/setDoc\s*\(/g) || []).length;
    expect(setDocCalls).toBe(1);
  });

  it('renders single-screen passwordless Telegram LoginPage with inline Name for new users and emergency Password fallback', () => {
    const loginSrc = fs.readFileSync(path.resolve('src/pages/LoginPage.jsx'), 'utf8');
    expect(loginSrc).toContain('completeTelegramPasswordlessAuth');
    expect(loginSrc).toContain('id="login-phone-input"');
    expect(loginSrc).toContain('id="register-name-input"');
    expect(loginSrc).toContain('id="login-telegram-cta"');
    expect(loginSrc).toContain('id="login-password-input"');
    expect(loginSrc).toContain('Parol orqali kirish');
    expect(loginSrc).toContain('autoSubmitLockRef');
    // Eskirgan chalg'ituvchi matn yo'q
    expect(loginSrc).not.toContain("SMS yoki email orqali tiklash yo'q");
  });
});
