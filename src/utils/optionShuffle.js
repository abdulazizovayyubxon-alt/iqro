/**
 * optionShuffle.js — Takrorlash (SRS) va Xatolar ustida ishlash rejimlarida
 * javob variantlari o'rnini xavfsiz aralashtirish.
 *
 * Maqsad: O'qituvchi savolning mazmunini emas, variant harfini («javobi B edi»)
 * vizual yodlab qolishining oldini olish.
 *
 * Xavfsizlik qoidalari:
 * 1. Pozitsiyaga bog'liq variantlar («Yuqoridagilarning barchasi», «A va B»,
 *    «To'g'ri javob yo'q», bo'sh «—» to'ldiruvchilar) bor savollarda tartib
 *    O'ZGARTIRILMAYDI — mantiq buzilmasligi shart.
 * 2. Variant matnida «A) ...» prefiksi bo'lsa, aralashtirishdan oldin yechib
 *    olinadi va yangi tartib bo'yicha toza «A) / B) / C) / D)» qo'yiladi.
 */

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const LETTER_PREFIX_RE = /^[A-Fa-fА-Еа-е]\)\s*/;

// Variant tartibiga yoki boshqa variant harfiga ishora qiluvchi iboralar
const AGGREGATE_OPT_RE = /(?:yuqoridagi|quyida(?:gi)?larning\s+barchasi|barchasi\s+to['ʼʻ`‘’]?g['ʼʻ`‘’]?ri|barcha\s+javob|hammasi\s+to['ʼʻ`‘’]?g['ʼʻ`‘’]?ri|to['ʼʻ`‘’]?g['ʼʻ`‘’]?ri\s+javob\s+yo['ʼʻ`‘’]?q|hech\s+biri|ikkalasi\s+ham|har\s+ikkala|все\s+вышеперечислен|все\s+ответы\s+верн|нет\s+правильного\s+ответа|оба\s+варианта|all\s+of\s+the\s+above|none\s+of\s+the\s+above)/i;

// Harf kombinatsiyasiga ishora: "A va B", "B hamda C", "A, B va C", "faqat A", "A yoki B", "А и Б"
const LETTER_REF_RE = /(?:^|[\s(])(?:faqat\s+[A-DА-Г](?:[\s,.)]|$)|[A-D]\s*(?:va|hamda|yoki)\s*[A-D](?:[\s,.)]|$)|[A-D]\s*,\s*[A-D](?:\s*(?:va|hamda|,)\s*[A-D])?(?:[\s.)]|$)|[А-Г]\s*(?:и|или)\s*[А-Г](?:[\s,.)]|$)|both\s+[A-D]\s+and\s+[A-D](?:[\s,.)]|$))/i;

const PLACEHOLDER_OPT_RE = /^[—–-]+$/;

export function stripOptionPrefix(optText) {
  return String(optText ?? '').replace(LETTER_PREFIX_RE, '').trim();
}

export function hasPositionalReference(opts) {
  if (!Array.isArray(opts) || opts.length < 2) return true;
  for (const raw of opts) {
    const clean = stripOptionPrefix(raw);
    if (!clean || PLACEHOLDER_OPT_RE.test(clean)) return true;
    if (AGGREGATE_OPT_RE.test(clean)) return true;
    if (LETTER_REF_RE.test(clean)) return true;
  }
  return false;
}

/**
 * Bitta savolning variantlarini xolis (Fisher-Yates) aralashtiradi va `correct`
 * indeksini yangi o'ringa moslab qaytaradi. Asl obyektni buzmaydi (pure).
 *
 * @param {object} question
 * @param {() => number} [rng=Math.random]
 * @returns {object}
 */
export function shuffleQuestionOptions(question, rng = Math.random) {
  if (
    !question ||
    !Array.isArray(question.opts) ||
    question.opts.length < 2 ||
    typeof question.correct !== 'number' ||
    question.correct < 0 ||
    question.correct >= question.opts.length
  ) {
    return question;
  }

  if (hasPositionalReference(question.opts)) {
    return question;
  }

  const hadLetterPrefix = question.opts.every((o) => LETTER_PREFIX_RE.test(String(o ?? '')));
  const pairs = question.opts.map((opt, idx) => ({
    cleanText: stripOptionPrefix(opt),
    rawText: String(opt ?? ''),
    isCorrect: idx === question.correct,
  }));

  for (let i = pairs.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
  }

  const nextOpts = pairs.map((p, idx) => {
    if (hadLetterPrefix && idx < OPTION_LETTERS.length) {
      return `${OPTION_LETTERS[idx]}) ${p.cleanText}`;
    }
    return p.cleanText;
  });

  const nextCorrect = pairs.findIndex((p) => p.isCorrect);
  if (nextCorrect < 0) return question;

  return {
    ...question,
    opts: nextOpts,
    correct: nextCorrect,
  };
}

/**
 * Savollar ro'yxatidagi barcha savollar variantlarini xavfsiz aralashtiradi.
 */
export function shuffleQuestionListOptions(list, rng = Math.random) {
  if (!Array.isArray(list)) return [];
  return list.map((q) => shuffleQuestionOptions(q, rng));
}
