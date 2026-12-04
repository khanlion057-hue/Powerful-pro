// P161 — v25.9: 1C SXEMASI REPODA = PRODUCTIONDAGI (61-migratsiya, productionda 2026-11-29 da qo'llangan; qayta ishga tushirilmaydi).
// Fayl haqiqiy PostgreSQL'da (PGlite) ikki marta qo'llanadi; natijaning sxema barmoq izi (ustunlar, cheklovlar, indekslar, RLS,
// view, permissions) 2026-12-04 da productiondan FAQAT O'QISH bilan olingan xeshlar bilan solishtiriladi. Funksiyalar:
// onec_ingest_ext da bitta izoh qatori farq qiladi (mantiq bir xil) — shuning uchun repo xeshi alohida mahkamlangan.
// Xavfsizlik: anon jadval va view'larni o'qiy olmaydi; noto'g'ri token — rad; tokensiz hech narsa yozilmaydi.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PRELUDE } = require('./p8-noldan-ornatish.test.js')._helpers;
const ROOT = path.join(__dirname, '..');
const FILE = 'supabase-migration-61-1c-sinx.sql';

// productiondan (faqat o'qish, 2026-12-04): toifa bo'yicha md5(string_agg(k=h order by k collate "C"))
const PROD = {
  col: '9136bca0bb348f756fa948be364c434c', con: '62a2547bfaff47d23239ef8d2d31bcd0', idx: '1d1065bb27d382c38fe53f0d5f529e14',
  rls: 'f21014832c773eeeebda7c7066022084', perm: '5f761947b75570a33399de2c60fe02fd', view: 'b159f752696d1a02a222efb6a08ef1e9',
};
const FN_REPO = '0726e6bdd78a9cdd0129fafa41ce6c5c';   // production: 4ae2cd… (faqat onec_ingest_ext izohi farq)

const HASH_SQL = `with items as (
 select 'col' cat, table_name||'.'||column_name k, md5(concat_ws('|',data_type,udt_name,is_nullable,column_default,is_identity,ordinal_position)) h from information_schema.columns where table_schema='public' and table_name like 'onec%'
 union all select 'con', c.relname||'.'||x.conname, md5(pg_get_constraintdef(x.oid)) from pg_constraint x join pg_class c on c.oid=x.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'onec%' and x.contype in ('p','f','c','u')
 union all select 'idx', tablename||'.'||indexname, md5(indexdef) from pg_indexes where schemaname='public' and tablename like 'onec%'
 union all select 'rls', c.relname, md5(concat_ws('|',c.relkind,c.relrowsecurity,array_to_string(c.reloptions,','))) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'onec%' and c.relkind in ('r','v')
 union all select 'grant', table_name||'.'||grantee, md5(string_agg(privilege_type, ',' order by privilege_type)) from information_schema.role_table_grants where table_schema='public' and table_name like 'onec%' and grantee in ('anon','authenticated') group by table_name, grantee
 union all select 'view', viewname, md5(regexp_replace(definition,'\\s+',' ','g')) from pg_views where schemaname='public' and viewname like 'onec%'
 union all select 'fn', p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', md5(concat_ws('|',regexp_replace(p.prosrc,'\\s+',' ','g'),pg_get_function_result(p.oid),p.prosecdef,p.provolatile,array_to_string(p.proconfig,','),
     has_function_privilege('anon',p.oid,'execute'),has_function_privilege('authenticated',p.oid,'execute'),has_function_privilege('public',p.oid,'execute'))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like '%onec%'
 union all select 'perm', key, md5(concat_ws('|',module,label)) from public.permissions where key like 'onec.%'
)
select jsonb_object_agg(cat, h) as m from (select cat, md5(string_agg(k||'='||h, ';' order by k collate "C")) h from items group by cat) x`;

async function world() {
  const { PGlite } = await import('@electric-sql/pglite');
  const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
  const { uuid_ossp } = await import('@electric-sql/pglite/contrib/uuid_ossp');
  const pg = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  await pg.exec(PRELUDE);
  await pg.exec(fs.readFileSync(path.join(ROOT, 'supabase', 'schema.sql'), 'utf8'));
  const sql = fs.readFileSync(path.join(ROOT, FILE), 'utf8');
  await pg.exec(sql); await pg.exec(sql);   // takror — xatosiz
  return pg;
}

async function fingerprint() {
  const pg = await world();
  try {
    const m = (await pg.query(HASH_SQL)).rows[0].m;
    for (const k of Object.keys(PROD)) assert.equal(m[k], PROD[k], `${k}: repo fayli productiondagi sxemadan farq qiladi`);
    assert.equal(m.grant, undefined, 'anon/authenticated uchun jadval/view ruxsati yo\'q (productionda ham)');
    assert.equal(m.fn, FN_REPO, 'funksiyalar: repo xeshi o\'zgardi — production bilan qayta solishtiring');
  } finally { await pg.close(); }
}

async function security() {
  const pg = await world();
  try {
    await pg.exec(`insert into public.onec_ingest_auth (id, token_sha256) values (1, encode(sha256(convert_to('sinov-token-123456','UTF8')),'hex'))`);
    // noto'g'ri token — rad, hech narsa yozilmaydi
    await assert.rejects(pg.query(`select public.onec_ingest('xato', 'products', '[{"Ref_Key":"11111111-1111-1111-1111-111111111111","Code":"1","Description":"A"}]'::jsonb)`), /token/);
    assert.equal(Number((await pg.query('select count(*) n from public.onec_products')).rows[0].n), 0);
    // to'g'ri token — yoziladi; ikkinchi marta — o'zgarmaydi (idempotent)
    const rows = '[{"Ref_Key":"11111111-1111-1111-1111-111111111111","Code":"14277","Description":"Fixtop 250*100T 14277"}]';
    const r1 = (await pg.query(`select public.onec_ingest('sinov-token-123456', 'products', $1::jsonb) r`, [rows])).rows[0].r;
    const r2 = (await pg.query(`select public.onec_ingest('sinov-token-123456', 'products', $1::jsonb) r`, [rows])).rows[0].r;
    assert.equal(r1.qoshildi, 1); assert.equal(r2.qoshildi, 0); assert.equal(r2.yangilandi, 0);
    // anon — jadval va view o'qiy olmaydi
    for (const t of ['onec_products', 'onec_stock', 'onec_receipts', 'onec_catalog', 'onec_balance', 'onec_ingest_auth', 'onec_edit_queue', 'onec_v_umumiy', 'onec_products_overview']) {
      const v = (await pg.query(`select has_table_privilege('anon', 'public.${t}', 'select') a, has_table_privilege('authenticated', 'public.${t}', 'select') b`)).rows[0];
      assert.deepEqual([t, v.a, v.b], [t, false, false]);
    }
  } finally { await pg.close(); }
}

function fileRules() {
  const s = fs.readFileSync(path.join(ROOT, FILE), 'utf8');
  assert.match(s.split('\n')[1], /PRODUCTIONDA ALLAQACHON QO'LLANGAN/, 'sarlavha: qayta ishga tushirmaslik ogohlantirishi');
  assert.doesNotMatch(s, /\binsert into public\.onec_ingest_auth\b[^;]*'[0-9a-f]{64}'/i, 'token xeshi faylda yo\'q');
  assert.ok(!fs.existsSync(path.join(ROOT, 'supabase-migration-61-1c-sinxron.sql')), 'zid 61-migratsiya olib tashlangan');
  assert.ok(!fs.existsSync(path.join(ROOT, 'integratsiya', '1c-sinxron')), 'zid sync_1c.py olib tashlangan');
}

module.exports = { name: 'P161 — 1C sxemasi repoda = productiondagi (61, qayta ishga tushirilmaydi)', cases: [
  { name: 'barmoq izi: ustun, cheklov, indeks, RLS, view, ruxsatlar — production bilan bir xil; ikki marta qoʻllash xatosiz', run: fingerprint },
  { name: 'xavfsizlik: notoʻgʻri token — rad; takror — oʻzgarishsiz; anon/authenticated oʻqiy olmaydi', run: security },
  { name: 'fayl: ogohlantirish sarlavhasi, token yoʻq, zid fayllar olib tashlangan', run: fileRules },
] };
