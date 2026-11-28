-- ============================================================================================================
-- 60-MIGRATSIYA (v25.9): HAR KIRIMNING O'Z DOLLAR KURSI - serverda ham. Faqat ASCII. Takror ishga tushirish xavfsiz.
-- Egasi: "kiritilgan kurs partiyada va qarzda muzlab qolsin". Avval server so'mdagi ta'minotchi qarzini va kassadan
-- to'langan so'mni BUGUNGI umumiy kurs bilan o'girardi: 13 000 kursdagi 260 000 so'mlik kirim qarzga 256 000 bo'lib
-- yozilardi (umumiy kurs 12 800 bo'lsa).
--  1) _fw60_krate(p): shu kirim kursi - supplier.rateUsdUzs yoki 1-partiya meta.rateUsdUzs. Faqat 1 000 ... 1 000 000
--     oralig'ida va bugungi kursdan 25% dan ko'p farq qilmasa; aks holda - bugungi kurs (avvalgidek, fail-close).
--  2) Kassa/Bosh kassa to'lovini tekshirish: so'm summa ham bugungi, ham kirim kursida o'giriladi - kattasi olinadi
--     (kassadan chiqqan haqiqiy pul; kurs farqi tufayli to'g'ri kirim rad etilmasin).
--  3) So'mdagi ta'minotchi: qarz AYNAN kirimdagi so'mda (tovar so'mi - to'langan so'm), 56 dagi fw.exact_uzs orqali.
--     Ilova bergan goodsUzs/givenUzs faqat $ qiymat x kirim kursiga mos bo'lsa (0,2%) qabul qilinadi.
-- $ dagi ta'minotchi - o'zgarmaydi. Talab: 27, 44, 56.
-- ============================================================================================================
begin;

create or replace function public._fw60_krate(p jsonb)
 returns numeric
 language plpgsql
 stable
 set search_path = ''
as $$
declare
  v_s numeric;
  v_k numeric;
begin
  v_s := nullif(public._fw_num((select data->'settings'->>'usdUzs' from public.app_data where id = 'main')), 0);
  v_k := public._fw_num(coalesce(p->'supplier'->>'rateUsdUzs', p->'batches'->0->'meta'->>'rateUsdUzs'));
  if v_s is null or v_k is null or v_k < 1000 or v_k > 1000000 or abs(v_k / v_s - 1) > 0.25 then return v_s; end if;
  return v_k;
end;
$$;
revoke all on function public._fw60_krate(jsonb) from public, anon, authenticated;

-- so'mdagi ta'minotchi uchun aniq so'm qarz (keyingi _supp_debt_move chaqiruvi uni oladi va tozalaydi)
create or replace function public._fw60_exact(p_filial text, p_supp bigint, p jsonb, p_goods numeric, p_given numeric)
 returns void
 language plpgsql
 set search_path = ''
as $$
declare
  v_cur text;
  v_k numeric;
  v_g numeric;
  v_p numeric;
  v_c numeric;
begin
  perform set_config('fw.exact_uzs', '', true);
  if coalesce(p_goods, 0) - coalesce(p_given, 0) <= 0 then return; end if;
  select currency into v_cur from public.supplier_balances where filial = p_filial and supplier_local_id = p_supp;
  if coalesce(v_cur, 'USD') <> 'UZS' then return; end if;
  v_k := public._fw60_krate(p);
  if coalesce(v_k, 0) < 100 then return; end if;
  v_g := round(p_goods * v_k, 2);
  v_c := public._fw_num(p->'supplier'->>'goodsUzs');
  if v_c is not null and v_c > 0 and abs(v_c - v_g) <= greatest(1, v_g * 0.002) then v_g := v_c; end if;
  v_p := round(coalesce(p_given, 0) * v_k, 2);
  v_c := public._fw_num(p->'supplier'->>'givenUzs');
  if v_c is not null and v_c >= 0 and abs(v_c - v_p) <= greatest(1, v_p * 0.002) then v_p := v_c; end if;
  if v_g - v_p > 0 then perform set_config('fw.exact_uzs', round(v_g - v_p, 0)::text, true); end if;
end;
$$;
revoke all on function public._fw60_exact(text, bigint, jsonb, numeric, numeric) from public, anon, authenticated;

create or replace function public._fw60_patch(p_fn regprocedure, p_pat text, p_rep text, p_done text)
 returns void
 language plpgsql
 set search_path = ''
as $$
declare
  d text;
  n text;
begin
  d := pg_get_functiondef(p_fn);
  if position(p_done in d) > 0 then return; end if;
  n := regexp_replace(d, p_pat, p_rep);
  if n = d then raise exception '60: % ichida kutilgan matn topilmadi: %', p_fn, left(p_pat, 80); end if;
  execute n;
end;
$$;

-- 2) to'lov tekshiruvi: bugungi va kirim kursidagi qiymatning kattasi
select public._fw60_patch('public.stock_debt_op(text, text, text, jsonb, bigint, text)'::regprocedure,
  '(v_paid_rec := v_paid_rec \+ coalesce\(\(select sum\(case when f\.currency = ''USD'' then f\.amount when v_rate is not null then f\.amount / v_rate else 0 end\)\s+from public\.firma_kassa_ledger f where f\.op_type = ''kirim_payment'' and f\.ref_id = v_fkref and v_fkref is not null and f\.reversed_by is null\), 0\);)',
  E'\\1\n        /* 60:krate */ v_paid_rec := greatest(v_paid_rec, coalesce((select sum(case when l.currency = ''USD'' then l.amount else l.amount / public._fw60_krate(p) end)\n          from public.cashbox_ledger l where l.filial = p_filial and l.ref_type = ''kirim'' and l.ref_id = v_ref and l.direction = ''out''), 0)\n          + coalesce((select sum(case when f.currency = ''USD'' then f.amount else f.amount / public._fw60_krate(p) end)\n          from public.firma_kassa_ledger f where f.op_type = ''kirim_payment'' and f.ref_id = v_fkref and v_fkref is not null and f.reversed_by is null), 0));',
  '60:krate');

-- 3) so'mdagi ta'minotchi - aniq so'm qarz
select public._fw60_patch('public.stock_debt_op(text, text, text, jsonb, bigint, text)'::regprocedure,
  '(perform public\._supp_debt_move\(p_filial, v_supp, v_goods - v_given, v_given, case when v_reason = ''kirim'' then ''clamp'' else ''strict'' end,)',
  E'perform public._fw60_exact(p_filial, v_supp, p, v_goods, v_given); /* 60:exact */\n      \\1',
  '60:exact');

drop function public._fw60_patch(regprocedure, text, text, text);
commit;

-- Tekshiruv: ikkalasi ham true bo'lishi kerak
select position('60:krate' in pg_get_functiondef('public.stock_debt_op(text, text, text, jsonb, bigint, text)'::regprocedure)) > 0 as tolov_kirim_kursida,
       position('60:exact' in pg_get_functiondef('public.stock_debt_op(text, text, text, jsonb, bigint, text)'::regprocedure)) > 0 as qarz_aniq_somda;
