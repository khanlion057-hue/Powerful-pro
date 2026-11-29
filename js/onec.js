// ════════════════════════════════════════════════════════════════════
// 1C BO'LIMI (61-migratsiya, 2026-11-29) — 1C dagi dillerlar, kontragentlar va biznes hamkorlar.
// Ma'lumot: /.netlify/functions/onec-data (onec_* jadvallari; mahalliy sinx skripti 1C dan yangilab turadi).
// Tahrir (ism, telefon, manzil, mas'ul shaxs, izoh) navbatga yoziladi va sinx skripti uni 1C ga yozadi:
// 1C dagi qiymat shu orada boshqa joyda o'zgargan bo'lsa — ustidan yozilmaydi («ziddiyat»).
// Qarz, haqqi, qoldiq va summalar bu yerda O'ZGARMAYDI — ular 1C hujjatlaridan hisoblanadi.
// ════════════════════════════════════════════════════════════════════
// v25.10 (62): Sozlamalar (sinx holati), Asosiy ombor (har ombor/diller qoldig'i), Savdo (1C sotuv hujjatlari)
const OC = { tab: 'ombor', q: '', f: '', data: {}, sum: null, loading: {}, err: {}, canEdit: false, edits: null,
  ombor: '', stock: {}, status: null, sales: null, salesKey: '', period: '30', open: {}, items: {} };
const OC_TABS = [['sozlamalar', 'Sozlamalar', 'settings'], ['ombor', 'Asosiy ombor', 'store'], ['dillerlar', 'Dillerlar', 'truck'],
  ['savdo', 'Savdo', 'cart'], ['kontragentlar', 'Kontragentlar', 'people'], ['hamkorlar', 'Hamkorlar', 'money']];
const OC_SEARCH_PH = { ombor: 'Tovar nomi yoki kodi', savdo: 'Mijoz, ombor yoki hujjat raqami', dillerlar: 'Diller yoki ombor nomi',
  kontragentlar: 'Ism yoki telefon boʻyicha qidiring', hamkorlar: 'Ism yoki telefon boʻyicha qidiring' };
const OC_FIELD_LABELS = { nomi: 'Nomi', telefon: 'Telefon', manzil: 'Manzil', masul_shaxs: "Masʼul shaxs", izoh: 'Izoh' };
const OC_1C_KEYS = { nomi: 'Description', telefon: ['Телефони', 'ТелефонРаками'], manzil: 'Манзили', masul_shaxs: 'МасъулШахс', izoh: 'Изох' };

async function _ocCall(payload) {
  const r = await authFetch('/.netlify/functions/onec-data', { method: 'POST', body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) { const e = new Error(j.error || 'Server javob bermadi'); e.status = r.status; e.field = j.field; throw e; }
  return j;
}
function ocUsd(v) { return typeof CUR !== 'undefined' && CUR.fmtUsd ? CUR.fmtUsd(+v || 0) : '$' + (+v || 0).toFixed(2); }

async function ocLoad(kind, force) {
  if (OC.loading[kind] || (OC.data[kind] && !force)) return;
  OC.loading[kind] = true; OC.err[kind] = null;
  try {
    const j = await _ocCall({ action: 'list', kind });
    OC.data[kind] = j.rows || []; OC.canEdit = !!j.canEdit;
  } catch (e) { OC.err[kind] = e.message; }
  finally { OC.loading[kind] = false; if (S.page === 'onec') ocRenderBody(); }
}
async function ocLoadSummary(force) {
  if (OC.sum && !force) return;
  try { const j = await _ocCall({ action: 'summary' }); OC.sum = j; OC.canEdit = !!j.canEdit; }
  catch (e) { OC.sum = { error: e.message }; }
  if (S.page === 'onec') ocRenderHead();
}

function pgOnec() {
  const el = document.getElementById('pg-onec'); if (!el) return;
  el.innerHTML = `<div id="oc-head"></div>
    <div class="pm-chips oc-tabs" role="tablist">${OC_TABS.map(([k, l, ic]) =>
      `<button class="pm-chip${OC.tab === k ? ' on' : ''}" role="tab" aria-selected="${OC.tab === k}" style="--c:var(--gold)" onclick="ocTab('${k}')">${ICONF[ic] || ''}<span>${l}</span></button>`).join('')}
      <button class="pm-chip" style="--c:var(--sky)" onclick="ocOpenEdits()">${ICONF.history || ''}<span>Tahrirlar</span></button></div>
    ${OC.tab === 'sozlamalar' ? '' : fwSearch('oc-q', OC_SEARCH_PH[OC.tab] || 'Qidirish', 'ocSearch(this.value)', OC.q)}
    <div id="oc-filters"></div>
    <div id="oc-body"></div>`;
  ocRenderHead(); ocRenderBody();
  ocLoadSummary(); if (['kontragentlar', 'dillerlar', 'hamkorlar'].includes(OC.tab)) ocLoad(OC.tab);
}
function ocTab(k) { OC.tab = k; OC.f = ''; OC.q = ''; pgOnec(); }
let _ocSearchT = null;
function ocSearch(v) { OC.q = String(v || ''); clearTimeout(_ocSearchT); _ocSearchT = setTimeout(ocRenderBody, 120); }
function ocFilter(f) { OC.f = f; ocRenderBody(); }
function ocRefresh() { OC.data = {}; OC.sum = null; OC.stock = {}; OC.status = null; OC.sales = null; OC.items = {}; pgOnec(); }

function ocRenderHead() {
  const h = document.getElementById('oc-head'); if (!h) return;
  const j = OC.sum;
  if (!j) { h.innerHTML = fwHero({ tone: 'gold', label: '1C hisob-kitob', big: '…', cols: [] }); return; }
  if (j.error) { h.innerHTML = `<div class="bs-card"><p class="bs-note tgw-warn">${esc(j.error)}</p></div>`; return; }
  const s = j.summary || {};
  const when = s.yangilangan ? new Date(s.yangilangan).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  h.innerHTML = fwHero({ tone: 'gold', label: '1C: ombordagi tovar (tannarx)', badge: `1C: ${esc(when)}`, big: ocUsd(s.ombor_tannarx_usd),
    cols: [[ocUsd(s.xaridorlar_qarzi_usd), 'Xaridorlar qarzi', 'var(--red)', "ocTab('kontragentlar');ocFilter('xq')"],
           [ocUsd(s.dillerlar_qarzi_usd), 'Dillerlar qarzi', 'var(--red)', "ocTab('dillerlar');ocFilter('q')"],
           [ocUsd((+s.taminotchilar_haqqi_usd || 0) + (+s.boshqalar_haqqi_usd || 0)), 'Biz qarzmiz', 'var(--amber)', "ocTab('kontragentlar');ocFilter('h')"]],
    foot: `<p class="bs-note" style="margin:8px 0 0">Summalar 1C hisobotidagi kabi hisoblanadi va 1C dan avtomatik yangilanadi. Qarz va qoldiq faqat 1C hujjatlari orqali oʻzgaradi.</p>` });
}

function ocRows() {
  const all = OC.data[OC.tab] || [];
  const q = OC.q.trim().toLowerCase(), qd = q.replace(/\D/g, '');
  return all.filter((r) => {
    if (OC.tab === 'kontragentlar') {
      if (OC.f === 'xq' && !(r.turi === 'Xaridor' && r.qarzi_usd > 0)) return false;
      if (OC.f === 'q' && !(r.qarzi_usd > 0)) return false;
      if (OC.f === 'h' && !(r.haqqi_usd > 0)) return false;
      if (['Xaridor', "Ta'minotchi", 'Boshqa shaxs'].includes(OC.f) && r.turi !== OC.f) return false;
      if (OC.f === 'notel' && r.telefon) return false;
    } else if (OC.tab === 'dillerlar') {
      if (OC.f === 'q' && !(r.qarzi_usd > 0)) return false;
      if (OC.f === 'tovar' && !(r.ombor_tannarx_usd > 0)) return false;
      if (OC.f === 'd' && !r.diller_belgisi) return false;
    }
    if (!q) return true;
    return String(r.nomi || '').toLowerCase().includes(q) || (qd.length >= 3 && String(r.telefon || '').replace(/\D/g, '').includes(qd));
  });
}

function ocRenderFilters() {
  const f = document.getElementById('oc-filters'); if (!f) return;
  const all = OC.data[OC.tab] || [];
  const chip = (k, l, c, n) => `<button class="pm-chip${OC.f === k ? ' on' : ''}" style="--c:var(--${c})" onclick="ocFilter('${k}')">${l}<em>${n}</em></button>`;
  if (OC.tab === 'kontragentlar') {
    const n = (fn) => all.filter(fn).length;
    f.innerHTML = `<div class="pm-chips">${chip('', 'Hammasi', 'gold', all.length)}${chip('q', 'Qarzdorlar', 'red', n(r => r.qarzi_usd > 0))}${chip('h', 'Biz qarzmiz', 'amber', n(r => r.haqqi_usd > 0))}`
      + `${chip('Xaridor', 'Xaridorlar', 'sky', n(r => r.turi === 'Xaridor'))}${chip("Ta'minotchi", 'Taʼminotchilar', 'emerald', n(r => r.turi === "Ta'minotchi"))}`
      + `${chip('Boshqa shaxs', 'Boshqalar', 'purple', n(r => r.turi === 'Boshqa shaxs'))}${chip('notel', 'Telefonsiz', 'pink', n(r => !r.telefon))}</div>`;
  } else if (OC.tab === 'dillerlar') {
    f.innerHTML = `<div class="pm-chips">${chip('', 'Hammasi', 'gold', all.length)}${chip('d', 'Diller belgisi', 'sky', all.filter(r => r.diller_belgisi).length)}${chip('q', 'Qarzdorlar', 'red', all.filter(r => r.qarzi_usd > 0).length)}${chip('tovar', 'Tovari bor', 'emerald', all.filter(r => r.ombor_tannarx_usd > 0).length)}</div>`;
  } else if (OC.tab === 'ombor') {
    const wh = ocWarehouses();
    f.innerHTML = wh.length ? `<div class="form-group" style="margin:6px 0 10px"><label class="form-label" for="oc-wh">Ombor yoki diller</label>
      <select class="form-control" id="oc-wh" onchange="ocPickOmbor(this.value)">${wh.map(w => `<option value="${esc(w.ref_key)}"${w.ref_key === OC.ombor ? ' selected' : ''}>${esc(w.nomi)}${w.ombor_tovar_turi ? ` — ${w.ombor_tovar_turi} tur` : ''}</option>`).join('')}</select></div>` : '';
  } else if (OC.tab === 'savdo') {
    const P = [['1', 'Bugun'], ['7', '7 kun'], ['30', '30 kun'], ['oy', 'Bu oy'], ['90', '90 kun'], ['365', '1 yil']];
    f.innerHTML = `<div class="pm-chips">${P.map(([k, l]) => `<button class="pm-chip${OC.period === k ? ' on' : ''}" style="--c:var(--gold)" onclick="ocPeriod('${k}')">${l}</button>`).join('')}</div>`;
  } else f.innerHTML = '';
}

function ocPendingBadge(p) {
  if (!p) return '';
  const m = { pending: ['sky', 'hourglass', '1C ga yozilmoqda…'], sending: ['sky', 'hourglass', '1C ga yozilmoqda…'],
    error: ['red', 'warning', '1C ga yozilmadi'], conflict: ['amber', 'warning', '1C da boshqacha oʻzgargan'] }[p.status];
  if (!m) return '';
  return `<p class="hm-pend" style="color:var(--${m[0]})">${ICONF[m[1]] || ''}<span>${m[2]}${p.error ? ` — ${esc(p.error)}` : ''}</span></p>`;
}

function ocRenderBody() {
  ocRenderFilters();
  const b = document.getElementById('oc-body'); if (!b) return;
  if (OC.tab === 'sozlamalar') return ocRenderStatus(b);
  if (OC.tab === 'ombor') return ocRenderOmbor(b);
  if (OC.tab === 'savdo') return ocRenderSavdo(b);
  const kind = OC.tab;
  if (OC.err[kind]) { b.innerHTML = `<div class="bs-card"><p class="bs-note tgw-warn">${esc(OC.err[kind])}</p><button class="fw-btn" onclick="ocLoad('${kind}',true)">Qayta urinish</button></div>`; return; }
  if (!OC.data[kind]) { b.innerHTML = `<div class="fr-empty">Yuklanmoqda…</div>`; ocLoad(kind); return; }
  const rows = ocRows();
  if (!rows.length) { b.innerHTML = fwEmpty('search', 'Hech narsa topilmadi', OC.q ? 'Qidiruvni oʻzgartirib koʻring.' : ''); return; }
  const shown = rows.slice(0, 300);
  b.innerHTML = `<div class="fw-list">${shown.map(r => ocCard(kind, r)).join('')}</div>`
    + (rows.length > shown.length ? `<p class="bs-note">Yana ${rows.length - shown.length} ta — qidiruv bilan toraytiring.</p>` : '');
}

function ocCard(kind, r) {
  const ref = escJsAttr(r.ref_key);
  const edit = OC.canEdit ? `<button class="fw-btn" onclick="ocOpenEdit('${kind}','${ref}')">${ICONF.edit || ''}<span>Tahrir</span></button>` : '';
  const tel = r.telefon ? `<a class="fw-btn" href="tel:${esc(String(r.telefon).replace(/[^\d+]/g, ''))}">${ICONF.phone || ''}<span>Qoʻngʻiroq</span></a>` : '';
  if (kind === 'dillerlar') {
    return `<article class="fw-pc">
      <span class="fw-av" style="--c:var(--${r.qarzi_usd > 0 ? 'red' : 'gold'})">${fwInitials(r.nomi)}</span>
      <div class="fw-pc-m"><b>${esc(r.nomi)}</b><small>${r.diller_belgisi ? 'Diller' : 'Ombor'} · kod ${esc(r.kod || '—')}</small>
        <small>Tovar: ${r.ombor_tovar_turi || 0} tur, ${(+r.ombor_dona || 0).toLocaleString('ru-RU')} dona · tannarx ${ocUsd(r.ombor_tannarx_usd)}</small></div>
      <div class="fw-pc-v">${r.qarzi_usd > 0 ? `<b style="color:var(--red)">${ocUsd(r.qarzi_usd)}</b><small>qarzi</small>` : r.haqqi_usd > 0 ? `<b style="color:var(--amber)">${ocUsd(r.haqqi_usd)}</b><small>haqqi</small>` : `<b>—</b><small>hisob 0</small>`}</div>
      ${ocPendingBadge(r.pending)}
      <div class="fw-pc-a">${r.ombor_tovar_turi ? `<button class="fw-btn" onclick="ocShowStock('${ref}')">${ICONF.inventory || ''}<span>Tovarlari</span></button>` : ''}${edit}</div>
    </article>`;
  }
  const sub = kind === 'kontragentlar'
    ? `${esc(r.turi || '')}${r.telefon ? ` · ${esc(r.telefon)}${r.telefon_nomidan ? ' <em title="Telefon 1C da alohida maydonda yoʻq — nomdan olindi">(nomdan)</em>' : ''}` : ' · telefon yoʻq'}`
    : (r.telefon ? esc(r.telefon) : 'telefon yoʻq');
  const extra = kind === 'kontragentlar' && (r.manzil || r.masul_shaxs) ? `<small>${esc([r.manzil, r.masul_shaxs].filter(Boolean).join(' · '))}</small>` : '';
  const val = kind === 'kontragentlar'
    ? (r.qarzi_usd > 0 ? `<b style="color:var(--red)">${ocUsd(r.qarzi_usd)}</b><small>qarzi</small>` : r.haqqi_usd > 0 ? `<b style="color:var(--amber)">${ocUsd(r.haqqi_usd)}</b><small>haqqi</small>` : `<b>—</b><small>hisob 0</small>`)
    : '';
  return `<article class="fw-pc">
    <span class="fw-av" style="--c:var(--${fwToneOf(r.ref_key)})">${fwInitials(r.nomi)}</span>
    <div class="fw-pc-m"><b>${esc(r.nomi)}</b><small>${sub}</small>${extra}</div>
    ${val ? `<div class="fw-pc-v">${val}</div>` : ''}
    ${ocPendingBadge(r.pending)}
    ${(edit || tel) ? `<div class="fw-pc-a">${tel}${edit}</div>` : ''}
  </article>`;
}

function ocOpenEdit(kind, ref) {
  const r = (OC.data[kind] || []).find(x => x.ref_key === ref); if (!r) return;
  if (r.pending && (r.pending.status === 'pending' || r.pending.status === 'sending')) { toast('Oldingi oʻzgarish hali 1C ga yozilmagan — biroz kuting', 'warning'); return; }
  const fields = Object.keys(r.edit || {});
  const inp = (f) => {
    const v = r.edit[f] || '';
    const ph = f === 'telefon' && !v && r.telefon ? `Nomda: ${r.telefon}` : '';
    return `<div class="form-group"><label class="form-label" for="oc-e-${f}">${OC_FIELD_LABELS[f]}</label>${f === 'izoh'
      ? `<textarea class="form-control" id="oc-e-${f}" rows="3" maxlength="500">${esc(v)}</textarea>`
      : `<input class="form-control" id="oc-e-${f}" ${f === 'telefon' ? 'type="tel" inputmode="tel"' : 'type="text"'} maxlength="${f === 'telefon' ? 40 : f === 'manzil' ? 250 : 100}" value="${esc(v)}" placeholder="${esc(ph)}">`}</div>`;
  };
  modal(`
    <div class="modal-header"><div class="modal-title">${ICONF.edit || ''} ${esc(r.nomi)}</div><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body">
      ${fields.map(inp).join('')}
      <p class="bs-note">Oʻzgarish 1C ga yoziladi (bir necha daqiqada). Agar shu orada 1C da kimdir shu maydonni oʻzgartirgan boʻlsa — ustidan yozilmaydi, sizga xabar chiqadi. Qarz va summalar bu yerda oʻzgarmaydi.</p>
      <p class="bs-note tgw-warn" id="oc-e-err" hidden></p>
    </div>
    <div class="modal-footer"><button class="btn btn-ghost" onclick="closeModal()">Bekor qilish</button><button class="btn btn-success" id="oc-e-save" onclick="ocSaveEdit('${kind}','${escJsAttr(ref)}')">Saqlash</button></div>`);
}

async function ocSaveEdit(kind, ref) {
  const r = (OC.data[kind] || []).find(x => x.ref_key === ref); if (!r) return;
  const changes = {};
  for (const f of Object.keys(r.edit || {})) {
    const el = document.getElementById('oc-e-' + f); if (!el) continue;
    const v = el.value.trim();
    if (v !== (r.edit[f] || '')) changes[f] = v;
  }
  const errEl = document.getElementById('oc-e-err');
  if (!Object.keys(changes).length) { toast('Hech narsa oʻzgarmadi', 'warning'); return; }
  const btn = document.getElementById('oc-e-save');
  if (btn) { btn.disabled = true; btn.textContent = 'Saqlanmoqda…'; }
  try {
    const j = await _ocCall({ action: 'edit', kind, ref, changes });
    r.pending = { id: j.id, status: 'pending', at: j.at, changes };
    closeModal();
    toast('✅ Saqlandi — 1C ga yozilmoqda');
    if (S.page === 'onec') ocRenderBody();
  } catch (e) {
    if (errEl) { errEl.textContent = e.message; errEl.hidden = false; }
    else toast(e.message, 'error');
    if (e.field) { const f = document.getElementById('oc-e-' + e.field); if (f) f.focus(); }
    if (btn) { btn.disabled = false; btn.textContent = 'Saqlash'; }
  }
}

async function ocOpenEdits() {
  modal(`<div class="modal-header"><div class="modal-title">${ICONF.history || ''} 1C ga yuborilgan tahrirlar</div><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body" id="oc-edits"><div class="fr-empty">Yuklanmoqda…</div></div>`);
  let j;
  try { j = await _ocCall({ action: 'edits' }); }
  catch (e) { const b = document.getElementById('oc-edits'); if (b) b.innerHTML = `<p class="bs-note tgw-warn">${esc(e.message)}</p>`; return; }
  const b = document.getElementById('oc-edits'); if (!b) return;
  const st = { pending: ['sky', 'Navbatda'], sending: ['sky', '1C ga yozilmoqda'], done: ['emerald', '1C ga yozildi'], error: ['red', 'Xato'], conflict: ['amber', 'Ziddiyat'] };
  const names = { Description: 'Nomi', 'Телефони': 'Telefon', 'ТелефонРаками': 'Telefon', 'Манзили': 'Manzil', 'МасъулШахс': 'Masʼul shaxs', 'Изох': 'Izoh' };
  b.innerHTML = (j.edits || []).length ? `<div class="fw-list">${j.edits.map(e => `<article class="fw-pc">
      <div class="fw-pc-m"><b>${esc(e.name || '—')}</b>
        <small>${esc(e.by || '')} · ${esc(new Date(e.at).toLocaleString('uz-UZ'))}</small>
        ${Object.entries(e.changes || {}).map(([k, v]) => `<small>${esc(names[k] || k)}: <s>${esc((e.old || {})[k] || '—')}</s> → <b>${esc(v || '—')}</b></small>`).join('')}
        ${e.error ? `<small style="color:var(--red)">${esc(e.error)}</small>` : ''}</div>
      <div class="fw-pc-v"><b style="color:var(--${(st[e.status] || ['gold'])[0]})">${(st[e.status] || [0, e.status])[1]}</b></div>
    </article>`).join('')}</div>` : fwEmpty('history', 'Hali tahrir yoʻq', '');
}

// ════════════════════════════════════════════════════════════════════
// v25.10 (62): Sozlamalar · Asosiy ombor · Savdo
// ════════════════════════════════════════════════════════════════════
const ocNum = (v, d = 0) => (+v || 0).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
function ocWhen(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function ocAgo(iso) {
  if (!iso) return '';
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 60) return `${m} daqiqa oldin`;
  if (m < 48 * 60) return `${Math.round(m / 60)} soat oldin`;
  return `${Math.round(m / 1440)} kun oldin`;
}

// ── Sozlamalar: 1C bilan bog'lanish holati ──
async function ocLoadStatus(force) {
  if (OC.loading.status || (OC.status && !force)) return;
  OC.loading.status = true; OC.err.status = null;
  try { OC.status = await _ocCall({ action: 'status' }); }
  catch (e) { OC.err.status = e.message; }
  finally { OC.loading.status = false; if (S.page === 'onec' && OC.tab === 'sozlamalar') ocRenderBody(); }
}
function ocRenderStatus(b) {
  if (OC.err.status) { b.innerHTML = `<div class="bs-card"><p class="bs-note tgw-warn">${esc(OC.err.status)}</p><button class="fw-btn" onclick="ocLoadStatus(true)">Qayta urinish</button></div>`; return; }
  const j = OC.status;
  if (!j) { b.innerHTML = `<div class="fr-empty">Yuklanmoqda…</div>`; ocLoadStatus(); return; }
  const last = j.runs && j.runs[0];
  const stale = !j.lastAt || (Date.now() - Date.parse(j.lastAt)) > 3 * 3600e3;
  const stTxt = { ok: ['emerald', 'Muvaffaqiyatli'], partial: ['amber', 'Qisman (xato bor)'], error: ['red', 'Xato'] };
  const head = `<div class="bs-card">
      <h3 style="margin:0 0 6px">1C bilan bogʻlanish</h3>
      <p style="margin:0">Oxirgi yangilanish: <b>${esc(ocWhen(j.lastAt))}</b>${j.lastAt ? ` <span class="bs-note">(${esc(ocAgo(j.lastAt))})</span>` : ''}</p>
      ${last ? `<p style="margin:4px 0 0">Oxirgi sinxronizatsiya: <b style="color:var(--${(stTxt[last.status] || ['gold'])[0]})">${(stTxt[last.status] || [0, esc(last.status)])[1]}</b>${last.stats && last.stats.manba ? ` · ${esc(last.stats.manba)}` : ''}</p>` : ''}
      ${j.pendingEdits ? `<p style="margin:4px 0 0">1C ga yozilishini kutayotgan tahrirlar: <b>${j.pendingEdits}</b></p>` : ''}
      ${stale ? `<p class="bs-note tgw-warn" style="margin:10px 0 0"><span style="display:inline-block;width:16px;height:16px;vertical-align:-3px">${ICONF.warning || ''}</span> 1C dan avtomatik yangilanish ishlamayapti. Bu yerdagi raqamlar ${esc(ocWhen(j.lastAt))} holatida.
        1C ulangan kompyuterda <b>tools/1c-sync</b> papkasidagi <b>3-ishga-tushirish.bat</b> (bir marta) va <b>4-avtomatik-yoqish.bat</b> (har 15 daqiqa) ni ishga tushiring.</p>` : ''}
      <div class="fw-pc-a" style="margin-top:10px"><button class="fw-btn" onclick="ocRefresh()">${ICONF.swap || ''}<span>Yangilash</span></button></div>
    </div>`;
  const objs = `<div class="bs-card"><h3 style="margin:0 0 8px">1C dan kelgan maʼlumotlar</h3><div class="fw-list">${(j.objects || []).map(o => `<article class="fw-pc">
      <div class="fw-pc-m"><b>${esc(o.label)}</b><small>${o.missing ? 'Hali ulanmagan (62-migratsiya kerak)' : o.last ? `Yangilangan: ${esc(ocWhen(o.last))}` : 'Hali kelmagan'}</small></div>
      <div class="fw-pc-v"><b${o.missing || !o.count ? ' style="color:var(--amber)"' : ''}>${o.missing ? '—' : ocNum(o.count)}</b><small>ta</small></div>
    </article>`).join('')}</div></div>`;
  const runs = (j.runs || []).length ? `<div class="bs-card"><h3 style="margin:0 0 8px">Oxirgi sinxronizatsiyalar</h3><div class="fw-list">${j.runs.map(r => {
      const parts = Object.entries(r.stats || {}).filter(([, v]) => v && typeof v === 'object' && 'keldi' in v)
        .map(([k, v]) => `${esc(k)}: ${ocNum(v.keldi)}${v.qoshildi ? ` (+${ocNum(v.qoshildi)})` : ''}`).join(' · ');
      return `<article class="fw-pc"><div class="fw-pc-m"><b>${esc(ocWhen(r.finished || r.started))}</b>${parts ? `<small>${parts}</small>` : ''}
        ${r.error ? `<small style="color:var(--red)">${esc(r.error)}</small>` : ''}</div>
        <div class="fw-pc-v"><b style="color:var(--${(stTxt[r.status] || ['gold'])[0]})">${(stTxt[r.status] || [0, esc(r.status)])[1]}</b>${r.stats && r.stats.davomiylik_sek ? `<small>${r.stats.davomiylik_sek} s</small>` : ''}</div></article>`;
    }).join('')}</div></div>` : '';
  const howto = `<div class="bs-card"><h3 style="margin:0 0 6px">Qanday ishlaydi</h3>
      <p class="bs-note" style="margin:0">1C ulangan kompyuterdagi sinx dasturi (tools/1c-sync) har 15 daqiqada 1C dan mahsulot, qoldiq, kirim, savdo, kontragent va dillerlarni oʻqib, bu yerga yuboradi.
      1C manzili, login va paroli faqat oʻsha kompyuterdagi <b>.env</b> faylida saqlanadi — bu yerda koʻrinmaydi va saqlanmaydi.
      Bu boʻlim faqat 1C nusxasi: POWERFUL ombori, kassasi va qarzlariga taʼsir qilmaydi.</p></div>`;
  b.innerHTML = head + objs + runs + howto;
}

// ── Asosiy ombor: tanlangan ombor (sukut — «Асосий омбори») qoldig'i ──
function ocWarehouses() {
  return (OC.data.dillerlar || []).slice().sort((a, b) => (b.ombor_tannarx_usd || 0) - (a.ombor_tannarx_usd || 0));
}
function ocDefaultOmbor() {
  const wh = ocWarehouses();
  const main = wh.find(w => /асосий|asosiy|основн|главн|бош омбор/i.test(String(w.nomi || ''))) || wh.find(w => !w.diller_belgisi) || wh[0];
  return main ? main.ref_key : '';
}
async function ocLoadStock(key, force) {
  if (!key || OC.loading['st:' + key] || (OC.stock[key] && !force)) return;
  OC.loading['st:' + key] = true; OC.err['st:' + key] = null;
  try { const j = await _ocCall({ action: 'stock', ombor: key }); OC.stock[key] = j.rows || []; }
  catch (e) { OC.err['st:' + key] = e.message; }
  finally { OC.loading['st:' + key] = false; if (S.page === 'onec' && OC.tab === 'ombor') ocRenderBody(); }
}
function ocPickOmbor(key) { OC.ombor = key; OC.q = ''; const q = document.getElementById('oc-q'); if (q) q.value = ''; ocRenderBody(); }
function ocShowStock(key) { OC.ombor = key; ocTab('ombor'); }
function ocRenderOmbor(b) {
  if (OC.err.dillerlar) { b.innerHTML = `<div class="bs-card"><p class="bs-note tgw-warn">${esc(OC.err.dillerlar)}</p><button class="fw-btn" onclick="ocLoad('dillerlar',true)">Qayta urinish</button></div>`; return; }
  if (!OC.data.dillerlar) { b.innerHTML = `<div class="fr-empty">Yuklanmoqda…</div>`; ocLoad('dillerlar'); return; }
  if (!OC.ombor) { OC.ombor = ocDefaultOmbor(); if (OC.ombor) { ocRenderFilters(); } }
  const w = ocWarehouses().find(x => x.ref_key === OC.ombor);
  if (!w) { b.innerHTML = fwEmpty('store', 'Ombor topilmadi', '1C dan omborlar hali kelmagan.'); return; }
  const k = 'st:' + w.ref_key;
  const top = fwHero({ tone: 'gold', label: esc(w.nomi) + (w.diller_belgisi ? ' · diller' : ''), big: ocUsd(w.ombor_tannarx_usd),
    cols: [[ocNum(w.ombor_tovar_turi), 'tovar turi'], [ocNum(w.ombor_dona, 0), 'dona'],
           [w.qarzi_usd > 0 ? ocUsd(w.qarzi_usd) : w.haqqi_usd > 0 ? ocUsd(w.haqqi_usd) : '—', w.qarzi_usd > 0 ? 'qarzi' : w.haqqi_usd > 0 ? 'haqqi' : 'hisob 0', w.qarzi_usd > 0 ? 'var(--red)' : '']],
    foot: `<p class="bs-note" style="margin:8px 0 0">Tannarx 1C dagi kabi ($). Qoldiq faqat 1C hujjatlari orqali oʻzgaradi.</p>` });
  if (OC.err[k]) { b.innerHTML = top + `<div class="bs-card"><p class="bs-note tgw-warn">${esc(OC.err[k])}</p><button class="fw-btn" onclick="ocLoadStock('${escJsAttr(w.ref_key)}',true)">Qayta urinish</button></div>`; return; }
  const rows = OC.stock[w.ref_key];
  if (!rows) { b.innerHTML = top + `<div class="fr-empty">Yuklanmoqda…</div>`; ocLoadStock(w.ref_key); return; }
  const q = OC.q.trim().toLowerCase();
  const list = rows.filter(r => !q || String(r.tovar || '').toLowerCase().includes(q) || String(r.kod || '').toLowerCase().includes(q));
  const shown = list.slice(0, 300);
  b.innerHTML = top + (list.length ? `<div class="fw-list">${shown.map(r => `<article class="fw-pc">
      <div class="fw-pc-m"><b>${esc(r.tovar || '—')}</b><small>kod ${esc(r.kod || '—')}${r.birlik_usd !== null ? ` · dona tannarxi ${ocUsd(r.birlik_usd)}` : ''}</small></div>
      <div class="fw-pc-v"><b${r.qoldiq < 0 ? ' style="color:var(--red)"' : ''}>${ocNum(r.qoldiq, r.qoldiq % 1 ? 2 : 0)}</b><small>${ocUsd(r.tannarx_usd)}</small></div>
    </article>`).join('')}</div>` + (list.length > shown.length ? `<p class="bs-note">Yana ${list.length - shown.length} ta — qidiruv bilan toraytiring.</p>` : '')
    : fwEmpty('search', q ? 'Hech narsa topilmadi' : 'Bu omborda tovar yoʻq', q ? 'Qidiruvni oʻzgartirib koʻring.' : ''));
}

// ── Savdo: 1C sotuv hujjatlari ──
function ocRange(p) {
  const d = new Date(Date.now() + 5 * 3600e3), to = d.toISOString().slice(0, 10);
  if (p === 'oy') return { from: to.slice(0, 8) + '01', to };
  return { from: new Date(Date.parse(to) - (Math.max(1, +p || 30) - 1) * 864e5).toISOString().slice(0, 10), to };
}
function ocPeriod(p) { OC.period = p; OC.sales = null; ocRenderBody(); }
async function ocLoadSales(force) {
  const r = ocRange(OC.period), key = r.from + '|' + r.to;
  if (OC.loading.sales || (OC.sales && OC.salesKey === key && !force)) return;
  OC.loading.sales = true; OC.err.sales = null;
  try { OC.sales = await _ocCall({ action: 'sales', from: r.from, to: r.to }); OC.salesKey = key; }
  catch (e) { OC.err.sales = e.message; }
  finally { OC.loading.sales = false; if (S.page === 'onec' && OC.tab === 'savdo') ocRenderBody(); }
}
async function ocToggleSale(ref) {
  OC.open[ref] = !OC.open[ref]; ocRenderBody();
  if (OC.open[ref] && !OC.items[ref]) {
    try { const j = await _ocCall({ action: 'sale', ref }); OC.items[ref] = j.items || []; }
    catch (e) { OC.items[ref] = { error: e.message }; }
    if (S.page === 'onec' && OC.tab === 'savdo') ocRenderBody();
  }
}
function ocRenderSavdo(b) {
  if (OC.err.sales) { b.innerHTML = `<div class="bs-card"><p class="bs-note tgw-warn">${esc(OC.err.sales)}</p><button class="fw-btn" onclick="ocLoadSales(true)">Qayta urinish</button></div>`; return; }
  const j = OC.sales;
  if (!j) { b.innerHTML = `<div class="fr-empty">Yuklanmoqda…</div>`; ocLoadSales(); return; }
  if (j.missing) {
    b.innerHTML = `<div class="bs-card"><h3 style="margin:0 0 6px">Savdo hali 1C dan kelmagan</h3>
      <p class="bs-note" style="margin:0">1C savdo hujjatlarini koʻrsatish uchun: (1) Supabase'da <b>supabase-migration-62-1c-savdo.sql</b> qoʻllanadi;
      (2) 1C ulangan kompyuterdagi sinx dasturi yangilanadi (tools/1c-sync). Shundan keyin savdo har 15 daqiqada shu yerda koʻrinadi.</p></div>`;
    return;
  }
  const q = OC.q.trim().toLowerCase();
  const rows = (j.rows || []).filter(r => !q || [r.mijoz, r.ombor, r.raqam].some(x => String(x || '').toLowerCase().includes(q)));
  const top = fwHero({ tone: 'emerald', label: `Savdo · ${esc(j.from)} — ${esc(j.to)}`, big: ocUsd(j.jami),
    cols: [[ocNum(j.soni), 'hujjat'], [j.soni ? ocUsd(j.jami / j.soni) : '—', 'oʻrtacha'], [j.top && j.top[0] ? esc(j.top[0].nomi) : '—', 'eng koʻp olgan']],
    foot: `<p class="bs-note" style="margin:8px 0 0">Faqat oʻtkazilgan (проведён) hujjatlar hisoblanadi. Summa 1C hujjatidagi kabi.</p>` });
  const shown = rows.slice(0, 300);
  b.innerHTML = top + (rows.length ? `<div class="fw-list">${shown.map(r => {
      const ref = escJsAttr(r.ref), it = OC.items[r.ref];
      const body = !OC.open[r.ref] ? '' : !it ? `<div class="fr-empty">Yuklanmoqda…</div>`
        : it.error ? `<p class="bs-note tgw-warn">${esc(it.error)}</p>`
        : `<div style="grid-area:a">${it.map(x => `<p style="margin:2px 0;display:flex;gap:8px;justify-content:space-between"><span>${x.n}. ${esc(x.tovar || '—')} · ${ocNum(x.miqdor, x.miqdor % 1 ? 2 : 0)} × ${ocUsd(x.narx)}</span><b>${ocUsd(x.summa)}</b></p>`).join('') || '<p class="bs-note">Qator yoʻq</p>'}</div>`;
      return `<article class="fw-pc" role="button" tabindex="0" onclick="ocToggleSale('${ref}')">
        <span class="fw-av" style="--c:var(--${fwToneOf(r.mijoz || r.ref)})">${fwInitials(r.mijoz || '?')}</span>
        <div class="fw-pc-m"><b>${esc(r.mijoz || 'Mijoz koʻrsatilmagan')}</b><small>№ ${esc(r.raqam || '—')} · ${esc(ocWhen(r.sana))}${r.ombor ? ` · ${esc(r.ombor)}` : ''}</small>
          ${r.otkazilgan ? '' : '<small style="color:var(--amber)">Oʻtkazilmagan</small>'}</div>
        <div class="fw-pc-v"><b>${ocUsd(r.summa)}</b><small>${r.qatorlar} qator</small></div>
        ${body}
      </article>`;
    }).join('')}</div>` + (rows.length > shown.length ? `<p class="bs-note">Yana ${rows.length - shown.length} ta — davrni qisqartiring yoki qidiring.</p>` : '')
    : fwEmpty('cart', q ? 'Hech narsa topilmadi' : 'Bu davrda savdo yoʻq', q ? 'Qidiruvni oʻzgartirib koʻring.' : 'Boshqa davrni tanlang.'));
}
