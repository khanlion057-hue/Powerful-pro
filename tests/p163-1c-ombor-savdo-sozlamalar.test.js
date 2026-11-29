// P163 — 1C bo'limi: Sozlamalar (sinx holati), Asosiy ombor, Savdo (62-migratsiya, v25.10).
// HAQIQIY PostgreSQL (PGlite) + 61 va 62 migratsiyalar + haqiqiy server funksiyasi (onec-data) + brauzer.
//  • 62: faqat ASCII; ikki marta qo'llanadi; tekshiruv SELECT — true; brauzer rollari jadvalni ko'rmaydi.
//  • onec_ingest_sales: token shart; 1C GUID bo'yicha dublikatsiz; o'zgargan hujjat qatorlari qayta yoziladi.
//  • status: har obyekt soni/vaqti, oxirgi sinxlar; 62 qo'llanmagan bazada savdo — «missing», xato emas.
//  • stock: tanlangan ombor; sales: davr, faqat o'tkazilgan hujjatlar jami, mijoz/ombor nomi; sale: qatorlar.
//  • Ruxsatsiz — 403. Brauzer: sukut «Asosiy ombor» → «Асосий омбори»; savdo davri; hujjat qatorlari; XSS yo'q.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PRELUDE } = require('./p8-noldan-ornatish.test.js')._helpers;
const { makePgSupabase } = require('./helpers/pg-supabase');
const { loadFunction, unloadFunctions, post } = require('./helpers/mem-supabase');
const { loadApp, ROOT } = require('./helpers/load-app');

const SCHEMA = fs.readFileSync(path.join(ROOT, 'supabase', 'schema.sql'), 'utf8');
const MIG61 = fs.readFileSync(path.join(ROOT, 'supabase-migration-61-1c-sinx.sql'), 'utf8');
const MIG62 = fs.readFileSync(path.join(ROOT, 'supabase-migration-62-1c-savdo.sql'), 'utf8');
const PG_TABLES = ['onec_v_kontragentlar', 'onec_v_dillerlar', 'onec_v_hamkorlar', 'onec_v_umumiy', 'onec_v_ombor_qoldiq', 'onec_catalog',
  'onec_edit_queue', 'onec_sync_log', 'onec_products', 'onec_balance', 'onec_receipts', 'onec_sales', 'onec_sale_items'];
const USERS = { 't-view': { id: 'u-view' }, 't-none': { id: 'u-none' } };
const G = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MAIN = G(1), DIL = G(2), C1 = G(10), P1 = G(100), P2 = G(101), S1 = G(500), S2 = G(501), S3 = G(502);

async function world({ with62 = true } = {}) {
  const { PGlite } = await import('@electric-sql/pglite');
  const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
  const { uuid_ossp } = await import('@electric-sql/pglite/contrib/uuid_ossp');
  const pg = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  await pg.exec(PRELUDE); await pg.exec(SCHEMA); await pg.exec(MIG61);
  if (with62) { await pg.exec(MIG62); await pg.exec(MIG62); }
  await pg.exec(`insert into onec_ingest_auth (id, token_sha256) values (1, encode(sha256(convert_to('tok','UTF8')),'hex'))`);
  const ext = (kind, entity, rows) => pg.query(`select onec_ingest_ext('tok', $1, $2, $3::jsonb)`, [kind, entity, JSON.stringify(rows)]);
  const ing = (kind, rows) => pg.query(`select onec_ingest('tok', $1, $2::jsonb)`, [kind, JSON.stringify(rows)]);
  await ext('catalog', 'Catalog_Омборлар', [
    { Ref_Key: DIL, Code: '34', Description: 'Tolibjon buvayda', 'Дилер': true },
    { Ref_Key: MAIN, Code: '1', Description: 'Асосий омбори', 'Дилер': false }]);
  await ext('catalog', 'Catalog_Контрагентлар', [{ Ref_Key: C1, Code: '7', Description: '<b onmouseover=x>Komil</b>', 'КонтрагентТури': 'Харидор' }]);
  await ing('products', [{ Ref_Key: P1, Code: 'A1', Description: 'Bolgarka 125' }, { Ref_Key: P2, Code: 'A2', Description: 'Drel 13mm' }]);
  await ext('balance', 'AccumulationRegister_ТоварларХаракатиРегистри', [
    { 'Товар_Key': P1, 'Омбор_Key': MAIN, 'МикдориBalance': 12, 'СуммаВалютаBalance': 240 },
    { 'Товар_Key': P2, 'Омбор_Key': MAIN, 'МикдориBalance': 3, 'СуммаВалютаBalance': 90 },
    { 'Товар_Key': P1, 'Омбор_Key': DIL, 'МикдориBalance': 1, 'СуммаВалютаBalance': 20 }]);
  await ing('log', [{ started_at: '2026-12-01T08:00:00Z', status: 'ok', stats: { manba: 'sinov', mahsulotlar: [{ keldi: 500, qoshildi: 2 }, { keldi: 15, qoshildi: 1 }], davomiylik_sek: 12.5 } }]);
  const memTables = {
    staff: [{ id: 2, auth_user_id: 'u-view', role: 'sotuvchi', active: true, filial: 'baza', name: 'Koʻruvchi', login: 'view' },
            { id: 4, auth_user_id: 'u-none', role: 'sotuvchi', active: true, filial: 'baza', name: 'Sotuvchi', login: 'none' }],
    staff_roles: [{ staff_id: 2, role_id: 'r-view' }, { staff_id: 4, role_id: 'r-none' }],
    role_permissions: [{ role_id: 'r-view', permission_id: 'onec.view', permissions: { key: 'onec.view' } },
                       { role_id: 'r-none', permission_id: 'savdo.view', permissions: { key: 'savdo.view' } }],
    staff_audit_log: [],
  };
  const client = makePgSupabase(pg, { pgTables: PG_TABLES, memTables, users: USERS });
  return { pg, client };
}
async function withWorld(opts, fn) { const w = await world(opts); try { await fn(w); } finally { unloadFunctions(); await w.pg.close(); } }
const sale = (ref, n, date, total, items, extra = {}) => ({ ref_key: ref, number: n, date, posted: true, deleted: false, customer_key: C1,
  warehouse_key: MAIN, total, items, ...extra });
const ingestSales = (pg, rows, token = 'tok') => pg.query(`select onec_ingest_sales($1, 'Document_ТоварСотиш', $2::jsonb) r`, [token, JSON.stringify(rows)]).then(r => r.rows[0].r);
const daysAgo = (d) => new Date(Date.now() + 5 * 3600e3 - d * 864e5).toISOString().slice(0, 10) + 'T12:00:00';

async function testMigration() {
  assert.ok([...MIG62].every((ch) => ch.charCodeAt(0) < 128), '62: faqat ASCII');
  await withWorld({}, async ({ pg }) => {
    const out = await pg.exec(MIG62); const last = out[out.length - 1].rows[0];
    assert.equal(last.natija, '62: tayyor');
    for (const [k, v] of Object.entries(last)) if (k !== 'natija') assert.equal(v, true, 'tekshiruv: ' + k);
    // token shart
    await assert.rejects(ingestSales(pg, [sale(S1, '1', daysAgo(1), 30, [])], 'xato'), /token/);
    await assert.rejects(pg.query(`select onec_ingest_sales('tok', 'Catalog_Фойдаланувчи', '[]'::jsonb)`), /ruxsat etilmagan/);
    // dublikatsiz; o'zgarmagan — tegilmaydi; o'zgargan — qatorlari qayta yoziladi
    const it2 = [{ line: 1, product_key: P1, qty: 2, price: 10, amount: 20 }, { line: 2, product_key: P2, qty: 1, price: 30, amount: 30 }];
    let r = await ingestSales(pg, [sale(S1, 'S-1', daysAgo(1), 50, it2), sale(S1, 'S-1', daysAgo(1), 50, it2)]);
    assert.deepEqual([r.qoshildi, r.yangilandi, r.qatorlar], [1, 0, 2]);
    r = await ingestSales(pg, [sale(S1, 'S-1', daysAgo(1), 50, it2)]);
    assert.deepEqual([r.qoshildi, r.yangilandi, r.ozgarmadi], [0, 0, 1]);
    r = await ingestSales(pg, [sale(S1, 'S-1', daysAgo(1), 20, it2.slice(0, 1))]);
    assert.deepEqual([r.qoshildi, r.yangilandi, r.qatorlar], [0, 1, 1]);
    const db = (await pg.query(`select (select count(*)::int from onec_sales) s, (select count(*)::int from onec_sale_items) i,
      (select total from onec_sales) t, (select items_count from onec_sales) ic`)).rows[0];
    assert.deepEqual([db.s, db.i, +db.t, db.ic], [1, 1, 20, 1]);
    const g = (await pg.query(`select has_table_privilege('anon','public.onec_sales','select') a, has_table_privilege('authenticated','public.onec_sale_items','select') b`)).rows[0];
    assert.deepEqual(g, { a: false, b: false });
  });
}

async function testServer() {
  await withWorld({}, async ({ pg, client }) => {
    await ingestSales(pg, [
      sale(S1, 'S-1', daysAgo(1), 50, [{ line: 1, product_key: P1, qty: 2, price: 10, amount: 20 }, { line: 2, product_key: P2, qty: 1, price: 30, amount: 30 }]),
      sale(S2, 'S-2', daysAgo(3), 25, [{ line: 1, product_key: P1, qty: 1, price: 25, amount: 25 }], { posted: false }),
      sale(S3, 'S-3', daysAgo(60), 999, [])]);
    const h = loadFunction('onec-data', client);
    const call = async (b, t = 't-view') => { const r = await h(post(b, t)); return { code: r.statusCode, j: JSON.parse(r.body) }; };
    for (const a of ['status', 'stock', 'sales', 'sale']) assert.equal((await call({ action: a, ombor: MAIN, ref: S1 }, 't-none')).code, 403, a);

    let { code, j } = await call({ action: 'status' });
    assert.equal(code, 200, JSON.stringify(j));
    const by = Object.fromEntries(j.objects.map(o => [o.label, o]));
    assert.equal(by['Mahsulotlar'].count, 2); assert.equal(by['Ombor qoldiqlari'].count, 3);
    assert.equal(by['Savdo hujjatlari'].count, 3); assert.equal(by['Omborlar va dillerlar'].count, 2);
    assert.ok(j.lastAt, 'oxirgi yangilanish vaqti');
    assert.equal(j.runs.length, 1); assert.equal(j.runs[0].status, 'ok');
    assert.deepEqual(j.runs[0].stats.mahsulotlar, { keldi: 515, qoshildi: 3 }, 'bo\'laklar jamlandi');

    ({ code, j } = await call({ action: 'stock', ombor: MAIN }));
    assert.equal(code, 200, JSON.stringify(j));
    assert.deepEqual(j.rows.map(r => [r.tovar, r.qoldiq, r.tannarx_usd, r.birlik_usd]), [['Bolgarka 125', 12, 240, 20], ['Drel 13mm', 3, 90, 30]]);
    assert.equal((await call({ action: 'stock', ombor: 'x' })).code, 400);

    ({ code, j } = await call({ action: 'sales' }));
    assert.equal(code, 200, JSON.stringify(j));
    assert.deepEqual(j.rows.map(r => r.raqam), ['S-1', 'S-2'], 'sukut — 30 kun, yangisi birinchi');
    assert.equal(j.jami, 50, 'faqat o\'tkazilgan hujjat'); assert.equal(j.soni, 1);
    assert.equal(j.rows[0].mijoz, '<b onmouseover=x>Komil</b>'); assert.equal(j.rows[0].ombor, 'Асосий омбори');
    ({ j } = await call({ action: 'sales', from: daysAgo(90).slice(0, 10), to: daysAgo(0).slice(0, 10) }));
    assert.equal(j.rows.length, 3); assert.equal(j.jami, 1049);
    assert.equal((await call({ action: 'sales', from: '2026-12-05', to: '2026-12-01' })).code, 400);

    ({ code, j } = await call({ action: 'sale', ref: S1 }));
    assert.deepEqual(j.items.map(x => [x.n, x.tovar, x.miqdor, x.summa]), [[1, 'Bolgarka 125', 2, 20], [2, 'Drel 13mm', 1, 30]]);
  });
  // 62 qo'llanmagan baza: savdo — «missing», holat oynasi ishlaydi
  await withWorld({ with62: false }, async ({ client }) => {
    const h = loadFunction('onec-data', client);
    const call = async (b) => { const r = await h(post(b, 't-view')); return { code: r.statusCode, j: JSON.parse(r.body) }; };
    let { code, j } = await call({ action: 'sales' });
    assert.equal(code, 200, JSON.stringify(j)); assert.equal(j.missing, true);
    ({ code, j } = await call({ action: 'status' }));
    assert.equal(code, 200, JSON.stringify(j));
    assert.equal(j.objects.find(o => o.label === 'Savdo hujjatlari').missing, true);
  });
}

function bridge(client, token, seen) {
  const h = loadFunction('onec-data', client);
  return { url: '**/.netlify/functions/onec-data', handler: async (route) => {
    const b = JSON.parse(route.request().postData() || '{}');
    seen.push(b.action);
    const r = await h(post(b, token));
    route.fulfill({ status: r.statusCode, contentType: 'application/json', body: r.body });
  } };
}

async function testUi() {
  await withWorld({}, async ({ pg, client }) => {
    await ingestSales(pg, [sale(S1, 'S-1', daysAgo(1), 50, [{ line: 1, product_key: P1, qty: 2, price: 10, amount: 20 }, { line: 2, product_key: P2, qty: 1, price: 30, amount: 30 }])]);
    // sinx 2 kundan beri ishlamagan — Sozlamalarda ogohlantirish chiqishi kerak
    for (const t of ['onec_catalog', 'onec_balance', 'onec_products', 'onec_sales']) await pg.query(`update ${t} set synced_at = now() - interval '2 days'`);
    const seen = [];
    const { browser, page, consoleErrors } = await loadApp({ mockRoutes: [bridge(client, 't-view', seen)] });
    const wait = (fn, arg, what) => page.waitForFunction(fn, arg, { timeout: 8000 }).catch(async (e) => {
      const d = await page.evaluate(() => ({ err: JSON.stringify(OC.err), html: (document.getElementById('oc-body') || {}).textContent }));
      throw new Error(what + ': ' + e.message + ' | ' + JSON.stringify(d).slice(0, 600) + ' | seen=' + seen.join(',') + ' | ' + consoleErrors.join(';'));
    });
    try {
      await page.addScriptTag({ path: path.join(ROOT, 'js', 'onec.js') });
      await page.evaluate(() => {
        document.body.insertAdjacentHTML('beforeend', '<div id="modal-ov"></div><div id="pg-onec" class="page-section active"></div>');
        S.page = 'onec'; pgOnec();
      });
      // sukut: Asosiy ombor → «Асосий омбори» (diller emas), 2 tovar
      await wait(() => OC.tab === 'ombor' && document.querySelectorAll('#oc-body .fw-pc').length === 2, null, 'asosiy ombor');
      let st = await page.evaluate(() => ({ body: document.getElementById('oc-body').textContent, sel: document.getElementById('oc-wh').value,
        tabs: [...document.querySelectorAll('.oc-tabs .pm-chip span')].map(x => x.textContent) }));
      assert.match(st.body, /Асосий омбори/); assert.match(st.body, /Bolgarka 125/); assert.match(st.body, /Drel 13mm/);
      assert.deepEqual(st.tabs.slice(0, 4), ['Sozlamalar', 'Asosiy ombor', 'Dillerlar', 'Savdo']);
      await page.evaluate(() => ocSearch('drel'));
      await wait(() => document.querySelectorAll('#oc-body .fw-pc').length === 1, null, 'qidiruv');
      // boshqa ombor (diller) tanlash
      await page.evaluate((k) => { ocSearch(''); ocPickOmbor(k); }, DIL);
      await wait(() => document.querySelectorAll('#oc-body .fw-pc').length === 1 && /Tolibjon/.test(document.getElementById('oc-body').textContent), null, 'diller ombori');
      // Savdo: hujjat, jami, qatorlar ochiladi; XSS yo'q
      await page.evaluate(() => ocTab('savdo'));
      await wait(() => document.querySelectorAll('#oc-body .fw-pc').length === 1, null, 'savdo');
      st = await page.evaluate(() => ({ body: document.getElementById('oc-body').textContent, bold: document.querySelectorAll('#oc-body .fw-pc-m b b').length }));
      assert.match(st.body, /S-1/); assert.match(st.body, /<b onmouseover=x>Komil<\/b>/, 'nom matn sifatida'); assert.equal(st.bold, 0);
      await page.evaluate((r) => ocToggleSale(r), S1);
      await wait(() => /Drel 13mm/.test(document.getElementById('oc-body').textContent), null, 'hujjat qatorlari');
      // Sozlamalar: holat, obyektlar, oxirgi sinx
      await page.evaluate(() => ocTab('sozlamalar'));
      await wait(() => /1C dan kelgan maʼlumotlar/.test(document.getElementById('oc-body').textContent), null, 'sozlamalar');
      st = await page.evaluate(() => document.getElementById('oc-body').textContent);
      assert.match(st, /Savdo hujjatlari/); assert.match(st, /Muvaffaqiyatli/); assert.match(st, /avtomatik yangilanish ishlamayapti/, 'eskirgan — ogohlantirish');
      assert.equal(await page.evaluate(() => document.getElementById('oc-q')), null, 'sozlamalarda qidiruv yo\'q');
      assert.deepEqual(consoleErrors, [], 'brauzerda JS xatosi yo\'q');
    } finally { await browser.close(); }
  });
}

module.exports = {
  name: "P163 — 1C bo'limi: Sozlamalar, Asosiy ombor, Savdo (62-migratsiya)",
  cases: [
    { name: '62-migratsiya: ASCII, takror xavfsiz, token, dublikatsiz savdo, qatorlar qayta yoziladi', run: testMigration },
    { name: 'Server: holat, ombor qoldig\'i, savdo davri va jami, hujjat qatorlari, 403, 62 yo\'q baza', run: testServer },
    { name: 'Brauzer: sukut Asosiy ombor, qidiruv, diller ombori, savdo qatorlari, sozlamalar, XSS yo\'q', run: testUi },
  ],
};
