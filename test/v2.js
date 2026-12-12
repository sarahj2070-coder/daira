// اختبارات الإصدار 2: نقطة الأمانة، الهوية، الرسائل، القيمة، الإشعارات، التوسّع، الأمان
'use strict';
const os = require('node:os'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert'), crypto = require('node:crypto');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daira2-'));
Object.assign(process.env, { DB_PATH: path.join(dir, 't.db'), UPLOAD_DIR: path.join(dir, 'up'), BACKUP_DIR: path.join(dir, 'bk'), PORT: '0', ADMIN_PHONES: '0590000001', DEV_SHOW_OTP: '1', PIN_PER_IP: '1000', START_PER_IP: '1000', NEW_ACCOUNTS_PER_IP: '1000', OTP_PER_IP: '1000' });
const server = require('../server');
const L = require('../src/logic'), push = require('../src/push');
const { run, get, all } = require('../src/db');
const { hasContact } = require('../src/util');

let base, n = 0;
const pass = (m) => console.log(`  ✓ ${++n}. ${m}`);
const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function api(tok, method, url, body, extra = {}) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...extra }, body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  return { ...(Array.isArray(j) ? { list: j } : j), status: r.status, headers: r.headers };
}
const ok = (r, m) => { assert.equal(r.status, 200, `${m}: ${r.status} ${r.error}`); return r; };
let phoneN = 100;
async function login(name, area, dev) {
  const phone = '05920' + String(phoneN++).padStart(5, '0'), H = dev ? { 'X-Device': dev } : {};
  const s = ok(await api(null, 'POST', '/api/auth/start', { phone }, H), 'start');
  const v = await api(null, 'POST', '/api/auth/verify', { phone, pin: '4826' }, H);
  if (v.status !== 200) return v;
  ok(await api(v.token, 'PUT', '/api/me', { name, area }), 'profile');
  return { tok: v.token, id: v.user.id, phone };
}
async function adminLogin() {
  const s = ok(await api(null, 'POST', '/api/auth/start', { phone: '0590000001' }), 's');
  const v = ok(await api(null, 'POST', '/api/auth/verify', { phone: '0590000001', pin: '4826' }), 'v');
  ok(await api(v.token, 'PUT', '/api/me', { name: 'المشرف', area: 'الشاطئ' }), 'p');
  return { tok: v.token, id: v.user.id };
}

(async () => {
  await new Promise(r => server.on('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
  console.log('اختبارات الإصدار 2');
  const admin = await adminLogin();
  const verify = async (u) => ok(await api(admin.tok, 'POST', '/api/admin/verify/' + u.id, {}), 'verify');

  /* ---------- الرسائل ووسائل التواصل ---------- */
  for (const t of ['رقمي صفر خمسة تسعة تسعة واحد اثنين ثلاثة اربعة خمسة ستة', '٠٥٩٩١٢٣٤٥٦', '0 5 9 9 1 2 3 4 5 6', 'ahmad@gmail.com', 'كلمني واتس 0599']) assert.ok(hasContact(t), t);
  for (const t of ['عندي 3 أكياس طحين و2 علبة فول', 'موعدنا الساعة 10 يوم 12', 'سأكون عند البوابة']) assert.ok(!hasContact(t), t);
  pass('كشف أرقام الهواتف حتى المكتوبة بالحروف أو الأرقام العربية أو المفصولة، دون منع الكلام العادي');

  /* ---------- الهوية ---------- */
  const dev = crypto.randomBytes(12).toString('hex');
  const d1 = await login('حساب1', 'الشاطئ', dev), d2 = await login('حساب2', 'الشاطئ', dev);
  const d3 = await login('حساب3', 'الشاطئ', dev);
  assert.equal(d3.status, 403); pass('لا يُنشأ أكثر من حسابين من الجهاز نفسه');
  await verify(d1);
  const self = await api(d1.tok, 'POST', '/api/vouch/' + d2.id);
  assert.equal(self.status, 403); pass('لا يمكن تزكية حساب أُنشئ من الجهاز نفسه');

  const s1 = await login('سارة', 'الشاطئ'), a1 = await login('أحمد', 'مدينة غزة'), l1 = await login('ليلى', 'الزيتون');
  await verify(s1); await verify(a1);
  ok(await api(s1.tok, 'POST', '/api/vouch/' + l1.id), 'v1'); ok(await api(a1.tok, 'POST', '/api/vouch/' + l1.id), 'v2');
  L.invalidate();
  const lme = ok(await api(l1.tok, 'GET', '/api/me'), 'me');
  assert.equal(lme.user.verified, true);
  const novice = await login('جديد', 'الشاطئ');
  const nv = await api(l1.tok, 'POST', '/api/vouch/' + novice.id);
  assert.equal(nv.status, 403); pass('من وُثّق بالتزكية لا يستطيع التزكية قبل أن يُكمل مقايضة ناجحة');

  ok(await api(novice.tok, 'POST', '/api/offers', { has: [{ t: 'سكر' }], needs: [{ t: 'شاي' }] }), 'o1');
  const second = await api(novice.tok, 'POST', '/api/offers', { has: [{ t: 'ملح' }], needs: [{ t: 'قهوة' }] });
  assert.equal(second.status, 409); pass('الحساب الجديد يبدأ بعرض واحد مفتوح حتى أول مقايضة ناجحة');
  const phoneOffer = await api(s1.tok, 'POST', '/api/offers', { has: [{ t: 'طحين اتصل صفر خمسة تسعة تسعة واحد اثنين ثلاثة اربعة خمسة ستة' }], needs: [{ t: 'زيت' }] });
  assert.equal(phoneOffer.status, 400); pass('لا يُقبل عرض فيه رقم هاتف مكتوب بالحروف');

  /* ---------- العدل في القيمة بدون ذكاء اصطناعي ---------- */
  const v1 = await login('قيمة1', 'الشاطئ'), v2 = await login('قيمة2', 'الشاطئ');
  await verify(v1); await verify(v2);
  const ov1 = ok(await api(v1.tok, 'POST', '/api/offers', { has: [{ t: 'عدس' }], needs: [{ t: 'انسولين' }] }), 'ov1');
  ok(await api(v2.tok, 'POST', '/api/offers', { has: [{ t: 'انسولين' }], needs: [{ t: 'عدس' }] }), 'ov2');
  assert.equal(ov1.has[0].value, 10); assert.equal(ov1.needs[0].value, 80);
  await wait(700);
  assert.equal(ok(await api(v1.tok, 'GET', '/api/cycles'), 'c').list.length, 0); pass('جدول الأسعار يمنع مبادلة كيلو عدس (10 ₪) بقلم أنسولين (80 ₪) حتى دون ذكاء اصطناعي');

  /* ---------- القيمة: الكمية والأسعار والموازنة ---------- */
  const pr = ok(await api(s1.tok, 'GET', '/api/prices'), 'prices');
  assert.ok(pr.list.length > 20 && pr.initial); pass('جدول الأسعار متاح للجميع، ومعلَّم أنه ابتدائي');
  const notAdm = await api(s1.tok, 'PUT', '/api/admin/prices', { list: pr.list }); assert.equal(notAdm.status, 403);
  const flourList = pr.list.map(p => p.name === 'طحين' ? { ...p, price: 6 } : p);
  const upd = ok(await api(admin.tok, 'PUT', '/api/admin/prices', { list: flourList }), 'upd');
  assert.equal(upd.list.find(p => p.name === 'طحين').price, 6); assert.equal(upd.by, 'المشرف'); pass('المشرف وحده يحدّث الأسعار حسب السوق، ويظهر من حدّثها');
  const oS = ok(await api(s1.tok, 'POST', '/api/offers', { has: [{ t: 'طحين', q: 1, unit: 'كيلو' }], needs: [{ t: 'حفاضات أطفال' }] }), 'os');
  ok(await api(a1.tok, 'POST', '/api/offers', { has: [{ t: 'حفاضات أطفال' }], needs: [{ t: 'دواء ضغط' }] }), 'oa');
  ok(await api(l1.tok, 'POST', '/api/offers', { has: [{ t: 'دواء ضغط' }], needs: [{ t: 'طحين' }] }), 'ol');
  await wait(700);
  assert.equal(ok(await api(s1.tok, 'GET', '/api/cycles'), 'c0').list.filter(c => c.status === 'proposed').length, 0);
  pass('الكمية تُحسب: كيلو طحين واحد لا يُبادَل بعبوة حفاضات');
  ok(await api(s1.tok, 'PUT', '/api/offers/' + oS.id, { has: [{ t: 'كيسين طحين' }], needs: [{ t: 'حفاضات أطفال' }] }), 'edit');
  await wait(700);
  ok(await api(s1.tok, 'PUT', '/api/offers/' + oS.id, { has: [{ t: 'طحين', q: 8, unit: 'كيلو' }], needs: [{ t: 'حفاضات أطفال' }] }), 'edit2');
  await wait(700);
  const cy = ok(await api(s1.tok, 'GET', '/api/cycles'), 'cy').list.find(c => c.status === 'proposed');
  assert.ok(cy && cy.size === 3); assert.ok(cy.members.every(m => m.balance.label !== 'big'));
  assert.equal(cy.edges.find(e => e.giver === s1.id).value, 48);
  pass('بعد تعديل الكمية إلى 8 كيلو تكوّنت دائرة متوازنة، والقيمة محسوبة بسعر المشرف الجديد');

  const t1 = await login('موازنة1', 'الشاطئ'), t2 = await login('موازنة2', 'الشاطئ'); await verify(t1); await verify(t2);
  ok(await api(t1.tok, 'POST', '/api/offers', { has: [{ t: 'عدس', q: 1, unit: 'كيلو' }, { t: 'سكر', q: 2, unit: 'كيلو' }], needs: [{ t: 'زيت', q: 2, unit: 'لتر' }] }), 't1');
  ok(await api(t2.tok, 'POST', '/api/offers', { has: [{ t: 'زيت', q: 2, unit: 'لتر' }], needs: [{ t: 'عدس' }] }), 't2');
  await wait(700);
  const tc = ok(await api(t1.tok, 'GET', '/api/cycles'), 'tc').list[0];
  const te = tc.edges.find(e => e.giver === t1.id);
  assert.ok(te.items.some(x => x.topup && x.t === 'سكر')); assert.equal(tc.members.find(m => m.me).balance.label, 'balanced');
  pass('الموازنة: أُضيف السكر تلقائيًا إلى كيلو العدس ليعادل لتري الزيت');

  const u1 = await login('فرق1', 'الشاطئ'), u2 = await login('فرق2', 'الشاطئ'); await verify(u1); await verify(u2);
  ok(await api(u1.tok, 'POST', '/api/offers', { has: [{ t: 'حليب أطفال', q: 2, unit: 'علبة' }], needs: [{ t: 'عدس' }] }), 'u1');
  ok(await api(u2.tok, 'POST', '/api/offers', { has: [{ t: 'عدس', q: 4, unit: 'كيلو' }], needs: [{ t: 'حليب أطفال' }] }), 'u2');
  await wait(700);
  const uc = ok(await api(u1.tok, 'GET', '/api/cycles'), 'uc').list[0];
  assert.equal(uc.members.find(m => m.me).balance.label, 'big');
  const noAck = await api(u1.tok, 'POST', `/api/cycles/${uc.id}/accept`);
  assert.equal(noAck.status, 409); assert.ok(noAck.error.includes('₪'));
  ok(await api(u2.tok, 'POST', `/api/cycles/${uc.id}/accept`), 'u2 accept');
  ok(await api(u1.tok, 'POST', `/api/cycles/${uc.id}/accept`, { ack: true }), 'ack');
  pass('القرار للناس: من يعطي أكثر بكثير لا تُسجَّل موافقته إلا إن وافق صراحة على الفرق');

  const w1 = await login('مبالغة1', 'الشاطئ'), w2 = await login('مبالغة2', 'الشاطئ'); await verify(w1); await verify(w2);
  ok(await api(w1.tok, 'POST', '/api/offers', { has: [{ t: 'خيمة' }], needs: [{ t: 'ملح' }] }), 'w1');
  ok(await api(w2.tok, 'POST', '/api/offers', { has: [{ t: 'ملح' }], needs: [{ t: 'خيمة' }] }), 'w2');
  await wait(700);
  assert.equal(ok(await api(w1.tok, 'GET', '/api/cycles'), 'w').list.length, 0); pass('الفرق المبالغ فيه (خيمة مقابل ملح) لا يُقترح أصلًا');

  // إكمال الدائرة الثلاثية تسليمًا مباشرًا برمز الاستلام
  for (const u of [s1, a1, l1]) ok(await api(u.tok, 'POST', `/api/cycles/${cy.id}/accept`), 'acc');
  const codes = {};
  for (const u of [s1, a1, l1]) for (const e of ok(await api(u.tok, 'GET', '/api/cycles'), 'x').list.find(c => c.id === cy.id).edges) if (e.my_code) codes[e.pos] = e.my_code;
  for (const e of cy.edges) { const g = [s1, a1, l1].find(u => u.id === e.giver); ok(await api(g.tok, 'POST', `/api/cycles/${cy.id}/deliver`, { pos: e.pos, code: codes[e.pos] }), 'del'); }
  assert.equal(ok(await api(s1.tok, 'GET', '/api/cycles'), 'f').list.find(c => c.id === cy.id).status, 'done');
  L.invalidate();
  assert.equal(ok(await api(l1.tok, 'GET', '/api/me'), 'm').user.can_vouch, true); pass('بعد أول مقايضة ناجحة صار يحق له التزكية');
  const st = ok(await api(novice.tok, 'GET', '/api/stories'), 'stories').list;
  assert.ok(st.length >= 1 && st[0].size === 3 && st[0].items.length >= 3);
  assert.ok(!JSON.stringify(st).includes('سارة') && !JSON.stringify(st).includes(s1.id)); pass('قصص الحي تعرض المقايضات المكتملة بلا أسماء ولا معرّفات أشخاص');

  /* ---------- الإشعارات الفورية ---------- */
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16), payload = 'وجدنا لك دائرة تبادل';
  const blob = push.encrypt(payload, ua.getPublicKey().toString('base64url'), auth.toString('base64url'));
  const salt = blob.subarray(0, 16), idlen = blob[20], asPub = blob.subarray(21, 21 + idlen), ct = blob.subarray(21 + idlen);
  const secret = ua.computeSecret(asPub);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(-16));
  const plain = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
  assert.equal(plain.subarray(0, -1).toString(), payload); assert.equal(plain.at(-1), 2);
  const [h, b, sig] = push.jwt('https://fcm.googleapis.com').split('.');
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${b}`), { key: crypto.createPublicKey(push.vapid().priv), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  pass('تشفير الإشعارات الفورية وتوقيعها صحيحان حسب المعايير (RFC 8291 و 8292)');
  const badSub = await api(s1.tok, 'POST', '/api/push/subscribe', { endpoint: 'http://evil.local', keys: { p256dh: 'x', auth: 'y' } });
  assert.equal(badSub.status, 400);
  ok(await api(s1.tok, 'POST', '/api/push/subscribe', { endpoint: 'https://push.example.com/abc', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } }), 'sub');
  assert.ok(push.hasSubs(s1.id)); pass('الاشتراك في الإشعارات يُتحقق منه، ويُرفض الاشتراك المزيّف');

  /* ---------- التوسّع والنسخ الاحتياطي ---------- */
  const before = get('SELECT COUNT(*) n FROM cycles').n;
  L.matchNow(); L.matchNow();
  assert.equal(get('SELECT COUNT(*) n FROM cycles').n, before); pass('تشغيل المطابقة مرتين معًا لا يكرر الدوائر (معاملة واحدة)');
  assert.ok(get('SELECT COUNT(*) n FROM rl').n > 0); pass('حدود الطلبات محفوظة في قاعدة البيانات فتبقى بعد إعادة التشغيل');
  const f = L.backup() || fs.readdirSync(process.env.BACKUP_DIR).map(x => path.join(process.env.BACKUP_DIR, x))[0];
  assert.ok(f && fs.existsSync(f) && fs.statSync(f).size > 1000); pass('النسخ الاحتياطي اليومي يُنشئ نسخة كاملة من قاعدة البيانات');

  /* ---------- محاولات اختراق ---------- */
  const xss = await login('<img src=x onerror=alert(1)>علي', 'الشاطئ');
  const xu = ok(await api(xss.tok, 'GET', '/api/me'), 'x').user.name;
  assert.ok(!/[<>]/.test(xu)); pass('الأكواد الخبيثة في الأسماء تُنظَّف');
  const sqli = await login("x'); DROP TABLE users;--", 'الشاطئ');
  assert.ok(sqli.tok && get('SELECT COUNT(*) n FROM users').n > 5); pass('حقن SQL لا يؤثر (كل الاستعلامات مُعدّة مسبقًا)');
  const trav = await fetch(base + '/photos/..%2Ft.db'); assert.equal(trav.status, 404);
  const trav2 = await fetch(base + '/photos/../../src/config.js'); assert.notEqual((await trav2.text()).includes('APP_SECRET'), true); pass('لا يمكن قراءة ملفات الخادم عبر مسار الصور');
  const big = await api(s1.tok, 'POST', '/api/offers', JSON.stringify({ has: 'x'.repeat(70000) }));
  assert.equal(big.status, 413); pass('الطلبات الضخمة تُرفض');
  const fake = await api('fake-token', 'GET', '/api/me'); assert.equal(fake.status, 401); pass('الجلسات المزيّفة تُرفض');
  const other = await api(novice.tok, 'GET', `/api/cycles/${cy.id}/messages`); assert.equal(other.status, 404);
  const steal = await api(novice.tok, 'POST', `/api/cycles/${cy.id}/accept`, { ack: true }); assert.equal(steal.status, 404); pass('لا يصل أحد إلى دائرة ليس طرفًا فيها');
  const hd = await fetch(base + '/'); assert.ok(hd.headers.get('content-security-policy')?.includes("script-src 'self'")); assert.equal(hd.headers.get('x-content-type-options'), 'nosniff');
  pass('رؤوس الحماية (CSP وغيرها) مفعّلة');
  const tgt = ok(await api(a1.tok, 'GET', '/api/market'), 'mk').list.find(o => o.user.id !== a1.id);
  assert.equal((await api(a1.tok, 'POST', `/api/offers/${tgt.id}/report`, {})).status, 400);
  ok(await api(a1.tok, 'POST', `/api/offers/${tgt.id}/report`, { reason: 'عرض كاذب أو احتيال' }), 'rep');
  const amk = ok(await api(admin.tok, 'GET', '/api/market'), 'amk').list.find(o => o.id === tgt.id);
  assert.ok(amk.reports.includes('عرض كاذب أو احتيال'));
  assert.ok(!ok(await api(a1.tok, 'GET', '/api/market'), 'm2').list.find(o => o.id === tgt.id).reports); pass('البلاغ يتطلب سببًا، والمشرف وحده يرى أسباب البلاغات');
  ok(await api(a1.tok, 'DELETE', `/api/offers/${tgt.id}/report`), 'unrep');
  assert.ok(!ok(await api(a1.tok, 'GET', '/api/market'), 'm3').list.find(o => o.id === tgt.id).reported); pass('يستطيع المبلّغ إلغاء بلاغه');
  const sus = ok(await api(admin.tok, 'GET', '/api/admin/suspicious'), 'sus');
  assert.ok(sus.shared_devices.some(x => x.count >= 2)); pass('المشرف يرى الأجهزة التي عليها أكثر من حساب');

  console.log(`\nنجحت كل الاختبارات (${n}).`);
  server.close(); process.exit(0);
})().catch(e => { console.error('\n✗ فشل:', e.message); process.exit(1); });
