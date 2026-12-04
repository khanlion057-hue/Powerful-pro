// P162 — v25.9: KUNLIK HISOBOT TEZLIGI (telegram-daily-report). Production'da 12,8–14,3 s ishlagan (Netlify chegarasi 10 s).
// Soxta Supabase: har so'rov LAT ms, Telegram TG ms; Toshkent vaqti qat'iy (21:00) — CI soatiga bog'liq emas.
//  • loadAll — natija eski (ketma-ket) usul bilan AYNAN bir xil; mustaqil so'rovlar va filiallar parallel.
//  • Bitta ishga tushishda ERP ma'lumoti (butun app_data) faqat BIR marta yuklanadi; sozlamalar — faqat settings qismi.
//  • Eslatma yuborilgach — keyingi soatlarda ma'lumot yuklanmaydi; Telegram xatosida belgi qo'yilmaydi (keyingi soat qayta).
//  • Filial guruhlariga bugun yuborilgan bo'lsa — yuklanmaydi; ro'yxat bo'sh bo'lsa belgi yo'q (kun ichida yangi muddat ham ketadi).
//  • Vaqt modeli: 1-ishga tushish (hamma yuboriladi) — avvalgi 4,1 s dan sezilarli tez.
const assert = require('node:assert/strict');
const path = require('path');
const Module = require('module');
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'netlify', 'functions');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function world({ LAT = 60, TG = 80, authority = true, tgFail = false } = {}) {
  const W = { nQ: 0, nTG: 0, fullMain: 0, settingsOnly: 0, idem: new Map(), tgChats: [] };
  const st = { tgBotToken: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ_abc', tgChatId: '-100', tgDaily: true, tgDailyHour: 6, tgRemindHour: 6,
    tgBranchChats: { baza: '-201', f729: '-202' }, usdUzs: 12800, tgEvt: { customer: false } };
  const branch = (k) => ({ customers: k === 'baza' && !W.noDue ? [{ id: 1, name: 'Ali', phone: '+998901112233', debt: 1280000 }] : [],
    sales: k === 'baza' ? [{ id: 10, custId: 1, status: 'done', debtUsd: 100, rateUsdUzs: 12800, date: '2026-12-01', dueDate: '2026-12-04', items: [] }] : [] });
  W.mainData = () => ({ settings: st, products: [{ id: 1, sku: 'A', name: 'Arra' }], branchStore: { baza: branch('baza'), f729: branch('f729') } });
  const rows = (t, f) => {
    if (t === 'app_data') return f.id === 'main' ? { id: 'main', data: W.mainData() } : { data: { codes: {}, links: {} } };
    if (t === 'app_data_branches') return [{ branch_key: 'baza', data: branch('baza') }, { branch_key: 'f729', data: branch('f729') }];
    if (t === 'cashbox_ledger' || t === 'ledger_ops') return authority ? [{ id: 1 }] : null;
    if (t === 'cashbox_balances') return [{ box_local_id: 1, balance: f.filial === 'baza' ? 500 : 70, currency: 'USD' }];
    if (t === 'firma_kassa_balance') return [{ currency: 'USD', balance: 1000 }];
    if (t === 'idempotency_keys') { const v = W.idem.get(f.idem_key); return v ? { response: v.response } : null; }
    return [];
  };
  const builder = (t) => {
    const f = {}; let single = false, op = 'select', row = null, rng = null, sel = '';
    const b = new Proxy({}, { get(_, k) {
      if (k === 'then') return (res, rej) => run().then(res, rej);
      if (k === 'select') return (x) => { if (op === 'select') sel = String(x || ''); return b; };
      if (k === 'eq') return (c, v) => { f[c] = v; return b; };
      if (k === 'maybeSingle' || k === 'single') return () => { single = true; return b; };
      if (k === 'range') return (a, z) => { rng = [a, z]; return b; };
      if (k === 'insert' || k === 'upsert') return (r) => { op = 'insert'; row = r; return b; };
      if (k === 'update') return (r) => { op = 'update'; row = r; return b; };
      if (k === 'delete') return () => { op = 'delete'; return b; };
      return () => b;
    } });
    async function run() {
      W.nQ++; await wait(LAT);
      if (t === 'idempotency_keys' && op !== 'select') {
        if (op === 'insert') { if (W.idem.has(row.idem_key)) return { error: { code: '23505' } }; W.idem.set(row.idem_key, { response: null }); return { error: null }; }
        if (op === 'update') { const v = W.idem.get(f.idem_key); if (v) v.response = row.response; return { error: null }; }
        const v = W.idem.get(f.idem_key); if (v && v.response == null) W.idem.delete(f.idem_key); return { error: null };
      }
      if (op !== 'select') return { error: null, data: null };
      if ((t === 'cashbox_ledger' || t === 'ledger_ops') && !authority) return { data: null, error: { code: '42P01', message: 'relation does not exist' } };
      let d = rows(t, f);
      if (t === 'app_data' && f.id === 'main') {
        if (/settings:data->settings/.test(sel)) { W.settingsOnly++; d = { settings: st }; } else W.fullMain++;
      }
      if (Array.isArray(d) && rng) d = d.slice(rng[0], rng[1] + 1);
      if (single) d = Array.isArray(d) ? (d[0] || null) : d;
      return { data: d, error: null };
    }
    return b;
  };
  W.client = { from: (t) => builder(t), rpc: async () => { W.nQ++; await wait(LAT); return { data: null, error: null }; } };
  W.fetch = async (u, o) => { W.nTG++; await wait(TG); const chat = String(JSON.parse(o.body).chat_id); W.tgChats.push(chat);
    return { ok: true, json: async () => (tgFail ? { ok: false, description: 'Bad Request: chat not found' } : { ok: true, result: [] }) }; };
  return W;
}
function load(W) {
  const sbPath = require.resolve('@supabase/supabase-js', { paths: [ROOT] });
  for (const k of Object.keys(require.cache)) if (k.startsWith(FN)) delete require.cache[k];
  require.cache[sbPath] = new Module(sbPath); require.cache[sbPath].exports = { createClient: () => W.client }; require.cache[sbPath].loaded = true;
  process.env.SUPABASE_URL = 'http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'; process.env.FW_OPS_ON = '0';
  require(path.join(FN, '_lib', 'dailyReport.js')).tashkentNow = () => ({ date: '2026-12-04', hour: 21 });
  global.fetch = W.fetch;
  return require(path.join(FN, 'telegram-daily-report.js')).handler;
}
const EV = { httpMethod: 'POST', body: JSON.stringify({ next_run: '2026-12-04T16:05:00Z' }) };

// loadAll: eski ketma-ket usul (v25.8) — natija aynan bir xil bo'lishi shart
async function oldLoadAll(admin) {
  const { cashAuthorityOn, loadBalances, overlayBranch } = require(path.join(FN, '_lib', 'cashAuthority'));
  const { ledgerAuthorityOn, loadLedger, overlayBranchLedger } = require(path.join(FN, '_lib', 'ledgerAuthority'));
  const { data: row, error } = await admin.from('app_data').select('data').eq('id', 'main').maybeSingle();
  if (error) throw error;
  let data = (row && row.data) || {};
  const { data: fresh } = await admin.from('app_data_branches').select('branch_key,data');
  const bs = { ...(data.branchStore || {}) };
  (fresh || []).forEach((r) => { if (r.data) bs[r.branch_key] = r.data; });
  if (await cashAuthorityOn(admin)) for (const k of Object.keys(bs)) bs[k] = overlayBranch(bs[k], await loadBalances(admin, k));
  if (await ledgerAuthorityOn(admin)) for (const k of Object.keys(bs)) bs[k] = overlayBranchLedger(bs[k], await loadLedger(admin, k)).branch;
  data = { ...data, branchStore: bs };
  const extra = {};
  const fk = await admin.from('firma_kassa_balance').select('currency,balance');
  if (!fk.error && Array.isArray(fk.data)) { extra.firma = { USD: 0, UZS: 0 }; fk.data.forEach((r) => { extra.firma[r.currency] = Number(r.balance) || 0; }); }
  return { data, extra };
}

async function equivalence() {
  for (const authority of [true, false]) {
    const W = world({ LAT: 5, authority }); load(W);
    const { loadAll } = require(path.join(FN, '_lib', 'dailyReportRun.js'));
    const a = await loadAll(W.client), b = await oldLoadAll(W.client);
    assert.deepEqual(a, b, 'yangi loadAll natijasi eski usul bilan aynan bir xil (authority=' + authority + ')');
  }
}

async function onceAndMarkers() {
  const W = world({ authority: false }); const h = load(W);
  const t0 = Date.now(); const r1 = JSON.parse((await h(EV, {})).body); const t1 = Date.now() - t0;
  assert.deepEqual(r1, { ok: true, sent: 1 }, 'asosiy hisobot yuborildi');
  assert.equal(W.settingsOnly, 1, 'sozlamalar — faqat settings qismi');
  assert.equal(W.fullMain, 1, 'bitta ishga tushishda butun app_data faqat BIR marta (avval: eslatma, filial va hisobot uchun alohida)');
  assert.deepEqual([...new Set(W.tgChats)].sort(), ['-100', '-201', '-202'], 'egasi, filiallar; eslatma ham (baza mijozi muddati bugun)');
  assert.ok(W.idem.has('tg-remind-pass:2026-12-04') || [...W.idem.keys()].some((k) => /tg-remind-pass/.test(k)), 'eslatma kun belgisi qo\'yildi');
  // keyingi soat — hammasi yuborilgan: ERP ma'lumoti umuman yuklanmaydi, Telegram'ga hech narsa
  W.fullMain = 0; W.nTG = 0; const q0 = W.nQ;
  const r2 = JSON.parse((await h(EV, {})).body);
  assert.equal(r2.skipped, 'sent'); assert.equal(W.fullMain, 0, 'keyingi soat: butun app_data yuklanmadi'); assert.equal(W.nTG, 0);
  assert.ok(W.nQ - q0 <= 12, 'keyingi soat: kam so\'rov — ' + (W.nQ - q0));
  return t1;
}

async function errorNoMarker() {
  const W = world({ authority: false, tgFail: true }); const h = load(W);
  await h(EV, {});
  assert.ok(![...W.idem.keys()].some((k) => /tg-remind-pass/.test(k)), 'Telegram xatosi — eslatma belgisi YO\'Q (keyingi soatda qayta urinadi)');
  assert.ok(![...W.idem.entries()].some(([k, v]) => /tg-daily-branch/.test(k) && v.response != null), 'filial hisoboti ham yakunlanmagan');
}

async function emptyListNoMarker() {
  const W = world({ authority: false }); W.noDue = true;
  const h = load(W); await h(EV, {});
  assert.ok(![...W.idem.keys()].some((k) => /tg-remind-pass/.test(k)), 'ro\'yxat bo\'sh — belgi yo\'q (kun ichida yangi muddat ham yuboriladi)');
}

async function speed() {
  // avvalgi kod shu modelda (LAT 120, TG 150): 1-ishga tushish 4 082 ms, 66 so'rov; hozir ~1 900 ms, 44 so'rov
  const W = world({ LAT: 120, TG: 150 }); const h = load(W);
  const t0 = Date.now(); await h(EV, {}); const ms = Date.now() - t0;
  assert.ok(ms < 3000, 'hisobot soati: ' + ms + ' ms (avval 4 082 ms)');
  assert.ok(W.nQ <= 50, 'so\'rovlar: ' + W.nQ + ' (avval 66)');
}

// backup-daily: zaxira o'chiq — faqat sozlamalar o'qiladi, butun ERP JSON'i yuklanmaydi
async function backupOff() {
  const W = world({ authority: false }); load(W);
  const h = require(path.join(FN, 'backup-daily.js')).handler;
  const r = JSON.parse((await h(EV, {})).body);
  assert.deepEqual(r, { ok: true, skipped: 'off' }); assert.equal(W.settingsOnly, 1); assert.equal(W.fullMain, 0, 'butun app_data yuklanmadi');
  assert.equal(W.nQ, 1, 'bitta yengil so\'rov');
}

module.exports = { name: 'P162 — Kunlik hisobot tezligi (telegram-daily-report)', cases: [
  { name: 'loadAll: parallel, natija eski usul bilan aynan bir xil (authority bor/yo\'q)', run: equivalence },
  { name: 'bitta ishga tushishda ERP maʼlumoti bir marta; keyingi soat — yuklanmaydi', run: onceAndMarkers },
  { name: 'Telegram xatosi — kun belgisi qoʻyilmaydi; boʻsh roʻyxat — belgi yoʻq', run: async () => { await errorNoMarker(); await emptyListNoMarker(); } },
  { name: 'backup-daily: oʻchiq — faqat sozlamalar, bitta yengil soʻrov', run: backupOff },
  { name: 'vaqt modeli: hisobot soati < 3 s va ≤ 50 soʻrov (avval 4,1 s, 66)', run: speed },
] };
