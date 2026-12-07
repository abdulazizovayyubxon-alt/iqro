import { describe, it, expect } from 'vitest';
import { SUBJECTS, SUBJECT_COUNT, isTestModeSubject, isComingSoon } from '../data/mockData';
import { decideLeaderboardSource } from '../utils/leaderboardSnapshot';
import { isPlausibleLbRow } from '../../api/_leaderboardBuild.js';
import {
  selectPlacementQuestions,
  summarizePlacementDiagnosis,
  PLACEMENT_QUESTION_COUNT,
} from '../utils/placementQuiz';

describe('4-Bosqich — Barcha 30 ta fan to\'liq rasmiy holatda va Fan Ligasi tayyor', () => {
  it('barcha 30 ta fan rasmiy holatda (testMode va comingSoon yorliqlari qolmagan)', () => {
    expect(SUBJECTS).toHaveLength(30);
    expect(SUBJECT_COUNT).toBe(30);
    for (const sub of SUBJECTS) {
      expect(isTestModeSubject(sub.id)).toBe(false);
      expect(isComingSoon(sub.id)).toBe(false);
    }
  });

  it('decideLeaderboardSource Fan Ligasini 0 qo\'shimcha o\'qishda snapshot.bySubject dan oladi', () => {
    const now = Date.now();
    const snap = {
      updatedAt: new Date(now - 60_000).toISOString(),
      weekId: '2026_W50',
      monthId: '2026_M12',
      boards: {
        all: [{ id: 'u1', score: 900, totalScore: 900, answered: 450 }],
        weekly: [{ id: 'u1', score: 120, totalScore: 900, answered: 450 }],
        monthly: [],
      },
      bySubject: {
        matematika: {
          all: [{ id: 'm1', name: 'Aliyev', score: 620, totalScore: 620, answered: 320, cat: 'matematika' }],
          weekly: [{ id: 'm1', name: 'Aliyev', score: 80, totalScore: 620, answered: 320, cat: 'matematika' }],
          monthly: [{ id: 'm1', name: 'Aliyev', score: 190, totalScore: 620, answered: 320, cat: 'matematika' }],
        },
      },
    };

    const mathWeekly = decideLeaderboardSource({
      data: snap,
      boardType: 'weekly',
      subjectId: 'matematika',
      weekId: '2026_W50',
      monthId: '2026_M12',
      now,
      maxAgeMs: 26 * 3600 * 1000,
    });
    expect(mathWeekly.source).toBe('snapshot');
    expect(mathWeekly.rows).toHaveLength(1);
    expect(mathWeekly.rows[0].id).toBe('m1');

    // Shu hafta hali 0 ta a'zo ishlagan fanda jonli so'rovga tushib kvota yoqmaydi — bo'sh ro'yxat qaytaradi
    const emptySub = decideLeaderboardSource({
      data: snap,
      boardType: 'weekly',
      subjectId: 'musiqa',
      weekId: '2026_W50',
      monthId: '2026_M12',
      now,
      maxAgeMs: 26 * 3600 * 1000,
    });
    expect(emptySub.source).toBe('snapshot');
    expect(emptySub.rows).toEqual([]);

    // Eski suratda `bySubject` bo'lmasa — jonli zaxiraga o'tadi
    const legacySnap = { ...snap, bySubject: undefined };
    const fallback = decideLeaderboardSource({
      data: legacySnap,
      boardType: 'all',
      subjectId: 'matematika',
      weekId: '2026_W50',
      monthId: '2026_M12',
      now,
      maxAgeMs: 26 * 3600 * 1000,
    });
    expect(fallback.source).toBe('live');
  });

  it('isPlausibleLbRow soxta / imkonsiz ballarni filtrlaydi', () => {
    expect(isPlausibleLbRow({ answered: 200, totalScore: 380, score: 120 })).toBe(true);
    expect(isPlausibleLbRow({ answered: 1_000_000, totalScore: 100_000, score: 100_000 })).toBe(false);
    expect(isPlausibleLbRow({ answered: 10, totalScore: 50_000, score: 50_000 })).toBe(false);
  });
});

describe('4-Bosqich — 15 savollik Kirish Diagnostikasi (placementQuiz)', () => {
  it("selectPlacementQuestions fanning barcha bo'limlaridan tekis savol tanlaydi va osonroqdan qiyinroqqa tartiblaydi", () => {
    const validTopics = [146, 147, 148, 149, 150];
    const pool = [];
    const diffs = ['Y3', 'Y2', 'Y1', 'Y2'];
    for (const tid of validTopics) {
      for (let j = 0; j < 8; j += 1) {
        pool.push({
          id: `q_${tid}_${j}`,
          q: `Savol ${tid}-${j}`,
          topicId: tid,
          difficulty: diffs[j % diffs.length],
          opts: ['A', 'B', 'C', 'D'],
          correct: 0,
        });
      }
    }

    const picked = selectPlacementQuestions(pool, validTopics, PLACEMENT_QUESTION_COUNT, () => 0.42);
    expect(picked).toHaveLength(15);
    expect(new Set(picked.map(q => q.id)).size).toBe(15);

    // Har bir 5 ta bo'limdan aniq 3 tadan savol olingan bo'lishi kerak
    for (const tid of validTopics) {
      expect(picked.filter(q => q.topicId === tid)).toHaveLength(3);
    }
    // Birinchi savol Y1, oxirgi savol Y3 bo'lishi kerak
    expect(picked[0].difficulty).toBe('Y1');
    expect(picked[picked.length - 1].difficulty).toBe('Y3');
  });

  it('summarizePlacementDiagnosis 100 ballik VM 572 darajasini, maqsadgacha farqni va zaif mavzularni hisoblaydi', () => {
    const questions = Array.from({ length: 15 }, (_, i) => ({
      id: `p_${i}`,
      topicId: i < 5 ? 0 : i < 10 ? 1 : 2,
      correct: 1,
    }));
    // 0-bo'limda 5/5, 1-bo'limda 3/5, 2-bo'limda 1/5 => jami 9/15 = 60 ball (II toifa)
    const answers = {};
    questions.forEach((q, idx) => {
      if (idx < 5) answers[idx] = 1;
      else if (idx < 8) answers[idx] = 1;
      else if (idx === 10) answers[idx] = 1;
      else answers[idx] = 0;
    });

    const summary = summarizePlacementDiagnosis({ questions, answers, targetScore: 86 });
    expect(summary.correct).toBe(9);
    expect(summary.projected100).toBe(60);
    expect(summary.tierId).toBe('ikkinchi');
    expect(summary.gapToGoal).toBe(26);
    expect(summary.weakTopics.map(w => w.topicId)).toEqual([2, 1]);
    expect(summary.strongTopics.map(s => s.topicId)).toEqual([0]);
  });
});
