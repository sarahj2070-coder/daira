// اختبارات الإصدار 5: المطابقة الأذكى، الإتمام مرة واحدة، التقييم، المفضلة، التنبيهات، الاقتراحات، الخريطة، لوحة المشرف، توفير البيانات
'use strict';
const os = require('node:os'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daira5-'));
Object.assign(process.env, { DB_PATH: path.join(dir, 't.db'), UPLOAD_DIR: path.join(dir, 'up'), BACKUP_DIR: path.join(dir, 'bk'), PORT: '0', ADMIN_PHONES: '0590000001,0590000002', DEV_SHOW_OTP: '1', PIN_PER_IP: '1000', START_PER_IP: '1000', NEW_ACCOUNTS_PER_IP: '1000', OTP_PER_IP: '1000' });
const server = require('../server');
const L = require('../src/logic');
const M = require('../src/match');
const { get, all } = require('../src/db');

let base, n = 0;
const pass = (m) => console.log(`  ✓ ${++n}. ${m}`);
const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function api(tok, method, url, body, extra = {}) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...extra }, body: body !== undefined ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  return { ...(Array.isArray(j) ? { list: j } : j), status: r.status, headers: r.headers };
}
const ok = (r, m) => { assert.equal(r.status, 200, `${m}: ${r.status} ${r.error}`); return r; };
let pn = 100;
async function login(name, area, phone) {
  phone = phone || '05930' + String(pn++).padStart(5, '0');
  const s = ok(await api(null, 'POST', '/api/auth/start', { phone }), 'start');
  const v = ok(await api(null, 'POST', '/api/auth/verify', { phone, pin: '4826' }), 'verify');
  ok(await api(v.token, 'PUT', '/api/me', { name, area }), 'profile');
  return { tok: v.token, id: v.user.id, name };
}
const I = (t, q = 1, unit = '') => ({ t, q, unit });
const cyclesOf = async (u) => (await api(u.tok, 'GET', '/api/cycles')).list;

(async () => {
  await new Promise(r => server.on('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
  console.log('اختبارات الإصدار 5');

  /* ---------- المطابقة ---------- */
  assert.ok(M.fits({ t: 'بامبرز' }, { t: 'حفاضات' }) && M.fits({ t: 'حفايض للبيبي' }, { t: 'حفاضات اطفال' }));
  assert.ok(M.fits({ t: 'رز' }, { t: 'أرز' }) && M.fits({ t: 'دقيق' }, { t: 'طحين' }));
  pass('المرادفات العامية: «بامبرز» و«حفايض» = حفاضات، «رز» = أرز، «دقيق» = طحين');
  assert.ok(!M.fits({ t: 'دواء' }, { t: 'دواء ضغط' }), 'دواء عام لا يكفي من يحتاج دواء ضغط');
  assert.ok(M.fits({ t: 'دواء ضغط' }, { t: 'دواء' }), 'دواء ضغط يفيد من طلب أي دواء');
  assert.ok(!M.fits({ t: 'حليب' }, { t: 'حليب أطفال' }), 'حليب عادي ليس حليب أطفال');
  assert.ok(M.fits({ t: 'حفاضات' }, { t: 'حفاضات أطفال' }), 'في غير الأدوية يبقى العام مقبولًا');
  pass('الأدوية والحليب: لا يُعطى العام لمن طلب المحدد، ويبقى العام مقبولًا في غيرها');

  const admin = await login('المشرفة', 'الشاطئ', '0590000001');
  const admin2 = await login('مشرف ثانٍ', 'الشاطئ', '0590000002');
  const verify = async (u) => ok(await api(admin.tok, 'POST', '/api/admin/verify/' + u.id, {}), 'verify');
  const A = await login('أم محمود', 'الشاطئ'), B = await login('ليلى', 'مدينة غزة'), Cc = await login('أبو خالد', 'الشاطئ');
  for (const u of [A, B, Cc]) await verify(u);

  /* ---------- التنبيهات الذكية ---------- */
  const W = await login('سهى', 'تل الهوى'), far = await login('بعيد', 'رفح');
  await verify(W); await verify(far);
  ok(await api(W.tok, 'POST', '/api/watches', { term: 'طحين', kind: 'has' }), 'watch');
  ok(await api(far.tok, 'POST', '/api/watches', { term: 'طحين', kind: 'has' }), 'watch far');
  assert.equal((await api(W.tok, 'POST', '/api/watches', { term: '0599123456' })).status, 400);
  for (let i = 0; i < 9; i++) await api(W.tok, 'POST', '/api/watches', { term: 'شيء ' + 'أبجدهوزحطي'[i] });
  assert.equal((await api(W.tok, 'POST', '/api/watches', { term: 'زيادة' })).status, 409);
  pass('التنبيهات: تُرفض الأرقام، والحد عشرة تنبيهات لكل مستخدم');

  ok(await api(A.tok, 'POST', '/api/offers', { has: [I('دواء ضغط', 2, 'علبة')], needs: [I('بامبرز', 2, 'عبوة')] }), 'A');
  ok(await api(B.tok, 'POST', '/api/offers', { has: [I('حفاضات أطفال', 2, 'عبوة')], needs: [I('دقيق', 10, 'كيلو')] }), 'B');
  ok(await api(Cc.tok, 'POST', '/api/offers', { has: [I('طحين', 10, 'كيلو'), I('عدس', 1, 'كيلو')], needs: [{ ...I('دواء ضغط', 2, 'علبة'), u: true }] }), 'C');
  await wait(900);
  const wn = (await api(W.tok, 'GET', '/api/notifications')).list.filter(x => x.kind === 'watch');
  assert.equal(wn.length, 1); assert.ok(wn[0].text.includes('طحين'));
  assert.equal((await api(far.tok, 'GET', '/api/notifications')).list.filter(x => x.kind === 'watch').length, 0);
  pass('ينبَّه من ينتظر «طحين» في منطقة قريبة حين يُنشر، ولا يُنبَّه من في منطقة بعيدة');

  /* ---------- الدائرة: السبب والتوافق ---------- */
  let [cy] = await cyclesOf(A);
  assert.ok(cy, 'تكوّنت الدائرة بفضل المرادفات');
  assert.equal(cy.size, 3);
  const kinds = cy.why.map(w => w.k);
  assert.ok(kinds.includes('urgent') && kinds.includes('nodirect') && kinds.includes('fair'), JSON.stringify(cy.why));
  assert.ok(cy.fair >= 0 && cy.fair <= 100);
  pass('كل دائرة تحمل سبب اقتراحها (حاجة عاجلة، لا تبادل مباشر ممكن، القرب) ونسبة توافق من 0 إلى 100');
  assert.ok(cy.members.every(m => 'alt' in m));
  const unb = cy.members.find(m => m.alt);
  assert.ok(unb, 'يوجد عضو ميزانه مختل في هذا السيناريو'); assert.ok(unb.alt.gap > 0 && ['self', 'prev'].includes(unb.alt.who));
  pass('العضو الذي يختل ميزانه يرى الفرق التقريبي، وبديلًا للموازنة من العروض إن وُجد');

  /* ---------- الاقتراحات ---------- */
  const X = await login('خالد', 'الزيتون'); await verify(X);
  ok(await api(X.tok, 'POST', '/api/offers', { has: [I('زيت', 2, 'لتر')], needs: [I('عدس', 1, 'كيلو')] }), 'X');
  await wait(600);
  const sg = ok(await api(X.tok, 'GET', '/api/suggestions'), 'sugg');
  const s1 = sg.items.find(i => i.offer.user.name === 'أبو خالد');
  assert.ok(s1 && s1.kind === 'has' && s1.give[0].t === 'عدس');
  assert.ok(!JSON.stringify(sg).includes('phone'));
  pass('الاقتراحات: يظهر لخالد أن أبا خالد عنده العدس الذي يحتاجه، حتى دون اكتمال دائرة');

  /* ---------- المفضلة ---------- */
  const mk = (await api(X.tok, 'GET', '/api/market')).list, cOffer = mk.find(o => o.user.name === 'أبو خالد'), xOffer = mk.find(o => o.mine);
  assert.equal((await api(X.tok, 'POST', `/api/offers/${xOffer.id}/save`, {})).status, 400);
  ok(await api(X.tok, 'POST', `/api/offers/${cOffer.id}/save`, {}), 'save');
  assert.ok((await api(X.tok, 'GET', '/api/market')).list.find(o => o.id === cOffer.id).saved);
  assert.equal((await api(X.tok, 'GET', '/api/saved')).list.length, 1);
  ok(await api(X.tok, 'POST', `/api/offers/${cOffer.id}/save`, { on: false }), 'unsave');
  assert.equal((await api(X.tok, 'GET', '/api/saved')).list.length, 0);
  assert.equal((await api(X.tok, 'POST', '/api/offers/nope/save', {})).status, 404);
  pass('المفضلة: حفظ عرض وإلغاؤه، ولا يُحفظ عرضك أنت ولا عرض غير موجود');

  /* ---------- الخريطة ---------- */
  const map = ok(await api(X.tok, 'GET', '/api/map'), 'map'), js = JSON.stringify(map);
  assert.ok(map.areas.find(a => a.area === 'الشاطئ').offers >= 1);
  for (const nm of ['أم محمود', 'ليلى', 'أبو خالد', 'خالد']) assert.ok(!js.includes(nm), 'الخريطة لا تكشف الأسماء: ' + nm);
  assert.ok(!/user_id|"id"/.test(js));
  pass('خريطة التبادل: أعداد لكل منطقة فقط، دون أسماء أو معرّفات أو عناوين');

  /* ---------- الإتمام مرة واحدة، وإعادة استخدام الرمز ---------- */
  for (const u of [A, B, Cc]) ok(await api(u.tok, 'POST', `/api/cycles/${cy.id}/accept`, { ack: true }), 'accept');
  assert.equal((await api(A.tok, 'POST', `/api/cycles/${cy.id}/accept`, { ack: true })).status, 409);
  cy = (await cyclesOf(A)).find(c => c.id === cy.id); assert.equal(cy.status, 'active');
  const users = { [A.id]: A, [B.id]: B, [Cc.id]: Cc };
  const codes = {};
  for (const u of [A, B, Cc]) for (const e of (await cyclesOf(u)).find(c => c.id === cy.id).edges) if (e.my_code) codes[e.pos] = e.my_code;
  const codes2 = {};
  for (const u of [A, B, Cc]) for (const e of (await cyclesOf(u)).find(c => c.id === cy.id).edges) if (e.my_code) codes2[e.pos] = e.my_code;
  assert.deepEqual(codes, codes2); pass('رموز الاستلام ثابتة بعد التفعيل، والموافقة المكررة تُرفض');
  assert.equal((await api(B.tok, 'POST', `/api/cycles/${cy.id}/rate`, { stars: 5 })).status, 409);
  pass('لا تقييم قبل اكتمال المقايضة');
  const e0 = cy.edges.find(e => e.pos === 0), e1 = cy.edges.find(e => e.pos === 1);
  // رمز خطوة أخرى لا يصلح لهذه الخطوة
  assert.equal((await api(users[e0.giver].tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: 0, code: codes[1] })).status, 400);
  // الرمز الصحيح مرتين في اللحظة نفسها: يُحسب مرة واحدة
  const rr = await Promise.all([1, 2, 3].map(() => api(users[e0.giver].tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: 0, code: codes[0] })));
  assert.ok(rr.every(r => r.status === 200));
  const dn = all(`SELECT COUNT(*) n FROM notifications WHERE user_id=? AND kind='delivered' AND cycle_id=?`, e0.receiver, cy.id)[0].n;
  assert.equal(dn, 1);
  pass('رمز خطوة لا يصلح لغيرها، والتأكيد المكرر في اللحظة نفسها يُحسب مرة واحدة دون إشعارات مكررة');
  ok(await api(users[e1.giver].tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: 1, code: codes[1] }), 'd1');
  const e2 = cy.edges.find(e => e.pos === 2);
  await Promise.all([api(users[e2.giver].tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: 2, code: codes[2] }), api(users[e2.receiver].tok, 'POST', `/api/cycles/${cy.id}/received`, { pos: 2 })]);
  assert.equal(get('SELECT status FROM cycles WHERE id=?', cy.id).status, 'done');
  assert.equal(all(`SELECT COUNT(*) n FROM notifications WHERE user_id=? AND kind='done' AND cycle_id=?`, A.id, cy.id)[0].n, 1);
  pass('الإتمام مرة واحدة حتى لو أكّد المعطي والمستلم في اللحظة نفسها');
  assert.equal((await api(A.tok, 'POST', `/api/cycles/${cy.id}/cancel`)).status, 409);
  assert.equal((await api(A.tok, 'POST', `/api/cycles/${cy.id}/decline`)).status, 409);
  pass('دائرة مكتملة لا تُلغى ولا تُرفض');

  /* ---------- التقييم ---------- */
  const done = (await cyclesOf(B)).find(c => c.id === cy.id);
  assert.ok(done.rate && done.rate.stars === null);
  assert.equal((await api(B.tok, 'POST', `/api/cycles/${cy.id}/rate`, { stars: 9 })).status, 400);
  assert.equal((await api(B.tok, 'POST', `/api/cycles/${cy.id}/rate`, { stars: 'x' })).status, 400);
  ok(await api(B.tok, 'POST', `/api/cycles/${cy.id}/rate`, { stars: 5 }), 'rate');
  assert.equal((await api(B.tok, 'POST', `/api/cycles/${cy.id}/rate`, { stars: 1 })).status, 409);
  assert.equal((await api(X.tok, 'POST', `/api/cycles/${cy.id}/rate`, { stars: 1 })).status, 404);
  L.invalidate();
  const ratee = (await api(B.tok, 'GET', '/api/people')).list.find(p => p.id === done.rate.ratee);
  assert.deepEqual(ratee.rating, { n: 1, avg: 5 });
  pass('التقييم: بعد الاكتمال فقط، لمن سلّمك فقط، مرة واحدة، من 1 إلى 5، ويظهر متوسطه في ملف الشخص');

  /* ---------- لوحة المشرف ---------- */
  assert.equal((await api(A.tok, 'GET', '/api/admin/stats')).status, 403);
  assert.equal((await api(A.tok, 'GET', '/api/admin/log')).status, 403);
  assert.equal((await api(A.tok, 'GET', '/api/admin/cycles')).status, 403);
  const st = ok(await api(admin.tok, 'GET', '/api/admin/stats'), 'stats');
  assert.ok(st.users >= 8 && st.cycles.done >= 1 && st.done30 >= 1 && st.completion30 === 100 && st.ratings === 1);
  assert.equal((await api(admin.tok, 'POST', '/api/admin/ban/' + admin2.id, { on: true })).status, 403);
  assert.equal((await api(admin.tok, 'POST', '/api/admin/verify/nobody', {})).status, 404);
  ok(await api(admin.tok, 'POST', `/api/admin/hide/${cOffer.id}`, { on: true }), 'hide');
  const log = ok(await api(admin.tok, 'GET', '/api/admin/log'), 'log').list;
  assert.ok(log.some(l => l.action === 'hide' && l.admin === 'المشرفة') && log.filter(l => l.action === 'verify').length >= 6);
  ok(await api(admin.tok, 'GET', '/api/admin/cycles'), 'cycles');
  pass('لوحة المشرف: مؤشرات حقيقية وسجل لكل إجراء، وغير المشرف ممنوع، ولا يُحظر مشرف من التطبيق');

  /* ---------- توفير البيانات ---------- */
  const r1 = await fetch(base + '/api/prices', { headers: { Authorization: 'Bearer ' + A.tok } }), tag = r1.headers.get('etag');
  assert.ok(tag && r1.headers.get('vary') === 'Authorization');
  const r2 = await fetch(base + '/api/prices', { headers: { Authorization: 'Bearer ' + A.tok, 'If-None-Match': tag } });
  assert.equal(r2.status, 304); assert.equal((await r2.text()).length, 0);
  pass('توفير البيانات: ما لم يتغير يُرسل «لم يتغير» (304) دون محتوى');

  /* ---------- الجلسات ---------- */
  // جلسة ثانية للحساب نفسه، كأنه دخل من جوال آخر
  const t2 = 'second-device-token-' + Date.now(), t1 = A.tok;
  require('../src/db').run('INSERT INTO sessions (token_hash, user_id, created_at, last_seen) VALUES (?,?,?,?)', require('../src/util').sha(t2), A.id, Date.now(), Date.now());
  ok(await api(t2, 'GET', '/api/me'), 'second session works');
  ok(await api(t2, 'POST', '/api/auth/logout-all'), 'logout-all');
  assert.equal((await api(t1, 'GET', '/api/me')).status, 401);
  assert.equal((await api(t2, 'GET', '/api/me')).status, 401);
  pass('الخروج من كل الأجهزة ينهي كل الجلسات فورًا');

  /* ---------- مدخلات غير صحيحة ---------- */
  for (const [m, u, b] of [['POST', '/api/watches', { term: '' }], ['POST', '/api/watches', 'x'], ['DELETE', '/api/watches/abc'], ['POST', '/api/offers/x/save', null]]) {
    const r = await api(X.tok, m, u, b === null ? undefined : b);
    assert.ok([200, 400, 404].includes(r.status), `${m} ${u} → ${r.status}`);
  }
  const bad = await fetch(base + '/api/watches', { method: 'POST', headers: { Authorization: 'Bearer ' + X.tok, 'Content-Type': 'application/json' }, body: '{bad json' });
  assert.equal(bad.status, 400);
  pass('المدخلات الفاسدة تُرفض برسالة واضحة دون أن يتعطل الخادم');

  console.log(`\nنجحت كل الاختبارات (${n}).`);
  server.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
