/**
 * placementQuiz.js — Yangi ro'yxatdan o'tgan ustoz uchun Onboarding yakunidagi
 * 15 savollik Kirish Diagnostikasi (Placement Test) tanlagichi va xulosasi.
 *
 * Maqsad:
 *  - Ustozni birinchi daqiqada 1-mavzuning 50 ta savoliga tashlab charchatmaslik;
 *  - Fanning BARCHA bo'limlaridan ~2 tadan savol olib (15 ta savol, ~5 daqiqa),
 *    boshlang'ich 100-ballik Toifa darajasini va eng zaif bo'limlarini darhol aniqlash;
 *  - Birinchi 5 daqiqadayoq Bosh sahifa (`ReadinessCard`) va `Bugungi reja`ni jonlantirish.
 */
import { TOPICS } from '../data/mockData';
import { normalizeDifficulty } from './milliySertifikat';

export const PLACEMENT_QUESTION_COUNT = 15;

function shuffleWithRng(list, rng = Math.random) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Fan hovuzidan barcha mavzularni tekis qamrab oluvchi `count` (15) ta savol tanlaydi.
 * Savollar osonroqdan murakkabroqqa (Y1 -> Y2 -> Y3) tartiblanadi — yangi ustoz
 * 1-savoldayoq eng og'ir savolga urilib cho'chimasligi uchun.
 *
 * @param {Array} pool          Fanning tayyorlangan savollar hovuzi
 * @param {Array<number>} validTopicIds  Shu fanning mavzu IDlari
 * @param {number} [count=15]
 * @param {() => number} [rng=Math.random]
 * @returns {Array}
 */
export function selectPlacementQuestions(pool, validTopicIds = [], count = PLACEMENT_QUESTION_COUNT, rng = Math.random) {
  if (!Array.isArray(pool) || pool.length === 0) return [];
  const targetCount = Math.max(1, Math.min(count, pool.length));

  const topicOrder = Array.isArray(validTopicIds) && validTopicIds.length > 0
    ? [...validTopicIds]
    : [...new Set(pool.map(q => q?.topicId).filter(id => id !== undefined && id !== null))];

  // Har bir mavzu ichida savollarni aralashtiramiz
  const buckets = new Map();
  for (const tid of topicOrder) {
    buckets.set(tid, []);
  }
  for (const q of shuffleWithRng(pool, rng)) {
    if (!q) continue;
    const tid = q.topicId;
    if (!buckets.has(tid)) buckets.set(tid, []);
    buckets.get(tid).push(q);
  }

  const picked = [];
  const pickedIds = new Set();
  const keys = [...buckets.keys()].filter(k => (buckets.get(k)?.length || 0) > 0);

  // Round-robin: har bir bo'limdan navbatma-navbat 1 tadan olamiz
  let cursor = 0;
  while (picked.length < targetCount && keys.length > 0) {
    let addedInPass = false;
    for (let i = 0; i < keys.length && picked.length < targetCount; i += 1) {
      const k = keys[(cursor + i) % keys.length];
      const bucket = buckets.get(k);
      while (bucket && bucket.length > 0) {
        const candidate = bucket.shift();
        const cid = candidate.id || candidate.q;
        if (!pickedIds.has(cid)) {
          pickedIds.add(cid);
          picked.push(candidate);
          addedInPass = true;
          break;
        }
      }
    }
    cursor += 1;
    if (!addedInPass) break;
  }

  // Qiyinlik bo'yicha yumshoq zinapoya: Y1 -> Y2 -> Y3
  const rankDiff = (q, idx) => {
    const d = normalizeDifficulty(q?.difficulty, idx);
    return d === 'Y1' ? 1 : d === 'Y3' ? 3 : 2;
  };

  return picked
    .map((q, idx) => ({ q, d: rankDiff(q, idx), idx }))
    .sort((a, b) => (a.d - b.d) || (a.idx - b.idx))
    .map(x => x.q);
}

/**
 * 15 savollik Kirish Diagnostikasi yakuniy tahlilini hisoblaydi.
 */
export function summarizePlacementDiagnosis({ questions = [], answers = {}, targetScore = 86 } = {}) {
  const total = questions.length;
  if (total === 0) {
    return {
      correct: 0,
      total: 0,
      projected100: 0,
      tierId: 'below',
      tierLabel: "Boshlang'ich nuqta",
      color: 'var(--amber)',
      gapToGoal: Math.max(0, Number(targetScore) || 86),
      weakTopics: [],
      strongTopics: [],
    };
  }

  let correct = 0;
  const byTopic = new Map();

  questions.forEach((q, idx) => {
    const isOk = answers[idx] === q?.correct;
    if (isOk) correct += 1;
    const tid = q?.topicId;
    if (tid === undefined || tid === null || tid < 0) return;
    const cur = byTopic.get(tid) || { topicId: tid, total: 0, correct: 0 };
    cur.total += 1;
    if (isOk) cur.correct += 1;
    byTopic.set(tid, cur);
  });

  const projected100 = Math.round((correct / total) * 100);
  const safeGoal = Math.max(56, Math.min(100, Number(targetScore) || 86));
  const gapToGoal = Math.max(0, safeGoal - projected100);

  let tierId = 'below';
  let tierLabel = "Tayyorgarlik talab etiladi (<56 ball)";
  let color = 'var(--amber)';
  if (projected100 >= 86) {
    tierId = 'oliy';
    tierLabel = 'Oliy toifa darajasi (86+ ball)';
    color = 'var(--green)';
  } else if (projected100 >= 70) {
    tierId = 'birinchi';
    tierLabel = 'Birinchi toifa darajasi (70–85 ball)';
    color = 'var(--accent)';
  } else if (projected100 >= 56) {
    tierId = 'ikkinchi';
    tierLabel = 'Ikkinchi toifa darajasi (56–69 ball)';
    color = 'var(--amber)';
  }

  const topicRows = [...byTopic.values()].map((r) => {
    const topicObj = TOPICS.find(t => t.id === r.topicId);
    const acc = Math.round((r.correct / r.total) * 100);
    return {
      ...r,
      name: topicObj?.name || `Bo'lim #${r.topicId}`,
      accuracy: acc,
    };
  });

  const weakTopics = topicRows
    .filter(r => r.correct < r.total)
    .sort((a, b) => (a.accuracy - b.accuracy) || (b.total - a.total))
    .slice(0, 3);

  const strongTopics = topicRows
    .filter(r => r.correct === r.total)
    .slice(0, 3);

  return {
    correct,
    total,
    projected100,
    tierId,
    tierLabel,
    color,
    targetScore: safeGoal,
    gapToGoal,
    weakTopics,
    strongTopics,
  };
}
