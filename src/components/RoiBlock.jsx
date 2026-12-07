import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import { TrendingUp } from 'lucide-react';
import { TOIFA_SALARY } from '../config';
import { useStudyContract } from '../hooks/useStudyContract';

const fmtSum = (n) => new Intl.NumberFormat('fr-FR').format(Math.round(n)).replace(/,/g, ' ') + ' ' + i18n.t('roi.currency');

const INTERACTIVE_TIERS = [
  { id: '1-toifa', short: 'I toifa' },
  { id: 'oliy', short: 'Oliy toifa' },
  { id: 'sertifikat', short: 'Milliy sert.' },
];

/**
 * Toifa ROI — qisqa qiymat kartasi: katta raqam (oylik maosh farqi) +
 * yillik ustama + "~N kunda oqlanadi" chipi.
 *
 * props:
 *  - price: solishtiriladigan obuna narxi (so'm)
 *  - targetToifa: 'oliy' | '1-toifa' | '2-toifa' | 'sertifikat' (ixtiyoriy)
 *  - variant: 'light' | 'theme'
 *  - interactive: true bo'lsa, foydalanuvchi toifa maqsadini bosib oylik/yillik foydani ko'radi
 */
export default function RoiBlock({ price, targetToifa, variant = 'light', interactive = false }) {
  const { t } = useTranslation();
  const { toifa: contractToifa } = useStudyContract();
  const initialTier = targetToifa || (contractToifa && TOIFA_SALARY.gains[contractToifa] ? contractToifa : 'oliy');
  const [pickedTier, setPickedTier] = useState(initialTier);

  const resolvedToifa = targetToifa || (interactive ? pickedTier : initialTier);
  const monthlyGain = TOIFA_SALARY.gains[resolvedToifa];
  if (!monthlyGain || !price) return null;

  const yearlyGain = monthlyGain * 12;
  const paybackDays = Math.max(1, Math.ceil(price / (monthlyGain / 30)));
  const labelMap = {
    oliy: t('roi.labelOliy'),
    '1-toifa': t('roi.label1'),
    birinchi: t('roi.label1'),
    '2-toifa': t('roi.label2'),
    ikkinchi: t('roi.label2'),
    sertifikat: t('roi.labelCert', 'Milliy sertifikat (+50%)'),
    milliy: t('roi.labelCert', 'Milliy sertifikat (+50%)'),
    kasbiy: t('modals.toifa.kasbiy', 'Kasbiy sertifikat'),
  };
  const label = labelMap[resolvedToifa] || TOIFA_SALARY.labels[resolvedToifa] || resolvedToifa;

  const isLight = variant === 'light';
  const c = isLight
    ? {
        bg: 'rgba(16,185,129,0.06)', border: 'rgba(16,185,129,0.25)',
        num: '#047857', cap: '#64748B',
        iconBg: 'rgba(16,185,129,0.12)', icon: '#10B981',
        chipBg: 'rgba(14,151,224,0.1)', chip: '#0284C7',
      }
    : {
        bg: 'var(--green-bg)', border: 'var(--border)',
        num: 'var(--green)', cap: 'var(--text3)',
        iconBg: 'var(--bg3)', icon: 'var(--green)',
        chipBg: 'var(--blue-bg)', chip: 'var(--accent2)',
      };

  return (
    <div style={{
      background: c.bg, border: `1px solid ${c.border}`,
      borderRadius: 14, padding: '11px 14px', marginBottom: 14,
    }}>
      {interactive && !targetToifa && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 9, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 700, color: c.cap }}>
            {t('roi.targetPrompt', 'Maqsadingiz ustamasi:')}
          </span>
          <div style={{ display: 'inline-flex', gap: 4 }}>
            {INTERACTIVE_TIERS.map((tr) => {
              const isAct = resolvedToifa === tr.id || (tr.id === '1-toifa' && resolvedToifa === 'birinchi') || (tr.id === 'sertifikat' && resolvedToifa === 'milliy');
              return (
                <button
                  key={tr.id}
                  type="button"
                  onClick={() => setPickedTier(tr.id)}
                  style={{
                    padding: '3px 8px', borderRadius: 7,
                    border: isAct ? `1.5px solid ${c.num}` : '1px solid var(--border)',
                    background: isAct ? c.iconBg : 'transparent',
                    color: isAct ? c.num : c.cap,
                    fontSize: 'var(--fs-3xs)', fontWeight: isAct ? 800 : 600,
                    cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  {tr.short}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ width: 34, height: 34, borderRadius: 9, background: c.iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <TrendingUp size={17} color={c.icon} />
        </span>
        <div style={{ flex: 1, minWidth: 130 }}>
          <div style={{ fontSize: 'var(--fs-lg)', fontWeight: 900, color: c.num, letterSpacing: -0.2, whiteSpace: 'nowrap' }}>
            {t('roi.gainValue', { amount: fmtSum(monthlyGain) })}
          </div>
          <div style={{ fontSize: 'var(--fs-2xs)', color: c.cap, fontWeight: 600, marginTop: 1 }}>
            {t('roi.gainCaption', { label })} · {t('roi.yearlyGain', { amount: fmtSum(yearlyGain), defaultValue: `yiliga +${fmtSum(yearlyGain)}` })}
          </div>
        </div>
        <div style={{ background: c.chipBg, color: c.chip, fontSize: 'var(--fs-xs)', fontWeight: 800, padding: '6px 10px', borderRadius: 9, whiteSpace: 'nowrap' }}>
          {t('roi.payback', { days: paybackDays })}
        </div>
      </div>
    </div>
  );
}
