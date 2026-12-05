// P154 — v25.9 (egasi talabi, 1-band): HAR KIRIMNING O'Z DOLLAR KURSI — qo'lda kiritiladi, sukut — bugungi kurs.
//  • Qo'lda kirim: kurs maydoni ochiq, sukut — bugungi; so'mdagi narx shu kursda $ ga o'giriladi.
//  • Kurs partiyada (rates.usdUzs) va qarzda «muzlaydi»: keyin umumiy kurs o'zgarsa ham o'zgarmaydi; so'mli ta'minotchida qarz so'mda aynan.
//  • Eslab qolinmaydi: saqlangach keyingi kirim yana bugungi kursdan boshlanadi.
//  • Noto'g'ri kurs (1 000 … 1 000 000 dan tashqari) — rad, hech narsa yozilmaydi.
//  • Excel kirimi: oynada kurs maydoni (sukut — bugungi), partiya shu kursda.
const assert = require('node:assert/strict');
const { openPage } = require('./p4-responsive.test.js')._helpers;
const { _helpers } = require('./p46-excel-shablon.test.js');

async function manual() {
  const { browser, page, errors } = await openPage('index.html', { width: 390, height: 844, mobile: true, admin: true });
  try {
    const r = await page.evaluate(async () => {
      const wait = (ms) => new Promise((x) => setTimeout(x, ms));
      CUR.usdUzs = 12800; S.settings.usdUzs = 12800;
      const pid = S.products[0].id;
      S.suppliers.push({ id: 77, name: 'Dollarli taminotchi', debt: 0 }, { id: 78, name: 'Somli taminotchi', debt: 0, debtCur: 'UZS', debtUzs: 0 });
      const kirim = async (supp, rate) => {
        S.kirimFormOpen = true; S.importCur = 'UZS'; S.importItems = [{ id: 1, pid, qty: 2, price: 130000 }]; S.kirimStatus = 'active'; S.kirimSuppId = supp.id;
        go('kirim'); await wait(200);
        const inp = document.getElementById('k-usduzs'); const def = inp.value, ro = inp.readOnly;
        const kk = document.getElementById('k-kurs'); window.__panel = { vis: getComputedStyle(kk).display !== 'none' && kk.getBoundingClientRect().height > 0, title: kk.querySelector('.kx-ttl').textContent.trim(), globalSave: !!kk.querySelector('.kx-save') };
        if (rate != null) { inp.value = String(rate); kursUpdate(); await wait(50); }
        document.getElementById('k-suppq').value = supp.name; document.getElementById('k-given').value = '0';
        const nb = S.batches.length; await kirimSave(); await wait(200);
        return { def, ro, batches: S.batches.slice(nb).map((b) => ({ cost: b.costUsd, rate: b.rates && b.rates.usdUzs, acc: b.accCur || 'USD', costUzs: b.costUzs ?? null })) };
      };
      const out = {};
      out.a = await kirim(S.suppliers.find((s) => s.id === 77), 13000);
      out.debtA = S.suppliers.find((s) => s.id === 77).debt;
      out.panel = window.__panel;
      out.b = await kirim(S.suppliers.find((s) => s.id === 78), 13000);
      // umumiy kurs o'zgardi — muzlagan qiymatlar o'zgarmaydi
      CUR.usdUzs = 12000; S.settings.usdUzs = 12000;
      out.frozen = { a: S.batches.find((b) => b.suppId === 77).rates.usdUzs, aCost: S.batches.find((b) => b.suppId === 77).costUsd, debtA: S.suppliers.find((s) => s.id === 77).debt,
        bUzs: S.batches.find((b) => b.suppId === 78).costUzs, bRate: S.batches.find((b) => b.suppId === 78).rates.usdUzs };
      // keyingi kirim — bugungi (yangi) kursdan; noto'g'ri kurs — rad
      const toasts = []; const ot = window.toast; window.toast = (m, t) => { toasts.push([String(m), t]); };
      out.bad = await kirim(S.suppliers.find((s) => s.id === 77), 500);
      window.toast = ot; out.badToast = toasts.filter((x) => x[1] === 'error').map((x) => x[0]).join(' | ');
      return out;
    });
    assert.equal(r.a.ro, false, 'kurs maydoni ochiq (qo\'lda kiritiladi)');
    assert.equal(r.a.def, '12800', 'sukut — bugungi kurs');
    assert.deepEqual(r.a.batches, [{ cost: 10, rate: 13000, acc: 'USD', costUzs: null }], '130 000 so\'m / 13 000 = 10 $; kurs partiyada');
    assert.equal(r.debtA, 20, 'ta\'minotchi qarzi shu kursda: 2 × 10 $');
    assert.deepEqual(r.panel, { vis: true, title: 'Shu kirim kursi', globalSave: false }, 'kirim formasi ochiq — kurs paneli ko\'rinadi; umumiy kursni saqlash tugmasi yo\'q (chalg\'itmasin)');
    assert.equal(r.b.def, '12800', 'eslab qolinmaydi — keyingi kirim yana bugungi kursdan');
    assert.deepEqual(r.b.batches, [{ cost: 10, rate: 13000, acc: 'UZS', costUzs: 130000 }], 'so\'mli ta\'minotchi: qarz so\'mda aynan 130 000');
    assert.deepEqual(r.frozen, { a: 13000, aCost: 10, debtA: 20, bUzs: 130000, bRate: 13000 }, 'umumiy kurs 12 000 ga o\'zgardi — partiya va qarz o\'zgarmadi');
    assert.equal(r.bad.def, '12000', 'kurs o\'zgargach yangi kirim — yangi bugungi kurs');
    assert.deepEqual(r.bad.batches, [], 'noto\'g\'ri kurs — hech narsa yozilmadi');
    assert.match(r.badToast, /Kirim kursi notoʻgʻri/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

async function excel() {
  await _helpers.withXlApp(async (page) => {
    const r = await page.evaluate(async () => {
      window.confirm = () => true;   // «dollar ta'minotchisi — so'm narxlar $ ga o'giriladi» tasdig'i — foydalanuvchi «OK» bosadi
      const imp = async (rate) => {
        document.querySelectorAll('#ei-host').forEach((e) => e.remove());
        openExcelImportModal();
        const def = document.getElementById('ei-usduzs').value;
        const k = document.getElementById('ei-kind'); k.value = 'supplier'; k.dispatchEvent(new Event('change'));
        document.getElementById('ei-supp').value = '5';
        const c = document.getElementById('ei-cur'); c.value = 'UZS'; c.dispatchEvent(new Event('change'));
        if (rate != null) document.getElementById('ei-usduzs').value = String(rate);
        const wb = await fwBuildXlTemplate('UZS'), ws = wb.getWorksheet('Shablon'); ws.addRow(['', 'KURS-1', 'Kursli tovar', 'Asbob', '', 3, 130000, 0, 0, '', '', '']);
        const dt = new DataTransfer(); dt.items.add(new File([await wb.xlsx.writeBuffer()], 'k.xlsx')); document.getElementById('ei-file').files = dt.files;
        const nb = S.batches.length; await importBatchXlsx();
        return { def, batches: S.batches.slice(nb).map((b) => ({ cost: Math.round(b.costUsd * 100) / 100, rate: b.rates && b.rates.usdUzs })) };
      };
      const toasts = []; const ot = window.toast; window.toast = (m, t) => { toasts.push([String(m), t]); };
      const bad = await imp(500); window.toast = ot;
      const t2 = []; window.toast = (m, t) => { t2.push([String(m), t]); }; const ok = await imp(13000); window.toast = ot;
      return { bad, badToast: toasts.filter((x) => x[1] === 'error').map((x) => x[0]).join(' | '), ok, okToasts: t2.map((x) => x.join(':')).join(' | '), modal: (document.getElementById('modal-ov') || {}).innerText };
    });
    assert.equal(r.bad.def, '12800', 'Excel oynasi: sukut — bugungi kurs');
    assert.deepEqual(r.bad.batches, [], 'noto\'g\'ri kurs — hech narsa yozilmadi'); assert.match(r.badToast, /Kirim kursi notoʻgʻri/);
    assert.deepEqual(r.ok.batches, [{ cost: 10, rate: 13000 }], 'Excel: 130 000 so\'m / 13 000 = 10 $; kurs partiyada — ' + r.okToasts + ' / ' + String(r.modal).slice(0, 300));
  });
}

// v25.9 (60): server rejimi — ilova serverga shu kirim kursini, aniq so'mni, kirim kursidagi kassa to'lovini va izohni yuboradi
async function remote() {
  const { browser, page, errors } = await openPage('index.html', { width: 390, height: 844, mobile: true, admin: true });
  try {
    const r = await page.evaluate(async () => {
      const wait = (ms) => new Promise((x) => setTimeout(x, ms));
      CUR.usdUzs = 12800; S.settings.usdUzs = 12800;
      const pid = S.products[0].id, calls = [], cash = [];
      fwLedgerRemote = () => true;
      fwLedgerCall = async (fn, body) => { calls.push(JSON.parse(JSON.stringify(body))); return {}; };
      fwCashOps = async (kind, ops) => { cash.push(JSON.parse(JSON.stringify(ops))); ops.forEach((o) => { const b = S.cashboxes.find((k) => k.id === o.boxId); if (b) b.bal -= o.amount; }); return {}; };
      fwAccMark = async () => {};
      const box = S.cashboxes.find((k) => k.cur !== 'USD' && (k.type === 'cash' || k.type === 'qobiljon')) || S.cashboxes.find((k) => k.cur !== 'USD');
      if (!box) return { noBox: S.cashboxes.map((k) => [k.type, k.cur]) };
      box.bal = 10000000; if (!['usd', 'qobiljon', 'cash'].includes(box.type)) box.type = 'cash';
      S.suppliers.push({ id: 78, name: 'Somli taminotchi', debt: 0, debtCur: 'UZS', debtUzs: 0 });
      S.kirimFormOpen = true; S.importCur = 'UZS'; S.importItems = [{ id: 1, pid, qty: 2, price: 130000 }]; S.kirimStatus = 'active'; S.kirimSuppId = 78;
      go('kirim'); await wait(200);
      const inp = document.getElementById('k-usduzs'); inp.value = '13000'; kursUpdate(); await wait(50);
      document.getElementById('k-suppq').value = 'Somli taminotchi'; document.getElementById('k-given').value = String(100000 / 13000);
      const sel = document.getElementById('k-source-box'); sel.value = String(box.id); kirimCalc();
      const note = document.getElementById('k-note'); note.value = 'Hisob-faktura 125'; note.dispatchEvent(new Event('input'));
      await kirimSave(); await wait(300);
      const k = calls.find((c) => c.kind === 'batches_create');
      // 25% dan ko'p farq — rad
      const toasts = []; const ot = window.toast; window.toast = (m, t) => { toasts.push([String(m), t]); };
      S.kirimFormOpen = true; S.importItems = [{ id: 2, pid, qty: 1, price: 100000 }]; S.kirimSuppId = 78; go('kirim'); await wait(200);
      document.getElementById('k-usduzs').value = '17000'; kursUpdate(); const n0 = calls.length; await kirimSave(); await wait(100);
      window.toast = ot;
      return { sup: k && k.payload.supplier, note: k && k.payload.note, cash, rate: k && k.payload.batches[0].meta.rateUsdUzs,
        far: calls.length - n0, farToast: toasts.filter((x) => x[1] === 'error').map((x) => x[0]).join(' | '), noteAfter: S.kirimNote };
    });
    assert.ok(!r.noBox, 'so\'m kassa yo\'q: ' + JSON.stringify(r.noBox));
    assert.equal(r.rate, 13000);
    assert.equal(r.sup.rateUsdUzs, 13000, 'serverga shu kirim kursi');
    assert.equal(r.sup.goodsUzs, 260000, 'serverga aniq so\'m: 2 x 130 000');
    assert.equal(r.sup.givenUzs, 100000, 'to\'langan so\'m — aynan 100 000 (kirim kursida)');
    assert.deepEqual(r.cash.flat().map((o) => o.amount), [100000], 'so\'m kassadan aynan 100 000 chiqdi (bugungi kursda 98 462 emas)');
    assert.equal(r.note, 'Hisob-faktura 125', 'izoh serverga');
    assert.equal(r.noteAfter, null, 'keyingi kirimda izoh bo\'sh');
    assert.equal(r.far, 0, 'bugungi kursdan 25% dan ko\'p farq — serverga yuborilmadi');
    assert.match(r.farToast, /Kirim kursi notoʻgʻri: bugungi kursdan \(12 800\) 25% dan koʻp farq qilmasin — 9 600 … 16 000 soʻm/);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

module.exports = { name: 'P154 — Har kirimning oʻz kursi (partiya va qarzda muzlaydi)', cases: [
  { name: 'qo\'lda kirim: sukut bugungi, qo\'lda o\'zgaradi; partiya va qarz shu kursda; umumiy kurs o\'zgarsa — o\'zgarmaydi; eslab qolinmaydi; noto\'g\'ri — rad', run: manual },
  { name: 'Excel kirimi: oynada kurs (sukut bugungi), partiya shu kursda; noto\'g\'ri — rad', run: excel },
  { name: 'server rejimi: kurs, aniq so\'m, kirim kursidagi kassa to\'lovi va izoh serverga; 25% dan ko\'p farq — rad', run: remote },
] };
