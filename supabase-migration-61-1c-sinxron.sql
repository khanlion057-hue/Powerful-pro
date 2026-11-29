-- ============================================================================
-- 61-MIGRATSIYA (v25.9, IXTIYORIY) - 1C SINXRONIZATSIYA: ALOHIDA onec_* JADVALLAR
-- ============================================================================
-- integratsiya/1c-sinxron/sync_1c.py skripti 1C (OData) dan o'qigan ma'lumotni shu jadvallarga yozadi:
--   onec_products       - mahsulotlar (Catalog Nomenklatura)
--   onec_warehouses     - omborlar (Catalog Sklady)
--   onec_stock          - ombor qoldiqlari (mahsulot x ombor)
--   onec_receipts       - kirim hujjatlari (sanasi, raqami, summasi)
--   onec_receipt_items  - kirim qatorlari
--
--  * Bu jadvallar POWERFUL hisobiga (app_data.products, batches, stock_ledger, qarz va kassa jurnallari)
--    TEGMAYDI: ular faqat 1C ning nusxasi. Ombor va qarzni hamon faqat server amallari yozadi.
--  * Dublikat yo'q: asosiy kalit - 1C GUID (Ref_Key); qoldiq va qatorlar uchun "guid:guid" / "guid:qator".
--  * Brauzer (anon/authenticated) ko'rmaydi ham, yozmaydi ham: faqat server (service_role).
--  * schema.sql ga kiritilmagan (1C ishlatmaydigan o'rnatishlarga kerak emas).
-- Takror ishga tushirish xavfsiz. Faqat ASCII.

begin;

create table if not exists public.onec_products (
  guid        uuid primary key,
  code        text,
  article     text,
  name        text,
  full_name   text,
  parent_guid uuid,
  unit_guid   uuid,
  is_folder   boolean not null default false,
  deleted     boolean not null default false,
  sync_hash   text,
  synced_at   timestamptz
);
create index if not exists onec_products_article on public.onec_products (article);

create table if not exists public.onec_warehouses (
  guid      uuid primary key,
  name      text,
  is_folder boolean not null default false,
  deleted   boolean not null default false,
  sync_hash text,
  synced_at timestamptz
);

create table if not exists public.onec_stock (
  id             text primary key,
  product_guid   uuid not null,
  warehouse_guid uuid,
  quantity       numeric(18,3) not null default 0,
  sync_hash      text,
  synced_at      timestamptz
);
create index if not exists onec_stock_product on public.onec_stock (product_guid);

create table if not exists public.onec_receipts (
  guid              uuid primary key,
  number            text,
  date              timestamp,
  posted            boolean,
  deleted           boolean not null default false,
  counterparty_guid uuid,
  warehouse_guid    uuid,
  total             numeric(18,2),
  items_count       integer,
  sync_hash         text,
  synced_at         timestamptz
);
create index if not exists onec_receipts_date on public.onec_receipts (date);

create table if not exists public.onec_receipt_items (
  id           text primary key,
  receipt_guid uuid not null,
  line_number  integer not null,
  product_guid uuid,
  quantity     numeric(18,3),
  price        numeric(18,2),
  amount       numeric(18,2),
  sync_hash    text,
  synced_at    timestamptz
);
create index if not exists onec_receipt_items_receipt on public.onec_receipt_items (receipt_guid);
create index if not exists onec_receipt_items_product on public.onec_receipt_items (product_guid);

-- Huquqlar: faqat server
do $g$
declare t text;
begin
  foreach t in array array['onec_products', 'onec_warehouses', 'onec_stock', 'onec_receipts', 'onec_receipt_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to service_role', t);
  end loop;
end $g$;

commit;

-- Tekshiruv
select '61: tayyor' as natija,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'onec\_%' and c.relrowsecurity) = 5 as jadvallar_5_rls,
  not exists (select 1 from unnest(array['onec_products', 'onec_warehouses', 'onec_stock', 'onec_receipts', 'onec_receipt_items']) t
    where has_table_privilege('anon', 'public.' || t, 'select') or has_table_privilege('authenticated', 'public.' || t, 'select')
       or not has_table_privilege('service_role', 'public.' || t, 'insert')) as faqat_server;
