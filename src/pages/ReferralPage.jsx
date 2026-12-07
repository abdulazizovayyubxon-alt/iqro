/**
 * ReferralPage.jsx — Do'stlarni taklif qilish, 1-bosishda bonusni Pro'ga aylantirish va promo/do'st kodi kiritish
 */
import React, { useState, useEffect, useContext, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { motion, AnimatePresence } from 'framer-motion';
import { Copy, Check, Share2, AlertCircle, Ticket, Users, Zap, Send } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ToastContext } from '../context/ToastContext';
import GiftBox from '../components/shared/GiftBox';
import { redeemPromo, PROMO_ERRORS } from '../services/promo';
import {
  getUserReferralCode,
  buildReferralLink,
  getReferralStats,
  redeemReferralBonusForPro,
  getReferralDiscountCountdown,
  MAX_REFERRALS,
  BONUS_MAX_REFERRALS,
  getDynamicMaxReferrals,
  REFERRAL_BONUS,
  REFERRAL_DISCOUNT,
  MAX_REFERRAL_DISCOUNT_SUM,
} from '../services/referral';
import { SUBJECT_COUNT } from '../data/mockData';
import { QUESTION_COUNT_TEXT } from '../config';

const fmtSum = (n) => Number(n || 0).toLocaleString(i18n.language === 'ru' ? 'ru-RU' : i18n.language === 'en' ? 'en-US' : 'uz-UZ') + ' ' + i18n.t('referral.currency');

export default function ReferralPage() {
  const { t } = useTranslation();
  const { user, userDoc, updateUserData } = useAuth();
  const { showToast } = useContext(ToastContext);

  const [refCode, setRefCode] = useState('');
  const [refLink, setRefLink] = useState('');
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false); // false | 'code' | 'link'
  const [redeemingBonus, setRedeemingBonus] = useState(false);

  // ── Promo-kod / Do'st taklif kodi kiritish holati ──
  const [promoCode, setPromoCode] = useState('');
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoMsg, setPromoMsg] = useState(null); // { type: 'ok'|'err', text }

  const handleRedeemPromo = async () => {
    const code = promoCode.trim();
    if (!code || promoLoading) return;
    setPromoLoading(true);
    setPromoMsg(null);
    const res = await redeemPromo(code);
    setPromoLoading(false);
    if (res.ok) {
      if (res.type === 'referral_link') {
        updateUserData({
          referralDiscount: res.value || 50,
          ...(res.referrerName ? { referredByName: res.referrerName } : {}),
        });
        setPromoMsg({
          type: 'ok',
          text: res.referrerName
            ? `🎉 Do'stingiz (${res.referrerName}) kodi ulandi! 1 oylikda -${res.value}%, yirik paketlarda -${fmtSum(MAX_REFERRAL_DISCOUNT_SUM)} chegirma faollashdi.`
            : `🎉 Do'st kodi ulandi! 1 oylikda -${res.value}%, yirik paketlarda -${fmtSum(MAX_REFERRAL_DISCOUNT_SUM)} chegirma faollashdi.`,
        });
      } else if (res.type === 'percent') {
        const expIso = new Date(Date.now() + 30 * 86400000).toISOString();
        updateUserData({ promoDiscount: { code: code.toUpperCase(), percent: res.value, expiresAt: expIso } });
        setPromoMsg({ type: 'ok', text: t('referral.promoPercentOk', { value: res.value }) });
      } else {
        const base = user?.premiumExpire && new Date(user.premiumExpire) > new Date()
          ? new Date(user.premiumExpire) : new Date();
        const newExpire = new Date(base.getTime() + Number(res.value) * 86400000).toISOString();
        updateUserData({ isPremium: true, isTruePremium: true, premiumExpire: newExpire, premiumPlan: 'promo', trialStatus: 'premium' });
        setPromoMsg({ type: 'ok', text: t('referral.promoDaysOk', { value: res.value }) });
      }
      setPromoCode('');
      showToast(t('referral.promoActivated'), 'success');
    } else {
      setPromoMsg({ type: 'err', text: PROMO_ERRORS[res.error] || t('exam.toastError') });
    }
  };

  const handleBonusToPro = async (tier) => {
    if (redeemingBonus) return;
    setRedeemingBonus(true);
    try {
      const res = await redeemReferralBonusForPro(tier);
      if (res.ok) {
        updateUserData({
          isPremium: true,
          isTruePremium: true,
          premiumExpire: res.premiumExpire,
          referralBonus: res.remainingBonus,
          trialStatus: 'premium',
        });
        showToast(`⚡ Tabriklaymiz! +${res.daysAdded} kun Pro obuna faollashtirildi!`, 'success');
        import('canvas-confetti').then((m) => m.default({ particleCount: 110, spread: 70, origin: { y: 0.6 } })).catch(() => {});
      } else {
        showToast("Bonusni almashtirishda xatolik yuz berdi", 'error');
      }
    } finally {
      setRedeemingBonus(false);
    }
  };

  const loadData = useCallback(async () => {
    if (!user?.uid) return;
    setLoading(true);
    try {
      const code = await getUserReferralCode(user.uid, user.displayName);
      const link = buildReferralLink(code);
      const st = await getReferralStats(user.uid);
      setRefCode(code);
      setRefLink(link);
      setStats(st);
    } catch {
      showToast(t('referral.loadError'), 'error');
    }
    setLoading(false);
  }, [user?.uid, user?.displayName, showToast, t]);

  useEffect(() => {
    if (!user?.uid) return;
    loadData();
  }, [user?.uid, loadData]);

  // Yangi do'st to'laganda konfetti
  useEffect(() => {
    if (stats?.paid > 0 && user?.uid) {
      const seenKey = `zehin_last_seen_paid_${user.uid}`;
      const rawSeen = localStorage.getItem(seenKey) ?? localStorage.getItem('iqro_last_seen_paid') ?? '0';
      const lastSeenPaid = parseInt(rawSeen, 10) || 0;
      if (stats.paid > lastSeenPaid) {
        import('canvas-confetti').then((module) => {
          const confetti = module.default;
          confetti({ particleCount: 150, spread: 80, origin: { y: 0.6 } });
        }).catch(() => {});
        localStorage.setItem(seenKey, stats.paid.toString());
        localStorage.removeItem('iqro_last_seen_paid');
      }
    }
  }, [stats?.paid, user?.uid]);

  const copyToClipboard = async (text, type) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(type);
      showToast(type === 'code' ? t('referral.codeCopied') : t('referral.linkCopied'), 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast(t('referral.copyFailed'), 'error');
    }
  };

  const getShareMessage = (senderName, platform = 'general') => {
    const name = senderName || t('referral.shareDefaultName');
    const firstName = name.split(' ')[0];

    if (platform === 'telegram') {
      return t('referral.shareMsgTelegram', { firstName, percent: REFERRAL_DISCOUNT, link: refLink });
    }

    const messages = [
      t('referral.shareMsg1', { percent: REFERRAL_DISCOUNT, link: refLink }),
      t('referral.shareMsg2', { firstName, link: refLink }),
      t('referral.shareMsg3', {
        firstName, percent: REFERRAL_DISCOUNT, link: refLink,
        subjects: SUBJECT_COUNT, questions: QUESTION_COUNT_TEXT,
      }),
      t('referral.shareMsg4', { percent: REFERRAL_DISCOUNT, link: refLink }),
    ];

    const idx = Math.floor(Math.random() * messages.length);
    return messages[idx];
  };

  const shareReferral = async () => {
    const msg = getShareMessage(user?.displayName);
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    if (navigator.share && isMobile) {
      try {
        await navigator.share({
          title: t('referral.shareTitle'),
          text: msg,
          url: refLink,
        });
      } catch { /* bekor qilingan */ }
    } else {
      await copyToClipboard(msg, 'link');
    }
  };

  const shareViaTelegram = () => {
    const msg = getShareMessage(user?.displayName, 'telegram')
      .replace(refLink, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const text = encodeURIComponent(msg);
    window.open(
      `https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${text}`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  const nudgeFriendViaTelegram = (friendName, daysLeft) => {
    const first = (friendName || '').trim().split(/\s+/)[0];
    const greeting = first ? `Assalomu alaykum, ${first}!` : 'Assalomu alaykum!';
    const deadlinePart = daysLeft
      ? `Zehin platformasida sizga ulangan -50% chegirma tugashiga ${daysLeft} kun qoldi.`
      : "Zehin platformasida sizga ulangan maxsus do'st chegirmasi faol turibdi.";
    const text = `${greeting} 🎓\n\n${deadlinePart} Attestatsiya va sertifikat testlariga birga tayyorlanaylik — chegirmadan ulgurib foydalanib oling 👇`;
    window.open(
      `https://t.me/share/url?url=${encodeURIComponent('https://zehin.uz')}&text=${encodeURIComponent(text)}`,
      '_blank',
      'noopener,noreferrer'
    );
  };

  if (!user) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '60vh' }}>
        <div style={{ textAlign: 'center', color: 'var(--text3)' }}>
          <AlertCircle size={40} style={{ marginBottom: 12 }} />
          <div>{t('referral.loginFirst')}</div>
        </div>
      </div>
    );
  }

  const paidCount = stats?.paid || 0;
  const dynamicMax = getDynamicMaxReferrals(paidCount);
  const spendableBonus = userDoc?.referralBonus != null ? Math.max(0, Number(userDoc.referralBonus) || 0) : (stats?.totalBonus || 0);
  const earnedTotal = stats?.totalBonus || 0;
  const remainingFriends = Math.max(0, dynamicMax - paidCount);
  const visualBoxes = Math.min(dynamicMax, BONUS_MAX_REFERRALS);
  const activeGuestCountdown = !user?.isTruePremium ? getReferralDiscountCountdown(userDoc) : { active: false };

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      style={{ maxWidth: 600, margin: '0 auto', padding: '20px 16px 100px' }}
    >
      <h1 style={{ fontSize: 'var(--fs-5xl)', fontWeight: 900, color: 'var(--text)', margin: '0 0 6px', lineHeight: 1.2 }}>
        {t('referral.headlineTitle')}
      </h1>
      <p style={{ fontSize: 'var(--fs-base)', color: 'var(--text3)', marginBottom: 20, lineHeight: 1.5 }}>
        Do&apos;stingizga 1 oylikda -{REFERRAL_DISCOUNT}% (yirik paketlarda -{fmtSum(MAX_REFERRAL_DISCOUNT_SUM)}) chegirma, sizga esa har bir to&apos;lagan do&apos;st uchun +{fmtSum(REFERRAL_BONUS)} bonus!
      </p>

      {/* Agar foydalanuvchining O'ZIDA do'st sovg'a qilgan chegirma faol bo'lsa — muddatini ko'rsatamiz */}
      {activeGuestCountdown.active && (
        <div style={{
          marginBottom: 14, padding: '12px 14px', borderRadius: 14,
          background: 'var(--green-bg)', border: '1.5px solid var(--green)',
          color: 'var(--green)', fontSize: 'var(--fs-sm)', fontWeight: 700, lineHeight: 1.45,
        }}>
          🎁 Sizda {userDoc?.referredByName ? `${userDoc.referredByName} ulashgan ` : ''}do&apos;st chegirmasi faol: 1 oylikda -50% (-25 000 so&apos;m), yirik paketlarda -30 000 so&apos;m!
          {!activeGuestCountdown.isLegacy && (
            <span style={{ display: 'block', fontSize: 'var(--fs-xs)', marginTop: 3, color: 'var(--text2)' }}>
              ⏳ Amal qilish muddati: {activeGuestCountdown.daysLeft <= 2 ? `${activeGuestCountdown.hoursLeft} soat qoldi` : `${activeGuestCountdown.daysLeft} kun qoldi`}
            </span>
          )}
        </div>
      )}

      {loading ? (
        <div style={{ textAlign: 'center', padding: 60, color: 'var(--text3)' }}>
          <div style={{ fontSize: 'var(--fs-9xl)', marginBottom: 12 }}>⏳</div>
          <div>{t('common.loading')}</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>

          {/* ── Bonus & Mukofotlar ── */}
          <div style={{ background: 'var(--bg2)', border: '1.5px solid var(--border)', borderRadius: 18, overflow: 'hidden' }}>
            <div style={{ background: 'linear-gradient(135deg, var(--cta), #0D5C8C)', padding: '20px 18px', color: '#fff' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--fs-sm)', fontWeight: 700, color: 'rgba(255,255,255,0.85)', letterSpacing: 0.3 }}>{t('referral.collectedBonus')}</div>
                  <div style={{ fontSize: 'var(--fs-9xl)', fontWeight: 900, margin: '2px 0', lineHeight: 1.05 }}>{fmtSum(spendableBonus)}</div>
                  <div style={{ fontSize: 'var(--fs-sm)', color: 'rgba(255,255,255,0.78)' }}>
                    {t('referral.perPaidFriend', { amount: fmtSum(REFERRAL_BONUS) })}
                    {earnedTotal > spendableBonus && (
                      <span> · {t('referral.totalEarned', { amount: fmtSum(earnedTotal) })}</span>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'rgba(255,255,255,0.2)', padding: '7px 13px', borderRadius: 20, fontWeight: 800, fontSize: 'var(--fs-base)', flexShrink: 0, whiteSpace: 'nowrap' }}>
                  <Users size={15} strokeWidth={2.5} /> {paidCount}/{dynamicMax}
                </div>
              </div>

              {/* 1-bosishda yig'ilgan bonusni Pro kuniga almashtirish (operator kutmasdan!) */}
              {spendableBonus >= 25000 && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
                  <button
                    type="button"
                    disabled={redeemingBonus}
                    onClick={() => handleBonusToPro('15d')}
                    style={{
                      flex: 1, minWidth: 165, padding: '10px 12px', borderRadius: 12,
                      border: '1.5px solid rgba(255,255,255,0.55)', background: 'rgba(255,255,255,0.16)',
                      color: '#fff', fontSize: 'var(--fs-xs)', fontWeight: 800,
                      cursor: redeemingBonus ? 'wait' : 'pointer', fontFamily: 'inherit',
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                    }}
                  >
                    <Zap size={14} /> 25 000 bonus → +15 kun Pro
                  </button>
                  {spendableBonus >= 50000 && (
                    <button
                      type="button"
                      disabled={redeemingBonus}
                      onClick={() => handleBonusToPro('30d')}
                      style={{
                        flex: 1, minWidth: 165, padding: '10px 12px', borderRadius: 12,
                        border: 'none', background: '#fff', color: '#0D5C8C',
                        fontSize: 'var(--fs-xs)', fontWeight: 900,
                        cursor: redeemingBonus ? 'wait' : 'pointer', fontFamily: 'inherit',
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                      }}
                    >
                      👑 50 000 bonus → +30 kun Pro
                    </button>
                  )}
                </div>
              )}

              {/* Progress bar */}
              <div style={{ position: 'relative', height: 8, background: 'rgba(255,255,255,0.25)', borderRadius: 6, marginTop: 16, overflow: 'hidden' }}>
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.min(100, (paidCount / dynamicMax) * 100)}%` }}
                  transition={{ duration: 1, ease: 'easeOut' }}
                  style={{ position: 'absolute', top: 0, left: 0, bottom: 0, background: '#fff', borderRadius: 6 }}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 7, fontSize: 'var(--fs-xs)', color: 'rgba(255,255,255,0.8)', fontWeight: 600 }}>
                {remainingFriends > 0 ? (
                  <span style={{ color: '#FCD34D' }}>
                    {t('referral.progressLeft', { count: remainingFriends, amount: fmtSum(REFERRAL_BONUS * remainingFriends) })}
                  </span>
                ) : (
                  <span style={{ color: '#6EE7B7' }}>{t('referral.progressComplete')}</span>
                )}
              </div>
            </div>

            {/* Mukofot yo'lakchasi (5 → 7 → 20 Elchi zinapoyasi) */}
            <div style={{ padding: 14 }}>
              {paidCount >= BONUS_MAX_REFERRALS ? (
                <div style={{ marginBottom: 12, background: 'var(--green-bg)', border: '1px solid var(--green)', borderRadius: 10, padding: '9px 12px', fontSize: 'var(--fs-sm)', fontWeight: 700, color: 'var(--green)' }}>
                  🏆 Zehin Oliy Elchisi! Sizga 20 tagacha taklif sloti ochildi ({paidCount}/20 · har biri +{fmtSum(REFERRAL_BONUS)}).
                </div>
              ) : paidCount >= MAX_REFERRALS ? (
                <div style={{ marginBottom: 12, background: 'var(--amber-bg)', border: '1px solid var(--amber)', borderRadius: 10, padding: '9px 12px', fontSize: 'var(--fs-sm)', fontWeight: 700, color: 'var(--amber)' }}>
                  {t('referral.extraUnlocked')}
                </div>
              ) : null}

              <div style={{
                display: 'grid',
                gridTemplateColumns: visualBoxes > 5 ? 'repeat(auto-fit, minmax(66px, 1fr))' : 'repeat(5, minmax(0, 1fr))',
                gap: 7,
              }}>
                {Array.from({ length: visualBoxes }).map((_, i) => {
                  const isPaid = i < paidCount;
                  const isPending = !isPaid && i < (paidCount + (stats?.pending || 0));
                  const isExtraSlot = i >= MAX_REFERRALS;
                  return (
                    <motion.div
                      key={i}
                      initial={{ scale: 0.8, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ delay: i * 0.06 }}
                      style={{
                        padding: '11px 2px', borderRadius: 13, textAlign: 'center', position: 'relative',
                        background: isPaid ? 'var(--green-bg)' : isPending ? 'var(--amber-bg)' : isExtraSlot ? 'var(--accent-bg, var(--bg3))' : 'var(--bg3)',
                        border: `1.5px ${isExtraSlot && !isPaid ? 'dashed' : 'solid'} ${isPaid ? 'var(--green)' : isPending ? 'var(--amber)' : isExtraSlot ? 'var(--accent)' : 'var(--border)'}`,
                        boxShadow: isPaid ? '0 4px 12px rgba(16,185,129,0.18)' : 'none',
                      }}>
                      {isExtraSlot && !isPaid && !isPending && (
                        <div style={{ position: 'absolute', top: -7, left: '50%', transform: 'translateX(-50%)', background: 'var(--accent)', color: '#fff', fontSize: 'var(--fs-3xs)', fontWeight: 800, padding: '1px 5px', borderRadius: 6, whiteSpace: 'nowrap' }}>
                          {t('referral.extraSlotTag')}
                        </div>
                      )}
                      <motion.div
                        animate={isPaid ? { y: [0, -4, 0], scale: [1, 1.1, 1] } : {}}
                        transition={isPaid ? { repeat: Infinity, duration: 2, ease: 'easeInOut' } : {}}
                        style={{ marginBottom: 5, display: 'flex', justifyContent: 'center', alignItems: 'center', height: 28, opacity: isPending ? 0.9 : 1 }}
                      >
                        {isPending ? <span style={{ fontSize: 'var(--fs-4xl)' }}>⏳</span> : <GiftBox size={27} />}
                      </motion.div>
                      <div style={{ fontSize: 'var(--fs-3xs)', fontWeight: 800, color: isPaid ? 'var(--green)' : isPending ? 'var(--amber)' : 'var(--text3)', whiteSpace: 'nowrap' }}>
                        {isPaid ? t('referral.rewardGot') : isPending ? t('referral.rewardWaiting') : `+${Math.round(REFERRAL_BONUS / 1000)}k`}
                      </div>
                    </motion.div>
                  );
                })}
              </div>
              {!stats?.canInviteMore && (
                <div style={{ marginTop: 12, background: 'var(--green-bg)', border: '1px solid var(--green)', borderRadius: 10, padding: '10px 14px', fontSize: 'var(--fs-md)', color: 'var(--green)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  {t('referral.maxReached', { count: dynamicMax })}
                </div>
              )}
            </div>
          </div>

          {/* ── Qisqa Kod + Havola va Ulashish ── */}
          <div style={s.card}>
            <div style={s.label}>{t('referral.yourLink')}</div>

            {/* Qisqa taklif kodi (yonma-yon o'tirgan hamkasbga og'zaki/ekrandan berish uchun) */}
            {refCode && (
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                background: 'var(--bg3)', border: '1.5px dashed var(--accent)', borderRadius: 14,
                padding: '9px 14px', marginBottom: 10,
              }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--fs-2xs)', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase' }}>
                    Shaxsiy taklif kodingiz
                  </div>
                  <div style={{ fontSize: 'var(--fs-xl)', fontWeight: 900, letterSpacing: 1.8, color: 'var(--accent)', fontFamily: 'monospace' }}>
                    {refCode}
                  </div>
                </div>
                <motion.button whileTap={{ scale: 0.95 }} style={s.copyBtn} onClick={() => copyToClipboard(refCode, 'code')}>
                  {copied === 'code' ? <Check size={14} /> : <Copy size={14} />}
                  {copied === 'code' ? t('referral.copied') : 'Kod nusxa'}
                </motion.button>
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'var(--bg3)', border: '1.5px solid var(--border)', borderRadius: 14, padding: '10px 14px', marginBottom: 12 }}>
              <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--text2)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {refLink}
              </span>
              <motion.button whileTap={{ scale: 0.95 }} style={s.copyBtn} onClick={() => copyToClipboard(refLink, 'link')}>
                {copied === 'link' ? <Check size={14} /> : <Copy size={14} />}
                {copied === 'link' ? t('referral.copied') : t('referral.copy')}
              </motion.button>
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <motion.button whileHover={{ scale: 1.02, y: -2 }} whileTap={{ scale: 0.98 }} onClick={shareReferral} style={{ ...s.primaryBtn, flex: 1 }}>
                <Share2 size={17} /> {t('referral.inviteFriends')}
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.05, y: -2 }} whileTap={{ scale: 0.95 }}
                onClick={shareViaTelegram}
                title={t('referral.shareViaTelegram')}
                style={{ ...s.outlineBtn, width: 54, flexShrink: 0, padding: 0, borderColor: 'var(--accent)', color: 'var(--accent)' }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.894 8.221l-1.97 9.28c-.145.658-.537.818-1.084.508l-3-2.21-1.447 1.394c-.16.16-.295.295-.605.295l.213-3.053 5.56-5.023c.242-.213-.054-.333-.373-.12L7.17 13.54l-2.95-.924c-.64-.203-.658-.64.136-.954l11.57-4.46c.538-.194 1.006.131.837.948z" />
                </svg>
              </motion.button>
            </div>
          </div>

          {/* ── Qanday ishlaydi? ── */}
          <div style={s.card}>
            <div style={{ display: 'flex', alignItems: 'flex-start' }}>
              {[
                { icon: '🔗', t: t('referral.howStep1') },
                { icon: '🤝', t: t('referral.howStep2') },
                { icon: '💰', t: `+${fmtSum(REFERRAL_BONUS)}` },
              ].map((st, i) => (
                <React.Fragment key={i}>
                  <div style={{ flex: 1, textAlign: 'center' }}>
                    <div style={{ fontSize: 'var(--fs-4xl)', marginBottom: 5 }}>{st.icon}</div>
                    <div style={{ fontSize: 'var(--fs-xs)', fontWeight: 600, color: 'var(--text2)', lineHeight: 1.3 }}>{st.t}</div>
                  </div>
                  {i < 2 && <div style={{ color: 'var(--text3)', fontSize: 'var(--fs-xl)', alignSelf: 'center', padding: '0 2px' }}>→</div>}
                </React.Fragment>
              ))}
            </div>
          </div>

          {/* ── Taklif qilinganlar ro'yxati + 1-bosishda Telegramdan eslatish ── */}
          {stats?.referrals?.length > 0 && (
            <div style={s.card}>
              <div style={s.label}>{t('referral.myInvites', { count: stats.referrals.length, max: dynamicMax })}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {stats.referrals.map((r) => {
                  const cd = r.status === 'paid'
                    ? { active: false }
                    : getReferralDiscountCountdown({
                        referralDiscount: r.discountPercent || 50,
                        createdAt: r.referredCreatedAt || r.createdAt,
                      });
                  return (
                    <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '9px 12px', background: 'var(--bg3)', borderRadius: 12, border: '1px solid var(--border)' }}>
                      <div style={{ width: 34, height: 34, borderRadius: '50%', flexShrink: 0, background: r.status === 'paid' ? 'var(--green-bg)' : 'var(--amber-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 'var(--fs-lg)', fontWeight: 800, color: r.status === 'paid' ? 'var(--green)' : 'var(--amber)' }}>
                        {r.referredName?.[0]?.toUpperCase() || '?'}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 'var(--fs-base)', fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.referredName || t('referral.unknownName')}</div>
                        <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginTop: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 8px' }}>
                          {r.createdAt && (
                            <span>{new Date(r.createdAt).toLocaleDateString(i18n.language === 'ru' ? 'ru-RU' : i18n.language === 'en' ? 'en-US' : 'uz-UZ', { day: 'numeric', month: 'short' })}</span>
                          )}
                          {r.status === 'paid' ? (
                            r.paidAt ? (
                              <span style={{ color: 'var(--green)', fontWeight: 600 }}>
                                {new Date(r.paidAt).toLocaleDateString(i18n.language === 'ru' ? 'ru-RU' : i18n.language === 'en' ? 'en-US' : 'uz-UZ', { day: 'numeric', month: 'short' })}
                              </span>
                            ) : null
                          ) : r.freeExpire || cd.isLegacy ? (
                            <span style={{ color: 'var(--green)', fontWeight: 600 }}>
                              {t('referral.discountActive')}
                            </span>
                          ) : cd.active && cd.phase === 'trial' ? (
                            <span style={{ color: 'var(--accent)', fontWeight: 600 }}>
                              {t('referral.discountDaysLeft', { count: cd.daysLeft })}
                            </span>
                          ) : cd.active ? (
                            <span style={{ color: 'var(--amber)', fontWeight: 700 }}>
                              {t('referral.discountDaysLeft', { count: cd.daysLeft })}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text3)' }}>{t('referral.expired')}</span>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
                        <span style={{ fontSize: 'var(--fs-xs)', fontWeight: 700, padding: '2px 10px', borderRadius: 20, background: r.status === 'paid' ? 'var(--green-bg)' : 'var(--amber-bg)', color: r.status === 'paid' ? 'var(--green)' : 'var(--amber)' }}>
                          {r.status === 'paid' ? t('referral.statusPaid') : t('referral.statusPending')}
                        </span>
                        {r.status === 'paid' && r.bonusPaid !== false && (
                          <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--green)', fontWeight: 700 }}>
                            +{fmtSum(Number(r.bonusAmount) || REFERRAL_BONUS)}
                          </span>
                        )}
                        {r.status !== 'paid' && cd.active && (
                          <button
                            type="button"
                            onClick={() => nudgeFriendViaTelegram(r.referredName, cd.daysLeft)}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: 4,
                              padding: '3px 8px', borderRadius: 8, border: '1px solid var(--accent)',
                              background: 'transparent', color: 'var(--accent)', fontSize: 'var(--fs-2xs)',
                              fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                            }}
                          >
                            <Send size={10} /> Eslatish
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Promo-kod yoki Do'st taklif kodini kiritish ── */}
          <div style={s.card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <Ticket size={18} color="var(--accent)" />
              <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 800, color: 'var(--text)' }}>
                Promo-kod yoki do&apos;st kodingiz bormi?
              </div>
            </div>
            <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', marginBottom: 8, lineHeight: 1.45 }}>
              Aksiya promokodini yoki hamkasbingizning shaxsiy taklif kodini kiriting — chegirma darhol faollashadi 🎉
            </div>
            <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text3)', marginBottom: 14, lineHeight: 1.45, opacity: 0.9 }}>
              {t('referral.promoPrivacy')}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={promoCode}
                onChange={e => { setPromoCode(e.target.value.toUpperCase()); setPromoMsg(null); }}
                onKeyDown={e => e.key === 'Enter' && handleRedeemPromo()}
                placeholder="Masalan: AYYU7K3M"
                maxLength={32}
                style={{
                  flex: 1, padding: '12px 14px', borderRadius: 12, fontSize: 'var(--fs-input)',
                  border: '1.5px solid var(--border)', background: 'var(--bg3)',
                  color: 'var(--text)', fontFamily: 'inherit', fontWeight: 700,
                  letterSpacing: 1, outline: 'none', textTransform: 'uppercase',
                  boxSizing: 'border-box', minWidth: 0,
                }}
              />
              <motion.button
                whileHover={{ scale: promoLoading || !promoCode.trim() ? 1 : 1.03 }}
                whileTap={{ scale: promoLoading || !promoCode.trim() ? 1 : 0.97 }}
                onClick={handleRedeemPromo}
                disabled={promoLoading || !promoCode.trim()}
                style={{
                  ...s.primaryBtn, padding: '12px 18px', fontSize: 'var(--fs-base)', flexShrink: 0,
                  opacity: promoLoading || !promoCode.trim() ? 0.55 : 1,
                  cursor: promoLoading ? 'wait' : (!promoCode.trim() ? 'not-allowed' : 'pointer'),
                }}
              >
                {promoLoading ? '...' : t('referral.promoActivate')}
              </motion.button>
            </div>

            <AnimatePresence>
              {promoMsg && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  style={{
                    marginTop: 12, fontSize: 'var(--fs-md)', fontWeight: 700, lineHeight: 1.4,
                    display: 'flex', alignItems: 'flex-start', gap: 6,
                    padding: '10px 12px', borderRadius: 12,
                    background: promoMsg.type === 'ok' ? 'var(--green-bg)' : 'rgba(239, 68, 68, 0.1)',
                    border: `1px solid ${promoMsg.type === 'ok' ? 'var(--green)' : '#EF4444'}`,
                    color: promoMsg.type === 'ok' ? 'var(--green)' : '#EF4444',
                  }}
                >
                  <span style={{ flexShrink: 0 }}>{promoMsg.type === 'ok' ? '✅' : '⚠️'}</span>
                  <span>{promoMsg.text}</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
    </motion.div>
  );
}

const s = {
  card: { background: 'var(--bg2)', border: '1.5px solid var(--border)', borderRadius: 18, padding: '18px 16px' },
  label: { fontSize: 'var(--fs-sm)', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 14 },
  copyBtn: { display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 10, border: '1.5px solid var(--border)', background: 'var(--bg3)', fontSize: 'var(--fs-sm)', fontWeight: 600, color: 'var(--text2)', cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0, whiteSpace: 'nowrap' },
  primaryBtn: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '14px 20px', borderRadius: 14, background: 'var(--accent)', color: '#fff', border: 'none', fontWeight: 700, fontSize: 'var(--fs-lg)', cursor: 'pointer', fontFamily: 'inherit' },
  outlineBtn: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '13px 16px', borderRadius: 14, background: 'var(--bg2)', border: '1.5px solid var(--border)', fontWeight: 600, fontSize: 'var(--fs-base)', cursor: 'pointer', fontFamily: 'inherit', color: 'var(--text2)' },
};
