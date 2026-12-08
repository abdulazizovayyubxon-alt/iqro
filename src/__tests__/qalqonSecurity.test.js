import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import {
  cleanUzPhone,
  isValidUzPhone,
  isValidDisplayName,
  upsertActiveDevice,
  MAX_ACTIVE_DEVICES,
} from '../utils/phone.js';
import { normalizePhone } from '../../api/_sms.js';
import { processTelegramUpdate, deriveWebhookSecret, handleCompleteAuth } from '../../api/_tgAuth.js';
import { isPlausibleLeaderboardRow } from '../../api/notify-admin.js';

/** Xotiradagi mini-Firestore mock (`phoneVerifications` va `phoneVerificationChats` uchun) */
function createMockDb(initial = {}) {
  const store = new Map();
  for (const [col, docs] of Object.entries(initial)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) {
      colMap.set(id, structuredClone(data));
    }
    store.set(col, colMap);
  }

  const ensureCol = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  };

  return {
    _read(col, id) {
      return ensureCol(col).get(id) || null;
    },
    collection(colName) {
      const col = ensureCol(colName);
      return {
        doc(docId) {
          return {
            async get() {
              const val = col.get(docId);
              return {
                exists: val !== undefined,
                data: () => (val ? structuredClone(val) : undefined),
              };
            },
            async set(patch, opts) {
              if (opts?.merge && col.has(docId)) {
                col.set(docId, { ...col.get(docId), ...structuredClone(patch) });
              } else {
                col.set(docId, structuredClone(patch));
              }
            },
            async delete() {
              col.delete(docId);
            },
          };
        },
      };
    },
  };
}

describe("O'zbekiston mobil raqami validatsiyasi (soxta prefikslarga qarshi)", () => {
  it('barcha rasmiy UZ mobil operator prefikslarini qabul qiladi', () => {
    const valid = [
      '+998 90 123 45 67',
      '998911234567',
      '931234567',
      '+998 (94) 312-13-33',
      '998950038200',
      '998970509297',
      '998981234567',
      '998998318827',
      '998201234567',
      '998331234567',
      '998501234567',
      '998551234567',
      '998771234567',
      '998881234567',
      '+998998901234567', // ustma-ust paste qilingan holat
    ];
    for (const p of valid) {
      expect(isValidUzPhone(p), p).toBe(true);
      expect(cleanUzPhone(p)).toMatch(/^998\d{9}$/);
      if (!p.startsWith('+998998')) {
        expect(normalizePhone(p), p).toMatch(/^998\d{9}$/);
      }
    }
  });

  it('hujumdagi soxta raqamni (998123121231) va mavjud bo\'lmagan operator kodlarini rad etadi', () => {
    const invalid = [
      '998123121231',       // skrinshotdagi soxta raqam (12 prefiksi yo'q)
      '+998 12 312 12 31',
      '998000000000',
      '998111111111',
      '998441234567',
      '998601234567',
      '998901234567@iqro.uz',
      '79001234567',
      '12345',
      '',
      null,
    ];
    for (const p of invalid) {
      expect(isValidUzPhone(p), String(p)).toBe(false);
      expect(cleanUzPhone(p), String(p)).toBeNull();
      expect(normalizePhone(p), String(p)).toBeNull();
    }
  });
});

describe('Ism validatsiyasi — reytingdagi reklama va havola spamini bloklash', () => {
  it('haqiqiy o\'zbek va kirill ismlarini qabul qiladi', () => {
    expect(isValidDisplayName('Ayyubxon Abdulazizov')).toBe(true);
    expect(isValidDisplayName("O'ktam Qo'chqorov")).toBe(true);
    expect(isValidDisplayName('Юлдашев Бахромжон')).toBe(true);
  });

  it('URL, Telegram kanal va @handle reklamasini rad etadi', () => {
    expect(isValidDisplayName('https://t.me/spamkanal')).toBe(false);
    expect(isValidDisplayName('Reklama t.me/kanal')).toBe(false);
    expect(isValidDisplayName('Obuna @zararli_bot')).toBe(false);
    expect(isValidDisplayName('ab')).toBe(false);
    expect(isValidDisplayName('A'.repeat(65))).toBe(false);
  });
});

describe('2 ta qurilma limiti (MAX_ACTIVE_DEVICES = 2)', () => {
  it('maksimal 2 ta qurilma saqlaydi, 3-qurilma kirganda eng eskisini chiqarib yuboradi', () => {
    expect(MAX_ACTIVE_DEVICES).toBe(2);

    let list = [];
    list = upsertActiveDevice(list, { id: 'dev_phone1', label: 'Android · Chrome', lastSeenAt: '2026-12-07T10:00:00Z' });
    expect(list.map(d => d.id)).toEqual(['dev_phone1']);

    list = upsertActiveDevice(list, { id: 'dev_pc1', label: 'Windows · Chrome', lastSeenAt: '2026-12-07T11:00:00Z' });
    expect(list.map(d => d.id)).toEqual(['dev_phone1', 'dev_pc1']);

    // 1-qurilmadan qayta kirilsa — u eng yangi o'ringa o'tadi, soni 2 taligicha qoladi
    list = upsertActiveDevice(list, { id: 'dev_phone1', label: 'Android · Chrome', lastSeenAt: '2026-12-07T12:00:00Z' });
    expect(list.map(d => d.id)).toEqual(['dev_pc1', 'dev_phone1']);

    // 3-qurilma kirganda eng eski (`dev_pc1`) ro'yxatdan tushib qoladi
    list = upsertActiveDevice(list, { id: 'dev_tablet3', label: 'iPad · Safari', lastSeenAt: '2026-12-07T13:00:00Z' });
    expect(list).toHaveLength(2);
    expect(list.map(d => d.id)).toEqual(['dev_phone1', 'dev_tablet3']);
  });
});

describe('Telegram Bot kontakt tasdiqlash — anti-spoofing va moslik himoyasi', () => {
  const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const NOW = 1_796_650_000_000;

  it('begona (forward qilingan) kontakt kartochkasini QAT\'IY rad etadi', async () => {
    const db = createMockDb({
      phoneVerifications: {
        [TOKEN]: {
          phone: '998901234567',
          purpose: 'register',
          status: 'pending',
          consumed: false,
          createdAtMs: NOW,
          expiresAtMs: NOW + 600_000,
        },
      },
    });
    const messages = [];
    const sendMsg = async (m) => messages.push(m);

    // 1. /start v_<token>
    const s1 = await processTelegramUpdate(db, {
      message: { chat: { id: 555 }, from: { id: 555 }, text: `/start v_${TOKEN}` },
    }, sendMsg, NOW + 1000);
    expect(s1.action).toBe('requested_contact');
    expect(messages[0].reply_markup.keyboard[0][0].request_contact).toBe(true);

    // 2. Hujumchi boshqa odamning kontaktini forward qiladi (`contact.user_id !== from.id`)
    const s2 = await processTelegramUpdate(db, {
      message: {
        chat: { id: 555 },
        from: { id: 555 },
        contact: { phone_number: '+998901234567', user_id: 999999 },
      },
    }, sendMsg, NOW + 2000);
    expect(s2.action).toBe('spoofed_contact_rejected');
    expect(db._read('phoneVerifications', TOKEN).status).toBe('pending');
  });

  it('ilovada yozilgan raqam bilan Telegram raqami mos kelmasa rad etadi', async () => {
    const db = createMockDb({
      phoneVerifications: {
        [TOKEN]: {
          phone: '998901234567',
          purpose: 'register',
          status: 'pending',
          consumed: false,
          createdAtMs: NOW,
          expiresAtMs: NOW + 600_000,
        },
      },
      phoneVerificationChats: {
        '777': { token: TOKEN, phone: '998901234567', purpose: 'register', updatedAtMs: NOW },
      },
    });
    const sendMsg = async () => {};

    const res = await processTelegramUpdate(db, {
      message: {
        chat: { id: 777 },
        from: { id: 777 },
        contact: { phone_number: '+998939998877', user_id: 777 },
      },
    }, sendMsg, NOW + 3000);

    expect(res.action).toBe('phone_mismatch');
    expect(db._read('phoneVerifications', TOKEN).status).toBe('pending');
  });

  it('haqiqiy o\'z kontaktini ulashganda status=verified qiladi va zaxira kod yaratadi', async () => {
    const db = createMockDb({
      phoneVerifications: {
        [TOKEN]: {
          phone: '998901234567',
          purpose: 'reset',
          status: 'pending',
          consumed: false,
          createdAtMs: NOW,
          expiresAtMs: NOW + 600_000,
        },
      },
      phoneVerificationChats: {
        '888': { token: TOKEN, phone: '998901234567', purpose: 'reset', updatedAtMs: NOW },
      },
    });
    const messages = [];
    const sendMsg = async (m) => messages.push(m);

    const res = await processTelegramUpdate(db, {
      message: {
        chat: { id: 888 },
        from: { id: 888, username: 'ustoz_uz' },
        contact: { phone_number: '998901234567', user_id: 888 },
      },
    }, sendMsg, NOW + 5000);

    expect(res.action).toBe('verified');
    expect(res.otpCode).toMatch(/^\d{6}$/);
    const saved = db._read('phoneVerifications', TOKEN);
    expect(saved.status).toBe('verified');
    expect(saved.telegramId).toBe(888);
    expect(db._read('phoneVerificationChats', '888')).toBeNull();
  });

  it('webhook secret deterministik va Telegram formatiga mos', () => {
    const sec = deriveWebhookSecret('1234567:ABC-DEF1234ghIkl-zyx57W2v1u123ew11');
    expect(sec).toMatch(/^[A-Za-z0-9_-]{24,64}$/);
  });

  it('parolsiz yagona kirish (purpose=auth) oqimida toza xabar qaytaradi va handleCompleteAuth eksport qilingan', async () => {
    expect(typeof handleCompleteAuth).toBe('function');
    const db = createMockDb({
      phoneVerifications: {
        [TOKEN]: {
          phone: '998901234567',
          purpose: 'auth',
          status: 'pending',
          consumed: false,
          createdAtMs: NOW,
          expiresAtMs: NOW + 600_000,
        },
      },
      phoneVerificationChats: {
        '999': { token: TOKEN, phone: '998901234567', purpose: 'auth', updatedAtMs: NOW },
      },
    });
    const messages = [];
    const sendMsg = async (m) => messages.push(m);

    const res = await processTelegramUpdate(db, {
      message: {
        chat: { id: 999 },
        from: { id: 999, username: 'ustoz_auth' },
        contact: { phone_number: '+998901234567', user_id: 999 },
      },
    }, sendMsg, NOW + 2000);

    expect(res.action).toBe('verified');
    expect(messages[0].text).toContain('hisobingiz avtomatik ochiladi');
    expect(messages[0].text).not.toContain('Zaxira kod');
  });
});

describe('Reyting anti-cheat filtri va Vercel 12 funksiya chegarasi', () => {
  it('skrinshotdagi 100 000 ball / 1 000 000 savol kabi soxta yozuvlarni filtrlaydi', () => {
    expect(isPlausibleLeaderboardRow({ totalScore: 100000, answered: 1000000, score: 100000 })).toBe(false);
    expect(isPlausibleLeaderboardRow({ totalScore: 100000, answered: 10, score: 100000 })).toBe(false);
    // Skrinshotdagi haqiqiy peshqadam ustozlar o'tadi
    expect(isPlausibleLeaderboardRow({ totalScore: 17703, answered: 11074, score: 17703 })).toBe(true);
    expect(isPlausibleLeaderboardRow({ totalScore: 13180, answered: 8201, score: 13180 })).toBe(true);
    expect(isPlausibleLeaderboardRow({ totalScore: 991, answered: 1393, score: 991 })).toBe(true);
  });

  it('Vercel Hobby limiti: api/ ichida `_` bilan boshlanmaydigan endpointlar soni <= 12', () => {
    const apiDir = new URL('../../api', import.meta.url);
    const endpoints = fs.readdirSync(apiDir)
      .filter((f) => f.endsWith('.js') && !f.startsWith('_'));
    expect(endpoints.length).toBeLessThanOrEqual(12);
  });
});
