/**
 * _leaderboardBuild.js — Umumiy (Top-50) va barcha 30 ta fan kesimidagi
 * Fan Ligasi (Top-25) reyting suratini (`settings/leaderboard`) yig'uvchi modul.
 *
 * Muhim arxitektura afzalligi:
 *  - Murakkab (composite) Firestore indeksi TALAB QILMAYDI (`totalScore` bo'yicha
 *    yagona tartiblash + `.select(...)` orqali faqat yengil skalyar maydonlar olinadi).
 *  - Mijoz (`LeaderboardPage.jsx`) 1 dona `settings/leaderboard` o'qishida
 *    ham umumiy reytingni, ham barcha 30 ta fan ligasini 0 qo'shimcha o'qishda oladi!
 */

const SUBJECT_BOARD_LIMIT = 25;
const GLOBAL_BOARD_LIMIT = 50;

export function isPlausibleLbRow(row) {
  if (!row || typeof row !== 'object') return false;
  const answered = Number(row.answered) || 0;
  const totalScore = Number(row.totalScore) || 0;
  const score = Number(row.score) || 0;
  if (answered < 0 || totalScore < 0 || score < 0) return false;
  if (answered > 200_000) return false;
  if (totalScore > answered * 3 + 1000) return false;
  return true;
}

function formatRow(id, v, field, isAll) {
  const totalScore = Math.max(0, Number(v.totalScore) || 0);
  const rawScore = Math.max(0, Number(v[field]) || 0);
  const answered = Math.max(0, Number(v.totalAnswered) || 0);
  return {
    id,
    name: v.displayName || v.userName || v.name || `#${String(id).slice(0, 6)}`,
    score: isAll ? totalScore : Math.min(rawScore, totalScore),
    totalScore,
    correct: Math.max(0, Number(v.totalCorrect) || 0),
    streak: Math.max(0, Number(v.dailyStreak) || 0),
    answered,
    cat: typeof v.activeCategory === 'string' && v.activeCategory ? v.activeCategory : null,
    photoURL: v.photoURL || null,
    avatarId: v.avatarId || null,
    unvonTier: v.achievements?.unvonTier || 0,
  };
}

export async function buildLeaderboardSnapshot(db, { now = new Date(), weekId, monthId }) {
  const weeklyField = `weekly_${weekId}`;
  const monthlyField = `monthly_${monthId}`;
  const boardsMeta = {
    all: 'totalScore',
    weekly: weeklyField,
    monthly: monthlyField,
  };

  const snapshot = {
    updatedAt: now.toISOString(),
    weekId,
    monthId,
    boards: {},
    bySubject: {},
  };

  // 1) Global Top-50 (umumiy, haftalik, oylik)
  await Promise.all(
    Object.entries(boardsMeta).map(async ([name, field]) => {
      const snap = await db.collection('userStats')
        .orderBy(field, 'desc')
        .limit(65)
        .get();

      snapshot.boards[name] = snap.docs
        .map((d) => formatRow(d.id, d.data(), field, name === 'all'))
        .filter(isPlausibleLbRow)
        .sort((a, b) => b.score - a.score)
        .slice(0, GLOBAL_BOARD_LIMIT);
    })
  );

  // 2) Barcha 30 ta fan kesimida Fan Ligasi (Top-25):
  // `.select(...)` katta `spacedCards` va `mistakes` massivlarini serverdan tortmaydi!
  const subjectPoolSnap = await db.collection('userStats')
    .where('totalScore', '>', 0)
    .orderBy('totalScore', 'desc')
    .select(
      'displayName',
      'userName',
      'name',
      'activeCategory',
      'totalScore',
      weeklyField,
      monthlyField,
      'totalAnswered',
      'totalCorrect',
      'dailyStreak',
      'photoURL',
      'avatarId',
      'achievements'
    )
    .limit(2500)
    .get();

  const grouped = new Map();
  subjectPoolSnap.forEach((docSnap) => {
    const v = docSnap.data();
    const cat = typeof v.activeCategory === 'string' ? v.activeCategory.trim() : '';
    if (!cat) return;
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat).push({ id: docSnap.id, data: v });
  });

  for (const [cat, docs] of grouped.entries()) {
    const catBoards = {};
    for (const [name, field] of Object.entries(boardsMeta)) {
      const isAll = name === 'all';
      catBoards[name] = docs
        .map((item) => formatRow(item.id, item.data, field, isAll))
        .filter((r) => r.score > 0 && isPlausibleLbRow(r))
        .sort((a, b) => b.score - a.score)
        .slice(0, SUBJECT_BOARD_LIMIT);
    }
    snapshot.bySubject[cat] = catBoards;
  }

  return snapshot;
}
