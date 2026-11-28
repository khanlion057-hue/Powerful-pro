// P155 — 60-migratsiya, HAQIQIY PostgreSQL (PGlite): HAR KIRIMNING O'Z KURSI SERVERDA HAM.
//  • So'mdagi ta'minotchi: qarz AYNAN kirimdagi so'mda (13 000 kursdagi 260 000 so'm — 260 000, bugungi 12 800 bo'lsa ham).
//  • Qisman to'lov so'm kassadan: qolgan qarz — aynan so'mda (tovar so'mi − to'langan so'm).
//  • Kassa to'lovi tekshiruvi kirim kursida ham: bugungidan PAST kursdagi kirim to'liq to'lansa — rad etilmaydi.
//  • Kurs bugungidan 25% dan ko'p farq qilsa — bugungi kurs (fail-close); $ dagi ta'minotchi — o'zgarmaydi.
//  • Takror ishga tushirish xavfsiz; fayl faqat ASCII.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PRELUDE } = require('./p8-noldan-ornatish.test.js')._helpers;
const ROOT = path.join(__dirname, '..');
const MIG = ['supabase-migration-51-hisob-tuzatish.sql', 'supabase-migration-54-pul-audit.sql', 'supabase-migration-55-kirim-qarz-aralash.sql',
  'supabase-migration-56-konsignatsiya-valyuta.sql', 'supabase-migration-60-kirim-kursi.sql'];

async function world(withMig60 = true) {
  const { PGlite } = await import('@electric-sql/pglite');
  const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
  const { uuid_ossp } = await import('@electric-sql/pglite/contrib/uuid_ossp');
  const pg = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  await pg.exec(PRELUDE);
  await pg.exec(fs.readFileSync(path.join(ROOT, 'supabase', 'schema.sql'), 'utf8'));
  await pg.query(`update app_data set data = data || '{"settings":{"usdUzs":12800}}'::jsonb where id='main'`);
  for (const m of MIG.slice(0, withMig60 ? 5 : 4)) await pg.exec(fs.readFileSync(path.join(ROOT, m), 'utf8'));
  if (withMig60) await pg.exec(fs.readFileSync(path.join(ROOT, MIG[4]), 'utf8'));   // takror — xavfsiz
  const q = async (s, p) => (await pg.query(s, p)).rows;
  const one = async (s, p) => (await q(s, p))[0];
  const op = async (key, kind, payload) => (await one(`select stock_debt_op('f729', $1, $2, $3::jsonb) as r`, [key, kind, JSON.stringify(payload)])).r;
  const supp = async (id) => { const r = await one(`select debt::numeric d, debt_uzs::numeric u, currency c from supplier_balances where filial='f729' and supplier_local_id=$1`, [id]); return r ? { d: Number(r.d), u: Number(r.u), c: r.c } : null; };
  const pay = (ref, box, cur, amount) => q(`select cashbox_apply_ops('f729', $1, 'kirim_pay', $2::jsonb)`,
    ['kp-' + ref, JSON.stringify([{ box, currency: cur, dir: 'out', amount, ref_type: 'kirim', ref_id: ref }])]);
  await q(`select cashbox_apply_ops('f729','seed-uzs','manual_in','[{"box":1,"currency":"UZS","dir":"in","amount":100000000}]'::jsonb)`);
  await q(`select supp_set_currency('f729', 9, 'UZS', null, 'Admin')`);
  return { pg, q, one, op, supp, pay };
}
// ilova yuboradigan shakl: 2 dona x 130 000 so'm, kirim kursi 13 000 → 10 $ / dona
const kirim = (rate, extra = {}) => ({ reason: 'kirim', kirimRef: extra.ref || null,
  supplier: { id: extra.supp || 9, goodsUsd: 260000 / rate, givenUsd: extra.givenUsd || 0, rateUsdUzs: rate, goodsUzs: 260000, ...(extra.givenUzs != null ? { givenUzs: extra.givenUzs } : {}) },
  batches: [{ localId: extra.lid || 'k1', pid: 501, qty: 2, costUsd: 130000 / rate, meta: { cur: 'UZS', rateUsdUzs: rate } }] });

async function somExact() {
  const w = await world();
  await w.op('k-1', 'batches_create', kirim(13000));
  assert.deepEqual((await w.supp(9)).u, 260000, 'qarz aynan 260 000 so\'m (bugungi kurs 12 800 bo\'lsa ham)');
  // qisman to'lov: 100 000 so'm so'm kassadan (ilova: given = 100 000 / 13 000 $)
  await w.pay('K-2', 1, 'UZS', 100000);
  await w.op('k-2', 'batches_create', kirim(13000, { ref: 'K-2', lid: 'k2', givenUsd: 100000 / 13000, givenUzs: 100000 }));
  assert.equal((await w.supp(9)).u, 260000 + 160000, 'ikkinchi kirim: 260 000 − 100 000 = 160 000 qo\'shildi');
  // ilova givenUzs ni soxta bersa — $ x kirim kursi olinadi (0,2% dan ko'p farq)
  await w.pay('K-3', 1, 'UZS', 100000);
  await w.op('k-3', 'batches_create', kirim(13000, { ref: 'K-3', lid: 'k3', givenUsd: 100000 / 13000, givenUzs: 250000 }));
  assert.equal((await w.supp(9)).u, 420000 + 160000, 'soxta givenUzs qabul qilinmadi');
}

async function payCheck() {
  // bugungidan PAST kurs (12 500): to'liq to'lov 260 000 so'm = 20,8 $; bugungi kursda bu 20,31 $ — avval rad etilardi
  for (const mig of [false, true]) {
    const w = await world(mig);
    await w.pay('K-9', 1, 'UZS', 260000);
    let err = null;
    try { await w.op('k-9', 'batches_create', kirim(12500, { ref: 'K-9', supp: 7, givenUsd: 260000 / 12500 })); } catch (e) { err = e.message; }
    if (!mig) assert.match(String(err), /kassa yozuvlaridan/, '60 siz: to\'g\'ri to\'lov rad etilardi (xato tasdig\'i)');
    else { assert.equal(err, null, '60 bilan: kirim kursida to\'langan summa qabul qilinadi'); assert.ok(Math.abs((await w.supp(7)).d) < 0.0001, '$ ta\'minotchi: to\'liq to\'langan — qarz 0'); }
  }
  // haqiqatda to'lanmagan summa — baribir rad (kassadan chiqqanidan oshib ketdi)
  const w = await world();
  await w.pay('K-8', 1, 'UZS', 100000);
  await assert.rejects(w.op('k-8', 'batches_create', kirim(12500, { ref: 'K-8', supp: 7, givenUsd: 20 })), /kassa yozuvlaridan/);
}

async function bounds() {
  const w = await world();
  // 25% dan ko'p farq — bugungi kurs (12 800): 20 $ (= 260 000 / 13 000) x 12 800 = 256 000
  const bad = kirim(13000); bad.supplier.rateUsdUzs = 20000; bad.batches[0].meta.rateUsdUzs = 20000;
  await w.op('k-b', 'batches_create', bad);
  assert.equal((await w.supp(9)).u, 256000, 'noto\'g\'ri kurs — bugungi kurs bilan (avvalgidek)');
  // $ dagi ta'minotchi — $ da, o'zgarmagan
  await w.op('k-u', 'batches_create', kirim(13000, { supp: 10, lid: 'u1' }));
  const s = await w.supp(10);
  assert.equal(s.c, 'USD'); assert.ok(Math.abs(s.d - 20) < 0.0001, '$ ta\'minotchi: 20 $');
  // fayl — faqat ASCII; tekshiruv so'rovi true
  const sql = fs.readFileSync(path.join(ROOT, MIG[4]), 'utf8');
  assert.ok(/^[\x00-\x7F]*$/.test(sql), 'SQL faqat ASCII');
  const v = await w.one(`select position('60:krate' in pg_get_functiondef('public.stock_debt_op(text, text, text, jsonb, bigint, text)'::regprocedure)) > 0 a,
    position('60:exact' in pg_get_functiondef('public.stock_debt_op(text, text, text, jsonb, bigint, text)'::regprocedure)) > 0 b`);
  assert.deepEqual([v.a, v.b], [true, true]);
}

module.exports = { name: 'P155 — 60-migratsiya: kirim kursi serverda (so\'mli qarz aniq, to\'lov tekshiruvi)', cases: [
  { name: "so'mli ta'minotchi: qarz aynan kirimdagi so'mda; qisman to'lov — aniq; soxta givenUzs rad", run: somExact },
  { name: "past kursdagi to'liq to'lov — qabul (60 siz rad edi); to'lanmagan summa — baribir rad", run: payCheck },
  { name: "25% dan ko'p farq — bugungi kurs; $ ta'minotchi o'zgarmagan; ASCII; tekshiruv true", run: bounds },
] };
