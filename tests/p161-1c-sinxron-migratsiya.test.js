// P161 — 61-migratsiya (ixtiyoriy): 1C sinxronizatsiya uchun alohida onec_* jadvallar.
// HAQIQIY PostgreSQL (PGlite): schema.sql + 61-fayl ikki marta (takror xavfsiz), oxirgi SELECT — hammasi true.
//  • Fayl — faqat ASCII; 5 ta jadval, RLS yoqilgan; brauzer (anon/authenticated) ko'rmaydi, service_role yozadi.
//  • GUID — asosiy kalit: bir mahsulot ikki marta qo'shilmaydi (upsert yangilaydi).
//  • POWERFUL hisob jadvallariga (app_data, batches, stock_ledger) tegilmaydi.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PRELUDE } = require('./p8-noldan-ornatish.test.js')._helpers;

const ROOT = path.join(__dirname, '..');
const SCHEMA = fs.readFileSync(path.join(ROOT, 'supabase', 'schema.sql'), 'utf8');
const MIG61 = fs.readFileSync(path.join(ROOT, 'supabase-migration-61-1c-sinxron.sql'), 'utf8');
const TABLES = ['onec_products', 'onec_warehouses', 'onec_stock', 'onec_receipts', 'onec_receipt_items'];

async function db() {
  const { PGlite } = await import('@electric-sql/pglite');
  const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto');
  const { uuid_ossp } = await import('@electric-sql/pglite/contrib/uuid_ossp');
  const pg = new PGlite({ extensions: { pgcrypto, uuid_ossp } });
  await pg.exec(PRELUDE);
  await pg.exec(SCHEMA);
  return pg;
}
const rows = async (pg, sql, p) => (await pg.query(sql, p)).rows;

module.exports = {
  name: 'P161 — 61-migratsiya: 1C sinxronizatsiya (onec_* jadvallar)',
  cases: [
    { name: 'fayl ASCII; ikki marta qo\'llanadi; tekshiruv SELECT — hammasi true', async run() {
      assert.ok([...MIG61].every((ch) => ch.charCodeAt(0) < 128), '61: faqat ASCII');
      const pg = await db();
      const before = await rows(pg, `select md5(string_agg(relname, ',' order by relname)) h from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and relname not like 'onec\\_%'`);
      await pg.exec(MIG61);
      const out = await pg.exec(MIG61);
      const last = out[out.length - 1].rows[0];
      assert.equal(last.natija, '61: tayyor');
      for (const [k, v] of Object.entries(last)) if (k !== 'natija') assert.equal(v, true, 'tekshiruv: ' + k);
      const after = await rows(pg, `select md5(string_agg(relname, ',' order by relname)) h from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and relname not like 'onec\\_%'`);
      assert.equal(after[0].h, before[0].h, 'boshqa jadvallar o\'zgarmadi');
      await pg.close();
    } },
    { name: 'huquqlar: brauzer ko\'rmaydi; GUID bo\'yicha dublikat yo\'q', async run() {
      const pg = await db(); await pg.exec(MIG61);
      for (const t of TABLES) {
        const [g] = await rows(pg, `select has_table_privilege('anon', 'public.${t}', 'select') a, has_table_privilege('authenticated', 'public.${t}', 'insert') b,
          has_table_privilege('service_role', 'public.${t}', 'update') s`);
        assert.deepEqual(g, { a: false, b: false, s: true }, t);
      }
      const g = '0f0e0d0c-0000-0000-0000-000000000001';
      const up = (name) => pg.query(`insert into onec_products (guid, code, name) values ($1, '001', $2)
        on conflict (guid) do update set name = excluded.name`, [g, name]);
      await up('Tovar'); await up('Tovar (yangi nom)');
      assert.deepEqual(await rows(pg, 'select name from onec_products'), [{ name: 'Tovar (yangi nom)' }]);
      await assert.rejects(pg.query(`insert into onec_products (guid) values ($1)`, [g]), /onec_products_pkey|duplicate/);
      await pg.close();
    } },
  ],
};
