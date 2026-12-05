// P161 — 1C BO'LIMI (61-migratsiya, v25.10): 1C dagi dillerlar, kontragentlar, hamkorlar; tahrir navbati.
// HAQIQIY PostgreSQL (PGlite) + HAQIQIY migratsiya va server funksiyasi (netlify/functions/onec-data.js).
//  • Ko'rish — onec.view (yoki onec.edit), tahrir — faqat onec.edit; ruxsatsiz — 403.
//  • Faqat ism/telefon/manzil/mas'ul shaxs/izoh; qarz, summa va boshqa maydonlar — rad etiladi.
//  • Noto'g'ri telefon, bo'sh nom — 400; o'zgarmagan qiymat yuborilmaydi; bir yozuvga ikkinchi ochiq tahrir — 409.
//  • Navbat: sinx skripti token bilan oladi va natijani yozadi → ro'yxatda yangi qiymat; noto'g'ri token — rad.
//  • 1C foydalanuvchilari (parollar) hech qachon qabul qilinmaydi; brauzer rollari onec_* jadvallarini o'qiy olmaydi.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PRELUDE } = require('./p8-noldan-ornatish.test.js')._helpers;
const { makePgSupabase } = require('./helpers/pg-supabase');
const { loadFunction, unloadFunctions, post } = require('./helpers/mem-supabase');
const { loadApp, ROOT } = require('./helpers/load-app');

const SCHEMA = fs.readFileSync(path.join(ROOT, 'supabase', 'schema.sql'), 'utf8');
const MIG61 = fs.readFileSync(path.join(ROOT, 'supabase-migration-61-1c-sinx.sql'), 'utf8');
const PG_TABLES = ['onec_v_kontragentlar', 'onec_v_dillerlar', 'onec_v_hamkorlar', 'onec_v_umumiy', 'onec_catalog', 'onec_edit_queue', 'onec_sync_log'];
const PERMS = { 'r-view': ['onec.view'], 'r-edit': ['onec.edit'], 'r-none': ['savdo.view'] };
const USERS = { 't-admin': { id: 'u-admin' }, 't-view': { id: 'u-view' }, 't-edit': { id: 'u-edit' }, 't-none': { id: 'u-none' } };
const K1 = '11111111-1111-1111-1111-111111111111', K2 = '22222222-2222-2222-2222-222222222222';
const D1 = '33333333-3333-3333-3333-333333333333', H1 = '44444444-4444-4444-4444-444444444444';

async function world() {
  const { PGlite } = await import('@electric-sql/pglite');
  const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
  const { uuid_ossp } = await import('@electric-sql/pglite/contrib/uuid_ossp');
  const pg = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  await pg.exec(PRELUDE);
  await pg.exec(SCHEMA);
  await pg.exec(MIG61);
  await pg.exec(MIG61);   // takroriy ishga tushirish xavfsiz
  await pg.exec(`insert into onec_ingest_auth (id, token_sha256) values (1, encode(sha256(convert_to('tok','UTF8')),'hex'))`);
  const ext = (kind, entity, rows) => pg.query(`select onec_ingest_ext('tok', $1, $2, $3::jsonb)`, [kind, entity, JSON.stringify(rows)]);
  await ext('catalog', 'Catalog_Контрагентлар', [
    { Ref_Key: K1, Code: '82', Description: 'Komil aka 93 268 3777', 'Телефони': '', 'Манзили': '', 'КонтрагентТури': 'Харидор', IsFolder: false },
    { Ref_Key: K2, Code: '83', Description: 'Fixtop', 'Телефони': '15868908193', 'КонтрагентТури': 'Таъминотчи', IsFolder: false },
  ]);
  await ext('catalog', 'Catalog_Омборлар', [{ Ref_Key: D1, Code: '34', Description: 'Tolibjon buvayda', 'Дилер': true, 'Фоизи': 0 }]);
  await ext('catalog', 'Catalog_Хамкорлар', [{ Ref_Key: H1, Code: '5', Description: 'Odiljon', 'ТелефонРаками': '+99888 349 08 88' }]);
  await ext('balance', 'AccumulationRegister_КонтрагентларХаракатиРегистри', [
    { 'Контрагент_Key': K1, 'Товар_Key': 'a', 'СуммаВалютаBalance': -5454.93 },
    { 'Контрагент_Key': K2, 'Товар_Key': 'a', 'СуммаВалютаBalance': -1488.43 }, { 'Контрагент_Key': K2, 'Товар_Key': 'b', 'СуммаВалютаBalance': 2100 },
  ]);
  await ext('balance', 'AccumulationRegister_ДиллерларХисоби', [{ 'Диллер_Key': D1, 'СуммаВалютаBalance': -312.06 }]);
  await ext('balance', 'AccumulationRegister_ТоварларХаракатиРегистри', [
    { 'Товар_Key': 'p1', 'Омбор_Key': D1, 'МикдориBalance': 3, 'СуммаВалютаBalance': 90 },
    { 'Товар_Key': 'p2', 'Омбор_Key': D1, 'МикдориBalance': -1, 'СуммаВалютаBalance': -10 },
  ]);
  const memTables = {
    staff: [
      { id: 1, auth_user_id: 'u-admin', role: 'admin', active: true, filial: 'baza', name: 'Admin', login: 'admin' },
      { id: 2, auth_user_id: 'u-view', role: 'sotuvchi', active: true, filial: 'baza', name: 'Koʻruvchi', login: 'view' },
      { id: 3, auth_user_id: 'u-edit', role: 'sotuvchi', active: true, filial: 'baza', name: 'Tahrirchi', login: 'edit' },
      { id: 4, auth_user_id: 'u-none', role: 'sotuvchi', active: true, filial: 'baza', name: 'Sotuvchi', login: 'none' },
    ],
    staff_roles: [{ staff_id: 2, role_id: 'r-view' }, { staff_id: 3, role_id: 'r-edit' }, { staff_id: 4, role_id: 'r-none' }],
    role_permissions: Object.entries(PERMS).flatMap(([rid, keys]) => keys.map(k => ({ role_id: rid, permission_id: k, permissions: { key: k } }))),
    staff_audit_log: [],
  };
  const client = makePgSupabase(pg, { pgTables: PG_TABLES, memTables, users: USERS });
  return { pg, client };
}
async function withWorld(fn) { const w = await world(); try { await fn(w); } finally { unloadFunctions(); await w.pg.close(); } }
const body = (r) => JSON.parse(r.body);

async function testViewAndPermissions() {
  await withWorld(async ({ client }) => {
    const h = loadFunction('onec-data', client);
    const call = (b, t) => h(post(b, t));
    // ruxsatsiz — 403 (ko'rish ham, tahrir ham)
    assert.equal((await call({ action: 'list', kind: 'kontragentlar' }, 't-none')).statusCode, 403);
    assert.equal((await call({ action: 'summary' }, 't-none')).statusCode, 403);
    // onec.view — ko'radi, lekin tahrirlay olmaydi
    const r = await call({ action: 'list', kind: 'kontragentlar' }, 't-view');
    assert.equal(r.statusCode, 200, r.body);
    const j = body(r);
    assert.equal(j.canEdit, false);
    assert.equal(j.rows.length, 2);
    const komil = j.rows.find(x => x.ref_key === K1);
    assert.equal(komil.qarzi_usd, 5454.93, 'manfiy summa — qarzi');
    assert.equal(komil.telefon, '93 268 3777', 'telefon nomdan olinadi');
    assert.equal(komil.telefon_nomidan, true);
    assert.equal(komil.edit.telefon, '', 'tahrir oynasida 1C dagi asl (bo\'sh) qiymat');
    const fix = j.rows.find(x => x.ref_key === K2);
    assert.equal(fix.haqqi_usd, 611.57, 'bir kontragentning qatorlari jamlanadi (2100 − 1488,43)');
    assert.equal((await call({ action: 'edit', kind: 'kontragentlar', ref: K1, changes: { telefon: '+998901234567' } }, 't-view')).statusCode, 403);
    // umumiy
    const s = body(await call({ action: 'summary' }, 't-view'));
    assert.equal(s.summary.xaridorlar_qarzi_usd, 5454.93);
    assert.equal(s.summary.dillerlar_qarzi_usd, 312.06);
    assert.equal(s.summary.ombor_tannarx_usd, 90, 'ombor qiymati — faqat musbat qatorlar (1C hisoboti kabi)');
    // dillerlar va hamkorlar
    const d = body(await call({ action: 'list', kind: 'dillerlar' }, 't-view')).rows[0];
    assert.equal(d.nomi, 'Tolibjon buvayda'); assert.equal(d.qarzi_usd, 312.06); assert.equal(d.ombor_tannarx_usd, 90); assert.equal(d.ombor_tovar_turi, 1);
    const hk = body(await call({ action: 'list', kind: 'hamkorlar' }, 't-view')).rows[0];
    assert.equal(hk.telefon, '+99888 349 08 88');
    assert.equal((await call({ action: 'list', kind: 'nimadir' }, 't-view')).statusCode, 400);
  });
}

async function testEditValidationAndQueue() {
  await withWorld(async ({ pg, client }) => {
    const h = loadFunction('onec-data', client);
    const edit = (changes, t = 't-edit', ref = K1, kind = 'kontragentlar') => h(post({ action: 'edit', kind, ref, changes }, t));
    // faqat ruxsat etilgan maydonlar: qarz va summa o'zgarmaydi
    let r = await edit({ qarzi_usd: 0 });
    assert.equal(r.statusCode, 400); assert.match(body(r).error, /o'zgartirib bo'lmaydi/);
    r = await edit({ telefon: '+998 90 abc' });
    assert.equal(r.statusCode, 400); assert.equal(body(r).field, 'telefon');
    r = await edit({ telefon: '123' });
    assert.equal(r.statusCode, 400, 'juda qisqa raqam');
    r = await edit({ nomi: '   ' });
    assert.equal(r.statusCode, 400, "bo'sh nom");
    r = await edit({ nomi: 'x'.repeat(101) });
    assert.equal(r.statusCode, 400, 'juda uzun nom');
    r = await edit({ nomi: 'Komil aka 93 268 3777' });
    assert.equal(r.statusCode, 400, "o'zgarmagan qiymat — hech narsa yuborilmaydi");
    r = await edit({ telefon: '+998901234567' }, 't-edit', '00000000-0000-0000-0000-00000000000x');
    assert.equal(r.statusCode, 400, "noto'g'ri identifikator");
    r = await edit({ telefon: '+998901234567' }, 't-edit', '99999999-9999-9999-9999-999999999999');
    assert.equal(r.statusCode, 404);
    r = await edit({ telefon: '+998901234567' }, 't-edit', D1, 'dillerlar');
    assert.equal(r.statusCode, 400, 'dillerda faqat nom tahrirlanadi');

    // to'g'ri tahrir → navbatga; boshqaruv belgilari olib tashlanadi, bo'shliqlar tozalanadi
    r = await edit({ telefon: ' +998 90  123 45 67 ', nomi: 'Komil aka', manzil: 'Buvayda\u0007 bozori' });
    assert.equal(r.statusCode, 200, r.body);
    const q = (await pg.query(`select entity, ref_key, changes, old_values, status, staff_name from onec_edit_queue`)).rows;
    assert.equal(q.length, 1);
    assert.deepEqual(q[0].changes, { 'Телефони': '+998 90 123 45 67', Description: 'Komil aka', 'Манзили': 'Buvayda bozori' });
    assert.deepEqual(q[0].old_values, { 'Телефони': '', Description: 'Komil aka 93 268 3777', 'Манзили': '' });
    assert.equal(q[0].status, 'pending'); assert.equal(q[0].staff_name, 'Tahrirchi');
    assert.ok(client.mem.db.staff_audit_log.some(a => a.action === 'onec_edit'), 'jurnalga yozildi');
    // ikkinchi ochiq tahrir — 409 (admin ham)
    r = await edit({ izoh: 'yangi' }, 't-admin');
    assert.equal(r.statusCode, 409);
    // ro'yxatda «1C ga yozilmoqda»
    let row = body(await h(post({ action: 'list', kind: 'kontragentlar' }, 't-edit'))).rows.find(x => x.ref_key === K1);
    assert.equal(row.pending.status, 'pending');

    // sinx skripti: noto'g'ri token — rad; to'g'risi — oladi va natijani yozadi
    await assert.rejects(pg.query(`select onec_edits_take('xato')`), /token/);
    const taken = (await pg.query(`select onec_edits_take('tok') as v`)).rows[0].v;
    assert.equal(taken.length, 1); assert.equal(taken[0].attempts, 1);
    assert.equal((await pg.query(`select onec_edits_take('tok') as v`)).rows[0].v.length, 0, "olinganini boshqasi qayta olmaydi");
    const raw1c = { Ref_Key: K1, Code: '82', Description: 'Komil aka', 'Телефони': '+998 90 123 45 67', 'Манзили': 'Buvayda bozori',
      'КонтрагентТури': 'Харидор', 'Пароль': 'sir' };
    await pg.query(`select onec_edit_result('tok', $1, 'done', null, $2::jsonb)`, [taken[0].id, JSON.stringify(raw1c)]);
    row = body(await h(post({ action: 'list', kind: 'kontragentlar' }, 't-edit'))).rows.find(x => x.ref_key === K1);
    assert.equal(row.nomi, 'Komil aka'); assert.equal(row.telefon, '+998 90 123 45 67'); assert.equal(row.manzil, 'Buvayda bozori');
    assert.equal(row.telefon_nomidan, false); assert.equal(row.pending, undefined, 'bajarilgan tahrir belgisi yo\'q');
    assert.equal(row.qarzi_usd, 5454.93, "qarz o'zgarmadi");
    const parol = (await pg.query(`select count(*)::int n from onec_catalog where raw ? 'Пароль'`)).rows[0].n;
    assert.equal(parol, 0, 'parol maydoni saqlanmaydi');
    // endi yangi tahrir mumkin; ziddiyat holati ro'yxatda ko'rinadi
    assert.equal((await edit({ izoh: 'doimiy mijoz' })).statusCode, 200);
    const t2 = (await pg.query(`select onec_edits_take('tok') as v`)).rows[0].v[0];
    await pg.query(`select onec_edit_result('tok', $1, 'conflict', '1C da izoh boshqa qiymatga o''zgargan', null)`, [t2.id]);
    row = body(await h(post({ action: 'list', kind: 'kontragentlar' }, 't-edit'))).rows.find(x => x.ref_key === K1);
    assert.equal(row.pending.status, 'conflict');
    const ed = body(await h(post({ action: 'edits' }, 't-view'))).edits;
    assert.equal(ed.length, 2); assert.equal(ed[0].status, 'conflict'); assert.equal(ed[1].status, 'done'); assert.equal(ed[1].name, 'Komil aka');
  });
}

async function testSecurity() {
  await withWorld(async ({ pg }) => {
    // 1C foydalanuvchilari (parollar bilan) — hech qachon qabul qilinmaydi
    await assert.rejects(pg.query(`select onec_ingest_ext('tok','catalog','Catalog_Фойдаланувчи','[]'::jsonb)`), /ruxsat etilmagan/);
    await assert.rejects(pg.query(`select onec_ingest_ext('xato','catalog','Catalog_Хамкорлар','[]'::jsonb)`), /token/);
    // brauzer rollari jadval va ko'rinishlarni o'qiy olmaydi; token funksiyalarini chaqira oladi (token bilan himoyalangan)
    for (const t of ['onec_catalog', 'onec_balance', 'onec_edit_queue', 'onec_ingest_auth', 'onec_v_kontragentlar', 'onec_v_umumiy']) {
      const r = (await pg.query(`select has_table_privilege('anon', 'public.${t}', 'select') a, has_table_privilege('authenticated', 'public.${t}', 'select') b`)).rows[0];
      assert.equal(r.a, false, `${t}: anon o'qiy olmaydi`); assert.equal(r.b, false, `${t}: authenticated o'qiy olmaydi`);
    }
    const tok = (await pg.query(`select has_function_privilege('anon', 'public._onec_token_ok(text)', 'execute') a`)).rows[0];
    assert.equal(tok.a, false, 'token tekshiruvchi ichki funksiya ochiq emas');
    const perms = (await pg.query(`select key from permissions where key like 'onec.%' order by key`)).rows.map(x => x.key);
    assert.deepEqual(perms, ['onec.edit', 'onec.view']);
    const auto = (await pg.query(`select count(*)::int n from role_permissions rp join permissions p on p.id = rp.permission_id where p.key like 'onec.%'`)).rows[0].n;
    assert.equal(auto, 0, 'hech bir rolga avtomatik berilmaydi');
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
  await withWorld(async ({ pg, client }) => {
    // XSS: 1C dagi nom HTML sifatida bajarilmasligi kerak
    await pg.query(`select onec_ingest_ext('tok','catalog','Catalog_Контрагентлар', $1::jsonb)`, [JSON.stringify([
      { Ref_Key: '55555555-5555-5555-5555-555555555555', Code: '99', Description: '<img src=x onerror="window.__xss=1">', 'КонтрагентТури': 'Харидор' }])]);
    const seen = [];
    const { browser, page, consoleErrors } = await loadApp({ mockRoutes: [bridge(client, 't-edit', seen)] });
    try {
      await page.addScriptTag({ path: path.join(ROOT, 'js', 'onec.js') });
      await page.evaluate(() => {
        document.body.insertAdjacentHTML('beforeend', '<div id="modal-ov"></div><div id="pg-onec" class="page-section active"></div>');
        S.page = 'onec'; OC.tab = 'kontragentlar'; pgOnec();
      });
      await page.waitForFunction(() => OC.data.kontragentlar && OC.sum && document.querySelectorAll('#oc-body .fw-pc').length > 0, null, { timeout: 8000 })
        .catch(async (e) => { const d = await page.evaluate(() => ({ oc: JSON.stringify({ err: OC.err, sum: OC.sum, n: (OC.data.kontragentlar||[]).length }), html: document.getElementById('pg-onec').innerHTML.slice(0, 500) })); throw new Error(e.message + ' | ' + JSON.stringify(d) + ' | seen=' + seen.join(',') + ' | ' + consoleErrors.join(';')); });
      let st = await page.evaluate(() => ({ cards: document.querySelectorAll('#oc-body .fw-pc').length, head: document.getElementById('oc-head').textContent,
        body: document.getElementById('oc-body').textContent, xss: window.__xss || 0, edits: document.querySelectorAll('#oc-body .fw-btn').length }));
      assert.equal(st.cards, 3);
      assert.match(st.head, /5[\s,.\u00a0]?454/, 'xaridorlar qarzi sarlavhada');
      assert.match(st.body, /93 268 3777/); assert.match(st.body, /\(nomdan\)/);
      assert.match(st.body, /<img src=x/, 'HTML matn sifatida ko\'rinadi');
      assert.equal(st.xss, 0, 'XSS bajarilmadi');
      assert.ok(st.edits >= 3, 'tahrir tugmalari (onec.edit bor)');
      // filtr va qidiruv (telefon raqami bo'yicha)
      await page.evaluate(() => ocFilter('h'));
      assert.equal(await page.evaluate(() => document.querySelectorAll('#oc-body .fw-pc').length), 1, 'biz qarzmiz — 1 ta (Fixtop)');
      await page.evaluate(() => { ocFilter(''); OC.q = '2683777'; ocRenderBody(); });
      assert.equal(await page.evaluate(() => document.querySelectorAll('#oc-body .fw-pc').length), 1, 'telefon bo\'yicha topildi');
      await page.evaluate(() => { OC.q = ''; ocRenderBody(); });
      // tahrir: noto'g'ri telefon — oyna ochiq, xato ko'rinadi; to'g'risi — saqlanadi
      await page.evaluate((ref) => ocOpenEdit('kontragentlar', ref), K1);
      await page.fill('#oc-e-telefon', '90 abc');
      await page.click('#oc-e-save');
      await page.waitForFunction(() => !document.getElementById('oc-e-err').hidden, null, { timeout: 8000 })
        .catch(async (e) => { const d = await page.evaluate(() => ({ m: document.getElementById('modal-ov') && document.getElementById('modal-ov').innerHTML.slice(0, 300), t: JSON.stringify(window.__toasts), v: (document.getElementById('oc-e-telefon')||{}).value })); throw new Error(e.message + ' | ' + JSON.stringify(d) + ' | seen=' + seen.join(',') + ' | ' + consoleErrors.join(';')); });
      st = await page.evaluate(() => ({ err: document.getElementById('oc-e-err').textContent, btn: document.getElementById('oc-e-save').disabled }));
      assert.match(st.err, /Telefonda faqat raqam/); assert.equal(st.btn, false);
      await page.fill('#oc-e-telefon', '+998 90 123 45 67');
      await page.click('#oc-e-save');
      await page.waitForFunction(() => !document.getElementById('modal-ov').classList.contains('open'), null, { timeout: 8000 })
        .catch(async (e) => { const d = await page.evaluate(() => ({ err: (document.getElementById('oc-e-err')||{}).textContent, t: JSON.stringify(window.__toasts), ov: document.getElementById('modal-ov').className })); throw new Error('saqlash: ' + e.message + ' | ' + JSON.stringify(d) + ' | seen=' + seen.join(',') + ' | ' + consoleErrors.join(';')); });
      const q = (await pg.query(`select changes from onec_edit_queue`)).rows;
      assert.equal(q.length, 1); assert.deepEqual(q[0].changes, { 'Телефони': '+998 90 123 45 67' });
      st = await page.evaluate(() => ({ body: document.getElementById('oc-body').textContent, toast: (window.__toasts.at(-1) || {}).msg }));
      assert.match(st.body, /1C ga yozilmoqda/); assert.match(st.toast, /Saqlandi/);
      // yozilayotgan yozuvni qayta tahrirlab bo'lmaydi
      await page.evaluate((ref) => ocOpenEdit('kontragentlar', ref), K1);
      st = await page.evaluate(() => ({ open: document.getElementById('modal-ov').classList.contains('open'), toast: (window.__toasts.at(-1) || {}).msg }));
      assert.equal(st.open, false, 'oyna ochilmadi'); assert.match(st.toast, /hali 1C ga yozilmagan/);
      // dillerlar tabi
      await page.evaluate(() => ocTab('dillerlar'));
      await page.waitForFunction(() => OC.data.dillerlar && document.querySelectorAll('#oc-body .fw-pc').length === 1, null, { timeout: 8000 })
        .catch(async (e) => { const d = await page.evaluate(() => ({ n: document.querySelectorAll('#oc-body .fw-pc').length, err: JSON.stringify(OC.err) })); throw new Error('dillerlar: ' + e.message + ' | ' + JSON.stringify(d)); });
      assert.match(await page.evaluate(() => document.getElementById('oc-body').textContent), /Tolibjon buvayda/);
      assert.deepEqual(consoleErrors, [], 'brauzerda JS xatosi yo\'q');
    } finally { await browser.close(); }
  });
}

module.exports = {
  name: "P161 — 1C bo'limi: ko'rish, tahrir navbati, xavfsizlik (61-migratsiya)",
  cases: [
    { name: "Ko'rish: ruxsatlar, qarz/haqqi qoidasi, nomdagi telefon, dillerlar va hamkorlar", run: testViewAndPermissions },
    { name: "Tahrir: faqat ruxsat etilgan maydonlar, tekshiruv, navbat, ziddiyat, parol saqlanmaydi", run: testEditValidationAndQueue },
    { name: "Xavfsizlik: foydalanuvchilar/parollar rad, brauzer rollari jadvallarni o'qiy olmaydi", run: testSecurity },
    { name: "Brauzer: ro'yxat, filtr, telefon bo'yicha qidiruv, tahrir oynasi, XSS yo'q", run: testUi },
  ],
};
