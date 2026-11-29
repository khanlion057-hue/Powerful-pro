-- ============================================================================
-- 62-MIGRATSIYA (v25.10) - 1C SAVDO HUJJATLARI (onec_sales, onec_sale_items)
-- ============================================================================
-- 1C bo'limidagi "Savdo" oynasi uchun. Sinx skripti (tools/1c-sync/sync_1c.py) 1C dagi sotuv hujjatini
-- o'qiydi, maydonlarini o'zi oddiy nomlarga o'giradi va onec_ingest_sales(token, obyekt, yozuvlar) ga yuboradi:
--   { ref_key, number, date, posted, deleted, customer_key, warehouse_key, total,
--     items: [ { line, product_key, qty, price, amount } ] }
--  * 1C GUID - asosiy kalit: dublikat yo'q; o'zgarmagan hujjatga tegilmaydi; o'zgarsa qatorlari qaytadan yoziladi.
--  * Token - 61-migratsiyadagi onec_ingest_auth (faqat xeshi). Brauzer jadvallarni ko'rmaydi (faqat server).
--  * POWERFUL hisobiga (sales, batches, stock_ledger, qarz/kassa) TEGMAYDI - faqat 1C nusxasi.
-- Takror ishga tushirish xavfsiz. Faqat ASCII. Talab: 61-migratsiya.

do $m$ begin
  if to_regclass('public.onec_ingest_auth') is null or to_regclass('public.onec_catalog') is null then
    raise exception '62-migratsiya: avval 61-migratsiya (1C) qo''llanishi kerak';
  end if;
end $m$;

begin;

create table if not exists public.onec_sales (
  ref_key       uuid primary key,
  entity        text not null,
  doc_number    text,
  doc_date      timestamptz,
  posted        boolean not null default false,
  deletion_mark boolean not null default false,
  customer_key  uuid,
  warehouse_key uuid,
  total         numeric,
  items_count   integer not null default 0,
  row_hash      text not null,
  synced_at     timestamptz not null default now()
);
create index if not exists idx_onec_sales_date on public.onec_sales (doc_date desc);
create index if not exists idx_onec_sales_customer on public.onec_sales (customer_key);

create table if not exists public.onec_sale_items (
  sale_key    uuid not null references public.onec_sales(ref_key) on delete cascade,
  line_no     integer not null,
  product_key uuid,
  qty         numeric,
  price       numeric,
  amount      numeric,
  primary key (sale_key, line_no)
);
create index if not exists idx_onec_sale_items_product on public.onec_sale_items (product_key);

create or replace function public.onec_ingest_sales(p_token text, p_entity text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t timestamptz := now(); v_new int := 0; v_upd int := 0; v_items int := 0;
  v_total int := coalesce(jsonb_array_length(p_rows), 0);
begin
  if not exists (select 1 from onec_ingest_auth
                 where token_sha256 = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')) then
    raise exception 'onec_ingest_sales: token noto''g''ri' using errcode = '28000';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or v_total > 2000 then
    raise exception 'onec_ingest_sales: p_rows massiv (<=2000) bo''lishi kerak';
  end if;
  if coalesce(p_entity, '') !~ '^Document_[^/]{1,120}$' then
    raise exception 'onec_ingest_sales: ruxsat etilmagan obyekt %', p_entity;
  end if;

  create temp table _sl on commit drop as
    select distinct on (k) k ref_key, r, md5(r::text) h
    from jsonb_array_elements(p_rows) r, lateral (select _onec_uuid(r->>'ref_key') k) kk
    where k is not null order by k;
  create temp table _sc on commit drop as
    select _sl.ref_key, (s.ref_key is null) is_new from _sl
    left join onec_sales s on s.ref_key = _sl.ref_key
    where s.ref_key is null or s.row_hash is distinct from _sl.h;

  insert into onec_sales as s (ref_key, entity, doc_number, doc_date, posted, deletion_mark, customer_key, warehouse_key,
                               total, items_count, row_hash, synced_at)
  select _sl.ref_key, p_entity, left(nullif(trim(r->>'number'), ''), 60),
         case when r->>'date' > '0001-01-02' then (r->>'date')::timestamp at time zone 'Asia/Tashkent' end,
         coalesce((r->>'posted')::boolean, false), coalesce((r->>'deleted')::boolean, false),
         _onec_uuid(r->>'customer_key'), _onec_uuid(r->>'warehouse_key'), _onec_num(r->>'total'),
         coalesce(jsonb_array_length(case when jsonb_typeof(r->'items') = 'array' then r->'items' end), 0), h, t
  from _sl join _sc using (ref_key)
  on conflict (ref_key) do update set entity = excluded.entity, doc_number = excluded.doc_number, doc_date = excluded.doc_date,
    posted = excluded.posted, deletion_mark = excluded.deletion_mark, customer_key = excluded.customer_key,
    warehouse_key = excluded.warehouse_key, total = excluded.total, items_count = excluded.items_count,
    row_hash = excluded.row_hash, synced_at = excluded.synced_at;

  delete from onec_sale_items where sale_key in (select ref_key from _sc);
  insert into onec_sale_items (sale_key, line_no, product_key, qty, price, amount)
  select distinct on (_sl.ref_key, ln) _sl.ref_key, ln, _onec_uuid(it->>'product_key'),
         _onec_num(it->>'qty'), _onec_num(it->>'price'), _onec_num(it->>'amount')
  from _sl join _sc using (ref_key),
       lateral jsonb_array_elements(case when jsonb_typeof(_sl.r->'items') = 'array' then _sl.r->'items' else '[]'::jsonb end)
         with ordinality e(it, o),
       lateral (select coalesce(_onec_num(it->>'line')::int, o::int) ln) l
  order by _sl.ref_key, ln;
  get diagnostics v_items = row_count;
  select count(*) filter (where is_new), count(*) filter (where not is_new) into v_new, v_upd from _sc;
  return jsonb_build_object('kind', 'sales', 'entity', p_entity, 'keldi', v_total, 'qoshildi', v_new, 'yangilandi', v_upd,
                            'ozgarmadi', greatest(v_total - v_new - v_upd, 0), 'qatorlar', v_items);
end $$;

alter table public.onec_sales      enable row level security;
alter table public.onec_sale_items enable row level security;
revoke all on public.onec_sales, public.onec_sale_items from public, anon, authenticated;
grant select, insert, update, delete on public.onec_sales, public.onec_sale_items to service_role;
revoke all on function public.onec_ingest_sales(text, text, jsonb) from public;
grant execute on function public.onec_ingest_sales(text, text, jsonb) to anon, authenticated, service_role;

commit;

-- Tekshiruv
select '62: tayyor' as natija,
  to_regclass('public.onec_sales') is not null and to_regclass('public.onec_sale_items') is not null as jadvallar,
  coalesce((select bool_and(relrowsecurity) from pg_class where oid in (to_regclass('public.onec_sales'), to_regclass('public.onec_sale_items'))), false) as rls_yoqilgan,
  not has_table_privilege('anon', 'public.onec_sales', 'select') and not has_table_privilege('authenticated', 'public.onec_sale_items', 'select') as brauzer_kora_olmaydi,
  has_table_privilege('service_role', 'public.onec_sales', 'select') as server_koradi,
  to_regprocedure('public.onec_ingest_sales(text,text,jsonb)') is not null as ingest_funksiyasi;
