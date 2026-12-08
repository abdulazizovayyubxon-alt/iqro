import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Award, Check, Clock, Flag, Lightbulb, Sparkles, Target, X } from 'lucide-react';
import { useModalBackButton } from '../profile/useModalBackButton';
import { useEscapeClose } from '../../hooks/useEscapeClose';

/**
 * ExamRulesModal — Imtihon qoidalari, rasmiy baholash me'yorlari, test yechish
 * layfxaklari (testologiya sirlari) va vaqtni boshqarish bo'yicha to'liq qo'llanma.
 *
 * props:
 *   open, onClose
 *   onConfirm — birinchi marta kirganda «Tanishdim» tugmasi bosilganda chaqiriladi
 *   confirmLabel — pastki asosiy tugma matni (ixtiyoriy)
 *   isFirstVisit — foydalanuvchi qo'llanmani hali tasdiqlamagan bo'lsa true
 *   subjectName — fan nomi (bo'sh bo'lishi mumkin)
 *   durationMin — shu fan uchun jami daqiqa
 *   perQMin, perQSec — savol boshiga vaqt byudjeti
 *   questionCount — shu fan imtihonidagi savollar soni (config.examTotal yoki 45)
 *   isNationalCert — Milliy sertifikat rejimi tanlanganmi
 *   certSpec — getMilliyCertSpec(cat) natijasi (ixtiyoriy)
 */
const ExamRulesModal = ({
  open,
  onClose,
  onConfirm = null,
  confirmLabel = null,
  isFirstVisit = false,
  subjectName,
  durationMin,
  perQMin,
  perQSec,
  questionCount = 50,
  isNationalCert = false,
  certSpec = null,
}) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState('all');

  useModalBackButton(open, onClose);
  useEscapeClose(open, onClose);

  if (!open) return null;

  const officialRules = isNationalCert
    ? [
        {
          title: 'Sof mutaxassislik formati (Pedagogika bloki yoʻq)',
          body: certSpec
            ? `${questionCount} ta sof mutaxassislik savoli (${certSpec.formatLabel}) · Rasmiy vaqt: ${durationMin} daqiqa. Pedagogik mahorat va kasb standarti kirmaydi.`
            : `${questionCount} ta savolning barchasi sof mutaxassislik fanidan tushadi (pedagogik mahorat bloki kirmaydi).`,
        },
        {
          title: '1PL Rash modeli (IRT) — qiyin savol koʻproq ball beradi',
          body: 'Baholash 0–75.0 ball shkalasida: I qism bazaviy (1–12-savollar, Y1 = ×1.0), II qism asosiy (13–35, Y2 = ×1.5) va III qism murakkab/ochiq daraja (36–45, Y3 = ×2.2).',
        },
        {
          title: 'Oylik ustama va OTM imtiyozlari (VM 646)',
          body: certSpec
            ? `O'qituvchilar uchun ustama: ${certSpec.bonusLaw}. Abituriyentlar uchun OTMda: A+/A = 100% maksimal ball, B+..C = raschBall/65 proporsional ball. Muddati: 3 yil.`
            : 'B+ va undan yuqori daraja oʻqituvchilarga qonunchilik boʻyicha har oylik ustama, abituriyentlarga OTM kirishda imtiyoz beradi. Amal qilish muddati: 3 yil.',
        },
      ]
    : [
        {
          title: '100 ballik rasmiy attestatsiya meʻyori (VM 572)',
          body: questionCount === 50
            ? 'Jami 50 ta savol × 2 ball = 100 ball: 35 ta mutaxassislik fani (70 ball) + 10 ta pedagogik mahorat (20 ball) + 5 ta kasb standarti (10 ball).'
            : `Jami ${questionCount} ta savol 100 ballik rasmiy attestatsiya shkalasiga proporsional o'girilib hisoblanadi.`,
        },
      ];

  const commonRules = [
    ...officialRules,
    {
      title: 'Xato javob uchun jarima (minus ball) YOʻQ',
      body: 'Notoʻgʻri belgilangan javob uchun ball ayirilmaydi (0 ball). Javobsiz qoldirilgan savol ham 0 ballga teng — demak, ikkilansangiz ham mantiqan eng yaqinini belgilash sof foyda!',
    },
    {
      title: `Vaqt byudjeti: har savolga oʻrtacha ${perQMin} daq ${perQSec} son`,
      body: `Butun imtihon uchun ${durationMin} daqiqa beriladi. Taymer 00:00 ga yetganda shu paytgacha belgilangan barcha javoblaringiz avtomatik saqlanib, natija chiqariladi.`,
    },
    {
      title: 'Erkin navigatsiya va «Bayroqcha» (🚩) belgisi',
      body: 'Savollarni tartib bilan ishlash majburiy emas. Yuqoridagi savollar xaritasi orqali istalgan savolga oʻtishingiz, ikkilangan savolga 🚩 Bayroq qoʻyib keyin qaytishingiz mumkin.',
    },
    {
      title: 'Internet uzilsa yoki ilova yopilsa ham javoblar saqlanadi',
      body: 'Telefon qoʻngʻirogʻi boʻlsa, sahifa yangilansa yoki ilovadan tasodifan chiqib ketsangiz vahima qilmang: har bir javob qurilmada avto-saqlanadi va kirganingizda oʻsha joyidan davom etadi.',
    },
  ];

  const lifehacks = [
    {
      badge: '1-LAYFXAK',
      title: '«EMAS / KIRMAYDI» tuzogʻini tekshiring (~30% xatolar sababi)',
      body: 'Imtihondagi eng koʻp alamli xatolar savol oxiridagi «xos emas», «kirmaydi», «notoʻgʻri hukm» degan inkor soʻzni shoshilib koʻrmay qolishdan kelib chiqadi. Qoida: variant tanlashdan oldin savolning OXIRGI 3 TA SOʻZINI qayta oʻqing.',
    },
    {
      badge: '2-LAYFXAK',
      title: '«50/50 Chiqarib tashlash» (Eliminatsiya usuli)',
      body: 'Javobni aniq bilmasangiz ham 4 ta variantdan 2 tasi odatda mavzuga yoki mantiqqa zid boʻladi. Avval oʻsha 2 ta xatoni xayolan oʻchiring — toʻgʻri topish ehtimoli 25% dan 50% ga (2 baravar) oshadi. Toʻgʻri javob koʻpincha qolgan bir-biriga juda oʻxshash 2 ta variantning biri boʻladi.',
    },
    {
      badge: '3-LAYFXAK',
      title: '«Qopqoq usuli» — avval oʻz javobingizni eslang',
      body: 'Savolni oʻqib boʻliboq darhol A, B, C, D variantlarga koʻz yugurtirmang! 2–3 soniya toʻxtab, xayolingizda tayanch javobni chaqiring va keyin variantlar ichidan oʻshani qidiring. Shunda chiroyli yozilgan chalgʻituvchi variant sizni ikkilantira olmaydi.',
    },
    {
      badge: '4-LAYFXAK',
      title: 'Keskin mutlaq soʻzlardan ehtiyot boʻling',
      body: 'Pedagogika, psixologiya va metodika testlarida «faqatgina», «hech qachon», «har doim», «mutlaqo», «barcha hollarda» kabi keskin cheklovchi variantlar koʻpincha chalgʻituvchi (distraktor) boʻladi. «Yosh va individual xususiyatni inobatga olib», «hamkorlikda va tizimli» kabi muvozanatli ilmiy javoblar toʻgʻri chiqadi.',
    },
    {
      badge: '5-LAYFXAK',
      title: 'Pedagogik vaziyatlarda «Oʻquvchi shaxsi markazda» oltin qoidasi',
      body: '«Oʻqituvchi bunday vaziyatda qanday yoʻl tutishi kerak?» degan keys-savollarda oʻquvchini sinf oldida izza qilish, darsdan chiqarish, past baho bilan jazolash yoki darhol direktor/ota-onaga shikoyat qilish variantlari 100% XATO. Sababni yakka tartibda xolis oʻrganish va qoʻllab-quvvatlash varianti doim toʻgʻri.',
    },
    {
      badge: '6-LAYFXAK',
      title: 'Moslashtirish (1-a, 2-b) va koʻp qatorli (I, II, III) savollar siri',
      body: 'Barcha juftliklarni boshidan oxirigacha hisoblab 4 daqiqa yoʻqotmang! Avval oʻzingiz 100% aniq biladigan 1 ta juftlikni toping (masalan, «2-c») va u qatnashmagan variantlarni chiqarib tashlang — koʻpincha 20 soniyada yagona toʻgʻri javobning oʻzi qoladi.',
    },
    {
      badge: '7-LAYFXAK',
      title: 'Aniq ilmiy shartli va toʻliqroq variant ustunligi',
      body: 'Test tuzuvchi toʻgʻri javobga rasmiy apellyatsiya tushmasligi uchun unga aniqlashtiruvchi ilmiy shartlarni qoʻshib yozishga majbur boʻladi. Ikkilanganda, mavhum qisqa jumladan koʻra ilmiy shartlari aniq keltirilgan toʻliqroq variant ishonchliroq.',
    },
  ];

  const timePasses = [
    {
      step: '1-AYLANISH',
      color: 'var(--green)',
      bg: 'var(--green-bg)',
      title: 'Oson va aniq bilganlaringizni tez yigʻib oling',
      body: 'Bir oʻqishda javobi aniq savollarni belgilab chiqing. Bitta savolda 90 soniyadan (1.5 daqiqadan) koʻp qolib ketmang — uzun hisobli yoki ikkilantiruvchi boʻlsa darhol 🚩 Bayroqcha bosib keyingisiga oʻting. Bitta qiyin savol keyingi 10 ta oson savolning vaqtini yeb qoʻymasin!',
    },
    {
      step: '2-AYLANISH',
      color: 'var(--accent)',
      bg: 'var(--blue-bg)',
      title: 'Faqat 🚩 Bayroq qoʻyilgan savollarga qayting',
      body: 'Yuqoridagi savollar xaritasidan bayroqli savollarni birma-bir ochib, «50/50 chiqarib tashlash» usuli bilan tahlil qiling. Miya 1-aylanishda fanga toʻliq kirishib olgani uchun boya murakkab koʻringan savollarning koʻpi bu safar ancha tez yechiladi.',
    },
    {
      step: '3-AYLANISH',
      color: 'var(--amber)',
      bg: 'var(--amber-bg)',
      title: `Oxirgi 5 daqiqa — «0 ta boʻsh katak» nazorati (${questionCount}/${questionCount})`,
      body: `Taymer tugashiga 5 daqiqa qolganda savollar xaritasini tekshiring: barcha ${questionCount} ta katak boʻyalgan boʻlishi shart! Xato uchun minus ball yoʻq — birorta ham savolni boʻsh qoldirmang.`,
    },
  ];

  const tabs = [
    { id: 'all', label: "To'liq qo'llanma" },
    { id: 'lifehacks', label: '🎯 7 ta Layfxak' },
    { id: 'rules', label: '📋 Qoidalar & Ball' },
    { id: 'time', label: '⏱ 3 Aylanish' },
  ];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.15 }}
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1200,
        background: 'rgba(0,0,0,0.5)',
        display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
      }}
    >
      <motion.div
        initial={{ y: 32, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%', maxWidth: 720,
          maxHeight: '90vh', overflowY: 'auto',
          background: 'var(--bg)',
          borderRadius: '20px 20px 0 0',
          padding: '18px 16px calc(18px + env(safe-area-inset-bottom))',
          WebkitOverflowScrolling: 'touch',
          textAlign: 'left',
        }}
      >
        {/* Sarlavha */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 'var(--fs-2xl)', fontWeight: 800, color: 'var(--text)', lineHeight: 1.28 }}>
              {isNationalCert
                ? t('exam.certRulesTitle', 'Milliy Sertifikat qoidalari va test layfxaklari')
                : t('exam.rulesTitle', 'Imtihon qoidalari va test yechish layfxaklari')}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 5, fontSize: 'var(--fs-xs)', color: 'var(--text3)', flexWrap: 'wrap' }}>
              <Clock size={12} style={{ flexShrink: 0 }} />
              <span>
                {subjectName
                  ? `${subjectName} · ${questionCount} ta savol · ${durationMin} daqiqa`
                  : `${questionCount} ta savol · ${durationMin} daqiqa`}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            style={{
              flexShrink: 0, width: 34, height: 34, borderRadius: 10,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: '1px solid var(--border)', background: 'var(--bg2)',
              color: 'var(--text3)', cursor: 'pointer', fontFamily: 'inherit',
            }}
          >
            <X size={17} />
          </button>
        </div>

        {/* Birinchi marta kirgan foydalanuvchi uchun iliq chorlov banneri */}
        {isFirstVisit && (
          <div style={{
            marginTop: 12, padding: '12px 13px', borderRadius: 13,
            background: 'var(--blue-bg)', border: '1.5px solid var(--accent)',
            display: 'flex', alignItems: 'flex-start', gap: 10,
          }}>
            <Sparkles size={18} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 2 }} />
            <div style={{ fontSize: 'var(--fs-body-sm)', color: 'var(--text)', lineHeight: 1.45 }}>
              <div style={{ fontWeight: 800, color: 'var(--accent)', marginBottom: 2 }}>
                Birinchi imtihondan oldin 1 daqiqa ajrating!
              </div>
              <div style={{ color: 'var(--text2)' }}>
                Imtihon baholash tartibi va savollarni bexato topishga yordam beradigan <strong>7 ta testologiya layfxaki</strong> bilan tanishib chiqing — bu bilgan savolingizda chalgʻib ball yoʻqotishdan saqlaydi.
              </div>
            </div>
          </div>
        )}

        {/* Tezkor bo'lim filtri */}
        <div style={{
          display: 'flex', gap: 6, overflowX: 'auto', marginTop: 13, paddingBottom: 2,
          scrollbarWidth: 'none',
        }}>
          {tabs.map(tb => {
            const active = activeTab === tb.id;
            return (
              <button
                key={tb.id}
                type="button"
                onClick={() => setActiveTab(tb.id)}
                style={{
                  flexShrink: 0, padding: '7px 12px', borderRadius: 10,
                  border: active ? '1.5px solid var(--accent)' : '1px solid var(--border)',
                  background: active ? 'var(--blue-bg)' : 'var(--bg2)',
                  color: active ? 'var(--accent)' : 'var(--text2)',
                  fontSize: 'var(--fs-xs)', fontWeight: active ? 800 : 600,
                  cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                {tb.label}
              </button>
            );
          })}
        </div>

        {/* Rasmiy ball va darajalar shkalasi kartasi */}
        {(activeTab === 'all' || activeTab === 'rules') && (
          <div style={{
            marginTop: 14, padding: '12px 13px', borderRadius: 14,
            background: 'var(--bg2)', border: '1px solid var(--border)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 8, fontSize: 'var(--fs-xs)', fontWeight: 800, color: 'var(--text)' }}>
              <Award size={15} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <span>
                {isNationalCert
                  ? 'UzBMB Rasmiy Darajalar Shkalasi (0–75.0 Rash balli)'
                  : 'Attestatsiya Malaka Toifalari Shkalasi (100 balldan)'}
              </span>
            </div>
            {isNationalCert ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {[
                  { g: 'A+', s: '70.0+', c: 'var(--green)', bg: 'var(--green-bg)' },
                  { g: 'A', s: '65.0–69.9', c: 'var(--green)', bg: 'var(--green-bg)' },
                  { g: 'B+', s: '60.0–64.9', c: 'var(--accent)', bg: 'var(--blue-bg)' },
                  { g: 'B', s: '55.0–59.9', c: 'var(--accent)', bg: 'var(--blue-bg)' },
                  { g: 'C+', s: '50.0–54.9', c: 'var(--amber)', bg: 'var(--amber-bg)' },
                  { g: 'C', s: '46.0–49.9', c: 'var(--amber)', bg: 'var(--amber-bg)' },
                ].map(item => (
                  <span key={item.g} style={{
                    padding: '4px 9px', borderRadius: 8, background: item.bg,
                    color: item.c, fontSize: 'var(--fs-xs)', fontWeight: 800,
                  }}>
                    {item.g}: {item.s}
                  </span>
                ))}
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                <span style={{ padding: '5px 10px', borderRadius: 8, background: 'var(--green-bg)', color: 'var(--green)', fontSize: 'var(--fs-xs)', fontWeight: 800 }}>
                  🏆 Oliy toifa: 86–100 ball (+70% Vazir ustamasi)
                </span>
                <span style={{ padding: '5px 10px', borderRadius: 8, background: 'var(--blue-bg)', color: 'var(--accent)', fontSize: 'var(--fs-xs)', fontWeight: 800 }}>
                  🥇 I toifa: 70–85 ball
                </span>
                <span style={{ padding: '5px 10px', borderRadius: 8, background: 'var(--amber-bg)', color: 'var(--amber)', fontSize: 'var(--fs-xs)', fontWeight: 800 }}>
                  🥈 II toifa: 56–69 ball
                </span>
              </div>
            )}
          </div>
        )}

        {/* 1-BO'LIM: QOIDALAR */}
        {(activeTab === 'all' || activeTab === 'rules') && (
          <div style={{ marginTop: 18 }}>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10,
              fontSize: 'var(--fs-xs)', fontWeight: 800, letterSpacing: 0.4,
              textTransform: 'uppercase', color: 'var(--accent)',
            }}>
              <Check size={14} strokeWidth={3} />
              <span>1. Rasmiy imtihon qoidalari</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {commonRules.map((item, i) => (
                <div key={i} style={{
                  padding: '11px 13px', borderRadius: 12,
                  background: 'var(--bg2)', border: '1px solid var(--border)',
                  display: 'flex', gap: 10, alignItems: 'flex-start',
                }}>
                  <Check size={15} strokeWidth={3} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 3 }} />
                  <div style={{ fontSize: 'var(--fs-explain)', lineHeight: 'var(--lh-relaxed)' }}>
                    <div style={{ fontWeight: 800, color: 'var(--text)', marginBottom: 2 }}>{item.title}</div>
                    <div style={{ color: 'var(--text2)' }}>{item.body}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 2-BO'LIM: TESTNI TO'G'RI TOPISH LAYFXAKLARI */}
        {(activeTab === 'all' || activeTab === 'lifehacks') && (
          <div style={{ marginTop: 20 }}>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10,
              fontSize: 'var(--fs-xs)', fontWeight: 800, letterSpacing: 0.4,
              textTransform: 'uppercase', color: 'var(--amber)',
            }}>
              <Lightbulb size={14} strokeWidth={2.6} />
              <span>2. Testni toʻgʻri topish layfxaklari (Testologiya sirlari)</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              {lifehacks.map((lh, i) => (
                <div key={i} style={{
                  padding: '12px 13px', borderRadius: 13,
                  background: 'var(--bg2)', border: '1px solid var(--border)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4, flexWrap: 'wrap' }}>
                    <span style={{
                      padding: '2px 7px', borderRadius: 6,
                      background: 'var(--amber-bg)', color: 'var(--amber)',
                      fontSize: 'var(--fs-2xs)', fontWeight: 800, letterSpacing: 0.4,
                    }}>
                      {lh.badge}
                    </span>
                    <span style={{ fontSize: 'var(--fs-explain)', fontWeight: 800, color: 'var(--text)' }}>
                      {lh.title}
                    </span>
                  </div>
                  <div style={{ fontSize: 'var(--fs-explain)', color: 'var(--text2)', lineHeight: 'var(--lh-relaxed)' }}>
                    {lh.body}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 3-BO'LIM: VAQTNI BOSHQARISH — 3 AYLANISH TAKTIKASI */}
        {(activeTab === 'all' || activeTab === 'time') && (
          <div style={{ marginTop: 20 }}>
            <div style={{
              display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10,
              fontSize: 'var(--fs-xs)', fontWeight: 800, letterSpacing: 0.4,
              textTransform: 'uppercase', color: 'var(--green)',
            }}>
              <Target size={14} strokeWidth={2.6} />
              <span>3. Vaqtni boshqarish — «3 Aylanish» oltin taktikasi</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              {timePasses.map((tp, i) => (
                <div key={i} style={{
                  padding: '12px 13px', borderRadius: 13,
                  background: 'var(--bg2)', border: '1px solid var(--border)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4, flexWrap: 'wrap' }}>
                    <span style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4,
                      padding: '2px 8px', borderRadius: 6,
                      background: tp.bg, color: tp.color,
                      fontSize: 'var(--fs-2xs)', fontWeight: 800, letterSpacing: 0.4,
                    }}>
                      {i === 1 && <Flag size={10} />}
                      {tp.step}
                    </span>
                    <span style={{ fontSize: 'var(--fs-explain)', fontWeight: 800, color: 'var(--text)' }}>
                      {tp.title}
                    </span>
                  </div>
                  <div style={{ fontSize: 'var(--fs-explain)', color: 'var(--text2)', lineHeight: 'var(--lh-relaxed)' }}>
                    {tp.body}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Pastki asosiy tasdiqlash tugmasi */}
        <div style={{
          position: 'sticky', bottom: 0, marginTop: 18, paddingTop: 10,
          background: 'var(--bg)',
        }}>
          <button
            type="button"
            onClick={onConfirm || onClose}
            style={{
              width: '100%', padding: '14px 16px', borderRadius: 14, border: 'none',
              background: 'var(--cta)', color: '#fff', fontSize: 'var(--fs-body)',
              fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              boxShadow: '0 4px 15px rgba(14, 151, 224, 0.25)',
            }}
          >
            <Check size={17} strokeWidth={3} />
            <span>
              {confirmLabel || (isFirstVisit
                ? t('exam.rulesConfirmFirst', "Qo'llanma bilan tanishdim, tushunarli")
                : t('exam.rulesCloseBtn', 'Tushunarli, yopish'))}
            </span>
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};

export default ExamRulesModal;
