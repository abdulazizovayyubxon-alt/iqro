import React, { useState, useEffect, useContext, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { Crown, Medal, Trash2, AlertTriangle, Globe, BookOpen } from 'lucide-react';
import {
  collection, query, orderBy, limit, getDocs,
  doc, getDoc, where, getCountFromServer, deleteDoc, documentId
} from 'firebase/firestore';
import { db, auth } from '../firebase';
import { avatarUrl } from '../data/avatars';
import { SUBJECTS, isComingSoon } from '../data/mockData';
import { AuthContext } from '../context/AuthContext';
import { ToastContext } from '../context/ToastContext';
import { useAdmin } from '../hooks/useAdmin';
import { AppContext, getWeekId, getMonthId } from '../context/AppContext';
import { getLeague, nextLeague, leagueProgress } from '../utils/league';
import { decideLeaderboardSource } from '../utils/leaderboardSnapshot';
import { withWriteTimeout } from '../utils/firebaseError';
import { AnalyticsEvents } from '../services/analytics';
import './LeaderboardPage.css';

// Anti-farm — skoring o'zgartirilmaydi; faqat admin uchun shubhali hisoblarni belgilash.
// (har javobga maks 2 ball + kunlik maqsad bonusi +5 → o'rtacha ≤ ~2.5 ball/javob)
const farmFlags = (e, t) => {
  const flags = [];
  const answered = e.answered || 0;
  const correct = e.correct || 0;
  const score = e.totalScore || 0;
  const acc = answered > 0 ? correct / answered : 0;
  if (answered > 0 && score > answered * 3 + 20) flags.push(t('leaderboard.flagScore'));
  if (answered >= 200 && acc >= 0.98) flags.push(t('leaderboard.flagAccuracy'));
  return flags;
};

// ── O'QISH BYUDJETI: reyting keshi ─────────────────────────────────────────
// Ilgari bu sahifa `onSnapshot` (JONLI tinglovchi) ishlatardi. Top-50 dagi
// istalgan kishining bali o'zgarganda hujjatlar qayta o'qilardi — ya'ni
// foydalanuvchilar ko'paygan sari xarajat kvadratik o'sardi.
//
// Endi: bir martalik `getDocs` + 30 daqiqalik kesh. Reyting jonli bo'lishi
// shart emas. Foydalanuvchi sahifani qayta yuklasa (F5 / pull-to-refresh)
// kesh birinchi martada chetlab o'tiladi.
const LB_CACHE_TTL = 30 * 60 * 1000;
const LB_NET_TIMEOUT_MS = 8000;
const SNAPSHOT_MAX_AGE = 26 * 60 * 60 * 1000;

// Tezkor xotira (RAM) keshi — tablar ('all', 'weekly', 'monthly') o'rtasida
// almashganda JSON parse qilmasdan 0ms da yuklash uchun
const memLbCache = new Map();
const userRankCache = new Map();
// 1 marta o'qilgan `settings/leaderboard` hujjatini RAMda saqlaymiz:
// 30 ta fan ligasi va 3 ta davr orasida 0 Firestore read va 0ms kechikish bilan almashadi.
let memSnapshotDoc = { ts: 0, data: null };

/**
 * Snapshot vaqti — bugungi bo'lsa faqat soat, aks holda sana ham.
 * Buzuq qiymatda `null` qaytadi va yozuv umuman ko'rsatilmaydi.
 */
const formatSnapshotTime = (iso) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString()} ${time}`;
};

/**
 * Sahifa qayta yuklanganmi (F5 / pull-to-refresh)?
 * ⚠️ Muhim: faqat qayta yuklangandan keyingi BIRINCHI yuklashda kesh chetlab
 * o'tiladi. Keyingi tab almashishlarda kesh qayta ishlayveradi.
 */
let reloadConsumed = false;
const shouldBypassCacheOnReload = () => {
  if (reloadConsumed) return false;
  try {
    const nav = performance.getEntriesByType('navigation')[0];
    if (nav?.type === 'reload') {
      reloadConsumed = true;
      return true;
    }
  } catch { /* ignore */ }
  return false;
};

const readLbCache = (key, allowStale = false) => {
  const mem = memLbCache.get(key);
  if (mem) {
    if (allowStale || Date.now() - mem.ts <= LB_CACHE_TTL) {
      return { rows: mem.rows.map(r => ({ ...r })), at: mem.at };
    }
  }
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const cached = JSON.parse(raw);
    if (!cached?.rows) return null;
    if (!allowStale && Date.now() - cached.ts > LB_CACHE_TTL) return null;
    const result = { rows: cached.rows.map(r => ({ ...r })), at: cached.at || null };
    memLbCache.set(key, { ts: cached.ts, rows: result.rows, at: result.at });
    return result;
  } catch { return null; }
};

const writeLbCache = (key, rows, at) => {
  const now = Date.now();
  memLbCache.set(key, { ts: now, rows, at: at || null });
  try { localStorage.setItem(key, JSON.stringify({ ts: now, rows, at: at || null })); }
  catch { /* kvota to'lgan — kesh ixtiyoriy, jim o'tkazamiz */ }
};

// ── Kichik vizual komponentlar tashqariga chiqarildi (har renderda noldan yasalmasligi uchun) ──
const Avatar = React.memo(function Avatar({ entry, size = 44 }) {
  const isPodium = entry.rank <= 3;
  const ring = entry.rank === 1 ? '#F59E0B' : entry.rank === 2 ? '#9CA3AF' : '#B45309';
  const url = avatarUrl(entry.avatarId) || entry.photoURL;
  return (
    <div className={`lb-av-ring${isPodium ? ' podium' : ''}`} style={{ '--sz': `${size}px`, '--ring': ring }}>
      <div className="lb-av">
        {url
          ? <img src={url} alt={entry.name} loading="lazy" />
          : <span style={{ fontSize: size * 0.38 }}>{(entry.name || '?').charAt(0).toUpperCase()}</span>
        }
      </div>
    </div>
  );
});

const RankIcon = React.memo(function RankIcon({ rank }) {
  if (!rank) return <span className="lb-rank-num muted">—</span>;
  if (rank === 1) return <Crown size={20} style={{ color: '#F59E0B' }} />;
  if (rank === 2) return <Medal size={20} style={{ color: '#9CA3AF' }} />;
  if (rank === 3) return <Medal size={20} style={{ color: '#B45309' }} />;
  const num = Number(rank);
  const sizeClass = num >= 10000 ? ' rank-xs' : num >= 1000 ? ' rank-sm' : num >= 100 ? ' rank-md' : '';
  return <span className={`lb-rank-num${sizeClass}`}>{num.toLocaleString()}</span>;
});

const PodiumItem = React.memo(function PodiumItem({ entry, place, isFirst, t }) {
  const blockClass = place === 1 ? 'gold' : place === 2 ? 'silver' : 'bronze';
  const size = isFirst ? 64 : 52;
  const league = getLeague(entry.totalScore);
  return (
    <div
      className={`lb-podium-item${isFirst ? ' first' : ''}`}
      title={`${entry.name} • ${entry.score.toLocaleString()} ${t('leaderboard.points')}`}
    >
      {isFirst && <Crown size={28} className="lb-crown" />}
      <Avatar entry={entry} size={size} />
      <div className="lb-podium-name" title={entry.name}>{entry.name}</div>
      <div className="lb-podium-score">
        <span className="lb-podium-pts">{entry.score.toLocaleString()}</span>
        <span className="lb-podium-unit">{t('leaderboard.points')}</span>
      </div>
      <div className="lb-podium-meta">
        <span title={t('leaderboard.leagueTitle', { name: t(`leaderboard.leagues.${league.id}`, { defaultValue: league.name }) })}>{league.icon}</span>
        {entry.answered > 0 && <span>{t('test.questionsCount', { count: entry.answered })}</span>}
        {entry.streak > 0 && <span className="lb-podium-streak">🔥{entry.streak}</span>}
      </div>
      {entry.unvonTier >= 2 ? (
        <span className="lb-podium-tier">{t(`tracks.tier${entry.unvonTier}`)}</span>
      ) : (
        <span className="lb-podium-tier-placeholder" />
      )}
      <div className={`lb-podium-block ${blockClass}`}>{place}</div>
    </div>
  );
});

const LeaderRow = React.memo(function LeaderRow({ entry, pinned, isAdmin, sessionRankChange, t, onDelete }) {
  const isSuspicious = isAdmin && farmFlags(entry, t).length > 0;
  return (
    <div
      id={`lb-${entry.id}`}
      className={`lb-row${entry.isMe ? ' me' : pinned ? ' pinned' : ''}`}
    >
      {entry.isMe && <div className="lb-row-accent" />}
      <div className="lb-rank">
        <RankIcon rank={entry.rank} />
      </div>
      <Avatar entry={entry} size={40} />
      <div className="lb-info">
        <div className="lb-name-row">
          <span className="lb-name">{entry.name}</span>
          {entry.isMe && <span className="lb-badge me">{t('leaderboard.youBadge')}</span>}
          {entry.isMe && sessionRankChange !== 0 && (
            <span className={`lb-delta ${sessionRankChange > 0 ? 'up' : 'down'}`}>
              {sessionRankChange > 0 ? `▲ ${sessionRankChange}` : `▼ ${Math.abs(sessionRankChange)}`}
            </span>
          )}
          {pinned && !entry.isMe && <span className="lb-badge pin">PIN</span>}
          {isSuspicious && (
            <span
              title={t('leaderboard.suspiciousTitle', { flags: farmFlags(entry, t).join(', ') })}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 'var(--fs-2xs)', fontWeight: 800, color: 'var(--red)', background: 'var(--red-bg)', borderRadius: 6, padding: '1px 6px' }}
            >
              <AlertTriangle size={11} /> {t('leaderboard.suspicious')}
            </span>
          )}
        </div>
        <div className="lb-meta">
          {entry.unranked && <span className="lb-cta">{t('leaderboard.unranked')}</span>}
          {(() => {
            const lg = getLeague(entry.totalScore);
            return <span title={t('leaderboard.leagueTitle', { name: t(`leaderboard.leagues.${lg.id}`, { defaultValue: lg.name }) })}>{lg.icon}</span>;
          })()}
          {!entry.unranked && <span>{t('test.questionsCount', { count: entry.answered })}</span>}
          {entry.streak > 0 && <span>{t('leaderboard.streakDays', { count: entry.streak })}</span>}
          {entry.unvonTier >= 2 && (
            <span className="lb-unvon">{t(`tracks.tier${entry.unvonTier}`)}</span>
          )}
        </div>
      </div>
      <div className="lb-score-wrap">
        <div className={`lb-score${entry.isMe ? ' me' : ''}`}>
          {entry.score.toLocaleString()}
        </div>
        <div className="lb-score-lbl">{t('leaderboard.points')}</div>
      </div>
      {isAdmin && onDelete && (
        <button
          className="lb-del-btn"
          onClick={(e) => { e.stopPropagation(); onDelete(entry.id, entry.name); }}
        >
          <Trash2 size={16} />
        </button>
      )}
    </div>
  );
});

const LeaderboardPage = () => {
  const { t } = useTranslation();
  const { user } = useContext(AuthContext);
  const { state, cloudSynced } = useContext(AppContext);
  const { showToast } = useContext(ToastContext);
  const { isAdmin } = useAdmin();
  const [leaders, setLeaders] = useState([]);
  const [myEntry, setMyEntry] = useState(null); // top-50 tashqarisidagi "Siz" qatori
  const [loading, setLoading] = useState(true);
  const [deleteConfirm, setDeleteConfirm] = useState({ show: false, id: null, name: '' });

  // New states for safe/local improvements
  const [boardType, setBoardType] = useState('all'); // 'all' | 'weekly' | 'monthly'
  const [scope, setScopeState] = useState(() => {
    try {
      return localStorage.getItem('zehin_lb_scope') === 'global' ? 'global' : 'subject';
    } catch {
      return 'subject';
    }
  });
  const setScope = (next) => {
    setScopeState(next);
    try { localStorage.setItem('zehin_lb_scope', next); } catch { /* ignore */ }
  };
  const [selectedSubject, setSelectedSubject] = useState(() => state.activeCategory || 'chqbt');
  useEffect(() => {
    if (state.activeCategory) setSelectedSubject(state.activeCategory);
  }, [state.activeCategory]);
  const effectiveSubject = scope === 'subject' ? selectedSubject : null;

  const [sessionRankChange, setSessionRankChange] = useState(0);
  // Ro'yxat qachonlik holatini ko'rsatadi: snapshot sanasi (ISO) yoki
  // `null` = jonli so'rovdan olingan, ya'ni hozirgi holat.
  const [snapshotAt, setSnapshotAt] = useState(null);
  // Davr almashdi, lekin server surati hali OLDINGI davrniki (dushanba
  // ertalab / oyning 1-sanasi). Bu holatda jonli so'rovga TUSHMAYMIZ —
  // sabab `periodStale` izohida (AUDIT 2026-09-02, K-2).
  const [periodPending, setPeriodPending] = useState(false);

  // Reyting ko'rildi
  useEffect(() => {
    AnalyticsEvents.leaderboardView(boardType);
  }, [boardType]);

  // ── 1) Top-50 ro'yxatini yuklash (tezkor, kutishlarsiz) ──
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    const weekId = getWeekId();
    const monthId = getMonthId();
    const scoreField =
      boardType === 'weekly' ? `weekly_${weekId}`
        : boardType === 'monthly' ? `monthly_${monthId}`
          : 'totalScore';
    const cacheKey = effectiveSubject
      ? `zehin_lb_sub_${effectiveSubject}_${scoreField}`
      : `zehin_lb_${scoreField}`;

    setPeriodPending(false);

    // Keshni tekshiramiz: agar F5 emas bo'lsa, keshdan darhol ko'rsatamiz
    const bypass = shouldBypassCacheOnReload();
    if (bypass) memSnapshotDoc = { ts: 0, data: null };
    const cachedEntry = bypass ? null : readLbCache(cacheKey);

    if (cachedEntry) {
      const rows = cachedEntry.rows.map((r, i) => ({
        ...r,
        rank: r.rank || (i + 1),
        isMe: r.id === user.uid
      }));
      setLeaders(rows);
      setSnapshotAt(cachedEntry.at);
      setLoading(false);
    } else {
      setLoading(true);
      setSnapshotAt(null);
    }

    const sanitizeLbRows = (rows, isAllBoard) => (rows || [])
      .map((r) => {
        const totalScore = Math.max(0, Number(r.totalScore) || 0);
        const rawScore = Math.max(0, Number(r.score) || 0);
        const answered = Math.max(0, Number(r.answered) || 0);
        return {
          ...r,
          totalScore,
          answered,
          score: isAllBoard ? totalScore : Math.min(rawScore, totalScore),
        };
      })
      .filter((r) => r.answered <= 200_000 && r.totalScore <= r.answered * 3 + 1000);

    const toRow = (docSnap) => {
      const d = docSnap.data();
      const totalScore = Math.max(0, Number(d.totalScore) || 0);
      const rawScore = Math.max(0, Number(d[scoreField]) || 0);
      return {
        id: docSnap.id,
        name: d.displayName || d.userName || d.name || `#${docSnap.id.slice(0, 6)}`,
        score: boardType === 'all' ? totalScore : Math.min(rawScore, totalScore),
        totalScore,
        correct: Math.max(0, Number(d.totalCorrect) || 0),
        streak: Math.max(0, Number(d.dailyStreak) || 0),
        answered: Math.max(0, Number(d.totalAnswered) || 0),
        photoURL: d.photoURL || null,
        avatarId: d.avatarId || null,
        unvonTier: d.achievements?.unvonTier || 0
      };
    };

    const load = async () => {
      let results = cachedEntry?.rows || null;
      let periodStale = false;

      if (!results) {
        try {
          let snapData = (!bypass && memSnapshotDoc.data && (Date.now() - memSnapshotDoc.ts <= LB_CACHE_TTL))
            ? memSnapshotDoc.data
            : null;

          if (!snapData) {
            const snapDoc = await withWriteTimeout(
              getDoc(doc(db, 'settings', 'leaderboard')),
              LB_NET_TIMEOUT_MS
            );
            if (cancelled) return;
            snapData = snapDoc.exists() ? snapDoc.data() : null;
            if (snapData) {
              memSnapshotDoc = { ts: Date.now(), data: snapData };
            }
          }

          // ⚠️ KESHNI ISITISH: 1 ta o'qishda olingan hujjat ichida umumiy VA 30 ta fan taxtasi bor.
          if (snapData) {
            ['all', 'weekly', 'monthly'].forEach(bt => {
              const fName = bt === 'weekly' ? `weekly_${weekId}` : bt === 'monthly' ? `monthly_${monthId}` : 'totalScore';
              const decGlobal = decideLeaderboardSource({
                data: snapData,
                boardType: bt,
                subjectId: null,
                weekId,
                monthId,
                now: Date.now(),
                maxAgeMs: SNAPSHOT_MAX_AGE,
              });
              if (decGlobal.source === 'snapshot' && Array.isArray(decGlobal.rows)) {
                writeLbCache(`zehin_lb_${fName}`, decGlobal.rows, decGlobal.updatedAt);
              }
              if (effectiveSubject) {
                const decSub = decideLeaderboardSource({
                  data: snapData,
                  boardType: bt,
                  subjectId: effectiveSubject,
                  weekId,
                  monthId,
                  now: Date.now(),
                  maxAgeMs: SNAPSHOT_MAX_AGE,
                });
                if (decSub.source === 'snapshot' && Array.isArray(decSub.rows)) {
                  writeLbCache(`zehin_lb_sub_${effectiveSubject}_${fName}`, decSub.rows, decSub.updatedAt);
                }
              }
            });
          }

          const decision = decideLeaderboardSource({
            data: snapData,
            boardType,
            subjectId: effectiveSubject,
            weekId,
            monthId,
            now: Date.now(),
            maxAgeMs: SNAPSHOT_MAX_AGE,
          });

          if (decision.source === 'snapshot') {
            results = sanitizeLbRows(decision.rows, boardType === 'all');
            setSnapshotAt(decision.updatedAt);
            writeLbCache(cacheKey, results, decision.updatedAt);
          } else if (decision.source === 'periodPending') {
            periodStale = true;
          }
        } catch {
          // Snapshot ixtiyoriy — yiqilsa jonli so'rovga tushamiz
        }
      }

      if (periodStale) {
        results = [];
        setPeriodPending(true);
      }

      if (!results) {
        try {
          if (effectiveSubject) {
            // Murakkab (composite) indeks talab qilmaydigan 1-maydonli jonli zaxira so'rov
            const snap = await withWriteTimeout(
              getDocs(query(collection(db, 'userStats'), where('activeCategory', '==', effectiveSubject), limit(120))),
              LB_NET_TIMEOUT_MS
            );
            if (cancelled) return;
            results = sanitizeLbRows(snap.docs.map(toRow), boardType === 'all')
              .filter(r => r.score > 0)
              .sort((a, b) => b.score - a.score)
              .slice(0, 25);
          } else {
            const snap = await withWriteTimeout(
              getDocs(query(collection(db, 'userStats'), orderBy(scoreField, 'desc'), limit(50))),
              LB_NET_TIMEOUT_MS
            );
            if (cancelled) return;
            results = sanitizeLbRows(snap.docs.map(toRow), boardType === 'all');
          }
          setSnapshotAt(null);
          writeLbCache(cacheKey, results, null);
        } catch (liveErr) {
          if (cancelled) return;
          const stale = readLbCache(cacheKey, true);
          if (stale) {
            results = stale.rows;
            setSnapshotAt(stale.at);
          } else {
            console.error('Leaderboard load error:', liveErr);
            results = [];
          }
        }
      }

      if (cancelled) return;

      const rowsToDisplay = results.map((r, i) => ({
        ...r,
        rank: r.rank || (i + 1),
        isMe: r.id === user.uid
      }));

      setLeaders(rowsToDisplay);
      setLoading(false);
    };

    load();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, boardType, effectiveSubject]);

  // ── 2) "Siz" qatorini hisoblash (asosiy ro'yxatni kutmasdan, fon rejimida) ──
  const weekId = getWeekId();
  const monthId = getMonthId();
  const activeScoreField =
    boardType === 'weekly' ? `weekly_${weekId}`
      : boardType === 'monthly' ? `monthly_${monthId}`
        : 'totalScore';
  const myActiveScore = state[activeScoreField] || 0;
  const myTotalScore = state.totalScore || 0;
  const myTotalCorrect = state.totalCorrect || 0;
  const myDailyStreak = state.dailyStreak || 0;
  const myTotalAnswered = state.totalAnswered || 0;
  const myUnvonTier = state.achievements?.unvonTier || 0;

  useEffect(() => {
    if (!user) {
      setMyEntry(null);
      return;
    }

    // Boshqa fanning ligasini tomosha qilayotganda "Siz" qatorini yopishtirmaymiz
    if (effectiveSubject && effectiveSubject !== state.activeCategory) {
      setMyEntry(null);
      return;
    }

    const meInLeaders = leaders.find(r => r.id === user.uid);
    if (meInLeaders) {
      setMyEntry(null);
      return;
    }

    if (loading || periodPending) return;

    let cancelled = false;
    const scoreField = activeScoreField;
    const myScore = myActiveScore;
    const base = {
      id: user.uid,
      name: user.displayName || user.email?.split('@')[0] || t('leaderboard.you'),
      score: myScore,
      totalScore: myTotalScore,
      correct: myTotalCorrect,
      streak: myDailyStreak,
      answered: myTotalAnswered,
      photoURL: user.photoURL || null,
      avatarId: user.avatarId || null,
      unvonTier: myUnvonTier,
      isMe: true
    };

    if (myScore <= 0) {
      if (!cloudSynced) {
        // Hali bulut statistikasi yuklanmagan bo'lsa, noto'g'ri 0 ko'rsatmaymiz
        setMyEntry(null);
      } else {
        setMyEntry({ ...base, rank: null, unranked: true });
      }
      return;
    }

    // Fan ligasida murakkab (composite) indeks so'rovisiz 0 o'qishda aniqlaymiz
    if (effectiveSubject) {
      const exactRank = leaders.length < 25
        ? leaders.filter(r => r.score > myScore).length + 1
        : null;
      setMyEntry({ ...base, rank: exactRank });
      return;
    }

    // myScore > 0: oldin hisoblangan bo'lsa keshdan olamiz
    const rankCacheKey = `${user.uid}_${scoreField}_${myScore}`;
    const cachedRank = userRankCache.get(rankCacheKey);
    if (cachedRank !== undefined) {
      setMyEntry({ ...base, rank: cachedRank });
      return;
    }

    setMyEntry(prev => (prev?.id === user.uid ? { ...base, rank: prev.rank } : { ...base, rank: null }));

    const calcRank = async () => {
      try {
        const [above, tiedAbove] = await Promise.allSettled([
          withWriteTimeout(
            getCountFromServer(query(
              collection(db, 'userStats'),
              where(scoreField, '>', myScore)
            )),
            5000
          ),
          withWriteTimeout(
            getCountFromServer(query(
              collection(db, 'userStats'),
              where(scoreField, '==', myScore),
              where(documentId(), '>', user.uid)
            )),
            5000
          )
        ]);

        if (cancelled) return;

        if (above.status === 'fulfilled') {
          const tie = tiedAbove.status === 'fulfilled' ? tiedAbove.value.data().count : 0;
          const finalRank = above.value.data().count + tie + 1;
          userRankCache.set(rankCacheKey, finalRank);
          setMyEntry({ ...base, rank: finalRank });
        } else {
          setMyEntry({ ...base, rank: null });
        }
      } catch {
        if (!cancelled) setMyEntry({ ...base, rank: null });
      }
    };

    calcRank();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, leaders, loading, periodPending, boardType, effectiveSubject, state.activeCategory, activeScoreField, myActiveScore, myTotalScore, myTotalCorrect, myDailyStreak, myTotalAnswered, myUnvonTier, cloudSynced, t]);

  // Session rank tracking for safe shifts
  useEffect(() => {
    if (loading) return;
    const me = leaders.find(r => r.id === user?.uid);
    const currentRank = me ? me.rank : (myEntry ? myEntry.rank : null);
    
    if (currentRank) {
      const sessionKey = `iqro_initial_rank_${boardType}`;
      const saved = sessionStorage.getItem(sessionKey);
      if (!saved) {
        sessionStorage.setItem(sessionKey, currentRank.toString());
        setSessionRankChange(0);
      } else {
        const initialRank = parseInt(saved, 10);
        setSessionRankChange(initialRank - currentRank);
      }
    } else {
      setSessionRankChange(0);
    }
  }, [leaders, myEntry, loading, boardType, user?.uid]);

  const handleDeleteClick = useCallback((id, name) => {
    setDeleteConfirm({ show: true, id, name });
  }, []);

  const executeDelete = async () => {
    const targetId = deleteConfirm.id;
    try {
      await deleteDoc(doc(db, 'userStats', targetId));
      // `settings/leaderboard` 26 soatlik snapshotidan ham darhol tozalaymiz —
      // barcha foydalanuvchilar ekranidan ham o'sha zahoti yo'qoladi.
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (idToken) {
          await fetch('/api/notify-admin?action=clean-leaderboard', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ uid: targetId }),
          });
        }
      } catch { /* zaxira: keyingi cron baribir tozalaydi */ }
      try {
        memSnapshotDoc = { ts: 0, data: null };
        memLbCache.clear();
        userRankCache.clear();
        Object.keys(localStorage)
          .filter(k => k.startsWith('zehin_lb_'))
          .forEach(k => localStorage.removeItem(k));
      } catch { /* kesh ixtiyoriy */ }
      setLeaders(prev => prev
        .filter(r => r.id !== targetId)
        .map((r, i) => ({ ...r, rank: i + 1 }))
      );
      showToast(t('leaderboard.toastDeleted'), 'success');
    } catch (e) {
      showToast(t('exam.toastError'), 'error');
    } finally {
      setDeleteConfirm({ show: false, id: null, name: '' });
    }
  };

  // Top 3 podium
  const top3 = leaders.slice(0, 3);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className={`lb-page${myEntry ? ' has-pinned' : ''}`}>
      <div className="lb-header">
        <h1 className="lb-title">{t('leaderboard.title')}</h1>
        <p className="lb-subtitle">{t('leaderboard.subtitle')}</p>
      </div>

      {/* ── Ro'yxat qachonlik holat ekani ────────────────────────────────
          Reyting kuniga bir marta (cron 14:00, Toshkent) oldindan hisoblanadi: bu 50 ta
          o'qishni 1 taga tushiradi. Raqamning eskiligini YASHIRMAYMIZ —
          foydalanuvchi ball yig'ib taxta qimirlamasa, sababini bilishi kerak.
          Jonli so'rovdan kelgan bo'lsa (`snapshotAt === null`) hech narsa
          yozilmaydi: «hozirgi holat» — standart kutilma, izohga muhtoj emas. */}
      {!loading && snapshotAt && formatSnapshotTime(snapshotAt) && (
        <div className="lb-freshness">
          {t('leaderboard.updatedAt', { time: formatSnapshotTime(snapshotAt) })}
        </div>
      )}

      {/* ── Reyting ko'lami: Fan ligasi (30 ta fan alohida) vs Umumiy ── */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
        <div style={{
          display: 'flex', background: 'var(--bg3)', borderRadius: 12, padding: 3, gap: 3,
          border: '1px solid var(--border)',
        }}>
          <button
            type="button"
            onClick={() => setScope('subject')}
            style={{
              flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              padding: '9px 10px', borderRadius: 9, border: 'none', cursor: 'pointer',
              fontFamily: 'inherit', fontSize: 'var(--fs-sm)', fontWeight: 800,
              background: scope === 'subject' ? 'var(--bg2)' : 'transparent',
              color: scope === 'subject' ? 'var(--accent)' : 'var(--text3)',
              boxShadow: scope === 'subject' ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
            }}
          >
            <BookOpen size={15} /> {t('leaderboard.scopeSubject', 'Fan ligasi')}
          </button>
          <button
            type="button"
            onClick={() => setScope('global')}
            style={{
              flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              padding: '9px 10px', borderRadius: 9, border: 'none', cursor: 'pointer',
              fontFamily: 'inherit', fontSize: 'var(--fs-sm)', fontWeight: 800,
              background: scope === 'global' ? 'var(--bg2)' : 'transparent',
              color: scope === 'global' ? 'var(--accent)' : 'var(--text3)',
              boxShadow: scope === 'global' ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
            }}
          >
            <Globe size={15} /> {t('leaderboard.scopeGlobal', 'Umumiy reyting')}
          </button>
        </div>

        {scope === 'subject' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label htmlFor="lb-subject-select" style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, color: 'var(--text3)', whiteSpace: 'nowrap' }}>
              {t('leaderboard.subjectLabel', "Yo'nalish:")}
            </label>
            <select
              id="lb-subject-select"
              value={selectedSubject}
              onChange={(e) => setSelectedSubject(e.target.value)}
              style={{
                flex: 1, padding: '9px 12px', borderRadius: 11,
                border: '1.5px solid var(--border)', background: 'var(--bg2)',
                color: 'var(--text)', fontFamily: 'inherit', fontSize: 'var(--fs-sm)',
                fontWeight: 700, outline: 'none', cursor: 'pointer',
              }}
            >
              {SUBJECTS.filter(s => !isComingSoon(s.id)).map(sub => (
                <option key={sub.id} value={sub.id}>
                  {sub.id === state.activeCategory
                    ? `★ ${sub.name} (${t('leaderboard.mySubjectTag', 'Mening fanim')})`
                    : sub.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Board type tabs */}
      <div className="lb-tabs">
        {[
          { id: 'all', label: t('leaderboard.tabAll') },
          { id: 'weekly', label: t('leaderboard.tabWeekly') },
          { id: 'monthly', label: t('leaderboard.tabMonthly') }
        ].map(tab => (
          <button
            key={tab.id}
            className={`lb-tab${boardType === tab.id ? ' active' : ''}`}
            onClick={() => setBoardType(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Mening ligam — kosmetik daraja + keyingi darajaga progress */}
      {!loading && (() => {
        const myStat = leaders.find(r => r.isMe) || myEntry;
        const myScore = myStat?.totalScore || state.totalScore || 0;
        const lg = getLeague(myScore);
        const nxt = nextLeague(myScore);
        const prog = leagueProgress(myScore);
        const lgName = t(`leaderboard.leagues.${lg.id}`, { defaultValue: lg.name });
        const nxtName = nxt ? t(`leaderboard.leagues.${nxt.id}`, { defaultValue: nxt.name }) : '';
        return (
          <div className="glass-panel" style={{ padding: '14px 16px', borderRadius: 16, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ fontSize: 'var(--fs-7xl)', lineHeight: 1 }}>{lg.icon}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 'var(--fs-lg)', color: lg.color }}>{t('leaderboard.leagueSuffix', { name: lgName })}</div>
                <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', marginTop: 2 }}>
                  {nxt ? t('leaderboard.toNextLeague', { name: nxtName, points: (nxt.min - myScore).toLocaleString() }) : t('leaderboard.topLeague')}
                </div>
              </div>
            </div>
            {nxt && (
              <div style={{ height: 7, background: 'var(--bg3)', borderRadius: 4, overflow: 'hidden', marginTop: 10 }}>
                <div style={{ width: `${prog * 100}%`, height: '100%', background: lg.color, borderRadius: 4, transition: 'width 0.5s ease' }} />
              </div>
            )}
          </div>
        );
      })()}

      {!loading && top3.length >= 3 && (
        <div className="lb-podium">
          <PodiumItem entry={top3[1]} place={2} t={t} />
          <PodiumItem entry={top3[0]} place={1} isFirst t={t} />
          <PodiumItem entry={top3[2]} place={3} t={t} />
        </div>
      )}

      <div className="lb-list-wrap">
        {loading ? (
          <div className="lb-empty">{t('common.loading')}</div>
        ) : periodPending ? (
          // K-2: davr almashdi, surat hali eski. Bo'sh ro'yxat o'rniga SABAB.
          <div className="lb-empty">
            {boardType === 'weekly' ? t('leaderboard.newWeek') : t('leaderboard.newMonth')}
          </div>
        ) : leaders.length === 0 ? (
          <div className="lb-empty">{t('leaderboard.empty')}</div>
        ) : (
          <div className="lb-list">
            {/* Podium ko'rsatilganda top-3 ro'yxatda takrorlanmaydi — 4-o'rindan boshlaymiz */}
            {(top3.length >= 3 ? leaders.slice(3) : leaders).map((entry, idx) => (
              <motion.div key={entry.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(idx * 0.015, 0.2) }}>
                <LeaderRow
                  entry={entry}
                  isAdmin={isAdmin}
                  sessionRankChange={sessionRankChange}
                  t={t}
                  onDelete={handleDeleteClick}
                />
              </motion.div>
            ))}
          </div>
        )}
      </div>

      {myEntry && (
        <div className="lb-pinned-wrap">
          <div className="lb-pinned-divider">
            <div className="lb-pinned-dots">• • •</div>
          </div>
          <LeaderRow
            entry={myEntry}
            pinned
            isAdmin={isAdmin}
            sessionRankChange={sessionRankChange}
            t={t}
            onDelete={handleDeleteClick}
          />
        </div>
      )}

      {deleteConfirm.show && (
        <div className="lb-modal-overlay">
          <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="glass-panel lb-confirm">
            <div className="lb-confirm-emoji">⚠️</div>
            <h3 className="lb-confirm-title">{t('leaderboard.deleteTitle')}</h3>
            <p className="lb-confirm-text">{t('leaderboard.deleteText', { name: deleteConfirm.name })}</p>
            <div className="lb-confirm-actions">
              <button className="btn btn-outline" onClick={() => setDeleteConfirm({ show: false, id: null, name: '' })}>{t('common.cancel')}</button>
              <button className="btn lb-confirm-del" onClick={executeDelete}>{t('common.delete')}</button>
            </div>
          </motion.div>
        </div>
      )}

    </motion.div>
  );
};

export default LeaderboardPage;
