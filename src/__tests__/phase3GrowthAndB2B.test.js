import { describe, it, expect } from 'vitest';
import { DEMO_SUBJECTS, DEMO_QUESTIONS, estimateDemoOutcome } from '../data/demoQuestions';
import {
  sanitizeCsvCell,
  buildMonitoringCsv,
  escapeHtml,
  buildMonitoringHtml,
} from '../utils/reportExport';

describe('3-Bosqich Marketing — Mehmonlar uchun 5 savollik Demo va ROI (demoQuestions)', () => {
  it('barcha 7 ta demo yo\'nalishda 5 tadan to\'liq ilmiy izohli savol mavjud', () => {
    expect(DEMO_SUBJECTS.length).toBeGreaterThanOrEqual(7);
    for (const sub of DEMO_SUBJECTS) {
      const pack = DEMO_QUESTIONS[sub.id];
      expect(Array.isArray(pack)).toBe(true);
      expect(pack).toHaveLength(5);
      for (const q of pack) {
        expect(q.q.length).toBeGreaterThan(15);
        expect(q.opts).toHaveLength(4);
        expect(new Set(q.opts).size).toBe(4);
        expect(q.correct).toBeGreaterThanOrEqual(0);
        expect(q.correct).toBeLessThan(4);
        expect(q.explanation.length).toBeGreaterThan(20);
        expect(q.mnemonic.length).toBeGreaterThan(8);
      }
    }
  });

  it('estimateDemoOutcome 5 savollik natijani 100 ballik VM 572 toifa shkalasiga to\'g\'ri o\'tkazadi', () => {
    const oliy = estimateDemoOutcome(5, 5);
    expect(oliy.projected100).toBe(100);
    expect(oliy.tierLabel).toContain('Oliy');
    expect(oliy.oliyYearly).toBe(oliy.oliyMonthly * 12);

    const first = estimateDemoOutcome(4, 5);
    expect(first.projected100).toBe(80);
    expect(first.tierLabel).toContain('Birinchi');

    const second = estimateDemoOutcome(3, 5);
    expect(second.projected100).toBe(60);
    expect(second.tierLabel).toContain('Ikkinchi');

    const low = estimateDemoOutcome(1, 5);
    expect(low.projected100).toBe(20);
    expect(low.tierLabel).toContain('Tayyorgarlik');
  });
});

describe('3-Bosqich B2B — Maktab va Hamkorlar Excel/PDF monitoring eksporti (reportExport)', () => {
  it('CSV Formula Injection hujumlaridan (=, +, -, @) himoya qiladi', () => {
    expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe('"\'=CMD|""/C calc""!A0"');
    expect(sanitizeCsvCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(sanitizeCsvCell('+998901234567')).toBe("'+998901234567");
    expect(sanitizeCsvCell('-100')).toBe("'-100");
    expect(sanitizeCsvCell('@SUM(A1:A5)')).toBe("'@SUM(A1:A5)");
  });

  it("UTF-8 BOM bilan Excel uchun toza CSV yaratadi va rozilik bermagan (hidden) o'qituvchi maxfiyligini saqlaydi", () => {
    const members = [
      { displayName: 'Karimova Nilufar', shortId: 'A101', answered: 240, accuracy: 88, readiness: 87, dailyStreak: 12, totalScore: 520 },
      { displayName: 'Yopiq Ustoz', shortId: 'A102', hidden: true, answered: 999, accuracy: 99, readiness: 99 },
    ];
    const csv = buildMonitoringCsv(members);

    expect(csv.charCodeAt(0)).toBe(0xfeff); // UTF-8 BOM
    expect(csv).toContain('Karimova Nilufar');
    expect(csv).toContain('87%');
    expect(csv).toContain('Oliy toifa darajasida');
    expect(csv).toContain('Yopiq Ustoz,A102,Maxfiy,Maxfiy,Maxfiy');
    expect(csv).not.toContain('999');
  });

  it('A4 PDF/Print HTML hisobotida XSS tegini zararsizlantiradi', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');

    const html = buildMonitoringHtml({
      orgName: '24-maktab <script>alert(1)</script>',
      summary: { total: 1, active7d: 1, avgReadiness: 78, needsSupport: 0 },
      members: [{ displayName: '<b>Aliyev</b>', answered: 50, accuracy: 80, readiness: 78 }],
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;Aliyev&lt;/b&gt;');
    expect(html).toContain('78%');
  });
});
