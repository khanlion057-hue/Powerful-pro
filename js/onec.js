// ════════════════════════════════════════════════════════════════════
// 1C BO'LIMI (61-migratsiya, 2026-11-29) — 1C dagi dillerlar, kontragentlar va biznes hamkorlar.
// Ma'lumot: /.netlify/functions/onec-data (onec_* jadvallari; mahalliy sinx skripti 1C dan yangilab turadi).
// Tahrir (ism, telefon, manzil, mas'ul shaxs, izoh) navbatga yoziladi va sinx skripti uni 1C ga yozadi:
// 1C dagi qiymat shu orada boshqa joyda o'zgargan bo'lsa — ustidan yozilmaydi («ziddiyat»).
// Qarz, haqqi, qoldiq va summalar bu yerda O'ZGARMAYDI — ular 1C hujjatlaridan hisoblanadi.
// ════════════════════════════════════════════════════════════════════
const OC = { tab: 'kontragentlar', q: '', f: '', data: {}, sum: null, loading: {}, err: {}, canEdit: false, edits: null };
const OC_TABS = [['kontragentlar', 'Kontragentlar', 'people'], ['dillerlar', 'Dillerlar', 'truck'], ['hamkorlar', 'Hamkorlar', 'money']];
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
    ${fwSearch('oc-q', 'Ism yoki telefon boʻyicha qidiring', 'ocSearch(this.value)', OC.q)}
    <div id="oc-filters"></div>
    <div id="oc-body"></div>`;
  ocRenderHead(); ocRenderBody();
  ocLoadSummary(); ocLoad(OC.tab);
}
function ocTab(k) { OC.tab = k; OC.f = ''; pgOnec(); }
let _ocSearchT = null;
function ocSearch(v) { OC.q = String(v || ''); clearTimeout(_ocSearchT); _ocSearchT = setTimeout(ocRenderBody, 120); }
function ocFilter(f) { OC.f = f; ocRenderBody(); }
function ocRefresh() { OC.data = {}; OC.sum = null; pgOnec(); }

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
    f.innerHTML = `<div class="pm-chips">${chip('', 'Hammasi', 'gold', all.length)}${chip('q', 'Qarzdorlar', 'red', all.filter(r => r.qarzi_usd > 0).length)}${chip('tovar', 'Tovari bor', 'emerald', all.filter(r => r.ombor_tannarx_usd > 0).length)}</div>`;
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
      ${edit ? `<div class="fw-pc-a">${edit}</div>` : ''}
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
