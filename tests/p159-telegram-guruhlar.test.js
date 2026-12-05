// P159 — v25.9 (egasi talabi, 3-band): TELEGRAM — HAR FILIAL VA DILLER GURUHI (haqiqiy ilova, 390 px).
//  • Har qator: chat ID yoki @guruh, «Topish» (bot qo'shilgan guruhlar), «Sinov» (aynan shu guruhga, nom bilan), holat belgisi.
//  • «Topish»: asosiy guruh va boshqa filial/dillerga berilgan guruh — «band», tanlab bo'lmaydi; tanlangach — darhol sinov.
//  • Xatolar o'zbekcha: guruh topilmadi, bot chiqarilgan, ruxsat yo'q; format xato — yuborilmaydi; ikki joyga bitta guruh — rad.
//  • Saqlash: tgBranchChats / tgDealerChatMap; bitta guruh ikki joyga yoki asosiy guruh filialga — rad (nomi bilan).
//  • Telefon 390 px: tugmalar va maydon ≥ 44 px, gorizontal aylantirish yo'q.
const assert = require('node:assert/strict');
const path = require('path');
const { openPage } = require('./p4-responsive.test.js')._helpers;

async function run() {
  const { browser, page, errors } = await openPage('index.html', { width: 390, height: 844, mobile: true, admin: true });
  try {
    await page.evaluate(() => {
      _cloudEnabled = true; S.settings.tgBotTokenSet = true; S.settings.tgChatId = '-100111';
      S.settings.tgBranchChats = {}; S.settings.tgDealerChatMap = {};
      S.dealers = [{ id: 5, name: 'Diller Ali' }, { id: 6, name: 'Diller Vali' }];
      window.__calls = []; window.__reply = (b) => ({ ok: true });
      authFetch = async (url, o) => { const b = JSON.parse(o.body); window.__calls.push(b);
        const j = b.action === 'find_chats' ? { ok: true, bot: { username: 'Powerful_hisobot' }, chats: [
          { id: '-100111', title: 'Egasi guruhi', type: 'supergroup' }, { id: '-100222', title: 'Baza guruhi', type: 'supergroup' },
          { id: '-100333', title: 'Ali guruhi', type: 'group' }, { id: '-100444', title: 'Kanal', type: 'channel', username: 'kanal_x' }] } : window.__reply(b);
        return { ok: true, json: async () => j }; };
      stEditTelegram();
    });
    const rows = await page.evaluate(() => [...document.querySelectorAll('.tgg')].map((r) => [r.dataset.kind, r.dataset.key, r.querySelector('.tgg-h b').textContent, r.querySelector('.tgg-st').textContent]));
    assert.deepEqual(rows.map((r) => r.slice(0, 3)), [['br', 'baza', 'Baza'], ['br', 'f729', '729-filial'], ['dl', '5', 'Diller Ali'], ['dl', '6', 'Diller Vali']]);
    assert.ok(rows.every((r) => r[3] === 'kiritilmagan'));
    // o'lchamlar
    await page.locator('#tgg-dl-5').scrollIntoViewIfNeeded();
    const sz = await page.evaluate(() => { const r = document.getElementById('tgg-dl-5'); return { h: [...r.querySelectorAll('input,button')].map((e) => Math.round(e.getBoundingClientRect().height)), hs: document.documentElement.scrollWidth > innerWidth + 1,
      right: Math.max(...[...r.querySelectorAll('input,button')].map((e) => e.getBoundingClientRect().right)), mr: document.querySelector('.modal, .bs-box, .modal-box')?.getBoundingClientRect().right || innerWidth }; });
    assert.ok(sz.h.every((x) => x >= 44), 'maydon va tugmalar ≥ 44 px: ' + sz.h); assert.equal(sz.hs, false); assert.ok(sz.right <= sz.mr + 1, 'qator oynadan chiqmaydi');

    // «Topish» — Baza filiali: asosiy guruh band, kanal ko'rsatilmaydi; tanlansa — darhol sinov (nom bilan)
    await page.click('#tgg-br-baza button:has-text("Topish")');
    await page.waitForSelector('#tgg-br-baza .tgw-chip');
    const chips = await page.evaluate(() => [...document.querySelectorAll('#tgg-br-baza .tgw-chip')].map((b) => [b.querySelector('b').textContent, b.querySelector('small').textContent, b.disabled]));
    assert.deepEqual(chips, [['Egasi guruhi', 'band: asosiy guruh', true], ['Baza guruhi', 'guruh', false], ['Ali guruhi', 'guruh', false]]);
    await page.click('#tgg-br-baza .tgw-chip:has-text("Baza guruhi")');
    await page.waitForFunction(() => /✅/.test(document.querySelector('#tgg-br-baza .tgg-st').textContent));
    let c = await page.evaluate(() => window.__calls.filter((x) => x.chatId));
    assert.deepEqual(c.at(-1), { chatId: '-100222', label: 'Baza' }, 'sinov — aynan shu guruhga, filial nomi bilan; token brauzerdan yuborilmadi');
    assert.equal(await page.inputValue('#tgg-br-baza input'), '-100222');
    await page.screenshot({ path: path.join(__dirname, 'evidence', 'p159-filial-guruh-390.png') });

    // Diller Ali — «Topish»: Baza guruhi endi band (boshqa qatorda), Ali guruhi — bo'sh
    await page.click('#tgg-dl-5 button:has-text("Topish")');
    await page.waitForSelector('#tgg-dl-5 .tgw-chip');
    const ch2 = await page.evaluate(() => [...document.querySelectorAll('#tgg-dl-5 .tgw-chip')].map((b) => [b.querySelector('small').textContent, b.disabled]));
    assert.deepEqual(ch2, [['band: asosiy guruh', true], ['band: Baza', true], ['guruh', false]]);
    assert.equal((await page.evaluate(() => window.__calls.filter((x) => x.action === 'find_chats').length)), 1, 'guruhlar bir marta olinadi (kesh)');

    // qo'lda @guruh + Telegram xatolari o'zbekcha
    const test = async (id, val, desc) => {
      await page.evaluate((d) => { window.__reply = () => (d ? { ok: false, description: d } : { ok: true }); }, desc);
      await page.fill(`#${id} input`, val); await page.click(`#${id} button:has-text("Sinov")`);
      await page.waitForFunction((i) => !/yuborilmoqda/.test(document.querySelector(`#${i} .tgg-st`).textContent), id);
      return page.evaluate((i) => [document.querySelector(`#${i} .tgg-st`).textContent, document.querySelector(`#${i} .tgg-st`).className], id);
    };
    assert.deepEqual(await test('tgg-dl-5', '@ali_guruh', null), ['✅ ishlayapti — guruhga sinov xabari bordi', 'tgg-st ok']);
    c = await page.evaluate(() => window.__calls.filter((x) => x.chatId).at(-1)); assert.deepEqual(c, { chatId: '@ali_guruh', label: 'Diller Ali' });
    assert.match((await test('tgg-dl-6', '-100999', 'Bad Request: chat not found'))[0], /⛔ Guruh topilmadi — bot guruhga qoʻshilmagan yoki ID notoʻgʻri/);
    assert.match((await test('tgg-dl-6', '-100998', 'Forbidden: bot was kicked from the group chat'))[0], /chiqarib yuborilgan/);
    assert.match((await test('tgg-dl-6', '-100997', 'Bad Request: not enough rights to send text messages'))[0], /yozish ruxsati yoʻq/);
    // format xato va band guruh — serverga umuman yuborilmaydi
    const n0 = await page.evaluate(() => window.__calls.length);
    assert.match((await test('tgg-dl-6', '12', null))[0], /format/);
    assert.match((await test('tgg-dl-6', '-100111', null))[0], /allaqachon: asosiy guruh/);
    assert.match((await test('tgg-dl-6', '@ali_guruh', null))[0], /allaqachon: Diller Ali/);
    assert.equal(await page.evaluate(() => window.__calls.length), n0, 'xato holatlarda so\'rov yuborilmadi');

    // saqlash: bitta guruh ikki joyda — rad, nomi bilan
    const save = async () => page.evaluate(() => { const t = []; const ot = window.toast; window.toast = (m, k) => t.push([String(m), k]);
      try { stSaveTelegram(); } finally { window.toast = ot; } return { err: t.filter((x) => x[1] === 'error').map((x) => x[0]).join('|'), br: S.settings.tgBranchChats, dl: S.settings.tgDealerChatMap }; });
    let s = await save();
    assert.match(s.err, /Bitta guruh ikki joyga berilgan \(@ali_guruh\)/);
    assert.deepEqual([s.br, s.dl], [{}, {}], 'rad — hech narsa yozilmadi');
    await page.fill('#tgg-dl-6 input', '-100333');
    s = await save();
    assert.equal(s.err, '');
    assert.deepEqual(s.br, { baza: '-100222' }); assert.deepEqual(s.dl, { 5: '@ali_guruh', 6: '-100333' });
    // qayta ochilganda — qiymatlar joyida, holat «kiritilgan»
    await page.evaluate(() => stEditTelegram());
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.tgg')].map((r) => [r.querySelector('input').value, r.querySelector('.tgg-st').textContent])),
      [['-100222', 'kiritilgan'], ['', 'kiritilmagan'], ['@ali_guruh', 'kiritilgan'], ['-100333', 'kiritilgan']]);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

module.exports = { name: 'P159 — Telegram: har filial va diller guruhi (topish, sinov, holat)', cases: [
  { name: 'topish (band guruhlar), tanlansa sinov, @guruh, xatolar oʻzbekcha, format/band — yuborilmaydi, saqlash, 390 px ≥44 px', run },
] };
