import { describe, it, expect } from 'vitest';
import {
  shuffleQuestionOptions,
  shuffleQuestionListOptions,
  hasPositionalReference,
  stripOptionPrefix,
} from '../utils/optionShuffle';
import { matchKeyPoint } from '../data/theory';
import { mergeExamHistory, EXAM_HISTORY_MAX } from '../utils/mergeRules';
import { resolveShareLinks } from '../components/shared/ResultShareCard';

describe('2-Bosqich Pedagogika — Variantlarni xavfsiz aralashtirish (optionShuffle)', () => {
  it('oddiy savolda variantlarni aralashtiradi va correct indeksini yangi joyga moslaydi', () => {
    const q = {
      id: 'q1',
      q: "O'zbekiston poytaxti qaysi shahar?",
      opts: ['Samarqand', 'Buxoro', 'Toshkent', 'Xiva'],
      correct: 2,
    };
    // Deterministik RNG (har doim 0 qaytaradi -> Fisher-Yates chapga siljitadi)
    const shuffled = shuffleQuestionOptions(q, () => 0);

    expect(shuffled).not.toBe(q);
    expect(q.opts).toEqual(['Samarqand', 'Buxoro', 'Toshkent', 'Xiva']); // pure: asl obyekt buzilmaydi
    expect(shuffled.opts[shuffled.correct]).toBe('Toshkent');
    expect(shuffled.correct).not.toBe(2);
  });

  it('A) / B) / C) / D) prefiksli variantlarda prefiksni yechib, yangi o\'ringa moslab qayta qo\'yadi', () => {
    const q = {
      id: 'q2',
      q: 'Blum taksonomiyasining eng yuqori bosqichi qaysi?',
      opts: ['A) Bilish', 'B) Tushunish', 'C) Qo\'llash', 'D) Yaratish (Sintez/Baholash)'],
      correct: 3,
    };
    const shuffled = shuffleQuestionOptions(q, () => 0);

    expect(shuffled.opts[0].startsWith('A) ')).toBe(true);
    expect(shuffled.opts[1].startsWith('B) ')).toBe(true);
    expect(shuffled.opts[2].startsWith('C) ')).toBe(true);
    expect(shuffled.opts[3].startsWith('D) ')).toBe(true);
    expect(stripOptionPrefix(shuffled.opts[shuffled.correct])).toBe('Yaratish (Sintez/Baholash)');
  });

  it('pozitsiyaga bog\'liq variantlar («Yuqoridagilarning barchasi», «A va B», «—») bo\'lsa tartibga TEGMAYDI', () => {
    const cases = [
      ['A) Faqat og\'zaki', 'B) Faqat yozma', 'C) A va B javoblar to\'g\'ri', 'D) Hech biri'],
      ['Didaktik tamoyil', 'Tarbiya metodi', 'Dars tuzilmasi', "Yuqoridagilarning barchasi to'g'ri"],
      ['1991-yil', '1992-yil', '1993-yil', "To'g'ri javob yo'q"],
      ['A) To\'g\'ri javob', 'B) —', 'C) —', 'D) —'],
      ['А) Первый', 'Б) Второй', 'В) А и Б', 'Г) Все ответы верны'],
    ];

    for (const opts of cases) {
      expect(hasPositionalReference(opts)).toBe(true);
      const q = { q: 'Sinov savoli', opts, correct: 0 };
      const res = shuffleQuestionOptions(q, () => 0);
      expect(res).toBe(q);
      expect(res.opts).toEqual(opts);
    }
  });

  it('ro\'yxat yordamchisi (shuffleQuestionListOptions) barcha savollarni xavfsiz qayta ishlaydi', () => {
    const list = [
      { q: 'S1', opts: ['Bir', 'Ikki', 'Uch', 'To\'rt'], correct: 1 },
      { q: 'S2', opts: ['Bir', 'Ikki', 'A va B', 'To\'rt'], correct: 2 },
    ];
    const out = shuffleQuestionListOptions(list, () => 0);
    expect(out).toHaveLength(2);
    expect(out[0].opts[out[0].correct]).toBe('Ikki');
    expect(out[1]).toBe(list[1]);
  });
});

describe("2-Bosqich Pedagogika — O'zbek qo'shimchalariga chidamli nazariya qidiruvi (matchKeyPoint)", () => {
  const sampleTheory = {
    keyPoints: [
      {
        t: 'Yaqin rivojlanish zonasi (Vigotskiy)',
        d: "Bola mustaqil bajara olmaydigan, biroq kattalar yoki ko'mak yordamida uddalay oladigan kognitiv vazifalar sohasi.",
      },
      {
        t: 'Formatif (shakllantiruvchi) baholash',
        d: "Ta'lim jarayoni davomida o'quvchining o'zlashtirish bo'shliqlarini aniqlash va teskari aloqa berish usuli.",
      },
      {
        t: 'Xalqaro gumanitar huquq',
        d: 'Qurolli mojarolar vaqtida tinch aholi va harbiy asirlarni himoya qiluvchi Jeneva konvensiyalari majmui.',
      },
    ],
  };

  it("agglyutinativ o'zbek qo'shimchalari (-ning, -dagi, -sida) qo'shilganda ham to'g'ri nazariy bandni topadi", () => {
    const qText =
      "O'quvchilarning intellektual o'sishida Vigotskiyning yaqin rivojlanish zonasidagi topshiriqlarning o'rni nimadan iborat?";
    const match = matchKeyPoint(qText, sampleTheory);
    expect(match).not.toBeNull();
    expect(match.index).toBe(0);
  });

  it("umuman aloqasiz savolga («harbiy unvonlar») yolg'on moslik QAYTARMAYDI (aniqlik kafolati)", () => {
    const unrelated = 'Qurolli Kuchlardagi kichik ofitserlar tarkibining harbiy unvonlari va pogonlari ketma-ketligini toping.';
    expect(matchKeyPoint(unrelated, sampleTheory)).toBeNull();
  });
});

describe('2-Bosqich Pedagogika — Sinov imtihonlari tarixi birlashtiruvi (mergeExamHistory)', () => {
  it("bulut va lokal urinishlarni yo'qotmasdan xronologik birlashtiradi va dublikatni tozalaydi", () => {
    const cloud = [
      { id: '100_mat', at: 1000, cat: 'matematika', mode: 'standard', score: 64, maxScore: 100, grade: 'II', correct: 32, total: 50 },
    ];
    const local = [
      { id: '100_mat', at: 1000, cat: 'matematika', mode: 'standard', score: 64, maxScore: 100, grade: 'II', correct: 32, total: 50 },
      { id: '200_mat', at: 2000, cat: 'matematika', mode: 'standard', score: 88, maxScore: 100, grade: 'Oliy', correct: 44, total: 50 },
    ];

    const merged = mergeExamHistory(cloud, local);
    expect(merged).toHaveLength(2);
    expect(merged[0].score).toBe(64);
    expect(merged[1].score).toBe(88);
    expect(merged[1].grade).toBe('Oliy');
  });

  it(`hujjat shishib ketmasligi uchun eng ko'pi bilan oxirgi ${EXAM_HISTORY_MAX} ta urinishni saqlaydi`, () => {
    const many = Array.from({ length: 28 }, (_, i) => ({
      id: `att_${i}`,
      at: 1000 + i * 100,
      cat: 'chqbt',
      mode: 'standard',
      score: 50 + i,
      maxScore: 100,
      correct: 25,
      total: 50,
    }));
    const merged = mergeExamHistory([], many);
    expect(merged).toHaveLength(EXAM_HISTORY_MAX);
    expect(merged[0].id).toBe('att_8');
    expect(merged[merged.length - 1].id).toBe('att_27');
  });

  it("ikkala manba ham bo'sh bo'lsa null qaytaradi", () => {
    expect(mergeExamHistory(undefined, undefined)).toBeNull();
    expect(mergeExamHistory([], [])).toBeNull();
  });
});

describe('2-Bosqich Marketing — Natija sertifikatlarida shaxsiy referal havola (resolveShareLinks)', () => {
  it('foydalanuvchida referralCode bor bo\'lsa ?ref=KOD havolasini shakllantiradi', () => {
    const res = resolveShareLinks('https://zehin.uz/', 'ayyu8k2x');
    expect(res).toEqual({
      code: 'AYYU8K2X',
      shareUrl: 'https://zehin.uz/?ref=AYYU8K2X',
      displayUrl: 'zehin.uz/?ref=AYYU8K2X',
    });
  });

  it('referralCode yo\'q yoki yaroqsiz bo\'lsa toza asosiy domenni qaytaradi', () => {
    expect(resolveShareLinks('https://zehin.uz', null)).toEqual({
      code: null,
      shareUrl: 'https://zehin.uz',
      displayUrl: 'zehin.uz',
    });
    expect(resolveShareLinks('https://zehin.uz', 'bad code!')).toEqual({
      code: null,
      shareUrl: 'https://zehin.uz',
      displayUrl: 'zehin.uz',
    });
  });
});
