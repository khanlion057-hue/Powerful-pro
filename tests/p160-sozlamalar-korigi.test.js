// P160 — v25.9 (egasi talabi, 5-band): SOZLAMALAR BO'LIMINI TO'LIQ KO'RIB CHIQISH — har bir qator (haqiqiy ilova, egasi).
//  • Har bir sozlama qatori bosiladi (fayl yuklab oluvchi/chiqish/tozalash — bundan mustasno): oyna ochiladi, JS xatosi yo'q,
//    gorizontal aylantirish va oynadan chiqib ketgan element yo'q.
//  • Telefon (360 va 390 px, barmoq): oyna/panel ichidagi har bir tugma, havola-tugma va maydon ≥ 44 px.
//  • Kompyuter (1280 px): xato va siljish yo'q (sichqoncha — o'lcham qoidasi qo'llanmaydi).
//  • «Filial cheki» qatori — panel to'g'ridan-to'g'ri filial bo'limiga; «Tez kirish» — sarlavha, izoh va tugma ustma-ust tushmaydi.
//  • tgEvt / chek dizayni kalitlari serverda saqlanadi (ilova yozadigan hamma kalit server ro'yxatida).
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openPage } = require('./p4-responsive.test.js')._helpers;
const ROOT = path.join(__dirname, '..');
const SKIP = /exportBackup|exportSettingsFile|appLogout|trialResetOpen|openRestoreBackup|openImportSettings/;

async function audit(W) {
  const mobile = W < 800;
  const { browser, page, errors } = await openPage('index.html', { width: W, height: 844, mobile, admin: true });
  try {
    const open = async () => { await page.evaluate(() => { _cloudEnabled = true; go('sozlamalar'); }); await page.waitForTimeout(250); };
    await open();
    const rows = await page.evaluate(() => [...document.querySelectorAll('#pg-sozlamalar button.st-row')].map((b, i) => ({ i, t: b.querySelector('.st-tx b').textContent.trim(), on: b.getAttribute('onclick') || '' })));
    assert.ok(rows.length >= 25, 'egasida sozlama qatorlari: ' + rows.length);
    const bad = []; let n = 0;
    for (const r of rows) {
      if (SKIP.test(r.on)) continue;
      await page.reload(); await page.waitForTimeout(400); await open();
      const e0 = errors.length;
      await page.evaluate((i) => document.querySelectorAll('#pg-sozlamalar button.st-row')[i].click(), r.i);
      await page.waitForTimeout(600);
      const info = await page.evaluate((mob) => {
        const vis = (e) => { const s = getComputedStyle(e), b = e.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && b.width > 0 && b.height > 0; };
        const host = [...document.querySelectorAll('.modal-overlay, .bs-ov, .bs-box, [role="dialog"]')].filter(vis).pop();
        if (!host) return { none: true };
        const small = mob ? [...host.querySelectorAll('button, a.btn, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea')]
          .filter(vis).map((e) => ({ e, h: e.getBoundingClientRect().height })).filter((x) => x.h < 43.5)
          .map((x) => `${x.e.tagName.toLowerCase()}「${(x.e.textContent || x.e.placeholder || x.e.getAttribute('aria-label') || '').trim().slice(0, 20)}」${Math.round(x.h)}px`) : [];
        const over = [...host.querySelectorAll('*')].filter(vis).filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length;
        return { small: [...new Set(small)], over, hs: document.documentElement.scrollWidth > innerWidth + 1 };
      }, mobile);
      n++;
      const errs = errors.slice(e0);
      if (info.none || info.small.length || info.over || info.hs || errs.length) bad.push(`${r.t}: ${info.none ? 'oyna ochilmadi ' : ''}${info.small.join(', ')} ${info.over ? 'chiqib ketgan: ' + info.over : ''} ${info.hs ? 'gorizontal' : ''} ${errs.join('; ')}`);
    }
    assert.ok(n >= 25, 'tekshirilgan oynalar: ' + n);
    assert.deepEqual(bad, [], `${W}px — muammoli oynalar:\n` + bad.join('\n'));
  } finally { await browser.close(); }
}

async function branchAndQuick() {
  const { browser, page, errors } = await openPage('index.html', { width: 390, height: 844, mobile: true, admin: true });
  try {
    await page.evaluate(() => { go('sozlamalar'); });
    await page.waitForTimeout(250);
    await page.evaluate(() => [...document.querySelectorAll('#pg-sozlamalar button.st-row')].find((b) => /Filial cheki/.test(b.textContent)).click());
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => {
      const h = document.getElementById('pts-branch'), ph = document.getElementById('pts-ph'), b = h.getBoundingClientRect(), p = ph.getBoundingClientRect();
      const row = document.querySelector('.fw-qk-row'), sp = row.querySelector('span').getBoundingClientRect(), bt = row.querySelector('button').getBoundingClientRect();
      return { branchVisible: b.top >= 0 && p.bottom <= innerHeight, qkOverlap: bt.left < sp.right - 0.5 && bt.top < sp.bottom && bt.bottom > sp.top, qkBtnH: bt.height,
        qkStack: getComputedStyle(row.querySelector('span')).flexDirection };
    });
    assert.equal(r.branchVisible, true, '«Filial cheki» — filial bo\'limi va telefon maydoni darhol ko\'rinadi');
    assert.equal(r.qkOverlap, false, '«Tez kirish»: tugma matn ustiga chiqmaydi'); assert.equal(r.qkStack, 'column'); assert.ok(r.qkBtnH >= 44);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
}

// ilova yozadigan tgEvt va chek dizayni (rc) kalitlari — server ro'yxatida (aks holda saqlanmay qoladi: avval «stock» shunday edi)
function serverKeys() {
  const main = fs.readFileSync(path.join(ROOT, 'js', 'main.js'), 'utf8'), guard = fs.readFileSync(path.join(ROOT, 'netlify', 'functions', '_lib', 'appDataGuard.js'), 'utf8');
  const evClient = JSON.parse(main.match(/S\.settings\.tgEvt = Object\.fromEntries\((\[[^\]]+\])/)[1].replace(/'/g, '"'));
  const evServer = JSON.parse(guard.match(/out\.tgEvt = \{\}; (\[[^\]]+\])\.forEach/)[1].replace(/'/g, '"'));
  assert.deepEqual(evClient.filter((k) => !evServer.includes(k)), [], 'tgEvt: server saqlamaydigan kalit yo\'q');
  // stReceiptDesign ichidagi maydon yordamchilari: inp('name'…), sw('logoOn'…), col('cRed'…), imgRow('logo'…) va '…On' belgilari
  const fn = main.slice(main.indexOf('function stReceiptDesign()'), main.indexOf('\nfunction ', main.indexOf('function stReceiptDesign()') + 10));
  const rcClient = [...new Set([...fn.matchAll(/\b(?:inp|sw|col|imgRow)\('([A-Za-z0-9]+)'/g)].map((m) => m[1]).concat([...fn.matchAll(/'([a-z][A-Za-z]*On)'/g)].map((m) => m[1])))];
  assert.ok(rcClient.length >= 20, 'chek dizayni kalitlari topildi: ' + rcClient.length);
  const rcBlock = guard.slice(guard.indexOf("hasOwnProperty.call(out, 'rc')"), guard.indexOf('out.rc = rc;'));
  const rcServer = [...rcBlock.matchAll(/'([A-Za-z0-9]+)'/g)].map((m) => m[1]).concat([...rcBlock.matchAll(/\b([A-Za-z0-9]+): \d+/g)].map((m) => m[1]));   // matn kalitlari: { name: 60, … }
  assert.deepEqual(rcClient.filter((k) => !rcServer.includes(k)), [], 'chek dizayni: server saqlamaydigan kalit yo\'q');
}

module.exports = { name: 'P160 — Sozlamalar koʻrigi: har oyna, telefon ≥44 px, xato/siljish yoʻq', cases: [
  { name: 'telefon 390 px: har bir sozlama oynasi — ≥44 px, xato va siljish yoʻq', run: () => audit(390) },
  { name: 'telefon 360 px: har bir sozlama oynasi — ≥44 px, xato va siljish yoʻq', run: () => audit(360) },
  { name: 'kompyuter 1280 px: har bir sozlama oynasi — xato va siljish yoʻq', run: () => audit(1280) },
  { name: '«Filial cheki» — filial boʻlimiga; «Tez kirish» — ustma-ust emas', run: branchAndQuick },
  { name: 'tgEvt va chek dizayni kalitlari serverda saqlanadi', run: serverKeys },
] };
