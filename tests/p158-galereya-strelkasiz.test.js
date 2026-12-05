// P158 — v25.9 (egasi talabi): RASM KO'RGICHDA ‹ › STRELKA TUGMALARI YO'Q (komponentdan o'chirilgan, CSS bilan yashirilmagan).
//  • Qolgani ishlaydi: kichik rasmlarni bosish, barmoq bilan surish, klaviatura ← →, «1 / 2», yopish (×), Esc.
//  • Rasm markazda, almashtirganda karta siljimaydi, gorizontal aylantirish yo'q — 360/390/430 px va kompyuter (1280).
//  • Bitta umumiy komponent (fwGallery) — admin (Mahsulotlar), sotuvchi (POS), diller sahifalarida ham strelkasiz.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openPage } = require('./p4-responsive.test.js')._helpers;
const ROOT = path.join(__dirname, '..');
// ikki xil rangli rasm (data:image — tarmoqsiz)
const PX = (c) => 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="${c}"/></svg>`).toString('base64');
const IMGS = [PX('#1d6f7a'), PX('#c8901a')];

const geo = () => {
  const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
  const card = r('#fw-gal .fw-gal-card'), img = r('#fw-gal .fw-gal-main > img');
  return { card, img, n: document.querySelector('#fw-gal .fw-gal-n').textContent.trim(), src: document.querySelector('#fw-gal .fw-gal-main > img').getAttribute('src'),
    arrows: document.querySelectorAll('#fw-gal .fw-gal-prev, #fw-gal .fw-gal-next').length, btnInMain: [...document.querySelectorAll('#fw-gal .fw-gal-main > button')].length,
    hs: document.documentElement.scrollWidth > innerWidth + 1, vw: innerWidth };
};

async function check(page, label, touch) {
  await page.waitForSelector('#fw-gal.fw-gal-shown');   // ochilish animatsiyasi tugadi
  const g0 = await page.evaluate(geo);
  assert.equal(g0.arrows, 0, label + ': strelka yo\'q'); assert.equal(g0.btnInMain, 0, label + ': rasm ustida tugma yo\'q');
  assert.equal(g0.n, '1 / 2', label); assert.equal(g0.hs, false, label + ': gorizontal aylantirish yo\'q');
  const cx = g0.card[0] + g0.card[2] / 2; assert.ok(Math.abs(cx - g0.vw / 2) <= 1, `${label}: karta markazda (${cx} / ${g0.vw / 2})`);
  assert.ok(Math.abs(g0.img[0] + g0.img[2] / 2 - cx) <= 1, label + ': rasm markazda');
  // kichik rasm
  await page.click('#fw-gal .fw-gal-th button[data-k="1"]');
  const g1 = await page.evaluate(geo);
  assert.equal(g1.n, '2 / 2', label + ': kichik rasm'); assert.notEqual(g1.src, g0.src); assert.deepEqual(g1.card, g0.card, label + ': karta siljimadi'); assert.deepEqual(g1.img, g0.img);
  // klaviatura
  await page.keyboard.press('ArrowLeft'); assert.equal((await page.evaluate(geo)).n, '1 / 2', label + ': ←');
  await page.keyboard.press('ArrowRight'); assert.equal((await page.evaluate(geo)).n, '2 / 2', label + ': →');
  // surish (haqiqiy touch hodisalari)
  if (touch) {
    const sw = (x0, x1) => page.evaluate(([a, b]) => {
      const el = document.querySelector('#fw-gal .fw-gal-main'), y = el.getBoundingClientRect().top + 100;
      const t = (x) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t(a)], changedTouches: [t(a)] }));
      el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [t(b)] }));
    }, [x0, x1]);
    await sw(300, 120); assert.equal((await page.evaluate(geo)).n, '1 / 2', label + ': chapga surish — keyingi (aylanadi)');
    await sw(120, 300); assert.equal((await page.evaluate(geo)).n, '2 / 2', label + ': o\'ngga surish — oldingi');
    await sw(200, 180); assert.equal((await page.evaluate(geo)).n, '2 / 2', label + ': kichik siljish — almashmaydi');
  }
  // yopish (×)
  const x = await page.evaluate(() => { const b = document.querySelector('#fw-gal .fw-gal-x').getBoundingClientRect(); return [b.width, b.height]; });
  assert.ok(x[0] >= 40 && x[1] >= 40, label + ': × ' + x);
  await page.click('#fw-gal .fw-gal-x'); await page.waitForSelector('#fw-gal', { state: 'detached' });
}

async function admin() {
  for (const [w, h, mob] of [[360, 780, true], [390, 844, true], [430, 932, true], [1280, 800, false]]) {
    const { browser, page, errors } = await openPage('index.html', { width: w, height: h, mobile: mob, admin: true });
    try {
      // haqiqiy yo'l: Mahsulotlar → rasm (pmGallery)
      await page.evaluate((imgs) => { const p = S.products[0]; p.images = imgs; p.name = 'Vibroshlifmashina SN 0909 (SN 180)'; p.sku = 'SN-0909'; pmGallery(p.id); }, IMGS);
      await page.waitForSelector('#fw-gal.fw-gal-shown');
      if (w === 390) await page.screenshot({ path: path.join(__dirname, 'evidence', 'p158-galereya-390.png') });
      if (w === 1280) await page.screenshot({ path: path.join(__dirname, 'evidence', 'p158-galereya-1280.png') });
      await check(page, `admin ${w}px`, mob);
      // Esc ham yopadi
      await page.evaluate((imgs) => fwGallery(imgs, 'Esc'), IMGS); await page.waitForSelector('#fw-gal');
      await page.keyboard.press('Escape'); await page.waitForSelector('#fw-gal', { state: 'detached' });
      // bitta rasm — kichik rasmlar ham, hisoblagich ham to'g'ri
      await page.evaluate((imgs) => fwGallery([imgs[0]], 'Bitta'), IMGS);
      assert.deepEqual(await page.evaluate(() => [document.querySelector('#fw-gal .fw-gal-n').textContent.trim(), document.querySelectorAll('#fw-gal .fw-gal-th').length, document.querySelectorAll('#fw-gal button').length]), ['1 / 1', 0, 1]);
      await page.click('#fw-gal .fw-gal-x');
      assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  }
}

// boshqa sahifalar ham shu komponentni ishlatadi (shared.js) — u yerda ham strelkasiz
async function otherPages() {
  for (const f of ['sotuvchi.html', 'diller.html']) {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.match(html, /js\/shared\.js/, f + ' — shared.js (fwGallery) ishlatadi');
    const { browser, page } = await openPage(f, { width: 390, height: 844, mobile: true });
    try {
      await page.waitForFunction(() => typeof fwGallery === 'function', null, { timeout: 15000 });
      await page.evaluate((imgs) => fwGallery(imgs, 'Mahsulot', 0, 'SKU'), IMGS); await page.waitForSelector('#fw-gal');
      await check(page, f, true);
    } finally { await browser.close(); }
  }
  // kodda ham, stilda ham qolmagan (CSS bilan yashirilmagan — butunlay o'chirilgan)
  for (const f of ['js/shared.js', 'js/main.js', 'js/pos.js', 'js/diller.js', 'css/design-system.css']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /fw-gal-prev|fw-gal-next/, f);
  }
}

module.exports = { name: 'P158 — Rasm koʻrgich: strelkasiz (kichik rasm, surish, ← →, ×)', cases: [
  { name: 'admin (Mahsulotlar) 360/390/430/1280: strelka yoʻq; kichik rasm, surish, ← →, «1 / 2», ×, Esc; markazda, siljishsiz', run: admin },
  { name: 'sotuvchi va diller sahifalari ham strelkasiz; kodda/stilda qolmagan', run: otherPages },
] };
