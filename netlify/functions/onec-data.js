// Netlify Function — 1C MA'LUMOTLARI (61-migratsiya, 2026-11-29).
// 1C dagi dillerlar (omborlar), kontragentlar va biznes hamkorlarni ko'rsatadi; ism, telefon,
// manzil, mas'ul shaxs va izohni tahrirlash so'rovini navbatga (onec_edit_queue) yozadi.
// 1C ga yozishni mahalliy sinx skripti (1c-sync/sync_1c.py) bajaradi: u 1C dagi joriy qiymat
// navbatdagi old_values bilan bir xilligini tekshiradi — boshqa joyda o'zgargan bo'lsa ustidan yozmaydi.
//
// POST { action, ... }
//   summary                               — umumiy ko'rsatkichlar (ombor tannarxi, qarzlar)
//   list    { kind }                      — kind: dillerlar | kontragentlar | hamkorlar
//   edit    { kind, ref, changes }        — changes: { nomi?, telefon?, manzil?, masul_shaxs?, izoh? }
//   edits   {}                            — oxirgi 50 ta tahrir va holati
//   status  {}                            — sinxronizatsiya holati: oxirgi ishga tushishlar, har obyekt soni va vaqti
//   stock   { ombor }                     — bitta ombor (diller) dagi tovarlar qoldig'i va tannarxi
//   sales   { from?, to? }                — 1C savdo hujjatlari (62-migratsiya), sukut — oxirgi 30 kun
//   sale    { ref }                       — bitta savdo hujjatining qatorlari
//
// Xavfsizlik: avtorizatsiya (JWT) + RBAC: ko'rish — onec.view (yoki onec.edit), tahrir — onec.edit.
// Qarz, qoldiq va summalar bu funksiya orqali HECH QACHON o'zgarmaydi — ular 1C hujjatlaridan hisoblanadi.
const { getAdminClient, json, methodGuard, parseBody, requireStaffAuth, serverError, logSecurityEvent } = require('./_lib/supabaseAdmin');

const VIEW_PERMS = ['onec.view', 'onec.edit'];
const EDIT_PERMS = ['onec.edit'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Har tur uchun: 1C obyekti, ko'rinish, tahrirlanadigan maydonlar (POWERFUL nomi → 1C rekvizit nomi)
const KINDS = {
  dillerlar: {
    entity: 'Catalog_Омборлар', view: 'onec_v_dillerlar',
    cols: 'kod, nomi, diller_belgisi, foizi, qarzi_usd, haqqi_usd, ombor_tovar_turi, ombor_dona, ombor_tannarx_usd, ref_key',
    order: [['qarzi_usd', false], ['ombor_tannarx_usd', false], ['nomi', true]],
    fields: { nomi: 'Description' },
  },
  kontragentlar: {
    entity: 'Catalog_Контрагентлар', view: 'onec_v_kontragentlar',
    cols: 'kod, nomi, turi, telefon, telefon_nomidan, manzil, masul_shaxs, narx_turi, qarzi_usd, haqqi_usd, izoh, ref_key',
    order: [['qarzi_usd', false], ['haqqi_usd', false], ['nomi', true]],
    fields: { nomi: 'Description', telefon: 'Телефони', manzil: 'Манзили', masul_shaxs: 'МасъулШахс', izoh: 'Изох' },
  },
  hamkorlar: {
    entity: 'Catalog_Хамкорлар', view: 'onec_v_hamkorlar',
    cols: 'kod, nomi, telefon, ref_key',
    order: [['nomi', true]],
    fields: { nomi: 'Description', telefon: 'ТелефонРаками' },
  },
};
const LIMITS = { nomi: 100, telefon: 40, manzil: 250, masul_shaxs: 100, izoh: 500 };
const LABELS = { nomi: 'Nomi', telefon: 'Telefon', manzil: 'Manzil', masul_shaxs: "Mas'ul shaxs", izoh: 'Izoh' };

const has = (auth, keys) => auth.isAdmin || keys.some(k => auth.permKeys.has(k));
const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));

// Matn: Unicode NFC, boshqaruv belgilari olib tashlanadi; izohdan tashqari hammasi bitta qatorga
function normText(field, v) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string') return null;
  let s = v.normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  s = field === 'izoh' ? s.replace(/\r\n?/g, '\n').trim() : s.replace(/\s+/g, ' ').trim();
  return s;
}
function validate(field, s) {
  if (s === null) return `${LABELS[field]}: matn bo'lishi kerak`;
  if (field === 'nomi' && !s) return 'Nomi bo\'sh bo\'lmasin';
  if (s.length > LIMITS[field]) return `${LABELS[field]} ${LIMITS[field]} belgidan oshmasin`;
  if (field === 'telefon' && s && !/^[0-9+()\-\s]+$/.test(s)) return "Telefonda faqat raqam, +, (, ), - va bo'sh joy bo'lishi mumkin";
  if (field === 'telefon' && s && (s.replace(/\D/g, '').length < 7 || s.replace(/\D/g, '').length > 15)) return 'Telefon raqami 7–15 ta raqamdan iborat bo\'lsin';
  return null;
}

// PostgREST bir so'rovda ko'pi bilan 1000 qator beradi — sahifama-sahifa yig'amiz
async function fetchAll(build, max = 20000) {
  const out = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
const isMissingTable = (e) => e && (String(e.code) === '42P01' || String(e.code) === 'PGRST205' || /does not exist|Could not find the table/i.test(String(e.message || '')));
async function namesOf(admin, table, keyCol, keys, extra) {
  const map = new Map();
  const list = [...new Set(keys.filter(k => k && UUID_RE.test(k)))];
  for (let i = 0; i < list.length; i += 200) {
    let q = admin.from(table).select(`${keyCol}, name`).in(keyCol, list.slice(i, i + 200));
    if (extra) q = extra(q);
    const { data, error } = await q;
    if (error) throw error;
    for (const r of data || []) map.set(r[keyCol], r.name);
  }
  return map;
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
// Sinx jurnalidagi statistikadan faqat sonlar (mahsulotlar bo'laklari jamlanadi)
function compactStats(st) {
  const out = {};
  for (const [k, v] of Object.entries(st || {})) {
    if (typeof v === 'number' || typeof v === 'string') { out[k] = v; continue; }
    const parts = Array.isArray(v) ? v : [v];
    if (!parts.every(x => x && typeof x === 'object')) continue;
    const agg = {};
    for (const x of parts) for (const f of ['keldi', 'qoshildi', 'yangilandi', 'qatorlar']) if (typeof x[f] === 'number') agg[f] = (agg[f] || 0) + x[f];
    if (parts[0] && typeof parts[0].entity === 'string') agg.entity = parts[0].entity;
    if (Object.keys(agg).length) out[k] = agg;
  }
  return out;
}
// Holat oynasi: har bir 1C obyekti — qayerda saqlanadi va qanday nomlanadi
const STATUS_OBJECTS = [
  ['Mahsulotlar', 'onec_products', null],
  ['Ombor qoldiqlari', 'onec_balance', 'AccumulationRegister_ТоварларХаракатиРегистри'],
  ['Kirim hujjatlari', 'onec_receipts', null],
  ['Savdo hujjatlari', 'onec_sales', null],
  ['Kontragentlar', 'onec_catalog', 'Catalog_Контрагентлар'],
  ['Omborlar va dillerlar', 'onec_catalog', 'Catalog_Омборлар'],
  ['Hamkorlar', 'onec_catalog', 'Catalog_Хамкорлар'],
  ['Kassalar', 'onec_catalog', 'Catalog_Кассалар'],
  ['Kontragentlar qarzi', 'onec_balance', 'AccumulationRegister_КонтрагентларХаракатиРегистри'],
  ['Dillerlar hisobi', 'onec_balance', 'AccumulationRegister_ДиллерларХисоби'],
  ["Yo'ldagi tovarlar", 'onec_balance', 'AccumulationRegister_ЙўлдагиТоварлар'],
];

async function pendingFor(admin, entity) {
  const { data, error } = await admin.from('onec_edit_queue')
    .select('id, ref_key, changes, status, error, created_at, staff_name')
    .eq('entity', entity).in('status', ['pending', 'sending', 'error', 'conflict'])
    .order('id', { ascending: false }).limit(500);
  if (error) throw error;
  const out = {};
  for (const r of data || []) if (!out[r.ref_key]) out[r.ref_key] = r;   // har yozuvga eng oxirgisi
  return out;
}

exports.handler = async (event) => {
  const methodErr = methodGuard(event, ['POST']);
  if (methodErr) return methodErr;
  const body = parseBody(event);
  if (!body || typeof body !== 'object') return json({ error: "Noto'g'ri so'rov formati" }, 400);
  const action = body.action;
  if (!['summary', 'list', 'edit', 'edits', 'status', 'stock', 'sales', 'sale'].includes(action)) return json({ error: "Noma'lum amal" }, 400);

  let admin;
  try { admin = getAdminClient(); }
  catch (e) { return serverError(e, 'onec-data', 'Server sozlanmagan — administratorga murojaat qiling'); }

  const auth = await requireStaffAuth(event, admin, { loadPermissions: true, fn: 'onec-data' });
  if (!auth.ok) return auth.response;
  const need = action === 'edit' ? EDIT_PERMS : VIEW_PERMS;
  if (!has(auth, need)) {
    await logSecurityEvent(admin, auth.staff, 'permission_denied', { need, fn: 'onec-data', action });
    return json({ error: "Bu amal uchun ruxsatingiz yo'q" }, 403);
  }
  const canEdit = has(auth, EDIT_PERMS);

  try {
    if (action === 'summary') {
      const [{ data: sum, error: e1 }, { data: log, error: e2 }] = await Promise.all([
        admin.from('onec_v_umumiy').select('*').maybeSingle(),
        admin.from('onec_sync_log').select('finished_at, status').order('id', { ascending: false }).limit(1),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      const s = sum || {};
      const out = {};
      for (const k of Object.keys(s)) out[k] = k === 'yangilangan' ? s[k] : num(s[k]);
      return json({ ok: true, summary: out, lastSync: (log && log[0]) || null, canEdit });
    }

    if (action === 'list') {
      const K = KINDS[body.kind];
      if (!K) return json({ error: "Noma'lum ro'yxat turi" }, 400);
      let q = admin.from(K.view).select(K.cols).eq('ochirilgan', false);
      for (const [c, asc] of K.order) q = q.order(c, { ascending: asc });
      const [{ data: rows, error }, { data: raws, error: e2 }, pend] = await Promise.all([
        q.range(0, 4999),
        admin.from('onec_catalog').select('ref_key, raw').eq('entity', K.entity).eq('is_folder', false).range(0, 4999),
        pendingFor(admin, K.entity),
      ]);
      if (error) throw error;
      if (e2) throw e2;
      // Tahrir oynasi uchun — 1C dagi asl qiymatlar (ko'rinishdagi telefon nomdan olingan bo'lishi mumkin)
      const rawBy = new Map((raws || []).map(r => [r.ref_key, r.raw || {}]));
      const list = (rows || []).map((r) => {
        const raw = rawBy.get(r.ref_key) || {};
        const edit = {};
        for (const [f, k1c] of Object.entries(K.fields)) edit[f] = typeof raw[k1c] === 'string' ? raw[k1c].trim() : '';
        const o = { ...r, edit };
        for (const k of ['qarzi_usd', 'haqqi_usd', 'ombor_tovar_turi', 'ombor_dona', 'ombor_tannarx_usd', 'foizi']) if (k in o) o[k] = num(o[k]);
        const p = pend[r.ref_key];
        if (p) o.pending = { id: Number(p.id), status: p.status, error: p.error || null, at: p.created_at, by: p.staff_name || null, changes: p.changes };
        return o;
      });
      return json({ ok: true, kind: body.kind, rows: list, fields: Object.keys(K.fields), canEdit });
    }

    if (action === 'status') {
      const objects = await Promise.all(STATUS_OBJECTS.map(async ([label, table, entity]) => {
        let qc = admin.from(table).select('synced_at', { count: 'exact', head: true });
        let ql = admin.from(table).select('synced_at').order('synced_at', { ascending: false }).limit(1);
        if (entity) { qc = qc.eq('entity', entity); ql = ql.eq('entity', entity); }
        const [{ count, error: e1 }, { data, error: e2 }] = await Promise.all([qc, ql]);
        if (isMissingTable(e1) || isMissingTable(e2)) return { label, count: null, last: null, missing: true };
        if (e1) throw e1;
        if (e2) throw e2;
        return { label, count: count || 0, last: (data && data[0] && data[0].synced_at) || null };
      }));
      const [{ data: logs, error: le }, { count: pend, error: pe }] = await Promise.all([
        admin.from('onec_sync_log').select('id, started_at, finished_at, status, stats, error').order('id', { ascending: false }).limit(10),
        admin.from('onec_edit_queue').select('id', { count: 'exact', head: true }).in('status', ['pending', 'sending']),
      ]);
      if (le) throw le;
      if (pe) throw pe;
      const runs = (logs || []).map(r => ({ id: Number(r.id), started: r.started_at, finished: r.finished_at, status: r.status,
        error: r.error ? String(r.error).slice(0, 500) : null, stats: compactStats(r.stats) }));
      const lastAt = objects.reduce((m, o) => (o.last && (!m || o.last > m) ? o.last : m), null);
      return json({ ok: true, runs, objects, lastAt, pendingEdits: pend || 0, canEdit });
    }

    if (action === 'stock') {
      const ombor = String(body.ombor || '');
      if (!UUID_RE.test(ombor)) return json({ error: "Ombor tanlanmagan" }, 400);
      const rows = await fetchAll(() => admin.from('onec_v_ombor_qoldiq')
        .select('kod, tovar, qoldiq, tannarx_usd, birlik_tannarx_usd, tovar_key').eq('ombor_key', ombor).order('tovar', { ascending: true }));
      return json({ ok: true, ombor, rows: rows.map(r => ({ kod: r.kod, tovar: r.tovar, qoldiq: num(r.qoldiq),
        tannarx_usd: num(r.tannarx_usd), birlik_usd: r.birlik_tannarx_usd === null ? null : num(r.birlik_tannarx_usd), ref: r.tovar_key })) });
    }

    if (action === 'sales') {
      const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);   // Toshkent sanasi
      const to = DAY_RE.test(String(body.to || '')) ? body.to : today;
      const from = DAY_RE.test(String(body.from || '')) ? body.from : new Date(Date.parse(to) - 29 * 864e5).toISOString().slice(0, 10);
      if (from > to) return json({ error: "Boshlanish sanasi tugash sanasidan keyin" }, 400);
      if (Date.parse(to) - Date.parse(from) > 400 * 864e5) return json({ error: "Davr 400 kundan oshmasin" }, 400);
      const end = new Date(Date.parse(to) + 864e5).toISOString().slice(0, 10);
      let rows;
      try {
        rows = await fetchAll(() => admin.from('onec_sales')
          .select('ref_key, doc_number, doc_date, posted, customer_key, warehouse_key, total, items_count')
          .eq('deletion_mark', false).gte('doc_date', from + 'T00:00:00+05:00').lt('doc_date', end + 'T00:00:00+05:00')
          .order('doc_date', { ascending: false }), 5000);
      } catch (e) {
        if (isMissingTable(e)) return json({ ok: true, missing: true, from, to, rows: [], canEdit });
        throw e;
      }
      const [cust, wh] = await Promise.all([
        namesOf(admin, 'onec_catalog', 'ref_key', rows.map(r => r.customer_key), q => q.eq('entity', 'Catalog_Контрагентлар')),
        namesOf(admin, 'onec_catalog', 'ref_key', rows.map(r => r.warehouse_key), q => q.eq('entity', 'Catalog_Омборлар')),
      ]);
      const list = rows.map(r => ({ ref: r.ref_key, raqam: r.doc_number, sana: r.doc_date, otkazilgan: !!r.posted,
        mijoz: cust.get(r.customer_key) || null, ombor: wh.get(r.warehouse_key) || null, summa: num(r.total), qatorlar: r.items_count || 0 }));
      const posted = list.filter(r => r.otkazilgan);
      const byCust = new Map();
      for (const r of posted) { const k = r.mijoz || '—'; byCust.set(k, (byCust.get(k) || 0) + r.summa); }
      const top = [...byCust.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([nomi, summa]) => ({ nomi, summa: Math.round(summa * 100) / 100 }));
      const jami = Math.round(posted.reduce((a, r) => a + r.summa, 0) * 100) / 100;
      return json({ ok: true, from, to, rows: list, jami, soni: posted.length, top, canEdit });
    }

    if (action === 'sale') {
      const ref = String(body.ref || '');
      if (!UUID_RE.test(ref)) return json({ error: "Hujjat identifikatori noto'g'ri" }, 400);
      const { data, error } = await admin.from('onec_sale_items').select('line_no, product_key, qty, price, amount')
        .eq('sale_key', ref).order('line_no', { ascending: true }).limit(1000);
      if (error) { if (isMissingTable(error)) return json({ ok: true, missing: true, items: [] }); throw error; }
      const names = await namesOf(admin, 'onec_products', 'ref_key', (data || []).map(r => r.product_key));
      return json({ ok: true, items: (data || []).map(r => ({ n: r.line_no, tovar: names.get(r.product_key) || null,
        miqdor: num(r.qty), narx: num(r.price), summa: num(r.amount) })) });
    }

    if (action === 'edits') {
      const { data, error } = await admin.from('onec_edit_queue')
        .select('id, entity, ref_key, changes, old_values, status, error, staff_name, created_at, processed_at')
        .order('id', { ascending: false }).limit(50);
      if (error) throw error;
      const keys = [...new Set((data || []).map(r => r.ref_key))];
      const names = new Map();
      if (keys.length) {
        const { data: cs, error: e2 } = await admin.from('onec_catalog').select('ref_key, name').in('ref_key', keys);
        if (e2) throw e2;
        for (const c of cs || []) names.set(c.ref_key, c.name);
      }
      const kindOf = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [v.entity, k]));
      return json({ ok: true, edits: (data || []).map(r => ({ id: Number(r.id), kind: kindOf[r.entity] || null, ref: r.ref_key,
        name: names.get(r.ref_key) || null, changes: r.changes, old: r.old_values, status: r.status, error: r.error || null,
        by: r.staff_name || null, at: r.created_at, doneAt: r.processed_at })) });
    }

    // ── edit ──
    const K = KINDS[body.kind];
    if (!K) return json({ error: "Noma'lum ro'yxat turi" }, 400);
    const ref = String(body.ref || '');
    if (!UUID_RE.test(ref)) return json({ error: "Yozuv identifikatori noto'g'ri" }, 400);
    const ch = body.changes;
    if (!ch || typeof ch !== 'object' || Array.isArray(ch)) return json({ error: "O'zgarishlar ko'rsatilmagan" }, 400);
    const unknown = Object.keys(ch).filter(f => !K.fields[f]);
    if (unknown.length) return json({ error: `Bu maydonni o'zgartirib bo'lmaydi: ${unknown.join(', ')}` }, 400);

    const { data: cat, error: ce } = await admin.from('onec_catalog').select('raw, name, is_folder, deletion_mark')
      .eq('entity', K.entity).eq('ref_key', ref).maybeSingle();
    if (ce) throw ce;
    if (!cat || cat.is_folder) return json({ error: 'Yozuv topilmadi' }, 404);
    if (cat.deletion_mark) return json({ error: "Bu yozuv 1C da o'chirishga belgilangan — tahrirlab bo'lmaydi" }, 409);
    const raw = cat.raw || {};

    const changes = {}, oldValues = {}, human = {};
    for (const [f, v] of Object.entries(ch)) {
      const s = normText(f, v);
      const err = validate(f, s);
      if (err) return json({ error: err, field: f }, 400);
      const k1c = K.fields[f];
      const cur = typeof raw[k1c] === 'string' ? raw[k1c] : '';
      if (s === cur.trim()) continue;   // o'zgarmagan maydon yuborilmaydi
      changes[k1c] = s;
      oldValues[k1c] = cur;
      human[f] = { eski: cur, yangi: s };
    }
    if (!Object.keys(changes).length) return json({ error: "Hech narsa o'zgarmadi" }, 400);

    const { data: ins, error: ie } = await admin.from('onec_edit_queue').insert({
      entity: K.entity, ref_key: ref, changes, old_values: oldValues,
      staff_id: auth.isAdmin ? null : (auth.staff?.id ?? null), staff_name: auth.staff?.name || (auth.isAdmin ? 'Admin' : null),
    }).select('id, status, created_at').single();
    if (ie) {
      if (String(ie.code) === '23505' || /uq_onec_edit_queue_open|duplicate key/i.test(String(ie.message || ''))) {
        return json({ error: "Bu yozuvning oldingi o'zgarishi hali 1C ga yozilmagan — biroz kuting" }, 409);
      }
      throw ie;
    }
    await logSecurityEvent(admin, auth.staff, 'onec_edit', { kind: body.kind, ref, name: cat.name, changes: human, queue_id: ins.id });
    return json({ ok: true, id: Number(ins.id), status: ins.status, at: ins.created_at });
  } catch (e) {
    return serverError(e, 'onec-data', "1C ma'lumotlarini olib bo'lmadi");
  }
};

// v25.2: kuzatuv — so'rovlar cheklovi, xato va sekinlik haqida egasiga xabar (_lib/monitor.js)
exports.handler = require('./_lib/monitor').wrap('onec-data', exports.handler);
