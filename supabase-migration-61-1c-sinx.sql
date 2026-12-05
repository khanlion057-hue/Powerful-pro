-- ====================================================================================================================
-- DIQQAT: PRODUCTIONDA ALLAQACHON QO'LLANGAN (2026-11-29, Supabase migratsiyalari onec_sync_tables ... onec_views_v3).
-- QAYTA ISHGA TUSHIRMANG: view'larni drop/create qiladi va funksiyalarni qayta yozadi. Manba: claude/1c-bolimi (03f725b).
-- Solishtiruv (2026-12-04, faqat o'qish, 196 obyekt): ustunlar, cheklovlar, indekslar, RLS, view, ruxsatlar va permissions
-- productiondagi bilan BIR XIL; onec_ingest_ext matnida faqat bitta izoh qatori farq qiladi (mantiq bir xil). P161.
-- Fayl ichidagi kirill matnlar — 1C maydon nomlari (production funksiyalarida ham aynan shunday), ularni almashtirib bo'lmaydi.
-- Token qiymati faylda YO'Q (faqat izohdagi namuna; haqiqiy kalitning xeshi bazada).
-- ====================================================================================================================
-- ════════════════════════════════════════════════════════════════════
-- Migratsiya 61 — 1C (OData) SINXRONIZATSIYASI VA 1C BO'LIMI
-- Takroriy ishga tushirish xavfsiz. Mavjud jadvallarga TEGMAYDI.
--
-- Nega alohida jadvallar?
--   POWERFUL'da ombor qoldig'i (batches) va kirim faqat server funksiyalari
--   (_batch_insert / _stock_move, ledger_ops) orqali yoziladi — FIFO tannarx,
--   ta'minotchi qarzi va stock_ledger jurnali shunga bog'liq. Tashqi skript ularni
--   to'g'ridan-to'g'ri yozsa, hisob buziladi. Shuning uchun 1C ma'lumoti shu
--   "onec_*" jadvallarida saqlanadi (1C GUID bo'yicha — dublikat bo'lmaydi).
--
-- Kirish: faqat service_role (sinx skripti). Brauzer (anon) — yo'q.
-- ════════════════════════════════════════════════════════════════════

-- 1) Mahsulotlar (Catalog_Номенклатура)
create table if not exists public.onec_products (
  ref_key        uuid primary key,              -- 1C GUID (Ref_Key) — asosiy kalit
  code           text,                          -- 1C kodi (Code)
  artikul        text,                          -- Артикул
  name           text,                          -- Description
  full_name      text,                          -- НаименованиеПолное
  parent_key     uuid,                          -- guruh (papka)
  is_folder      boolean not null default false,
  deletion_mark  boolean not null default false,
  unit_key       uuid,                          -- ЕдиницаИзмерения_Key
  row_hash       text not null,                 -- o'zgarishni aniqlash uchun
  raw            jsonb,                         -- 1C dan kelgan to'liq yozuv
  first_seen_at  timestamptz not null default now(),
  synced_at      timestamptz not null default now()
);
create index if not exists idx_onec_products_artikul on public.onec_products (lower(artikul));
create index if not exists idx_onec_products_code on public.onec_products (code);

-- 2) Ombor qoldiqlari (AccumulationRegister_…/Balance)
create table if not exists public.onec_stock (
  product_key    uuid not null,
  warehouse_key  uuid not null default '00000000-0000-0000-0000-000000000000',
  qty            numeric not null default 0,
  row_hash       text not null,
  synced_at      timestamptz not null default now(),
  primary key (product_key, warehouse_key)
);

-- 3) Kirim hujjatlari (Document_ПоступлениеТоваровУслуг va h.k.)
create table if not exists public.onec_receipts (
  ref_key        uuid primary key,
  doc_number     text,
  doc_date       timestamptz,
  posted         boolean not null default false,
  deletion_mark  boolean not null default false,
  supplier_key   uuid,
  warehouse_key  uuid,
  currency_key   uuid,
  total          numeric,
  row_hash       text not null,
  raw            jsonb,
  synced_at      timestamptz not null default now()
);
create index if not exists idx_onec_receipts_date on public.onec_receipts (doc_date);

create table if not exists public.onec_receipt_items (
  receipt_key    uuid not null references public.onec_receipts(ref_key) on delete cascade,
  line_no        integer not null,
  product_key    uuid,
  qty            numeric,
  price          numeric,
  amount         numeric,
  synced_at      timestamptz not null default now(),
  primary key (receipt_key, line_no)
);
create index if not exists idx_onec_receipt_items_product on public.onec_receipt_items (product_key);

-- 4) Sinxronizatsiya jurnali
create table if not exists public.onec_sync_log (
  id           bigint generated always as identity primary key,
  started_at   timestamptz not null,
  finished_at  timestamptz,
  status       text not null check (status in ('ok','partial','error')),
  stats        jsonb not null default '{}'::jsonb,
  error        text
);


-- 4b) Spravochniklar (kontragentlar, hamkorlar, omborlar/dillerlar, kassalar…) va registr qoldiqlari
create table if not exists public.onec_catalog (
  entity text not null, ref_key uuid not null, code text, name text,
  is_folder boolean not null default false, deletion_mark boolean not null default false, parent_key uuid,
  raw jsonb not null, row_hash text not null, synced_at timestamptz not null default now(),
  primary key (entity, ref_key)
);
create table if not exists public.onec_balance (
  entity text not null, row_no int not null, dims jsonb not null, res jsonb not null,
  synced_at timestamptz not null default now(), primary key (entity, row_no)
);

-- 4c) Sinx tokeni (faqat sha256 xeshi saqlanadi). Token qo'yish (bir marta, SQL Editor'da):
--   insert into public.onec_ingest_auth (id, token_sha256) values (1, encode(sha256(convert_to('<TOKEN>','UTF8')),'hex'))
--   on conflict (id) do update set token_sha256 = excluded.token_sha256, created_at = now();
create table if not exists public.onec_ingest_auth (
  id int primary key default 1 check (id = 1),
  token_sha256 text not null,
  created_at timestamptz not null default now()
);

-- ═══ Yordamchi funksiyalar ═══
create or replace function public._onec_uuid(t text) returns uuid language sql immutable as $$
  select case when t ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               and t <> '00000000-0000-0000-0000-000000000000' then t::uuid end
$$;
create or replace function public._onec_num(t text) returns numeric language sql immutable as $$
  select case when t ~ '^-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$' then t::numeric end
$$;
create or replace function public._onec_n(j jsonb, k text) returns numeric language sql immutable as $$
  select coalesce(_onec_num(j->>k), 0) $$;
-- Nomga yozilgan telefon raqamini ajratib oladi ("Komil aka 93 268 3777" → "93 268 3777")
create or replace function public._onec_phone(t text) returns text language sql immutable as $$
  select case when length(regexp_replace(m, '\D', '', 'g')) between 9 and 13 then trim(m) end
  from (select (regexp_match(coalesce(t, ''), '(\+?\d[\d\s\-()]{7,}\d)'))[1] m) x
$$;

-- ═══ Qabul qiluvchi funksiyalar (sinx skripti chaqiradi; token bilan, faqat onec_* jadvallariga yozadi) ═══
create or replace function public.onec_ingest(p_token text, p_kind text, p_rows jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  t timestamptz := now();
  v_new int := 0; v_upd int := 0; v_zero int := 0; v_items int := 0;
  v_total int := coalesce(jsonb_array_length(p_rows), 0);
begin
  if not exists (select 1 from onec_ingest_auth
                 where token_sha256 = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')) then
    raise exception 'onec_ingest: token noto''g''ri' using errcode = '28000';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'onec_ingest: p_rows massiv bo''lishi kerak';
  end if;
  if v_total > (case when p_kind = 'stock' then 50000 else 5000 end) then
    raise exception 'onec_ingest: bir chaqiruvda ko''pi bilan 5000 yozuv';
  end if;

  if p_kind = 'products' then
    with src as (
      select distinct on (k) k as ref_key,
             nullif(trim(r->>'Code'), '') code,
             nullif(trim(r->>'Description'), '') name,
             _onec_uuid(r->>'Parent_Key') parent_key,
             coalesce((r->>'IsFolder')::boolean, false) is_folder,
             coalesce((r->>'DeletionMark')::boolean, false) deletion_mark,
             md5(r::text) h, r raw
      from jsonb_array_elements(p_rows) r, lateral (select _onec_uuid(r->>'Ref_Key') k) kk
      where k is not null
      order by k
    ), up as (
      insert into onec_products as p (ref_key, code, artikul, name, parent_key, is_folder, deletion_mark, row_hash, raw, synced_at)
      select ref_key, code, code, name, parent_key, is_folder, deletion_mark, h, raw, t from src
      on conflict (ref_key) do update set
        code = excluded.code, artikul = excluded.artikul, name = excluded.name, parent_key = excluded.parent_key,
        is_folder = excluded.is_folder, deletion_mark = excluded.deletion_mark,
        row_hash = excluded.row_hash, raw = excluded.raw, synced_at = excluded.synced_at
      where p.row_hash is distinct from excluded.row_hash
      returning (xmax = 0) ins
    )
    select count(*) filter (where ins), count(*) filter (where not ins) into v_new, v_upd from up;

  elsif p_kind = 'stock' then
    -- To'liq qoldiq ro'yxati bitta chaqiruvda keladi; ro'yxatda yo'qlari 0 ga tushiriladi
    create temp table _s on commit drop as
      select pk, wh, round(sum(q), 3) qty from (
        select _onec_uuid(coalesce(r->>'Товар_Key', r->>'Номенклатура_Key')) pk,
               coalesce(_onec_uuid(coalesce(r->>'Омбор_Key', r->>'Склад_Key')), '00000000-0000-0000-0000-000000000000'::uuid) wh,
               coalesce(_onec_num(r->>'МикдориBalance'), _onec_num(r->>'КоличествоBalance'), 0) q
        from jsonb_array_elements(p_rows) r
      ) x where pk is not null group by pk, wh;
    with up as (
      insert into onec_stock as s (product_key, warehouse_key, qty, row_hash, synced_at)
      select pk, wh, qty, md5(qty::text), t from _s
      on conflict (product_key, warehouse_key) do update set qty = excluded.qty, row_hash = excluded.row_hash, synced_at = excluded.synced_at
      where s.row_hash is distinct from excluded.row_hash
      returning (xmax = 0) ins
    )
    select count(*) filter (where ins), count(*) filter (where not ins) into v_new, v_upd from up;
    if v_total > 0 then
      update onec_stock s set qty = 0, row_hash = md5('0'), synced_at = t
      where s.qty <> 0 and not exists (select 1 from _s where _s.pk = s.product_key and _s.wh = s.warehouse_key);
      get diagnostics v_zero = row_count;
    end if;

  elsif p_kind = 'receipts' then
    create temp table _r on commit drop as
      select distinct on (k) k as ref_key, r raw, md5(r::text) h
      from jsonb_array_elements(p_rows) r, lateral (select _onec_uuid(r->>'Ref_Key') k) kk
      where k is not null order by k;
    create temp table _changed on commit drop as
      select _r.ref_key, (rc.ref_key is null) is_new from _r
      left join onec_receipts rc on rc.ref_key = _r.ref_key
      where rc.ref_key is null or rc.row_hash is distinct from _r.h;
    insert into onec_receipts as rc (ref_key, doc_number, doc_date, posted, deletion_mark, supplier_key, warehouse_key, currency_key, total, row_hash, raw, synced_at)
    select _r.ref_key, nullif(trim(raw->>'Number'), ''),
           case when raw->>'Date' > '0001-01-02' then (raw->>'Date')::timestamp at time zone 'Asia/Tashkent' end,
           coalesce((raw->>'Posted')::boolean, false), coalesce((raw->>'DeletionMark')::boolean, false),
           _onec_uuid(coalesce(raw->>'Контрагент_Key', raw->>'Хамкор_Key')),
           _onec_uuid(coalesce(raw->>'Омбор_Key', raw->>'Склад_Key')),
           _onec_uuid(raw->>'ВалютаДокумента_Key'),
           coalesce(_onec_num(raw->>'ЖамиСумма'), _onec_num(raw->>'СуммаДокумента')),
           h, raw, t
    from _r join _changed c using (ref_key)
    on conflict (ref_key) do update set
      doc_number = excluded.doc_number, doc_date = excluded.doc_date, posted = excluded.posted,
      deletion_mark = excluded.deletion_mark, supplier_key = excluded.supplier_key, warehouse_key = excluded.warehouse_key,
      currency_key = excluded.currency_key, total = excluded.total, row_hash = excluded.row_hash, raw = excluded.raw, synced_at = excluded.synced_at;
    delete from onec_receipt_items where receipt_key in (select ref_key from _changed);
    insert into onec_receipt_items (receipt_key, line_no, product_key, qty, price, amount, synced_at)
    select distinct on (_r.ref_key, ln) _r.ref_key, ln,
           _onec_uuid(coalesce(it->>'ТоварНоми_Key', it->>'Товар_Key', it->>'Номенклатура_Key')),
           coalesce(_onec_num(it->>'Микдори'), _onec_num(it->>'Количество')),
           coalesce(_onec_num(it->>'Нархи'), _onec_num(it->>'Цена')),
           coalesce(_onec_num(it->>'Суммаси'), _onec_num(it->>'Сумма')),
           t
    from _r join _changed c using (ref_key),
         lateral jsonb_array_elements(coalesce(_r.raw->'Рўйхат', _r.raw->'Товары', '[]'::jsonb)) with ordinality e(it, o),
         lateral (select coalesce(_onec_num(it->>'LineNumber')::int, o::int) ln) l
    order by _r.ref_key, ln;
    get diagnostics v_items = row_count;
    select count(*) filter (where is_new), count(*) filter (where not is_new) into v_new, v_upd from _changed;

  elsif p_kind = 'log' then
    insert into onec_sync_log (started_at, finished_at, status, stats, error)
    select coalesce((r->>'started_at')::timestamptz, t), t,
           case when r->>'status' in ('ok', 'partial', 'error') then r->>'status' else 'error' end,
           coalesce(r->'stats', '{}'::jsonb), left(r->>'error', 4000)
    from jsonb_array_elements(p_rows) r limit 1;
  else
    raise exception 'onec_ingest: noma''lum tur %', p_kind;
  end if;

  return jsonb_build_object('kind', p_kind, 'keldi', v_total, 'qoshildi', v_new, 'yangilandi', v_upd,
                            'ozgarmadi', greatest(v_total - v_new - v_upd, 0), 'nolga_tushdi', v_zero, 'qatorlar', v_items);
end $$;

create or replace function public.onec_ingest_ext(p_token text, p_kind text, p_entity text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t timestamptz := now(); v_new int := 0; v_upd int := 0; v_del int := 0;
  v_total int := coalesce(jsonb_array_length(p_rows), 0);
begin
  if not exists (select 1 from onec_ingest_auth
                 where token_sha256 = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')) then
    raise exception 'onec_ingest_ext: token noto''g''ri' using errcode = '28000';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or v_total > 50000 then
    raise exception 'onec_ingest_ext: p_rows massiv (<=50000) bo''lishi kerak';
  end if;
  -- "Фойдаланувчи" (1C foydalanuvchilari, parollar bilan) hech qachon qabul qilinmaydi
  if p_entity !~ '^(Catalog|AccumulationRegister|InformationRegister)_[^/]+$' or p_entity ilike '%Фойдаланувчи%' then
    raise exception 'onec_ingest_ext: ruxsat etilmagan obyekt %', p_entity;
  end if;

  if p_kind = 'catalog' then
    with src as (
      select distinct on (k) k ref_key, nullif(trim(r->>'Code'), '') code, nullif(trim(r->>'Description'), '') name,
             coalesce((r->>'IsFolder')::boolean, false) is_folder, coalesce((r->>'DeletionMark')::boolean, false) dm,
             _onec_uuid(r->>'Parent_Key') parent_key,
             (select jsonb_object_agg(key, value) from jsonb_each(r) where key not ilike '%Пароль%' and key not like '%@%') raw
      from jsonb_array_elements(p_rows) r, lateral (select _onec_uuid(r->>'Ref_Key') k) kk
      where k is not null order by k
    ), up as (
      insert into onec_catalog as c (entity, ref_key, code, name, is_folder, deletion_mark, parent_key, raw, row_hash, synced_at)
      select p_entity, ref_key, code, name, is_folder, dm, parent_key, raw, md5(raw::text), t from src
      on conflict (entity, ref_key) do update set code = excluded.code, name = excluded.name, is_folder = excluded.is_folder,
        deletion_mark = excluded.deletion_mark, parent_key = excluded.parent_key, raw = excluded.raw,
        row_hash = excluded.row_hash, synced_at = excluded.synced_at
      where c.row_hash is distinct from excluded.row_hash
      returning (xmax = 0) ins
    ) select count(*) filter (where ins), count(*) filter (where not ins) into v_new, v_upd from up;

  elsif p_kind = 'balance' then
    -- Registr qoldig'i to'liq almashtiriladi (bitta chaqiruvda butun ro'yxat)
    delete from onec_balance where entity = p_entity;
    get diagnostics v_del = row_count;
    insert into onec_balance (entity, row_no, dims, res, synced_at)
    select p_entity, o::int,
           (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(r) where key not like '%Balance' and key not like '%@%'),
           (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(r) where key like '%Balance'),
           t
    from jsonb_array_elements(p_rows) with ordinality e(r, o);
    get diagnostics v_new = row_count;
  else
    raise exception 'onec_ingest_ext: noma''lum tur %', p_kind;
  end if;
  return jsonb_build_object('kind', p_kind, 'entity', p_entity, 'keldi', v_total, 'qoshildi', v_new,
                            'yangilandi', v_upd, 'ozgarmadi', greatest(v_total - v_new - v_upd, 0), 'ochirildi', v_del);
end $$;

revoke all on function public.onec_ingest(text, text, jsonb) from public;
revoke all on function public.onec_ingest_ext(text, text, text, jsonb) from public;
grant execute on function public.onec_ingest(text, text, jsonb) to anon, authenticated, service_role;
grant execute on function public.onec_ingest_ext(text, text, text, jsonb) to anon, authenticated, service_role;

-- ═══ Ko'rinishlar (1C «Бош сахифа» hisoboti bilan sentigacha tekshirilgan, 2026-11-29) ═══
-- Qoida: КонтрагентларХаракати / ДиллерларХисоби da musbat summa — «ҳаққи» (biz qarzmiz),
-- manfiy — «қарзи» (ular bizga qarz). Ombor qiymati — ТоварларХаракати.СуммаВалюта, faqat musbat qatorlar.
drop view if exists public.onec_v_umumiy, public.onec_v_ombor_qoldiq, public.onec_v_dillerlar,
                    public.onec_v_kontragentlar, public.onec_v_hamkorlar, public.onec_v_kassalar;

create or replace view public.onec_products_overview with (security_invoker = true) as
select p.ref_key, p.code, p.artikul, p.name, p.deletion_mark,
       coalesce(s.qty, 0) as qty_total, r.last_receipt_date, r.last_receipt_price, p.synced_at
from public.onec_products p
left join (select product_key, sum(qty) qty from public.onec_stock group by product_key) s on s.product_key = p.ref_key
left join lateral (
  select rc.doc_date as last_receipt_date, it.price as last_receipt_price
  from public.onec_receipt_items it join public.onec_receipts rc on rc.ref_key = it.receipt_key
  where it.product_key = p.ref_key and rc.posted and not rc.deletion_mark
  order by rc.doc_date desc limit 1
) r on true
where not p.is_folder;

create view public.onec_v_ombor_qoldiq with (security_invoker = true) as
select w.name as ombor, coalesce((w.raw->>'Дилер')::boolean, false) as diller_ombori,
       p.code as kod, p.name as tovar,
       _onec_n(b.res,'МикдориBalance') as qoldiq,
       round(_onec_n(b.res,'СуммаВалютаBalance'), 2) as tannarx_usd,
       case when _onec_n(b.res,'МикдориBalance') <> 0
            then round(_onec_n(b.res,'СуммаВалютаBalance') / _onec_n(b.res,'МикдориBalance'), 2) end as birlik_tannarx_usd,
       b.synced_at, _onec_uuid(b.dims->>'Омбор_Key') as ombor_key, _onec_uuid(b.dims->>'Товар_Key') as tovar_key
from onec_balance b
left join onec_products p on p.ref_key = _onec_uuid(b.dims->>'Товар_Key')
left join onec_catalog w on w.entity = 'Catalog_Омборлар' and w.ref_key = _onec_uuid(b.dims->>'Омбор_Key')
where b.entity = 'AccumulationRegister_ТоварларХаракатиРегистри'
  and (_onec_n(b.res,'МикдориBalance') <> 0 or _onec_n(b.res,'СуммаВалютаBalance') <> 0);

create view public.onec_v_kontragentlar with (security_invoker = true) as
with bal as (
  select dims->>'Контрагент_Key' k, sum(_onec_n(res,'СуммаВалютаBalance')) usd
  from onec_balance where entity = 'AccumulationRegister_КонтрагентларХаракатиРегистри' group by 1
)
select c.code as kod, c.name as nomi,
       case c.raw->>'КонтрагентТури' when 'Харидор' then 'Xaridor' when 'Таъминотчи' then 'Ta''minotchi'
            when 'Бошкалар' then 'Boshqa shaxs' else c.raw->>'КонтрагентТури' end as turi,
       coalesce(nullif(trim(c.raw->>'Телефони'), ''), _onec_phone(c.name)) as telefon,
       nullif(trim(c.raw->>'Манзили'), '') as manzil,
       nullif(trim(c.raw->>'МасъулШахс'), '') as masul_shaxs, c.raw->>'НархТури' as narx_turi,
       round(greatest(coalesce(b.usd, 0), 0), 2) as haqqi_usd,
       round(greatest(-coalesce(b.usd, 0), 0), 2) as qarzi_usd,
       nullif(trim(c.raw->>'Изох'), '') as izoh, c.deletion_mark as ochirilgan, c.ref_key,
       (nullif(trim(c.raw->>'Телефони'), '') is null and _onec_phone(c.name) is not null) as telefon_nomidan
from onec_catalog c left join bal b on b.k = c.ref_key::text
where c.entity = 'Catalog_Контрагентлар' and not c.is_folder;

create view public.onec_v_hamkorlar with (security_invoker = true) as
select c.code as kod, c.name as nomi,
       coalesce(nullif(trim(c.raw->>'ТелефонРаками'), ''), _onec_phone(c.name)) as telefon,
       c.deletion_mark as ochirilgan, c.ref_key
from onec_catalog c where c.entity = 'Catalog_Хамкорлар' and not c.is_folder;

create view public.onec_v_dillerlar with (security_invoker = true) as
with dh as (
  select dims->>'Диллер_Key' k, sum(_onec_n(res,'СуммаВалютаBalance')) usd
  from onec_balance where entity = 'AccumulationRegister_ДиллерларХисоби' group by 1
), st as (
  select dims->>'Омбор_Key' k,
         count(*) filter (where _onec_n(res,'МикдориBalance') > 0) tovar_turi,
         sum(_onec_n(res,'МикдориBalance')) filter (where _onec_n(res,'МикдориBalance') > 0) dona,
         sum(_onec_n(res,'СуммаВалютаBalance')) filter (where _onec_n(res,'СуммаВалютаBalance') > 0) tannarx
  from onec_balance where entity = 'AccumulationRegister_ТоварларХаракатиРегистри' group by 1
)
select c.code as kod, c.name as nomi, coalesce((c.raw->>'Дилер')::boolean, false) as diller_belgisi,
       _onec_n(c.raw, 'Фоизи') as foizi,
       round(greatest(coalesce(dh.usd, 0), 0), 2) as haqqi_usd,
       round(greatest(-coalesce(dh.usd, 0), 0), 2) as qarzi_usd,
       coalesce(st.tovar_turi, 0) as ombor_tovar_turi, round(coalesce(st.dona, 0), 2) as ombor_dona,
       round(coalesce(st.tannarx, 0), 2) as ombor_tannarx_usd,
       c.deletion_mark as ochirilgan, c.ref_key
from onec_catalog c
left join dh on dh.k = c.ref_key::text
left join st on st.k = c.ref_key::text
where c.entity = 'Catalog_Омборлар' and not c.is_folder;

create view public.onec_v_umumiy with (security_invoker = true) as
select
  (select round(sum(_onec_n(res,'СуммаВалютаBalance')) filter (where _onec_n(res,'СуммаВалютаBalance') > 0), 2)
     from onec_balance where entity = 'AccumulationRegister_ТоварларХаракатиРегистри') as ombor_tannarx_usd,
  (select round(sum(qarzi_usd), 2) from onec_v_kontragentlar where turi = 'Xaridor') as xaridorlar_qarzi_usd,
  (select round(sum(haqqi_usd), 2) from onec_v_kontragentlar where turi = 'Xaridor') as xaridorlar_haqqi_usd,
  (select round(sum(qarzi_usd), 2) from onec_v_kontragentlar where turi = 'Ta''minotchi') as taminotchilar_qarzi_usd,
  (select round(sum(haqqi_usd), 2) from onec_v_kontragentlar where turi = 'Ta''minotchi') as taminotchilar_haqqi_usd,
  (select round(sum(qarzi_usd), 2) from onec_v_kontragentlar where turi = 'Boshqa shaxs') as boshqalar_qarzi_usd,
  (select round(sum(haqqi_usd), 2) from onec_v_kontragentlar where turi = 'Boshqa shaxs') as boshqalar_haqqi_usd,
  (select round(sum(qarzi_usd), 2) from onec_v_dillerlar) as dillerlar_qarzi_usd,
  (select round(sum(haqqi_usd), 2) from onec_v_dillerlar) as dillerlar_haqqi_usd,
  (select max(synced_at) from onec_balance) as yangilangan;

-- ═══ Xavfsizlik: RLS yoqiq, anon/authenticated uchun siyosat YO'Q (faqat service_role va token funksiyalari) ═══
alter table public.onec_products      enable row level security;
alter table public.onec_stock         enable row level security;
alter table public.onec_receipts      enable row level security;
alter table public.onec_receipt_items enable row level security;
alter table public.onec_sync_log      enable row level security;
alter table public.onec_catalog       enable row level security;
alter table public.onec_balance       enable row level security;
alter table public.onec_ingest_auth   enable row level security;
revoke all on public.onec_products, public.onec_stock, public.onec_receipts, public.onec_receipt_items,
              public.onec_sync_log, public.onec_catalog, public.onec_balance, public.onec_ingest_auth,
              public.onec_products_overview, public.onec_v_ombor_qoldiq, public.onec_v_kontragentlar,
              public.onec_v_hamkorlar, public.onec_v_dillerlar, public.onec_v_umumiy from anon, authenticated;
grant all on public.onec_products, public.onec_stock, public.onec_receipts, public.onec_receipt_items,
             public.onec_sync_log, public.onec_catalog, public.onec_balance to service_role;
grant select on public.onec_products_overview, public.onec_v_ombor_qoldiq, public.onec_v_kontragentlar,
                public.onec_v_hamkorlar, public.onec_v_dillerlar, public.onec_v_umumiy to service_role;

-- ═══ B. Tahrirlar navbati: POWERFUL → 1C (ism, telefon, manzil, mas'ul shaxs, izoh) ═══
-- POWERFUL serveri 1C ga to'g'ridan-to'g'ri yeta olmaydi (1C mahalliy tarmoqda). Shuning uchun:
-- xodim tahriri → onec_edit_queue (pending) → mahalliy sinx skripti oladi (onec_edits_take) →
-- 1C dagi joriy qiymat old_values bilan bir xilmi tekshiradi (boshqa joyda o'zgargan bo'lsa — 'conflict',
-- ustidan yozilmaydi) → 1C ga PATCH → natija (onec_edit_result) → onec_catalog yangilanadi.
-- Qarz, qoldiq, summalar bu yo'l bilan O'ZGARMAYDI — ular faqat 1C hujjatlaridan hisoblanadi.
create or replace function public._onec_token_ok(p_token text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from onec_ingest_auth
                 where token_sha256 = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex'))
$$;
revoke all on function public._onec_token_ok(text) from public, anon, authenticated;

create table if not exists public.onec_edit_queue (
  id           bigint generated always as identity primary key,
  entity       text not null check (entity in ('Catalog_Контрагентлар', 'Catalog_Хамкорлар', 'Catalog_Омборлар')),
  ref_key      uuid not null,
  changes      jsonb not null check (jsonb_typeof(changes) = 'object'),
  old_values   jsonb not null check (jsonb_typeof(old_values) = 'object'),
  status       text not null default 'pending' check (status in ('pending', 'sending', 'done', 'error', 'conflict')),
  error        text,
  attempts     int not null default 0,
  staff_id     bigint,
  staff_name   text,
  created_at   timestamptz not null default now(),
  taken_at     timestamptz,
  processed_at timestamptz
);
create index if not exists idx_onec_edit_queue_status on public.onec_edit_queue (status, id);
create index if not exists idx_onec_edit_queue_ref on public.onec_edit_queue (entity, ref_key, id desc);
-- Bitta yozuvda bir vaqtda faqat bitta ochiq tahrir (ikki xodim bir-birining ustidan yozmasin)
create unique index if not exists uq_onec_edit_queue_open on public.onec_edit_queue (entity, ref_key)
  where status in ('pending', 'sending');
alter table public.onec_edit_queue enable row level security;
revoke all on public.onec_edit_queue from anon, authenticated;
grant all on public.onec_edit_queue to service_role;

-- Skript: navbatdan olish (10 daqiqadan beri 'sending'da qolib ketganlari ham qayta olinadi)
create or replace function public.onec_edits_take(p_token text, p_limit int default 20)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
  if not _onec_token_ok(p_token) then raise exception 'onec_edits_take: token noto''g''ri' using errcode = '28000'; end if;
  with picked as (
    select id from onec_edit_queue
    where status = 'pending' or (status = 'sending' and taken_at < now() - interval '10 minutes')
    order by id limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update skip locked
  ), upd as (
    update onec_edit_queue q set status = 'sending', taken_at = now(), attempts = q.attempts + 1
    from picked where q.id = picked.id
    returning q.id, q.entity, q.ref_key, q.changes, q.old_values, q.attempts
  )
  select coalesce(jsonb_agg(to_jsonb(upd) order by id), '[]'::jsonb) into v from upd;
  return v;
end $$;

-- Skript: natija. done — 1C dan qayta o'qilgan yozuv (p_raw) bilan onec_catalog darhol yangilanadi.
create or replace function public.onec_edit_result(p_token text, p_id bigint, p_status text, p_error text default null, p_raw jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare q onec_edit_queue; v_raw jsonb;
begin
  if not _onec_token_ok(p_token) then raise exception 'onec_edit_result: token noto''g''ri' using errcode = '28000'; end if;
  if p_status not in ('done', 'error', 'conflict', 'pending') then raise exception 'onec_edit_result: holat noto''g''ri %', p_status; end if;
  update onec_edit_queue set status = p_status, error = left(p_error, 2000),
         processed_at = case when p_status = 'pending' then null else now() end
  where id = p_id and status = 'sending' returning * into q;
  if q.id is null then return jsonb_build_object('ok', false, 'reason', 'not_sending'); end if;
  if p_status = 'done' and jsonb_typeof(p_raw) = 'object' and _onec_uuid(p_raw->>'Ref_Key') = q.ref_key then
    select jsonb_object_agg(key, value) into v_raw from jsonb_each(p_raw) where key not ilike '%Пароль%' and key not like '%@%';
    update onec_catalog set name = nullif(trim(v_raw->>'Description'), ''), code = nullif(trim(v_raw->>'Code'), ''),
           deletion_mark = coalesce((v_raw->>'DeletionMark')::boolean, deletion_mark), raw = v_raw,
           row_hash = md5(v_raw::text), synced_at = now()
    where entity = q.entity and ref_key = q.ref_key;
  end if;
  return jsonb_build_object('ok', true, 'id', q.id, 'status', q.status);
end $$;

revoke all on function public.onec_edits_take(text, int) from public;
revoke all on function public.onec_edit_result(text, bigint, text, text, jsonb) from public;
grant execute on function public.onec_edits_take(text, int) to anon, authenticated, service_role;
grant execute on function public.onec_edit_result(text, bigint, text, text, jsonb) to anon, authenticated, service_role;

-- Ruxsatlar (hech bir rolga avtomatik berilmaydi — administrator Rollar bo'limida beradi)
insert into public.permissions (key, module, label) values
  ('onec.view', 'onec', '1C maʼlumotlarini koʻrish (dillerlar, kontragentlar, hamkorlar, qarzlar)'),
  ('onec.edit', 'onec', '1C da ism, telefon, manzil va izohni tahrirlash')
on conflict (key) do nothing;
