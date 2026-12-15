import React, { useContext, useEffect, useState, useRef, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ToastContext } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { Moon, Sun, BookOpen, Calendar } from 'lucide-react';
import GiftBox from './shared/GiftBox';
import { EXAM_DATE_KEY, COUNTDOWN_EVENT } from '../utils/examDate';
import { useExamCountdown } from '../hooks/useExamDaysLeft';
import { resolveAvatar } from '../data/avatars';
import { getReferralStats } from '../services/referral';
import { hydrateContract } from '../services/studyContract';
import { motion, AnimatePresence } from 'framer-motion';
import { prefersReducedMotion } from '../utils/motion';
import { useIsMobile } from '../hooks/useIsMobile';
import { useNotifications } from '../hooks/useNotifications';
import BrandLogo from './shared/BrandLogo';
import { readScopedStorage, writeScopedStorage } from '../utils/userStorage';

const ProfileDrawer = React.lazy(() => import('./ProfileDrawer'));
const ExamDateModal = React.lazy(() => import('./ExamDateModal'));

const Header = ({ theme, toggleTheme }) => {
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { toast, showToast, dismissToast } = useContext(ToastContext);
  const { user, userDoc } = useAuth();

  const exam = useExamCountdown();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showProfileDrawer, setShowProfileDrawer] = useState(false);
  const [openDrawerNotifs, setOpenDrawerNotifs] = useState(false);
  const [, setIsOnline] = useState(navigator.onLine);
  const { unreadCount } = useNotifications();

  // ── Salomlashish: kuniga BIRINCHI marta kirganda "Xush kelibsiz",
  //    keyingi kirishlarda kun vaqtiga qarab "Xayrli tong/kun/kech/tun" ──
  // Qaror mount paytida bir marta olinadi (oxirgi salomlashish sanasini solishtirib).
  // StrictMode double-render'da barqaror bo'lishi uchun localStorage'ga YOZISH alohida
  // effektda — initializer faqat o'qiydi, shuning uchun ikkala render ham bir xil qaror beradi.
  const [greetKey] = useState(() => {
    const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD (lokal)
    if (readScopedStorage('zehin_last_greet', user?.uid, ['iqro_last_greet_date']) !== today) {
      return 'header.greeting';
    }
    const h = new Date().getHours();
    if (h >= 5 && h < 11) return 'dashboard.greetMorning';
    if (h >= 11 && h < 17) return 'dashboard.greetDay';
    if (h >= 17 && h < 22) return 'dashboard.greetEvening';
    return 'dashboard.greetNight';
  });
  useEffect(() => {
    writeScopedStorage('zehin_last_greet', user?.uid, new Date().toLocaleDateString('en-CA'), ['iqro_last_greet_date']);
  }, [user?.uid]);

  // O'ng tomon ikonka tugmalari o'lchami — a11y teginish zonasi min 44px (WCAG 2.5.5)
  const btnSize = 44;
  
  // Ambassador Modal va Stats
  const [ambassadorModal, setAmbassadorModal] = useState(false);
  const [isAmbassador, setIsAmbassador] = useState(false);

  // `[user?.uid]` — `user` obyekti users/{uid} dagi har o'zgarishda
  // yangilanadi, har safar `referrals` so'rovini qayta yuborish shart emas.
  // KVOTA HIMOYASI: faqat `referralCount >= 5` (yoki `force_ambassador=1`)
  // bo'lgandagina `referrals` kolleksiyasiga so'rov yuboriladi — oddiy
  // foydalanuvchilar (~99.8%) har kirishda ortiqcha Firestore o'qishini sarflamaydi.
  useEffect(() => {
    if (!user?.uid) return;
    const forceTest = localStorage.getItem('force_ambassador') === '1';
    if (!forceTest && (userDoc?.referralCount || 0) < 5) return;
    const checkReferrals = async () => {
      try {
        const stats = await getReferralStats(user.uid);
        if (stats.paid >= 5 || forceTest) {
          setIsAmbassador(true);
          // Agar oldin ko'rsatilmagan bo'lsa, modalni chiqaramiz
          if (!readScopedStorage('zehin_ambassador_thanks', user.uid, ['iqro_ambassador_thanks'])) {
            setAmbassadorModal(true);
            if (!prefersReducedMotion()) {
              import('canvas-confetti')
                .then(({ default: confetti }) => confetti({ particleCount: 150, spread: 80, origin: { y: 0.6 } }))
                .catch(() => {});
            }
            if (forceTest) {
              localStorage.removeItem('force_ambassador');
            }
          }
        }
      } catch (e) {
        console.warn('Referral check error', e);
      }
    };
    checkReferrals();
  }, [user?.uid, userDoc?.referralCount]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // --- Imtihon sanasi modali (umumiy komponent: Dashboard ham shuni ochadi) ---
  const [showExamModal, setShowExamModal] = useState(false);

  // Shaxsiy sanani localStorage'ga sinxronlash (qurilmalar arasi).
  // Sanoqning o'zi useExamCountdown ichida hisoblanadi.
  //
  // ⚠️ O'QISH BYUDJETI: ilgari bu yerda `getDoc(users/{uid})` turardi, holbuki
  // AuthContext AYNAN o'sha hujjatni `onSnapshot` bilan tinglaydi. Header
  // deyarli har sahifada bo'ladi va effekt `[user]` ga bog'langan edi — ya'ni
  // hujjat har o'zgarganda yana bitta o'qish ketardi. Endi 0 o'qish.
  useEffect(() => {
    if (userDoc) hydrateContract(userDoc, user?.uid);
    const firestoreDate = userDoc?.examDate;
    if (!firestoreDate) return;
    try {
      // Buzuq sana (`new Date(...)` → Invalid Date) butun effektni yiqitmasin:
      // ilgari bu xato `.catch` ichiga tushardi, endi qo'lda ushlanadi.
      const iso = new Date(firestoreDate).toISOString();
      localStorage.setItem('iqro_exam_date', firestoreDate);
      localStorage.setItem(EXAM_DATE_KEY, iso);
      window.dispatchEvent(new Event(COUNTDOWN_EVENT));
      exam.refresh();
    } catch (e) {
      console.warn('Imtihon sanasi yaroqsiz:', firestoreDate, e?.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userDoc, userDoc?.examDate]);

  const menuRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setShowUserMenu(false);
      }
    };
    if (showUserMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showUserMenu]);

  // Foydalanuvchi ismining qisqartmasi (avatar uchun)
  const getInitials = (name) => {
    if (!name) return '?';
    return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
  };

  const displayName = userDoc?.displayName || user?.displayName || user?.email?.split('@')[0] || t('common.userFallback');
  // Faqat ism (familiyasiz) — header tor, "..." bilan kesilmasligi uchun
  const firstName = displayName.trim().split(/\s+/)[0];
  const currentAvatar = resolveAvatar(user, userDoc);
  const [avatarImgError, setAvatarImgError] = useState(false);

  useEffect(() => {
    setAvatarImgError(false);
  }, [currentAvatar]);

  return (
    <>
      <div className="header">
        <div className="header-left">
          {/* Brend lockup'i — bosilganda bosh sahifaga. FAQAT desktopda:
              mobil headerda joy tor va u yerda brend splash/drawer orqali
              allaqachon ko'rinadi. */}
          {!isMobile && (
            <button
              type="button"
              className="header-logo"
              onClick={() => navigate('/dashboard')}
              title={t('nav.home')}
              aria-label={t('nav.home')}
            >
              <BrandLogo size={22} />
            </button>
          )}

          {/* ⚠️ Ilgari bu `<div onClick>` edi. Mobilda profil paneli — 8 ta
              menyu bandiga (Reja, Tahlil, Yutuqlar, Taklif, Sozlamalar,
              Xatolar daftari…) YAGONA kirish nuqtasi, ya'ni ilovaning asosiy
              menyu tugmasi. `div` bo'lgani uchun u klaviatura bilan ochilmas,
              skrinriderda bosiladigan element deb o'qilmasdi. */}
          <button
            type="button"
            className="header-greeting"
            onClick={(e) => {
              const clickedBadge = e.target.closest?.('.header-avatar-badge');
              setOpenDrawerNotifs(Boolean(clickedBadge && unreadCount > 0));
              setShowProfileDrawer(true);
            }}
            title={t('header.profile')}
            aria-label={t('header.profile')}
            aria-haspopup="dialog"
          >
            <div className="header-avatar-wrap">
              <div className="header-avatar">
                {currentAvatar && !avatarImgError
                  ? <img src={currentAvatar} alt={displayName} onError={() => setAvatarImgError(true)} />
                  : <span>{getInitials(displayName)}</span>}
              </div>
              {unreadCount > 0 && (
                <span className="header-avatar-badge" title={t('header.newNotifications', { count: unreadCount })}>
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </div>
            <div className="header-greeting-text">
              <span className="header-greet-hi">{t(greetKey)}</span>
              <span className="header-greet-name">{firstName}</span>
            </div>
          </button>
        </div>

        <div className="header-stats">
          {/* Kun Countdown — sana ishonchli bo'lgandagina raqam ko'rsatiladi.
              Sana yo'q bo'lsa «0 kun» emas, uni belgilash taklifi chiqadi. */}
          {exam.enabled && (
            <motion.div
              className="header-exam-countdown hide-mobile"
              onClick={() => setShowExamModal(true)}
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.96 }}
              title={t('header.examDateChange')}
              style={{ minHeight: '48px', display: 'flex', alignItems: 'center', gap: '6px', boxSizing: 'border-box' }}
            >
              <span
                className="header-exam-countdown-text"
                style={exam.tone === 'soon' ? { color: 'var(--amber)' } : undefined}
              >
                {!exam.hasDate
                  ? t('exam.setDateShort')
                  : exam.isToday
                    ? t('exam.today')
                    : t('header.daysLeft', { count: exam.daysLeft })}
              </span>
              <Calendar size={13} style={{ color: 'var(--blue)', opacity: 0.8 }} />
            </motion.div>
          )}

          {/* Tema almashtirish: Kunduzgi → Sepia (o'qish) → Tungi */}
          <motion.button
            className="user-avatar-btn"
            whileTap={{ scale: 0.95 }}
            onClick={() => toggleTheme()}
            title={theme === 'light' ? t('header.themeNextSepia') : theme === 'sepia' ? t('header.themeNextDark') : t('header.themeNextLight')}
            aria-label={theme === 'light' ? t('header.themeAriaSepia') : theme === 'sepia' ? t('header.themeAriaDark') : t('header.themeAriaLight')}
            style={{ width: btnSize, height: btnSize, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '12px', padding: 0, background: 'var(--bg2)' }}
          >
            {theme === 'dark' ? <Moon size={18} /> : theme === 'sepia' ? <BookOpen size={18} /> : <Sun size={18} />}
          </motion.button>

          {/* Taklif (Gift) tugmasi — sodda, neytral ikonka */}
          <motion.button
            className="user-avatar-btn"
            onClick={() => navigate('/referral')}
            title={t('header.inviteFriends')}
            aria-label={t('header.inviteFriendsAria')}
            initial={{ rotate: 0 }}
            animate={
              (!sessionStorage.getItem('iqro_gift_wiggled') && user && !isAmbassador) ? {
                rotate: [0, -15, 15, -15, 15, 0],
                scale: [1, 1.1, 1.1, 1.1, 1.1, 1]
              } : {}
            }
            transition={{ duration: 1.5, ease: "easeInOut", times: [0, 0.2, 0.4, 0.6, 0.8, 1], repeat: 2 }}
            onAnimationComplete={() => sessionStorage.setItem('iqro_gift_wiggled', 'true')}
            whileTap={{ scale: 0.9 }}
            style={{ width: btnSize, height: btnSize, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '12px', padding: 0, background: 'var(--bg2)' }}
          >
            <GiftBox size={22} />
          </motion.button>
        </div>
      </div>

      {/* Imtihon sanasini sozlash modali — faqat ochilganda yuklanadi */}
      {showExamModal && (
        <Suspense fallback={null}>
          <ExamDateModal
            open={showExamModal}
            initialDays={exam.hasDate ? exam.daysLeft : ''}
            onClose={() => setShowExamModal(false)}
            onSaved={() => {
              exam.refresh();
              showToast(t('header.examModal.saved'), 'success');
            }}
          />
        </Suspense>
      )}

      {/* Toast xabar tizimi */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 30, scale: 0.9, x: '-50%' }}
            animate={{ opacity: 1, y: 0, scale: 1, x: '-50%' }}
            exit={{ opacity: 0, y: 20, scale: 0.9, x: '-50%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 28 }}
            className={`toast-capsule toast-capsule-${toast.type}`}
            key={toast.id}
            role="status"
            onClick={dismissToast}
            style={{
              position: 'fixed',
              // Pastki panel + «Imtihon» FAB band qiladigan zona 110px
              // (BottomNav.jsx: BAR_H 82 + FAB top:-28). Safe-area ham hisobga olinadi.
              bottom: isMobile ? 'calc(122px + env(safe-area-inset-bottom, 0px))' : '32px',
              left: '50%',
              transform: 'translateX(-50%)',
              padding: isMobile ? '11px 16px' : '11px 22px',
              borderRadius: isMobile ? '16px' : '99px',
              fontSize: 'var(--fs-base)',
              fontWeight: 700,
              zIndex: 10000,
              boxShadow: '0 8px 32px rgba(0,0,0,0.12)',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              color: '#fff',
              background: toast.type === 'success' ? 'rgba(16, 185, 129, 0.92)' : toast.type === 'error' ? 'rgba(239, 68, 68, 0.92)' : 'rgba(11, 121, 184, 0.95)',
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              border: '1px solid rgba(255,255,255,0.15)',
              pointerEvents: 'auto',
              cursor: 'pointer',
              whiteSpace: 'normal',
              width: 'fit-content',
              maxWidth: 'calc(100vw - 32px)',
            }}
          >
            <span style={{ fontSize: 'var(--fs-xl)', fontWeight: 800, flexShrink: 0 }}>
              {toast.type === 'success' && '✓'}
              {toast.type === 'error' && '✗'}
              {toast.type === 'info' && 'ℹ'}
            </span>
            <span style={{ textAlign: 'left', flex: 1 }}>{toast.message}</span>
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const act = toast.onAction;
                  dismissToast();
                  act();
                }}
                style={{
                  flexShrink: 0,
                  padding: '5px 11px',
                  borderRadius: '99px',
                  border: 'none',
                  background: 'rgba(255,255,255,0.22)',
                  color: '#fff',
                  fontSize: 'var(--fs-xs)',
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  whiteSpace: 'nowrap',
                }}
              >
                {toast.actionLabel}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Ambassador Minnatdorchilik Modali */}
      <AnimatePresence>
        {ambassadorModal && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="modal-overlay"
            onClick={() => {
              setAmbassadorModal(false);
              writeScopedStorage('zehin_ambassador_thanks', user?.uid, 'true', ['iqro_ambassador_thanks']);
            }}
          >
            <motion.div
              initial={{ scale: 0.8, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.8, y: 20 }}
              className="modal-content glass-panel ambassador-modal-inner"
              onClick={e => e.stopPropagation()}
              style={{ maxWidth: '400px' }}
            >
              <div className="ambassador-emoji">🌟</div>
              <h2 className="ambassador-title">
                {t('header.ambassador.title')}
              </h2>
              <p className="ambassador-text">
                {t('header.ambassador.text')}
              </p>
              <div className="ambassador-highlight">
                {t('header.ambassador.highlight')}
              </div>
              <button
                className="btn btn-primary ambassador-btn"
                onClick={() => {
                  setAmbassadorModal(false);
                  writeScopedStorage('zehin_ambassador_thanks', user?.uid, 'true', ['iqro_ambassador_thanks']);
                }}
              >
                {t('header.ambassador.cta')}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Profil drawer — avatarni bosganda chapdan chiqadi */}
      {showProfileDrawer && (
        <Suspense fallback={null}>
          <ProfileDrawer
            open={showProfileDrawer}
            openNotifs={openDrawerNotifs}
            onClose={() => {
              setShowProfileDrawer(false);
              setOpenDrawerNotifs(false);
            }}
            theme={theme}
            toggleTheme={toggleTheme}
            user={user}
          />
        </Suspense>
      )}

    </>
  );
};

export default Header;
