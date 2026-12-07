/**
 * reportExport.js — Maktab ma'muriyati (B2B) va Hamkor ustozlar uchun
 * monitoring jadvalini Excel (UTF-8 BOM CSV) va rasmiy A4 PDF (Print) shaklida yuklash.
 *
 * Xavfsizlik:
 *  - CSV Formula Injection himoyasi (`=`, `+`, `-`, `@` bilan boshlangan yacheykalar zararsizlantiriladi)
 *  - HTML XSS himoyasi (`escapeHtml`)
 *  - O'qituvchi maxfiyligi (`m.hidden === true` bo'lsa shaxsiy raqamlar oshkor etilmaydi)
 */

const FORMULA_LEAD_RE = /^[=+\-@\t\r]/;

export function sanitizeCsvCell(val) {
  if (val === null || val === undefined) return '';
  let str = String(val).replace(/\r?\n/g, ' ').trim();
  if (FORMULA_LEAD_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveMemberRow(m, index, { hasSubject = false } = {}) {
  const name = m?.displayName || 'Ustoz';
  const shortId = m?.shortId || '';
  if (m?.hidden) {
    return {
      num: index + 1,
      name,
      shortId,
      answered: 'Maxfiy',
      accuracy: 'Maxfiy',
      readiness: 'Maxfiy',
      streak: '—',
      score: '—',
      status: "Shaxsiy ko'rsatkich yopilgan",
    };
  }
  const answered = hasSubject ? (m?.subjectAnswered ?? m?.answered ?? 0) : (m?.answered ?? 0);
  const accuracy = hasSubject ? (m?.subjectAccuracy ?? m?.accuracy ?? null) : (m?.accuracy ?? null);
  const readiness = m?.readiness ?? null;
  const streak = m?.dailyStreak ?? 0;
  const score = m?.totalScore ?? 0;

  let status = "Ma'lumot kam";
  if (readiness !== null) {
    status = readiness >= 86 ? 'Oliy toifa darajasida'
      : readiness >= 70 ? 'I toifa darajasida'
      : readiness >= 56 ? 'II toifa darajasida'
      : "Qo'llab-quvvatlash zarur";
  } else if (accuracy !== null && answered >= 15) {
    status = accuracy >= 70 ? 'Yaxshi' : accuracy >= 50 ? "O'rtacha" : "Qo'llab-quvvatlash zarur";
  }

  return {
    num: index + 1,
    name,
    shortId,
    answered,
    accuracy: accuracy !== null ? `${accuracy}%` : '—',
    readiness: readiness !== null ? `${readiness}%` : '—',
    streak,
    score,
    status,
  };
}

/**
 * UTF-8 BOM bilan CSV matnini qaytaradi (Windows Microsoft Excel o'zbek harflarini buzmasdan ochadi).
 */
export function buildMonitoringCsv(members = [], options = {}) {
  const headers = [
    '#',
    'Pedagog F.I.Sh.',
    'ID',
    'Yechilgan savollar',
    'Aniqlik',
    'Tayyorlik darajasi',
    'Kunlik seriya (kun)',
    'Reyting balli',
    'Diagnostik holat',
  ];

  const lines = [headers.map(sanitizeCsvCell).join(',')];
  (Array.isArray(members) ? members : []).forEach((m, i) => {
    const r = resolveMemberRow(m, i, options);
    lines.push([
      r.num,
      r.name,
      r.shortId,
      r.answered,
      r.accuracy,
      r.readiness,
      r.streak,
      r.score,
      r.status,
    ].map(sanitizeCsvCell).join(','));
  });

  return '\uFEFF' + lines.join('\r\n');
}

export function downloadMonitoringCsv(members = [], options = {}) {
  if (typeof document === 'undefined') return;
  const csv = buildMonitoringCsv(members, options);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const dateStr = new Date().toISOString().slice(0, 10);
  const slug = String(options.orgName || 'monitoring')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'monitoring';

  const link = document.createElement('a');
  link.href = url;
  link.download = `zehin-${slug}-${dateStr}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Rasmiy A4 chop etish / PDF saqlash sahifasi HTML matnini yaratadi.
 */
export function buildMonitoringHtml({
  orgName = "Ta'lim muassasasi",
  subtitle = 'Pedagog kadrlar attestatsiya tayyorgarligi monitoringi',
  summary = {},
  members = [],
  hasSubject = false,
} = {}) {
  const dateStr = new Date().toLocaleDateString('uz-UZ');
  const rowsHtml = (Array.isArray(members) ? members : []).map((m, i) => {
    const r = resolveMemberRow(m, i, { hasSubject });
    return `<tr>
      <td style="text-align:center">${escapeHtml(r.num)}</td>
      <td><strong>${escapeHtml(r.name)}</strong>${r.shortId ? ` <span style="color:#64748b;font-size:11px">(${escapeHtml(r.shortId)})</span>` : ''}</td>
      <td style="text-align:center">${escapeHtml(r.answered)}</td>
      <td style="text-align:center">${escapeHtml(r.accuracy)}</td>
      <td style="text-align:center"><strong>${escapeHtml(r.readiness)}</strong></td>
      <td>${escapeHtml(r.status)}</td>
    </tr>`;
  }).join('');

  return `<!doctype html>
<html lang="uz">
<head>
  <meta charset="utf-8" />
  <title>Zehin Monitoring — ${escapeHtml(orgName)}</title>
  <style>
    body { font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; color: #0f172a; margin: 28px; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f2942; padding-bottom: 12px; margin-bottom: 16px; }
    .brand { font-size: 20px; font-weight: 900; color: #0f2942; letter-spacing: -0.3px; }
    .org { font-size: 17px; font-weight: 800; margin-top: 4px; }
    .sub { font-size: 12px; color: #475569; margin-top: 2px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px 12px; text-align: center; background: #f8fafc; }
    .kpi-val { font-size: 20px; font-weight: 900; color: #0f2942; }
    .kpi-lbl { font-size: 11px; color: #64748b; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; font-weight: 800; font-size: 11px; text-transform: uppercase; color: #334155; }
    .ftr { margin-top: 28px; display: flex; justify-content: space-between; font-size: 12px; color: #475569; }
    @media print { body { margin: 12mm; } }
  </style>
</head>
<body>
  <div class="hdr">
    <div>
      <div class="brand">ZEHIN · ATTESTATSIYA PLATFORMASI</div>
      <div class="org">${escapeHtml(orgName)}</div>
      <div class="sub">${escapeHtml(subtitle)}</div>
    </div>
    <div style="text-align:right;font-size:12px;color:#475569">
      <div>Sana: <strong>${escapeHtml(dateStr)}</strong></div>
      <div>zehin.uz</div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="kpi-val">${escapeHtml(summary.total ?? members.length)}</div><div class="kpi-lbl">Jami pedagoglar</div></div>
    <div class="kpi"><div class="kpi-val">${escapeHtml(summary.active7d ?? '—')}</div><div class="kpi-lbl">7 kunda faol</div></div>
    <div class="kpi"><div class="kpi-val">${summary.avgReadiness != null ? `${escapeHtml(summary.avgReadiness)}%` : (summary.avgAccuracy != null ? `${escapeHtml(summary.avgAccuracy)}%` : '—')}</div><div class="kpi-lbl">O'rtacha ko'rsatkich</div></div>
    <div class="kpi"><div class="kpi-val">${escapeHtml(summary.needsSupport ?? '—')}</div><div class="kpi-lbl">Ko'mak zarur</div></div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:36px;text-align:center">#</th>
        <th>Pedagog F.I.Sh.</th>
        <th style="width:95px;text-align:center">Savollar</th>
        <th style="width:85px;text-align:center">Aniqlik</th>
        <th style="width:95px;text-align:center">Tayyorlik</th>
        <th style="width:170px">Diagnostik holat</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>

  <div class="ftr">
    <div>Mas'ul rahbar / Metodbirlashma imzosi: _______________________</div>
    <div>Zehin avtomatlashtirilgan tahlil tizimi</div>
  </div>
</body>
</html>`;
}

export function printMonitoringReport(params = {}) {
  if (typeof window === 'undefined') return false;
  const html = buildMonitoringHtml(params);
  const win = window.open('', '_blank', 'width=900,height=720');
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => {
    try { win.print(); } catch { /* ignore */ }
  }, 250);
  return true;
}
