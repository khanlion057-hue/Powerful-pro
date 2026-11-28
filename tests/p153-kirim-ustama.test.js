// P153 — v25.9 (egasi talabi, 4-band): KIRIMDA AVTOMATIK USTAMA — Sozlamalarda o'zgartiriladi (sukut 25% / 15%).
//  • Sukut — 25 / 15 (avvalgidek); Sozlamalarda o'zgartirish, 0–1000 dan tashqari — rad.
//  • Faqat YANGI mahsulotlarga: Excel kirimida yangi SKU va «Yangi mahsulot» formasi — Sozlamadagi foiz.
//  • Mavjud mahsulotlar O'ZGARMAYDI: foizi yozilgani ham, yozilmagani ham (u avvalgidek 25/15 dan hisoblanadi).
//  • Excel'da chakana narx ustuni bo'lsa — o'sha narx ustun.
const assert = require('node:assert/strict');
const { _helpers } = require('./p46-excel-shablon.test.js');

async function run() {
  await _helpers.withXlApp(async (page) => {
    const r = await page.evaluate(async () => {
      const out = {};
      S.settings = S.settings || {}; delete S.settings.defMarkupPct; delete S.settings.defOptMarkupPct;
      if (!document.getElementById('pg-sozlamalar')) pgSozlamalar = () => {};   // test muhitida Sozlamalar sahifasi yo'q — faqat qayta chizish
      out.def = fwDefMarkup();
      // mavjud: biri foizli, biri foizsiz
      S.products.push({ id: 9001, sku: 'ESKI-1', name: 'Eski foizli', cat: 'A', markupPct: 30, optMarkupPct: 12 }, { id: 9002, sku: 'ESKI-2', name: 'Eski foizsiz', cat: 'A' });
      // Sozlamalar: noto'g'ri qiymat — rad, to'g'ri — saqlanadi
      stMarkupSheet(); document.getElementById('st-mk-r').value = '1500'; document.getElementById('st-mk-o').value = '10'; stSaveMarkup();
      out.bad = [S.settings.defMarkupPct, S.settings.defOptMarkupPct];
      stMarkupSheet(); document.getElementById('st-mk-r').value = '40'; document.getElementById('st-mk-o').value = '22,5'; stSaveMarkup();
      out.saved = [S.settings.defMarkupPct, S.settings.defOptMarkupPct];
      // yangi mahsulot formasi — Sozlamadagi foiz; mavjud mahsulot formasi — o'zining
      pmForm(null, 'Yangi drel'); out.formNew = [document.getElementById('pm-markup-pct').value, document.getElementById('pm-opt-pct').value]; closeModal();
      pmForm(S.products.find((x) => x.id === 9002)); out.formOldNoPct = [document.getElementById('pm-markup-pct').value, document.getElementById('pm-opt-pct').value]; closeModal();
      // Excel kirimi: yangi SKU — Sozlamadagi foiz; chakana narx ustuni bo'lsa — o'sha; mavjudlari o'zgarmaydi
      const wb = await fwBuildXlTemplate('USD'), ws = wb.getWorksheet('Shablon');
      ws.addRow(['', 'YANGI-1', 'Yangi arra', 'Asbob', '', 5, 10, 0, 0, '', '', '']);
      ws.addRow(['', 'YANGI-2', 'Narxli arra', 'Asbob', '', 5, 10, 15, 0, '', '', '']);
      ws.addRow(['', 'ESKI-1', 'Eski foizli', 'A', '', 2, 10, 0, 0, '', '', '']);
      ws.addRow(['', 'ESKI-2', 'Eski foizsiz', 'A', '', 2, 10, 0, 0, '', '', '']);
      await __xlImport(await wb.xlsx.writeBuffer(), 'USD');
      const g = (sku) => { const p = S.products.find((x) => x.sku === sku); return [p.markupPct ?? null, p.optMarkupPct ?? null]; };
      out.xl = { y1: g('YANGI-1'), y2: g('YANGI-2'), e1: g('ESKI-1'), e2: g('ESKI-2') };
      out.sell = { y1: sellPrice(S.products.find((x) => x.sku === 'YANGI-1'), 10) };
      return out;
    });
    assert.deepEqual(r.def, { r: 25, o: 15 }, 'sukut — avvalgidek 25 / 15');
    assert.deepEqual(r.bad, [undefined, undefined], '1500% — rad, hech narsa saqlanmadi');
    assert.deepEqual(r.saved, [40, 22.5], 'Sozlamalarda saqlandi (vergul ham)');
    assert.deepEqual(r.formNew, ['40', '22.5'], 'yangi mahsulot formasi — Sozlamadagi foiz');
    assert.deepEqual(r.formOldNoPct, ['25', '15'], 'mavjud foizsiz mahsulot — avvalgidek 25/15 (narxi siljimaydi)');
    assert.deepEqual(r.xl.y1, [40, 22.5], 'Excel: yangi SKU — Sozlamadagi foiz');
    assert.equal(r.xl.y2[0], 50, 'Excel: chakana narx ustuni (15$ / 10$) — 50%, sozlama emas');
    assert.deepEqual(r.xl.e1, [30, 12], 'mavjud foizli mahsulot o\'zgarmadi');
    assert.deepEqual(r.xl.e2, [null, null], 'mavjud foizsiz mahsulot o\'zgarmadi (avvalgidek 25/15 dan hisoblanadi)');
    assert.ok(r.sell.y1 > 0);
  });
}
module.exports = { name: 'P153 — Kirimda avtomatik ustama (Sozlamalar)', cases: [{ name: 'sukut 25/15; Sozlamalarda o\'zgaradi; faqat yangi mahsulotlarga; mavjudlari o\'zgarmaydi; Excel narx ustuni ustun', run }] };
