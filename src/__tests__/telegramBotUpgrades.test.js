import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  processTelegramUpdate,
  extractSafeTelegramName,
  buildHelperMenuKeyboard,
  BOT_MENU_BTN,
} from '../../api/_tgAuth.js';

/** Xotiradagi mini-Firestore mock (`where(...).limit(1).get()` bilan birga) */
function createRichMockDb(initial = {}) {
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

  const makeDocRef = (col, docId) => ({
    id: docId,
    async get() {
      const val = col.get(docId);
      return {
        id: docId,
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
    async update(patch) {
      const cur = col.get(docId) || {};
      col.set(docId, { ...cur, ...structuredClone(patch) });
    },
    async delete() {
      col.delete(docId);
    },
  });

  return {
    _read(col, id) {
      return ensureCol(col).get(id) || null;
    },
    _entries(col) {
      return [...ensureCol(col).entries()];
    },
    collection(colName) {
      const col = ensureCol(colName);
      return {
        doc(docId) {
          return makeDocRef(col, docId);
        },
        where(field, op, expected) {
          return {
            limit(n) {
              return {
                async get() {
                  const matches = [];
                  for (const [docId, val] of col.entries()) {
                    if (op === '==' && val?.[field] === expected) {
                      matches.push({
                        id: docId,
                        ref: makeDocRef(col, docId),
                        data: () => structuredClone(val),
                      });
                      if (matches.length >= n) break;
                    }
                  }
                  return {
                    empty: matches.length === 0,
                    docs: matches,
                  };
                },
              };
            },
          };
        },
      };
    },
  };
}

describe('Telegram Bot 2.0 — 1-bosishda Brauzerga o\'tish, Bot-First kirish va Shaxsiy menyu', () => {
  const NOW = 1_797_080_000_000;
  const TOKEN = 'f0e1d2c3b4a5968778695a4b3c2d1e0f';

  it('Telegram profilidan xavfsiz ismni ajratadi va reklama/emojilarni tozalaydi', () => {
    expect(extractSafeTelegramName({ first_name: 'Malika', last_name: 'Karimova 🌷' })).toBe('Malika Karimova');
    expect(extractSafeTelegramName({ first_name: "O'ktam", last_name: "Qo'chqorov" })).toBe("O'ktam Qo'chqorov");
    expect(extractSafeTelegramName({ first_name: 'Бахром', last_name: 'Юлдашев' })).toBe('Бахром Юлдашев');
    // Spam / faqat URL yoki qisqa belgi rad etiladi
    expect(extractSafeTelegramName({ first_name: 'https://t.me/spam', last_name: '@kanal' })).toBe('');
    expect(extractSafeTelegramName({ first_name: '🌸✨' })).toBe('');
  });

  it('1-band: Saytdan tasdiqlanganda to\'g\'ridan-to\'g\'ri brauzerga o\'tuvchi URL tugma (web_app EMAS) va ismni saqlaydi', async () => {
    const db = createRichMockDb({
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
        '1001': {
          mode: 'web_token',
          token: TOKEN,
          phone: '998901234567',
          purpose: 'auth',
          updatedAtMs: NOW,
        },
      },
    });
    const messages = [];
    const sendMsg = async (m) => messages.push(m);

    const res = await processTelegramUpdate(db, {
      message: {
        chat: { id: 1001 },
        from: { id: 1001, first_name: 'Dilnoza', last_name: 'Rahimova 🌟', username: 'dilnoza_ustoz' },
        contact: { phone_number: '+998901234567', user_id: 1001 },
      },
    }, sendMsg, NOW + 2000);

    expect(res.action).toBe('verified');
    const savedVerif = db._read('phoneVerifications', TOKEN);
    expect(savedVerif.telegramName).toBe('Dilnoza Rahimova');

    // 1-xabarda inline URL tugma bor (web_app emas, to'g'ridan-to'g'ri brauzerga!)
    const btn = messages[0].reply_markup.inline_keyboard[0][0];
    expect(btn.url).toContain(`/login?tg_token=${TOKEN}`);
    expect(btn.web_app).toBeUndefined();

    // 2-xabarda 4 tugmali doimiy yordamchi menyu o'rnatiladi
    expect(messages[1].reply_markup).toEqual(buildHelperMenuKeyboard());
  });

  it('2-band: Botning o\'ziga to\'g\'ridan-to\'g\'ri /start ref_KOD bosgan yangi ustozni 1 bosishda ro\'yxatdan o\'tkazadi', async () => {
    const db = createRichMockDb();
    const messages = [];
    const sendMsg = async (m) => messages.push(m);

    // 1) Botning o'zida /start ref_USTOZ50
    const s1 = await processTelegramUpdate(db, {
      message: {
        chat: { id: 2002 },
        from: { id: 2002, first_name: 'Sardor', last_name: 'Aliyev' },
        text: '/start ref_USTOZ50',
      },
    }, sendMsg, NOW);

    expect(s1.action).toBe('bot_direct_welcome');
    expect(s1.refCode).toBe('USTOZ50');
    expect(messages[0].reply_markup.keyboard[0][0].request_contact).toBe(true);

    // 2) Kontakt ulashish -> darhol verified token + brauzer magic-link (?tg_token=...&ref=USTOZ50)
    const s2 = await processTelegramUpdate(db, {
      message: {
        chat: { id: 2002 },
        from: { id: 2002, first_name: 'Sardor', last_name: 'Aliyev' },
        contact: { phone_number: '+998931112233', user_id: 2002 },
      },
    }, sendMsg, NOW + 3000);

    expect(s2.action).toBe('bot_direct_verified');
    expect(s2.token).toMatch(/^[a-f0-9]{32}$/);
    const verifDoc = db._read('phoneVerifications', s2.token);
    expect(verifDoc.status).toBe('verified');
    expect(verifDoc.telegramName).toBe('Sardor Aliyev');
    expect(verifDoc.refCode).toBe('USTOZ50');

    const inlineBtn = messages[1].reply_markup.inline_keyboard[0][0];
    expect(inlineBtn.url).toContain(`/login?tg_token=${s2.token}&ref=USTOZ50`);
    expect(inlineBtn.web_app).toBeUndefined();
  });

  it('5-band: Shaxsiy yordamchi menyu (Platformaga kirish, Mening hisobim, Qurilmalarni 0/2 tozalash, Eslatma off/on, Yordam)', async () => {
    const db = createRichMockDb({
      users: {
        uid_ustoz_1: {
          uid: 'uid_ustoz_1',
          displayName: 'Nodira Tosheva',
          shortId: '10555',
          phone: '998971234567',
          telegramId: 3003,
          isPremium: false,
          createdAt: new Date(NOW - 2 * 86400000).toISOString(),
          activeDevices: [
            { id: 'dev_1', label: 'Android · Chrome' },
            { id: 'dev_2', label: 'Windows · Edge' },
          ],
        },
      },
      userStats: {
        uid_ustoz_1: {
          activeCategory: 'pedmahorat',
          totalAnswered: 245,
          dailyStreak: 6,
        },
      },
    });
    const messages = [];
    const sendMsg = async (m) => messages.push(m);

    // A) Mening hisobim
    const accRes = await processTelegramUpdate(db, {
      message: { chat: { id: 3003 }, from: { id: 3003 }, text: BOT_MENU_BTN.ACCOUNT },
    }, sendMsg, NOW);
    expect(accRes.action).toBe('menu_account');
    expect(messages.at(-1).text).toContain('Nodira Tosheva');
    expect(messages.at(-1).text).toContain('10555');
    expect(messages.at(-1).text).toContain('Pedagogik mahorat');
    expect(messages.at(-1).text).toContain('245 ta');
    expect(messages.at(-1).text).toContain('2 / 2');

    // B) Qurilmalarni ko'rish -> tasdiqlab 0/2 tozalash
    const devPrompt = await processTelegramUpdate(db, {
      message: { chat: { id: 3003 }, from: { id: 3003 }, text: BOT_MENU_BTN.DEVICES },
    }, sendMsg, NOW + 1000);
    expect(devPrompt.action).toBe('devices_prompt_confirm');
    expect(messages.at(-1).text).toContain('Android · Chrome');

    const devClear = await processTelegramUpdate(db, {
      message: { chat: { id: 3003 }, from: { id: 3003 }, text: BOT_MENU_BTN.CONFIRM_CLEAR_DEVICES },
    }, sendMsg, NOW + 2000);
    expect(devClear.action).toBe('devices_cleared');
    expect(db._read('users', 'uid_ustoz_1').activeDevices).toEqual([]);

    // C) Platformaga kirish (1-bosishli brauzer havolasi)
    const loginRes = await processTelegramUpdate(db, {
      message: { chat: { id: 3003 }, from: { id: 3003 }, text: BOT_MENU_BTN.LOGIN },
    }, sendMsg, NOW + 3000);
    expect(loginRes.action).toBe('menu_login_link');
    expect(messages.at(-1).reply_markup.inline_keyboard[0][0].url).toContain('/login?tg_token=');

    // D) Eslatmalarni o'chirish va qayta yoqish
    const offRes = await processTelegramUpdate(db, {
      message: { chat: { id: 3003 }, from: { id: 3003 }, text: '/eslatma_off' },
    }, sendMsg, NOW + 4000);
    expect(offRes.action).toBe('reminders_disabled');
    expect(db._read('users', 'uid_ustoz_1').dailyReminder).toBe(false);
    expect(db._read('users', 'uid_ustoz_1').billingNotifyOptOut).toBe(true);

    const onRes = await processTelegramUpdate(db, {
      message: { chat: { id: 3003 }, from: { id: 3003 }, text: '/eslatma_on' },
    }, sendMsg, NOW + 5000);
    expect(onRes.action).toBe('reminders_enabled');
    expect(db._read('users', 'uid_ustoz_1').dailyReminder).toBe(true);

    // E) Yordam (0 Firestore read)
    const helpRes = await processTelegramUpdate(db, {
      message: { chat: { id: 99999 }, from: { id: 99999 }, text: BOT_MENU_BTN.HELP },
    }, sendMsg, NOW + 6000);
    expect(helpRes.action).toBe('menu_help');
    expect(messages.at(-1).reply_markup.inline_keyboard[0][0].url).toBe('https://t.me/zehinuz');
  });

  it('3-band: cron-reminder, cron-daily va LoginPage yangi Telegram oqimlariga ulangan', () => {
    const reminderSrc = fs.readFileSync(path.resolve('api/cron-reminder.js'), 'utf8');
    const dailySrc = fs.readFileSync(path.resolve('api/cron-daily.js'), 'utf8');
    const loginSrc = fs.readFileSync(path.resolve('src/pages/LoginPage.jsx'), 'utf8');

    expect(reminderSrc).toContain('sendTelegramBotNotification');
    expect(reminderSrc).toContain('telegramBotBlocked');
    expect(dailySrc).toContain('sendTelegramBotNotification');
    expect(dailySrc).toContain('telegramSent');
    expect(loginSrc).toContain("params.get('tg_token')");
  });
});
