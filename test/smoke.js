// اختبار شامل للخادم: node test/smoke.js
'use strict';
const os = require('node:os'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daira-'));
Object.assign(process.env, { DB_PATH: path.join(dir, 't.db'), UPLOAD_DIR: path.join(dir, 'up'), PORT: '0', ADMIN_PHONES: '0590000001', DEV_SHOW_OTP: '1', PIN_PER_IP: '1000', START_PER_IP: '1000' });
const server = require('../server');
const L = require('../src/logic');
const { run } = require('../src/db');

let base;
const api = async (tok, method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  return { ...(Array.isArray(j) ? { list: j } : j), status: r.status };
};
const ok = (r, msg) => { assert.ok(r.status === 200, `${msg}: ${r.status} ${r.error}`); return r; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
let n = 0; const pass = (m) => console.log(`  ✓ ${++n}. ${m}`);

async function login(phone, name, area) {
  ok(await api(null, 'POST', '/api/auth/start', { phone }), 'start');
  const v = ok(await api(null, 'POST', '/api/auth/verify', { phone, pin: '4826' }), 'verify');
  ok(await api(v.token, 'PUT', '/api/me', { name, area }), 'profile');
  return { tok: v.token, id: v.user.id };
}

(async () => {
  await new Promise(r => server.on('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
  console.log('اختبار «دائرة»');

  // الهوية
  for (const weak of ['1234', '0000', '98765', '12', 'abcd'])
    assert.equal((await api(null, 'POST', '/api/auth/verify', { phone: '0591111111', pin: weak })).status, 400);
  pass('الرمز السري الضعيف أو القصير يُرفض عند إنشاء الحساب');
  const admin = await login('0590000001', 'المشرف', 'الشاطئ');
  const a = await login('0591000001', 'سارة', 'الشاطئ');
  const s2 = ok(await api(null, 'POST', '/api/auth/start', { phone: '+970591000001' }), 'start again');
  assert.equal(s2.exists, true); pass('الرقم المسجّل يُعرف حتى بصيغة مختلفة، فيطلب الرمز السري بدل إنشاء حساب');
  const b = await login('0591000002', 'أحمد', 'مدينة غزة');
  const c = await login('0591000003', 'ليلى', 'الزيتون');
  const far = await login('0591000004', 'سامي', 'رفح');
  const me1 = ok(await api(a.tok, 'GET', '/api/me'), 'me');
  assert.equal(me1.user.verified, false); pass('الحساب الجديد غير موثّق');

  // رقم واحد = حساب واحد
  const dupV = ok(await api(null, 'POST', '/api/auth/verify', { phone: '0591000001', pin: '٤٨٢٦' }), 'verify dup');
  assert.equal(dupV.user.id, a.id); pass('الرقم نفسه يعيد الحساب نفسه، فلا حسابات مكررة (والرمز بالأرقام العربية مقبول)');
  // الرمز الخاطئ: خمس محاولات ثم قفل، ويُبلَّغ صاحب الحساب
  for (let i = 0; i < 4; i++) assert.equal((await api(null, 'POST', '/api/auth/verify', { phone: '0591000002', pin: '7391' })).status, 400);
  assert.equal((await api(null, 'POST', '/api/auth/verify', { phone: '0591000002', pin: '7391' })).status, 429);
  assert.equal((await api(null, 'POST', '/api/auth/verify', { phone: '0591000002', pin: '4826' })).status, 429);
  assert.ok((await api(b.tok, 'GET', '/api/notifications')).list.some(x => x.kind === 'security'));
  pass('خمس محاولات خاطئة تقفل الحساب ربع ساعة حتى بالرمز الصحيح، ويُبلَّغ صاحبه');
  run('UPDATE users SET pin_locked_until=0 WHERE id=?', b.id);
  // نسيان الرمز: المشرف يمسحه، فتنتهي جلسات الحساب ويختار صاحبه رمزًا جديدًا
  assert.equal((await api(a.tok, 'POST', '/api/admin/reset-pin/' + far.id)).status, 403);
  assert.equal((await api(a.tok, 'POST', '/api/admin/phone/' + far.id)).status, 403);
  assert.match(ok(await api(admin.tok, 'POST', '/api/admin/phone/' + far.id), 'phone').phone, /^\+?\d{9,15}$/);
  assert.ok(ok(await api(admin.tok, 'GET', '/api/admin/log'), 'phone log').list.some(l => l.action === 'phone' && l.target === far.id));
  ok(await api(admin.tok, 'POST', '/api/admin/reset-pin/' + far.id), 'reset pin');
  assert.equal((await api(far.tok, 'GET', '/api/me')).status, 401);
  const st = ok(await api(null, 'POST', '/api/auth/start', { phone: '0591000004' }), 'start after reset');
  assert.equal(st.exists, false); assert.equal(st.reset, true);
  const far2 = ok(await api(null, 'POST', '/api/auth/verify', { phone: '0591000004', pin: '5173' }), 'new pin');
  assert.equal(far2.user.id, far.id); far.tok = far2.token;
  assert.equal((await api(null, 'POST', '/api/auth/verify', { phone: '0591000004', pin: '4826' })).status, 400);
  pass('المشرف وحده يعيد ضبط الرمز السري، فتنتهي الجلسات القديمة ويبقى الحساب نفسه برمز جديد');
  // تغيير الرمز يحتاج الرمز الحالي
  assert.equal((await api(far.tok, 'PUT', '/api/me/pin', { old: '0000', pin: '6284' })).status, 400);
  ok(await api(far.tok, 'PUT', '/api/me/pin', { old: '5173', pin: '6284' }), 'change pin');
  ok(await api(null, 'POST', '/api/auth/verify', { phone: '0591000004', pin: '6284' }), 'login new pin');
  pass('تغيير الرمز السري يحتاج الرمز الحالي');

  // التوثيق والتزكية
  const notAllowed = await api(a.tok, 'POST', '/api/vouch/' + b.id);
  assert.equal(notAllowed.status, 403); pass('غير الموثّق لا يستطيع التزكية');
  ok(await api(admin.tok, 'POST', '/api/admin/verify/' + a.id, {}), 'admin verify a');

  // اقتراح الأسعار: الموثّق يقترح، والمشرف وحده يرى الاقتراحات ويمسحها
  assert.equal((await api(b.tok, 'POST', '/api/prices/suggest', { name: 'طحين', unit: 'كيلو', price: 6 })).status, 403);
  assert.equal((await api(a.tok, 'POST', '/api/prices/suggest', { name: 'طحين', unit: 'كيلو', price: 0 })).status, 400);
  ok(await api(a.tok, 'POST', '/api/prices/suggest', { name: 'طحين', unit: 'كيلو', price: 5, area: 'الشاطئ' }), 'suggest');
  ok(await api(a.tok, 'POST', '/api/prices/suggest', { name: 'طحين', unit: 'كيلو', price: 4 }), 'suggest again');
  ok(await api(admin.tok, 'POST', '/api/prices/suggest', { name: 'طحين', unit: 'كيلو', price: 8 }), 'admin suggest');
  assert.equal((await api(a.tok, 'GET', '/api/admin/price-suggestions')).status, 403);
  const sg = ok(await api(admin.tok, 'GET', '/api/admin/price-suggestions'), 'suggestions').list.find(x => x.name === 'طحين' && x.unit === 'كيلو');
  assert.equal(sg.n, 2); assert.equal(sg.min, 4); assert.equal(sg.max, 8); assert.equal(sg.median, 6);
  ok(await api(admin.tok, 'POST', '/api/admin/price-suggestions/clear', { name: 'طحين', unit: 'كيلو' }), 'clear');
  assert.equal(ok(await api(admin.tok, 'GET', '/api/admin/price-suggestions'), 'suggestions 2').list.length, 0);
  pass('اقتراح السعر للموثّقين فقط، والأحدث يحلّ محل الأقدم، والمشرف يرى الوسط ويمسح بعد المراجعة');
  // سلعة غير موجودة في الجدول: تصل للمشرف بإشعار مرة واحدة، ويراها «جديدة»
  const nw = ok(await api(a.tok, 'POST', '/api/prices/suggest', { name: 'مروحة شحن', unit: 'قطعة', price: 120 }), 'suggest new item');
  assert.equal(nw.isNew, true);
  ok(await api(a.tok, 'POST', '/api/prices/suggest', { name: 'مروحة شحن', unit: 'قطعة', price: 110 }), 'suggest new item again');
  const an = ok(await api(admin.tok, 'GET', '/api/notifications'), 'admin notes').list.filter(x => x.kind === 'price');
  assert.equal(an.length, 1); assert.ok(an[0].text.includes('مروحة شحن'));
  const ng = ok(await api(admin.tok, 'GET', '/api/admin/price-suggestions'), 'suggestions 3').list.find(x => x.name === 'مروحة شحن');
  assert.equal(ng.current, null); assert.equal(ng.n, 1);
  ok(await api(admin.tok, 'POST', '/api/admin/price-suggestions/clear', { name: 'مروحة شحن', unit: 'قطعة' }), 'clear new');
  pass('السلعة غير الموجودة تصل للمشرف بإشعار واحد، ويراها «سلعة جديدة» ليضيفها');
  ok(await api(admin.tok, 'POST', '/api/admin/verify/' + b.id, {}), 'admin verify b');
  const notAdmin = await api(a.tok, 'POST', '/api/admin/verify/' + c.id, {});
  assert.equal(notAdmin.status, 403); pass('التوثيق المباشر للمشرف فقط');
  ok(await api(a.tok, 'POST', '/api/vouch/' + c.id), 'vouch 1');
  L.invalidate();
  assert.equal((await api(c.tok, 'GET', '/api/me')).user.verified, false); pass('تزكية واحدة لا تكفي');
  ok(await api(b.tok, 'POST', '/api/vouch/' + c.id), 'vouch 2');
  L.invalidate();
  assert.equal((await api(c.tok, 'GET', '/api/me')).user.verified, true); pass('تزكيتان من موثّقَين توثّقان الحساب');
  ok(await api(admin.tok, 'POST', '/api/admin/verify/' + far.id, {}), 'verify far');

  // المحتوى الممنوع
  const banned = await api(a.tok, 'POST', '/api/offers', { has: [{ t: 'ترامادول' }], needs: [{ t: 'طحين' }] });
  assert.equal(banned.status, 422); pass('العرض الممنوع يُرفض قبل النشر');

  // العروض ودائرة ثلاثية + عرض بعيد جغرافيًا لا يدخلها
  const oA = ok(await api(a.tok, 'POST', '/api/offers', { has: [{ t: 'طحين', q: 10, unit: 'كيلو' }], needs: [{ t: 'حفاضات أطفال' }] }), 'offer a');
  ok(await api(b.tok, 'POST', '/api/offers', { has: [{ t: 'حفاضات أطفال' }], needs: [{ t: 'دواء ضغط' }] }), 'offer b');
  ok(await api(c.tok, 'POST', '/api/offers', { has: [{ t: 'دواء ضغط' }], needs: [{ t: 'طحين' }] }), 'offer c');
  ok(await api(far.tok, 'POST', '/api/offers', { has: [{ t: 'حفاضات أطفال' }], needs: [{ t: 'دواء ضغط' }] }), 'offer far');
  const steal = await api(b.tok, 'PUT', '/api/offers/' + oA.id, { has: [{ t: 'x' }], needs: [{ t: 'y' }] });
  assert.equal(steal.status, 404); pass('لا يمكن تعديل عرض شخص آخر');
  assert.ok(oA.needs[0].u, 'urgent'); pass('الحاجة الصحية تُعلَّم عاجلة تلقائيًا');
  await wait(700);
  const cyA = ok(await api(a.tok, 'GET', '/api/cycles'), 'cycles').list;
  assert.equal(cyA.length, 1); const cy = cyA[0];
  assert.equal(cy.size, 3); pass('اكتُشفت دائرة ثلاثية');
  assert.ok(!cy.members.some(m => m.user.id === far.id)); pass('العرض في رفح لم يدخل دائرة مع مدينة غزة (قيد الجغرافيا)');
  const farC = ok(await api(far.tok, 'GET', '/api/cycles'), 'far').list;
  assert.equal(farC.length, 0);
  const peek = await api(far.tok, 'POST', `/api/cycles/${cy.id}/accept`);
  assert.equal(peek.status, 404); pass('غير الأعضاء لا يرون الدائرة ولا يتحكمون بها');
  const locked = await api(a.tok, 'DELETE', '/api/offers/' + oA.id);
  assert.equal(locked.status, 409); pass('العرض داخل دائرة لا يُحذف ولا يُعدَّل');

  // الموافقة
  for (const u of [a, b, c]) ok(await api(u.tok, 'POST', `/api/cycles/${cy.id}/accept`), 'accept');
  const act = ok(await api(a.tok, 'GET', '/api/cycles'), 'act').list[0];
  assert.equal(act.status, 'active'); pass('بعد موافقة الجميع بدأت مرحلة التسليم');
  const codesA = act.edges.filter(e => e.my_code); assert.equal(codesA.length, 1);
  assert.ok(act.edges.filter(e => e.receiver !== a.id).every(e => !e.my_code)); pass('كل مستلم يرى رمزه فقط، والخادم لا يرسل رموز غيره');

  // الحجز
  const pl = ok(await api(a.tok, 'GET', `/api/cycles/${cy.id}/places`), 'places');
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const badPlace = await api(a.tok, 'POST', `/api/cycles/${cy.id}/booking`, { date: tomorrow, time: '10:00', place: 'بيتي' });
  assert.equal(badPlace.status, 400); pass('لا يُقبل الحجز إلا في مكان عام مقترح');
  const past = await api(a.tok, 'POST', `/api/cycles/${cy.id}/booking`, { date: '2020-01-01', time: '10:00', place: pl.places[0].name });
  assert.equal(past.status, 400); pass('لا يُقبل موعد في الماضي');
  const bk = ok(await api(a.tok, 'POST', `/api/cycles/${cy.id}/booking`, { date: tomorrow, time: '10:00', place: pl.places[0].name }), 'book');
  assert.equal(bk.booking.confirmed, false);
  ok(await api(b.tok, 'POST', `/api/cycles/${cy.id}/booking/accept`, { ref: bk.booking.ref }), 'ba');
  const bk2 = ok(await api(c.tok, 'POST', `/api/cycles/${cy.id}/booking/accept`, { ref: bk.booking.ref }), 'bc');
  assert.equal(bk2.booking.confirmed, true); pass('الموعد لا يتأكد إلا بموافقة كل الأعضاء');

  // الرسائل
  const phoneMsg = await api(b.tok, 'POST', `/api/cycles/${cy.id}/messages`, { text: 'كلمني على 0599123456' });
  assert.equal(phoneMsg.status, 400); pass('الرسائل التي فيها أرقام هواتف تُمنع');
  ok(await api(b.tok, 'POST', `/api/cycles/${cy.id}/messages`, { text: 'سأكون هناك الساعة العاشرة' }), 'msg');
  assert.equal(ok(await api(c.tok, 'GET', `/api/cycles/${cy.id}/messages`), 'msgs').list.length, 1); pass('رسائل الدائرة تصل لأعضائها');

  // التسليم برمز الاستلام
  const view = async (u) => ok(await api(u.tok, 'GET', '/api/cycles'), 'v').list[0];
  const vb = await view(b), vc = await view(c), va = await view(a);
  const codeOf = { [a.id]: va.edges.find(e => e.my_code).my_code, [b.id]: vb.edges.find(e => e.my_code).my_code, [c.id]: vc.edges.find(e => e.my_code).my_code };
  const eA = va.edges.find(e => e.giver === a.id);
  const wrongGiver = await api(b.tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: eA.pos, code: codeOf[eA.receiver] });
  assert.equal(wrongGiver.status, 403); pass('لا يستطيع أحد تأكيد تسليم ليس عليه');
  for (let i = 0; i < 4; i++) assert.equal((await api(a.tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: eA.pos, code: 'AAAAAAAA' })).status, 400);
  const lock = await api(a.tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: eA.pos, code: 'AAAAAAAA' });
  const lock2 = await api(a.tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: eA.pos, code: codeOf[eA.receiver] });
  assert.equal(lock2.status, 429); pass('بعد 5 محاولات خاطئة يُقفل التأكيد على الخادم حتى مع الرمز الصحيح');
  void lock;
  run('UPDATE edges SET locked_until=0, fails=0');
  ok(await api(a.tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: eA.pos, code: codeOf[eA.receiver].toLowerCase() }), 'deliver a');
  pass('الرمز الصحيح يؤكد التسليم');
  const eB = va.edges.find(e => e.giver === b.id);
  ok(await api(b.tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: eB.pos, code: codeOf[eB.receiver] }), 'deliver b');

  // ليلى استلمت ولم تسلّم: بعد 24 ساعة تُحذَّر
  run('UPDATE edges SET delivered_at=delivered_at-? WHERE delivered_at IS NOT NULL', 25 * 36e5);
  L.invalidate();
  const ppl = ok(await api(a.tok, 'GET', '/api/people'), 'people').list;
  const pc = ppl.find(p => p.id === c.id), pa = ppl.find(p => p.id === a.id);
  assert.equal(pc.trust.warn, true); pass('من استلم ولم يسلّم خلال 24 ساعة ظهرت عليه علامة تحذير');
  assert.equal(pa.trust.gave, 1); pass('من سلّم زاد رصيد ثقته');
  const meA = ok(await api(a.tok, 'GET', '/api/me'), 'meA');
  assert.equal(meA.user.penalized, true); pass('من زكّى المتهرّبة فقد حق التزكية');
  const noVouch = await api(a.tok, 'POST', '/api/vouch/' + far.id);
  assert.equal(noVouch.status, 403);
  const cancel = await api(a.tok, 'POST', `/api/cycles/${cy.id}/cancel`);
  assert.equal(cancel.status, 409); pass('لا يمكن إلغاء دائرة بدأ فيها التسليم');

  // ليلى تسلّم متأخرة فتكتمل الدائرة ويزول التحذير
  const eC = va.edges.find(e => e.giver === c.id);
  const rc = [a, b, c].find(u => u.id === eC.receiver);
  ok(await api(rc.tok, 'POST', `/api/cycles/${cy.id}/received`, { pos: eC.pos }), 'self received');
  const done = await view(a);
  assert.equal(done.status, 'done'); pass('المستلم يستطيع تأكيد استلامه بنفسه، فاكتملت الدائرة');
  L.invalidate();
  assert.equal(ok(await api(a.tok, 'GET', '/api/people'), 'p').list.find(p => p.id === c.id).trust.warn, false); pass('بعد التسليم زال التحذير');

  // انتهاء المهلة
  const o1 = ok(await api(b.tok, 'POST', '/api/offers', { has: [{ t: 'بطانية', q: 2, unit: 'قطعة' }], needs: [{ t: 'غاز طبخ' }] }), 'o1');
  ok(await api(far.tok, 'POST', '/api/offers/' + (await api(far.tok, 'GET', '/api/me')).offers[0].id + '/close'), 'close far');
  const e1 = await login('0591000005', 'منى', 'الشجاعية');
  ok(await api(admin.tok, 'POST', '/api/admin/verify/' + e1.id, {}), 've1');
  ok(await api(e1.tok, 'POST', '/api/offers', { has: [{ t: 'غاز طبخ', q: 1, unit: 'اسطوانة' }], needs: [{ t: 'بطانية' }] }), 'e1 offer');
  await wait(700);
  const pend = ok(await api(e1.tok, 'GET', '/api/cycles'), 'pend').list.find(x => x.status === 'proposed');
  assert.ok(pend); pass('اكتُشف تبادل مباشر جديد');
  run('UPDATE cycles SET created_at=created_at-? WHERE id=?', 73 * 36e5, pend.id);
  L.sweep();
  assert.equal(ok(await api(e1.tok, 'GET', '/api/cycles'), 'x').list.find(x => x.id === pend.id).status, 'expired'); pass('الدائرة التي لم يوافق عليها الجميع خلال 72 ساعة تنتهي وتعود عروضها');
  void o1;

  // إخفاء العرض بالبلاغات
  const offerE = (await api(e1.tok, 'GET', '/api/me')).offers[0];
  for (const u of [a, b, admin]) await api(u.tok, 'POST', `/api/offers/${offerE.id}/report`, { reason: 'اختبار' });
  const mk = ok(await api(b.tok, 'GET', '/api/market'), 'market').list;
  assert.ok(!mk.some(o => o.id === offerE.id)); pass('العرض الذي يتلقى 3 بلاغات يُخفى حتى يراجعه المشرف');

  // نسخة العرض /demo تحمّل الخادم الوهمي قبل الواجهة، والصفحة الحقيقية لا تحمّله أبدًا
  const page = async p => (await fetch(base + p)).text(), demo = await page('/demo');
  assert.ok(demo.indexOf('/demo.js') > 0 && demo.indexOf('/demo.js') < demo.indexOf('/app.js')); assert.ok(!(await page('/')).includes('/demo.js'));
  assert.ok((await page('/demo.js')).includes("'localStorage', { value: window.sessionStorage }")); pass('نسخة العرض /demo معزولة عن التطبيق الحقيقي');

  console.log(`\nنجحت كل الاختبارات (${n}).`);
  server.close(); process.exit(0);
})().catch(e => { console.error('\n✗ فشل:', e.message); process.exit(1); });
