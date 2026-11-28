// P156 — v25.9 (egasi talabi, 2-band): KIRIM XABARI TELEGRAMDA TO'LIQ.
//  • Ta'minotchi, shu kirim kursi, har mahsulot soni va summasi, JAMI, to'landi, qarzga, ta'minotchining jami qarzi (bazadan), izoh.
//  • So'mli kirim — summalar so'mda (aynan hisob-faktura); $ kirim — $ da; konsignatsiya — «qarz sotilganda».
//  • Kimga: faqat egasining asosiy guruhi va O'SHA filial guruhi; boshqa filial, dillerlar guruhi — hech qachon.
//  • «Kirim narxini filial guruhiga ham» o'chiq — narx faqat egasiga, filialga «mahsulot — soni».
//  • Yetib kelgan (yo'ldagi) tovar — «Tovar yetib keldi», to'lov qatorlari takrorlanmaydi. Izohdagi HTML — zararsiz.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('../netlify/functions/_lib/tgEvents.js');

const sent = [];
global.fetch = async (url, o) => { const b = JSON.parse(o.body); sent.push({ chat: String(b.chat_id), text: b.text }); return { json: async () => ({ ok: true }) }; };
const st = { tgBotToken: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ_abc', tgChatId: '-100', usdUzs: 12800,
  tgBranchChats: { baza: '-201', f729: '-202' }, tgDealerChats: ['-300'], tgDealerChatMap: { 5: '-305' }, branchNames: { baza: 'Baza', f729: '729-filial' } };
const BAL = { 9: { debt: 32.8125, debt_uzs: 420000, currency: 'UZS' }, 7: { debt: 120, debt_uzs: 0, currency: 'USD' } };
// jadvalga qarab javob beruvchi soxta Supabase
const admin = { from(tbl) {
  const f = {}; const q = { select() { return q; }, eq(k, v) { f[k] = v; return q; }, in() { return q; },
    maybeSingle: async () => {
      if (tbl === 'app_data') return { data: { data: { settings: st, products: [{ id: 1, name: 'Disk 350' }, { id: 2, name: 'Arra Makita' }] } } };
      if (tbl === 'app_data_branches') return { data: { data: { suppliers: [{ id: 9, name: 'ALTECO' }, { id: 7, name: 'Xitoy Trade' }] } } };
      if (tbl === 'supplier_balances') return { data: BAL[f.supplier_local_id] || null };
      return { data: null };
    } }; return q; } };

async function run() {
  // 1) so'mli kirim: 2 x 130 000 + 1 x 160 000 = 420 000 so'm, kurs 13 000; 100 000 to'landi
  await T.notifyStockIn(admin, { filial: 'f729', reason: 'kirim', staffName: 'Ali', note: 'Hisob-faktura №125 <b>2 quti</b> shikastlangan',
    supplier: { id: 9, goodsUsd: 420000 / 13000, givenUsd: 100000 / 13000, rateUsdUzs: 13000, goodsUzs: 420000, givenUzs: 100000 },
    batches: [{ pid: 1, qty: 2, costUsd: 10.2, meta: { bno: '07', cur: 'UZS', rateUsdUzs: 13000, goodsUsd: 10 } },
      { pid: 2, qty: 1, costUsd: 12.5, meta: { cur: 'UZS', rateUsdUzs: 13000, goodsUsd: 160000 / 13000 } }] });
  assert.deepEqual(sent.map((x) => x.chat).sort(), ['-100', '-202'], 'faqat egasi va o\'sha filial');
  const t = sent[0].text; fs.writeFileSync(path.join(__dirname, 'evidence', 'p156-kirim-xabari.txt'), t + '\n');
  for (const re of [/Tovar kirimi<\/b> · #07/, /narx so'm da/, /729-filial · Ali/, /Taʼminotchi: <b>ALTECO<\/b>/, /Kurs: 1 \$ = 13 000 soʻm/,
    /Disk 350\s+2\s+260 000/, /Arra Makita\s+1\s+160 000/, /JAMI \(2 xil\)\s+3\s+420 000/, /To'landi\s+100 000/, /QARZGA\s+320 000/,
    /Ta'minotchi qarzi\s+420 000 so'm/, /📝 Hisob-faktura №125 &lt;b&gt;2 quti&lt;\/b&gt; shikastlangan/]) assert.match(t, re, re + '\n' + t);
  assert.doesNotMatch(t, /10\.20|12\.50/, 'yo\'lkira qo\'shilgan tannarx emas — ta\'minotchi narxi');

  // 2) $ kirim — $ da; ta'minotchi qarzi $ da
  sent.length = 0;
  await T.notifyStockIn(admin, { filial: 'f729', reason: 'import', supplier: { id: 7, goodsUsd: 120, givenUsd: 0, rateUsdUzs: 12800 },
    batches: [{ pid: 1, qty: 12, costUsd: 10, meta: { cur: 'USD', rateUsdUzs: 12800 } }] });
  const u = sent[0].text;
  for (const re of [/Excel kirim/, /narx \$ da/, /Xitoy Trade/, /Disk 350\s+12\s+120\.00/, /QARZGA\s+120\.00/, /Ta'minotchi qarzi\s+\$120\.00/]) assert.match(u, re, re + '\n' + u);

  // 3) konsignatsiya — to'lov/qarz qatorlari o'rniga «qarz sotilganda»
  sent.length = 0;
  await T.notifyStockIn(admin, { filial: 'f729', reason: 'kirim', supplier: { id: 7, consignment: true, goodsUsd: 0 }, batches: [{ pid: 2, qty: 4, costUsd: 30, meta: { goodsUsd: 30 } }] });
  assert.match(sent[0].text, /Konsignatsiya\s+qarz sotilganda/); assert.doesNotMatch(sent[0].text, /QARZGA/);

  // 4) narx faqat egasiga (sozlama o'chiq) — filialga «mahsulot — soni»; dillerlar guruhiga — hech qachon
  st.tgEvt = { stockPriceBranch: false }; sent.length = 0;
  await T.notifyStockIn(admin, { filial: 'f729', reason: 'kirim', supplier: { id: 9, goodsUsd: 20, givenUsd: 0, rateUsdUzs: 13000, goodsUzs: 260000 },
    batches: [{ pid: 1, qty: 2, costUsd: 10, meta: { cur: 'UZS', rateUsdUzs: 13000 } }] });
  const own = sent.find((x) => x.chat === '-202'), main = sent.find((x) => x.chat === '-100');
  assert.ok(own && main && sent.length === 2, JSON.stringify(sent.map((x) => x.chat)));
  assert.match(main.text, /260 000/); assert.match(main.text, /ALTECO/);
  assert.doesNotMatch(own.text, /260 000|ALTECO|Kurs|qarz/i, 'filialga narx, ta\'minotchi, qarz yo\'q');
  assert.match(own.text, /Disk 350\s+2/);
  // filial guruhi = asosiy guruh bo'lsa — narxsiz nusxa takrorlanmaydi
  st.tgBranchChats.f729 = '-100'; sent.length = 0;
  await T.notifyStockIn(admin, { filial: 'f729', reason: 'kirim', batches: [{ pid: 1, qty: 1, costUsd: 10 }] });
  assert.deepEqual(sent.map((x) => x.chat), ['-100']); st.tgBranchChats.f729 = '-202'; delete st.tgEvt;
  assert.ok(!sent.some((x) => ['-201', '-300', '-305'].includes(x.chat)));

  // 5) yo'ldagi tovar yetib keldi — sarlavha, to'lov qatorlari yo'q
  sent.length = 0;
  await T.notifyStockIn(admin, { filial: 'f729', reason: 'kirim', arrival: true, supplier: { id: 7, goodsUsd: null }, batches: [{ pid: 1, qty: 5, costUsd: 11, meta: { goodsUsd: 10, rateUsdUzs: 12800 } }] });
  assert.match(sent[0].text, /Tovar yetib keldi/); assert.doesNotMatch(sent[0].text, /To'landi|QARZGA/); assert.match(sent[0].text, /50\.00/);

  // 6) dillerdan qaytgan tovar — avvalgidek narxsiz
  sent.length = 0;
  await T.notifyStockIn(admin, { filial: 'baza', reason: 'dealer_return', batches: [{ pid: 1, qty: 1, costUsd: 10 }] });
  assert.doesNotMatch(sent[0].text, /\$|10\.00/);
}

// server: stock-debt-ops ta'minotchi, kurs va izohni xabarga uzatadi; izoh/kurs tekshiriladi; appDataGuard «stock» sozlamasini saqlaydi
async function wiring() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'netlify', 'functions', 'stock-debt-ops.js'), 'utf8');
  assert.match(src, /supplier: payload\.supplier, note: payload\.note/);
  assert.match(src, /isNum\(s\.rateUsdUzs, 1000, 1e6\)\) return "Kirim kursi noto'g'ri"/);
  assert.match(src, /p\.note\.length > 300\)\) return "Izoh juda uzun/);
  const g = fs.readFileSync(path.join(__dirname, '..', 'netlify', 'functions', '_lib', 'appDataGuard.js'), 'utf8');
  assert.match(g, /'shop', 'stock', 'stockPriceBranch'\]\.forEach/, 'stock va stockPriceBranch sozlamasi serverda saqlanadi');
}

module.exports = { name: 'P156 — Kirim xabari Telegramda (taʼminotchi, kurs, narx, qarz, izoh)', cases: [
  { name: 'so\'m/$ /konsignatsiya matni; faqat egasi + o\'sha filial; narx sozlamasi; yetib keldi; diller qaytishi narxsiz', run },
  { name: 'server ulanishi: taʼminotchi/kurs/izoh uzatiladi va tekshiriladi; stock sozlamasi saqlanadi', run: wiring },
] };
