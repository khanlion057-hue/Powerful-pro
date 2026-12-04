// Netlify Function — KUNLIK HISOBOT TELEGRAM GURUHIGA (v23.9) — JADVAL BO'YICHA (netlify.toml: har soatda).
// Sozlamalar → Telegram bot: «Kunlik hisobot» yoqilgan bo'lsa, Toshkent vaqti bilan belgilangan soatdan keyin
// KUNIGA BIR MARTA yuboradi (idempotency_keys — ikkinchi nusxa yuborilmaydi; Telegram xatosida kalit bo'shatiladi
// va keyingi soatda qayta urinadi). Ma'lumot qaytarmaydi. Administratorning «ko'rish / hozir yuborish» — `telegram-report`.
// Bot tokeni faqat serverda (app_data.settings.tgBotToken).
const { getAdminClient, json, serverError } = require('./_lib/supabaseAdmin');
const { isScheduledEvent, claimHourlyAttempt, alreadyDone } = require('./_lib/scheduledGuard');
const { _isMissingRelation } = require('./_lib/cashAuthority');
const { claimIdempotent, completeIdempotent, releaseIdempotent } = require('./_lib/idempotency');
const { buildDailyReport, tashkentNow } = require('./_lib/dailyReport');
const { TOKEN_RE, CHAT_RE, hourOf, readSettings, loadAllOnce, dealerPayToday, dealerOverview, tgSend } = require('./_lib/dailyReportRun');
const { evtOn, chatsFor, dueList, dueByBranch, remindText, monthDealerReports, mapChat, brandOf } = require('./_lib/tgEvents');
const tc = require('./_lib/tgCustomers');
const ops = require('./_lib/opsGuard');

// v25.1: nasiya eslatmasi (har kuni, Toshkent soati tgRemindHour — standart 9), oy yakuni dillerlar hisoboti (oyning 1-kuni,
// o'tgan oy uchun) va filial guruhlariga kunlik hisobot (faqat o'z filiali). Har qabul qiluvchiga alohida kalit bilan
// BIR MARTA; Telegram xatosida kalit bo'shatiladi — keyingi soatda qayta urinadi.
// MAXFIYLIK: filial guruhi — faqat o'z filiali; diller guruhi — faqat o'zi; to'liq ro'yxat — faqat egasining guruhiga.
const remindHourOf = (st) => { const h = parseInt(st.tgRemindHour, 10); return h >= 6 && h <= 22 ? h : 9; };
async function onceSend(admin, scope, key, token, chat, texts) {
  const claim = await claimIdempotent(admin, key + ':' + chat, scope);
  if (!claim.claimed) return 'skip';
  try {
    for (const t of texts) { const r = await tgSend(token, chat, t); if (!r.ok) throw new Error('Telegram: ' + (r.description || 'xato')); }
    await completeIdempotent(admin, claim, { sent: texts.length, at: new Date().toISOString() });
    return 'sent';
  } catch (e) { await releaseIdempotent(admin, claim); console.error('[' + scope + ']', e.message); return 'error'; }
}
// v25.9: kun belgisi — shu kungi bosqich xatosiz tugagan bo'lsa keyingi soatlarda ma'lumot umuman yuklanmaydi
const dayDone = (admin, scope, date) => alreadyDone(admin, scope, date).catch(() => false);
async function markDay(admin, scope, date) { const c = await claimIdempotent(admin, date, scope); if (c.claimed) await completeIdempotent(admin, c, { at: new Date().toISOString() }); }
async function runEvents(admin, st, now, load) {
  if (!TOKEN_RE.test(String(st.tgBotToken || ''))) return;
  const tok = st.tgBotToken;
  const data = async () => (await load()).data;
  const ownBranch = (k) => mapChat(st.tgBranchChats, k);
  // Botda «Start» bosgan mijozlarni bog'lash (har soatda)
  if (evtOn(st, 'customer')) {
    try { await tc.sweep(admin, tok, brandOf(st), async (f, id) => ((((await data()).branchStore || {})[f] || {}).customers || []).find((c) => c && Number(c.id) === Number(id))?.name); }
    catch (e) { console.warn('[tg-customer-sweep]', e && e.message); }
  }
  if (now.hour >= remindHourOf(st) && evtOn(st, 'remind') && !(await dayDone(admin, 'tg-remind-pass', now.date))) {
    const list = dueList(await data(), now.date);
    if (list.length) {
      const sentTo = new Set(), res = [];
      for (const c of chatsFor(st, 'remind', { own: false })) { sentTo.add(c); res.push(await onceSend(admin, 'tg-remind', now.date, tok, c, [remindText(st, list, now.date)])); }
      for (const [k, part] of Object.entries(dueByBranch(list))) {
        const c = ownBranch(k); if (!c || sentTo.has(c)) continue;
        res.push(await onceSend(admin, 'tg-remind', now.date, tok, c, [remindText(st, part, now.date)]));
      }
      // Mijozning o'ziga — faqat o'z qarzi (botga ulangan bo'lsa), kuniga bir marta
      if (evtOn(st, 'customer')) {
        const { links } = await tc.loadLinks(admin);
        for (const x of list) {
          const l = links[tc.key(x.filial, x.custId)]; if (!l) continue;
          res.push(await onceSend(admin, 'tg-cust-remind', now.date + ':' + x.filial + ':' + x.custId, tok, String(l.chatId),
            [tc.custRemindText({ brand: brandOf(st), custName: x.name, debtUzs: x.debt, due: x.due, today: now.date })]));
        }
      }
      // hammasi yuborildi (yoki avval yuborilgan) — bugun qayta yuklanmaydi; xato bo'lsa — keyingi soatda qayta urinadi.
      // Ro'yxat bo'sh bo'lsa belgi qo'yilmaydi: kun ichida yangi muddat qo'shilsa ham eslatma ketadi (avvalgidek).
      if (!res.includes('error')) await markDay(admin, 'tg-remind-pass', now.date);
    }
  }
  if (now.hour >= remindHourOf(st) && now.date.slice(8, 10) === '01' && evtOn(st, 'month') && evtOn(st, 'dealer')) {
    const ym = new Date(Date.parse(now.date) - 864e5).toISOString().slice(0, 7);
    const rep = await monthDealerReports(admin, st, ym);
    const sentTo = new Set();
    if (rep.overview) for (const c of chatsFor(st, 'month', { own: false })) { sentTo.add(c); await onceSend(admin, 'tg-month-dealer', ym, tok, c, [rep.overview]); }
    for (const x of rep.perDealer) {
      const c = mapChat(st.tgDealerChatMap, x.dealerId); if (!c || sentTo.has(c)) continue;
      await onceSend(admin, 'tg-month-dealer', ym + ':' + x.dealerId, tok, c, [x.text]);
    }
  }
  // v25.6.9: oy yakuni — har FILIAL guruhiga o'z hisoboti (foyda, xarajat, qarz, kassa); egasining guruhiga — umumiy
  if (now.hour >= remindHourOf(st) && now.date.slice(8, 10) === '01' && evtOn(st, 'month')) {
    const ym = new Date(Date.parse(now.date) - 864e5).toISOString().slice(0, 7), d = await data(), BQ = require('./_lib/botQuery');
    const mk = (filial) => [BQ.foyda(d, 'otgan', { today: now.date, filial }), BQ.xarajat(d, 'otgan', { today: now.date, filial }), BQ.qarz(d, { filial }), BQ.kassa(d, { filial })];
    const sent = new Set();
    if (st.tgBranchChats && typeof st.tgBranchChats === 'object') {
      for (const k of Object.keys(d.branchStore || {})) {
        const c = ownBranch(k); if (!c) continue; sent.add(c);
        await onceSend(admin, 'tg-month-branch', ym + ':' + k, tok, c, mk(k));
      }
    }
    const main = String(st.tgChatId || ''); if (main && !sent.has(main)) await onceSend(admin, 'tg-month-branch', ym + ':all', tok, main, mk(null));
  }
  // Filial guruhlariga kunlik hisobot — faqat o'z filiali bo'limi (Bosh kassa va dillerlar — faqat egasining hisobotida)
  if (st.tgDaily && now.hour >= hourOf(st) && st.tgBranchChats && typeof st.tgBranchChats === 'object') {
    // v25.9: sozlangan filial guruhlarining hammasiga bugun yuborilgan bo'lsa — ma'lumot yuklanmaydi
    const targets = Object.keys(st.tgBranchChats).map((k) => [k, ownBranch(k)]).filter(([, c]) => c && c !== String(st.tgChatId));
    const done = await Promise.all(targets.map(([k, c]) => dayDone(admin, 'tg-daily-branch', now.date + ':' + k + ':' + c)));
    if (targets.length && done.every(Boolean)) return;
    const d = await data();
    // har filial — o'z guruhiga, bir-birini kutmasdan (parallel); bitta guruh ichida xabarlar tartibi saqlanadi
    await Promise.all(Object.keys(d.branchStore || {}).map(async (k) => {
      const c = ownBranch(k); if (!c || c === String(st.tgChatId)) return;
      const msgs = buildDailyReport({ ...d, branchStore: { [k]: d.branchStore[k] } }, now.date, {});
      await onceSend(admin, 'tg-daily-branch', now.date + ':' + k, tok, c, msgs);
    }));
  }
}

exports.handler = async (event) => {
  // HARDENING: faqat jadval chaqiruvi (aks holda 404 — bazaga va Telegram'ga murojaat yo'q)
  if (!isScheduledEvent(event)) return json({ error: 'Not found' }, 404);
  let admin;
  try { admin = getAdminClient(); } catch (e) { return serverError(e, 'telegram-daily-report', 'Server sozlanmagan'); }
  const now = tashkentNow();
  try {
    // ── Jadval: vaqti kelgan bo'lsa — kuniga bir marta ──
    // v25.9: faqat sozlamalar (butun ERP JSON'i emas) — ko'p soatlarda boshqa hech narsa kerak emas
    const st = await readSettings(admin);
    const load = loadAllOnce(admin);
    try { await runEvents(admin, st, now, load); } catch (e) { if (!_isMissingRelation(e)) console.error('[telegram-events]', e && e.message); }
    // v25.2 (48): Telegram navbatidagi (vaqtincha yuborilmagan) xabarlar + eski jurnal yozuvlarini tozalash
    if (ops.opsOn()) {
      try { const f = await ops.flushOutbox(admin, st.tgBotToken); if (f.sent || f.failed || f.retry) console.log('[tg-outbox]', JSON.stringify(f)); }
      catch (e) { if (!_isMissingRelation(e)) console.error('[tg-outbox]', e && e.message); }
      try { await ops.within(admin.rpc('ops_cleanup'), 5000, null); } catch (_) { /* 48 qo'llanmagan */ }
    }
    if (!st.tgDaily) return json({ ok: true, skipped: 'off' }, 200);
    if (now.hour < hourOf(st)) return json({ ok: true, skipped: 'early' }, 200);
    if (!TOKEN_RE.test(String(st.tgBotToken || '')) || !CHAT_RE.test(String(st.tgChatId || ''))) return json({ ok: true, skipped: 'no-bot' }, 200);
    if (await alreadyDone(admin, 'tg-daily-report', `${now.date}:${String(st.tgChatId)}`)) return json({ ok: true, skipped: 'sent' }, 200);
    if (!(await claimHourlyAttempt(admin, 'tg-daily-report', now, st.tgChatId))) return json({ ok: true, skipped: 'retry-later' }, 200);
    const claim = await claimIdempotent(admin, `${now.date}:${String(st.tgChatId)}`, 'tg-daily-report');
    if (!claim.claimed) return json({ ok: true, skipped: claim.isDuplicate ? 'sent' : claim.inProgress ? 'busy' : 'claim' }, 200);
    try {
      const [{ data, extra: ex0 }, dealerPay, dealers] = await Promise.all([load(),   // v25.9: parallel
        dealerPayToday(admin, now.date), dealerOverview(admin, now.date).catch(() => null)]);   // v25.6: qarz + bugungi to'lov + ombor
      const extra = { ...ex0, dealerPay, dealers };
      const msgs = buildDailyReport(data, now.date, extra);
      for (const m of msgs) {
        const r = await tgSend(st.tgBotToken, st.tgChatId, m);
        if (!r.ok) throw Object.assign(new Error('Telegram: ' + (r.description || 'xato')), { tg: true });
      }
      // v25.2: «Tizim holati» — bepul tarif chegaralari, xatolar, navbat (kuniga bir marta, hisobot bilan birga)
      if (ops.opsOn()) { try { const u = await ops.usageText(admin); if (u) await tgSend(st.tgBotToken, st.tgChatId, u); } catch (_) { /* ixtiyoriy */ } }
      await completeIdempotent(admin, claim, { sent: msgs.length, at: new Date().toISOString() });
      return json({ ok: true, sent: msgs.length }, 200);
    } catch (e) {
      await releaseIdempotent(admin, claim);   // keyingi soatda qayta urinadi
      if (e.tg) { console.error('[telegram-daily-report]', e.message); return json({ ok: false }, 200); }
      throw e;
    }
  } catch (e) {
    if (_isMissingRelation(e)) return json({ ok: false, skipped: 'schema' }, 200);
    return serverError(e, 'telegram-daily-report', 'Hisobot tayyorlanmadi');
  }
};

// v25.2: kuzatuv — so'rovlar cheklovi, xato va sekinlik haqida egasiga xabar (_lib/monitor.js)
exports.handler = require('./_lib/monitor').wrap('telegram-daily-report', exports.handler);
