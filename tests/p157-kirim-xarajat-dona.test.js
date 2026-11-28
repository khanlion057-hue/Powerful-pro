// P157 — v25.9 (egasi talabi): KIRIMDA HAR MAHSULOTNING DONAGA XARAJATINI QO'LDA O'ZGARTIRISH (haqiqiy ilova, 390 px).
//  • Sukut — avtomatik taqsimot (A: 18,70 $ x 10, xarajat 30 $ → donaga 3,00 $, tannarx 21,70 $).
//  • 3,50 $ → tannarx 22,20 $, qator jami 35 $; 2,70 $ → 21,40 $ va 27 $. Kirim jami xarajati = qatorlar yig'indisi.
//  • «Qo'lda» qator umumiy xarajat o'zgarsa o'zgarmaydi, qolgani boshqalarga; «↺ avtomatik» — qaytaradi.
//  • Ta'minotchi qarzi — faqat tovar narxidan (187 $); kassadan chiqadigan xarajat = yangi jami xarajat; partiya/serverda — aynan shu tannarx.
//  • Manfiy / noto'g'ri — rad (saqlanmaydi). Maydon va tugma ≥ 44 px.
const assert = require('node:assert/strict');
const { openPage } = require('./p4-responsive.test.js')._helpers;

const SETUP = async (items, customs) => {
  const w = (ms) => new Promise((x) => setTimeout(x, ms));
  S.kirimFormOpen = true; S.importCur = 'USD'; S.distMethod = 'per_unit'; S.kirimStatus = 'active';
  S.importItems = items.map((x, i) => ({ id: i + 1, pid: S.products[i].id, qty: x[0], price: x[1] }));
  go('kirim'); await w(250);
  document.getElementById('k-d-customs').value = String(customs); kirimCalc(); await w(50);
};
const READ = () => {
  const rows = JSON.parse(document.getElementById('k-calc-data').dataset.rows);
  return { rows: rows.map((r) => ({ cost: Math.round(r.costUsd * 100) / 100, over: Math.round(r.overUsd * 100) / 100 })),
    inputs: [...document.querySelectorAll('#k-result .k-ov')].map((i) => i.value), goods: +document.getElementById('k-calc-data').dataset.goods,
    total: document.getElementById('k-ov-total').textContent, man: [...document.querySelectorAll('#k-result tbody tr')].map((t) => t.classList.contains('k-ov-man')) };
};
const TYPE = async (page, id, v) => { const l = page.locator(`.k-ov[data-id="${id}"]`); await l.fill(v); await page.waitForTimeout(30); };

async function single() {
  const { browser, page, errors } = await openPage('index.html', { width: 390, height: 844, mobile: true, admin: true });
  try {
    await page.evaluate(`(${SETUP})([[10, 18.7]], 30)`);
    const a = await page.evaluate(READ);
    assert.deepEqual(a.rows, [{ cost: 21.7, over: 30 }]); assert.deepEqual(a.inputs, ['3.00'], 'sukut — avtomatik 3,00 $');
    await TYPE(page, 1, '3.50');
    const b = await page.evaluate(READ);
    assert.deepEqual(b.rows, [{ cost: 22.2, over: 35 }], '3,50 $ → tannarx 22,20 $, jami 35 $');
    assert.equal(b.total, '$35.00', 'kirim jami xarajati = qatorlar yig\'indisi'); assert.deepEqual(b.man, [true]);
    assert.equal(b.goods, 187, 'ta\'minotchi qarzi — faqat tovar narxidan');
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.dataset.id), '1', 'yozish paytida fokus yo\'qolmaydi');
    await TYPE(page, 1, '2,70');
    const c = await page.evaluate(READ);
    assert.deepEqual(c.rows, [{ cost: 21.4, over: 27 }], '2,70 $ → tannarx 21,40 $, jami 27 $'); assert.equal(c.total, '$27.00'); assert.equal(c.goods, 187);
    // o'lchamlar (390 px)
    const h = await page.evaluate(() => [document.querySelector('.k-ov').getBoundingClientRect().height, document.querySelector('.k-ov-reset').getBoundingClientRect().height, document.querySelector('.k-ov-reset').getBoundingClientRect().width]);
    assert.ok(h.every((x) => x >= 44), 'maydon va «↺ avtomatik» ≥ 44 px: ' + h);
    // manfiy — rad: hisob o'zgarmaydi, saqlanmaydi
    await TYPE(page, 1, '-1');
    const d = await page.evaluate(async () => { const t = []; const ot = window.toast; window.toast = (m, k) => t.push([String(m), k]); const nb = S.batches.length;
      document.getElementById('k-suppq').value = ''; await kirimSave(); window.toast = ot;
      return { bad: document.querySelector('.k-ov').classList.contains('bad'), saved: S.batches.length - nb, toast: t.filter((x) => x[1] === 'error').map((x) => x[0]).join('|'), rows: JSON.parse(document.getElementById('k-calc-data').dataset.rows).map((r) => Math.round(r.costUsd * 100) / 100) }; });
    assert.equal(d.bad, true); assert.equal(d.saved, 0, 'manfiy — saqlanmadi'); assert.match(d.toast, /Xarajat \/ dona notoʻgʻri/); assert.deepEqual(d.rows, [21.4], 'oxirgi to\'g\'ri qiymat qoladi');
    await TYPE(page, 1, 'abc'); assert.equal(await page.evaluate(() => document.querySelector('.k-ov').classList.contains('bad')), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

async function manualKept() {
  const { browser, page, errors } = await openPage('index.html', { width: 390, height: 844, mobile: true, admin: true });
  try {
    await page.evaluate(`(${SETUP})([[10, 18.7], [10, 5]], 60)`);
    assert.deepEqual((await page.evaluate(READ)).rows, [{ cost: 21.7, over: 30 }, { cost: 8, over: 30 }]);
    await TYPE(page, 1, '3.50');
    assert.deepEqual((await page.evaluate(READ)).rows, [{ cost: 22.2, over: 35 }, { cost: 7.5, over: 25 }], 'qolgan 25 $ — B ga');
    // umumiy xarajat 60 → 100: qo'lda qator tegilmaydi, qolgani B ga
    await page.evaluate(() => { document.getElementById('k-d-customs').value = '100'; kirimCalc(); });
    const r = await page.evaluate(READ);
    assert.deepEqual(r.rows, [{ cost: 22.2, over: 35 }, { cost: 11.5, over: 65 }]); assert.deepEqual(r.inputs, ['3.50', '6.50']); assert.deepEqual(r.man, [true, false]);
    // «↺ avtomatik»
    await page.locator('.k-ov-reset').click(); await page.waitForTimeout(30);
    const z = await page.evaluate(READ);
    assert.deepEqual(z.rows, [{ cost: 23.7, over: 50 }, { cost: 10, over: 50 }]); assert.deepEqual(z.man, [false, false]); assert.equal(await page.locator('.k-ov-reset').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// saqlash: partiya tannarxi, serverga yuborilgan tannarx, ta'minotchi qarzi (tovar), kassadan xarajat = jami xarajat
async function save() {
  const { browser, page, errors } = await openPage('index.html', { width: 390, height: 844, mobile: true, admin: true });
  try {
    const r = await page.evaluate(async (setup) => {
      const w = (ms) => new Promise((x) => setTimeout(x, ms));
      const calls = [], cash = [];
      fwLedgerRemote = () => true;
      fwLedgerCall = async (fn, body) => { calls.push(JSON.parse(JSON.stringify(body))); return {}; };
      fwCashOps = async (kind, ops) => { cash.push(JSON.parse(JSON.stringify(ops))); ops.forEach((o) => { const b = S.cashboxes.find((k) => k.id === o.boxId); if (b) b.bal -= o.amount; }); return {}; };
      fwAccMark = async () => {};
      const box = S.cashboxes.find((k) => k.type === 'usd') || S.cashboxes.find((k) => k.cur === 'USD');
      box.bal = 100000; box.cur = 'USD';
      S.suppliers.push({ id: 91, name: 'Taminotchi A', debt: 0 });
      await (0, eval)('(' + setup + ')')([[10, 18.7]], 30);
      S.kirimSuppId = 91;
      const inp = document.querySelector('.k-ov[data-id="1"]'); inp.value = '3.50'; kirimOvInput(inp); await w(30);
      document.getElementById('k-suppq').value = 'Taminotchi A'; document.getElementById('k-given').value = '0';
      document.getElementById('k-source-box').value = String(box.id); kirimCalc(); await w(20);
      const nb = S.batches.length; await kirimSave(); await w(200);
      const k = calls.find((c) => c.kind === 'batches_create');
      return { local: S.batches.slice(nb).map((b) => Math.round(b.costUsd * 100) / 100), server: k.payload.batches.map((b) => b.costUsd), goods: k.payload.supplier.goodsUsd, given: k.payload.supplier.givenUsd,
        cash: cash.flat().map((o) => [o.amount, o.desc.replace(/#\d+/, '#')]), items: S.importItems.filter((i) => i.pid || i.ovUnit != null).length };
    }, SETUP.toString());
    assert.deepEqual(r.local, [22.2], 'partiyada tannarx 22,20 $');
    assert.deepEqual(r.server.map((x) => Math.round(x * 100) / 100), [22.2], 'serverga ham 22,20 $');
    assert.equal(r.goods, 187, 'ta\'minotchi qarzi faqat tovar narxidan (18,70 $ x 10)'); assert.equal(r.given, 0);
    assert.deepEqual(r.cash, [[35, "Kirim # — yo'lkira/bank"]], 'kassadan xarajat = yangi jami xarajat (35 $)');
    assert.equal(r.items, 0, 'keyingi kirimga qo\'lda xarajat o\'tmaydi');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

module.exports = { name: 'P157 — Kirim: donaga xarajatni qoʻlda oʻzgartirish', cases: [
  { name: '3,00 → 3,50 $ (22,20 / 35) → 2,70 $ (21,40 / 27); taʼminotchi qarzi 187 $; ≥44 px; manfiy/xato — rad', run: single },
  { name: 'qoʻlda qator umumiy xarajat oʻzgarsa tegilmaydi, qolgani boshqasiga; «↺ avtomatik» qaytaradi', run: manualKept },
  { name: 'saqlash: partiya va serverda 22,20 $; qarz — tovar narxidan; kassadan xarajat = 35 $', run: save },
] };
