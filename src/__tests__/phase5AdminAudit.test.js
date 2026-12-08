import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { ADMIN_ACTIONS, describeAdminAction, ADMIN_ACTION_GROUPS } from '../services/adminLog';
import { REASON_LABELS } from '../components/admin/FixQuestionModal';
import { decideLeaderboardSource } from '../utils/leaderboardSnapshot';
import { SUBJECTS } from '../data/mockData';

describe('Phase 5 — Admin Panel Audit, Quota Guard & New Controls', () => {
  it('registers all new admin audit log actions with valid groups and danger flags', () => {
    expect(ADMIN_ACTIONS['user.clear_devices']).toEqual({
      label: 'Faol qurilmalar tozalandi (0/2)',
      group: 'access',
    });
    expect(ADMIN_ACTIONS['leaderboard.rebuild']).toEqual({
      label: "Reyting surati qayta yig'ildi (30-fan ligasi)",
      group: 'system',
    });
    expect(ADMIN_ACTIONS['leaderboard.clean_user']).toEqual({
      label: 'Foydalanuvchi reytingdan tozalandi',
      group: 'system',
      danger: true,
    });

    for (const key of ['user.clear_devices', 'leaderboard.rebuild', 'leaderboard.clean_user']) {
      const info = describeAdminAction(key);
      expect(ADMIN_ACTION_GROUPS[info.group]).toBeTruthy();
    }
  });

  it('keeps zero-read snapshot behavior for subjects not yet present in bySubject', () => {
    const now = Date.now();
    const snapData = {
      updatedAt: new Date(now - 60_000).toISOString(),
      weekId: '2026-W50',
      monthId: '2026-12',
      boards: { all: [], weekly: [], monthly: [] },
      bySubject: {
        matematika: {
          all: [{ id: 'u1', name: 'Ustoz', score: 120, totalScore: 120, answered: 50 }],
          weekly: [],
          monthly: [],
        },
      },
    };

    // Foydalanuvchisi hali ball yig'magan fanga o'tganda live fallback'ga tushmaydi (0 read!)
    const emptySub = decideLeaderboardSource({
      data: snapData,
      boardType: 'all',
      subjectId: 'fransuz',
      weekId: '2026-W50',
      monthId: '2026-12',
      now,
      maxAgeMs: 36 * 3600 * 1000,
    });
    expect(emptySub.source).toBe('snapshot');
    expect(emptySub.rows).toEqual([]);
  });

  it('supports image objection reason and image editing inside FixQuestionModal', () => {
    expect(REASON_LABELS.image).toBe("Rasm ko'rinmayapti");
    const modalSrc = fs.readFileSync(
      path.resolve('src/components/admin/FixQuestionModal.jsx'),
      'utf8'
    );
    expect(modalSrc).toContain('uploadFixImage');
    expect(modalSrc).toContain('image: cleanImg');
  });

  it('enforces quota guard, global pendingPublish protection, and 30-subject awareness in AdminPage', () => {
    expect(SUBJECTS.length).toBe(30);
    const adminSrc = fs.readFileSync(
      path.resolve('src/pages/AdminPage.jsx'),
      'utf8'
    );
    // 1. Statistika tab must NOT subscribe to all objections onSnapshot
    expect(adminSrc).not.toContain("tab === 'stats' ? 'all' : filterSolved");
    expect(adminSrc).toContain("if (tab !== 'objections') return undefined;");
    // 2. Unsynced bundle changes must warn before closing browser tab
    expect(adminSrc).toContain("window.addEventListener('beforeunload', onBeforeUnload)");
    // 3. New controls wired
    expect(adminSrc).toContain('handleRebuildLeaderboard');
    expect(adminSrc).toContain('handleCleanUserFromLeaderboard');
    expect(adminSrc).toContain('handleClearUserDevices');
    expect(adminSrc).toContain('newSchoolRequests');
  });

  it('never renders Lucide forwardRef subject icons directly as bare React children in AdminPage (React #31 guard)', () => {
    const adminSrc = fs.readFileSync(
      path.resolve('src/pages/AdminPage.jsx'),
      'utf8'
    );
    expect(adminSrc).not.toContain("{SUBJECT_MAP[obj.category]?.icon || '📘'}");
    expect(adminSrc).not.toMatch(/<option[^>]*>\{s\.icon/);
    expect(adminSrc).toContain('<SubjIcon size={14}');
  });

  it('provides 7 test-solving lifehacks, 3-pass time tactics, and first-visit onboarding in ExamRulesModal & ExamPage', () => {
    const rulesSrc = fs.readFileSync(
      path.resolve('src/components/test/ExamRulesModal.jsx'),
      'utf8'
    );
    expect(rulesSrc).toContain('1-LAYFXAK');
    expect(rulesSrc).toContain('7-LAYFXAK');
    expect(rulesSrc).toContain('1-AYLANISH');
    expect(rulesSrc).toContain('3-AYLANISH');
    expect(rulesSrc).toContain('isFirstVisit');
    expect(rulesSrc).toContain('onConfirm');

    const examSrc = fs.readFileSync(
      path.resolve('src/pages/ExamPage.jsx'),
      'utf8'
    );
    expect(examSrc).toContain("const EXAM_GUIDE_SEEN_KEY = 'zehin_exam_guide_seen_v2'");
    expect(examSrc).toContain('sessionRestoreChecked');
    expect(examSrc).toContain('handleConfirmRulesModal');
    expect(examSrc).toContain('pendingStartAfterGuide');
  });
});
