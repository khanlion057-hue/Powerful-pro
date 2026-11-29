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
  if (!['summary', 'list', 'edit', 'edits'].includes(action)) return json({ error: "Noma'lum amal" }, 400);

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
