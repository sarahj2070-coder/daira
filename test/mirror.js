// اختبار النسخة الدائمة على Turso: node test/mirror.js
// خادم Turso وهمي (يطبّق واجهة Hrana على قاعدة SQLite ثانية)، ثم نتأكد أن كل كتابة وصلت إليه،
// وأن خادمًا جديدًا بقرص فارغ (مثل Render بعد إعادة التشغيل) يستعيد كل شيء: الحسابات والرموز السرية والعروض والصور.
'use strict';
const os = require('node:os'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert'), http = require('node:http');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daira-m-'));
const remote = new DatabaseSync(path.join(dir, 'remote.db'));
let n = 0; const pass = (m) => console.log(`  ✓ ${++n}. ${m}`);

// ---- Turso وهمي ----
const val = (v) => v === null || v === undefined ? { type: 'null' } : typeof v === 'bigint' ? { type: 'integer', value: String(v) }
  : typeof v === 'number' ? (Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v })
  : v instanceof Uint8Array ? { type: 'blob', base64: Buffer.from(v).toString('base64') } : { type: 'text', value: String(v) };
const unval = (c) => c.type === 'null' ? null : c.type === 'integer' ? Number(c.value) : c.type === 'float' ? c.value : c.type === 'blob' ? Buffer.from(c.base64, 'base64') : c.value;
function exec(s) {
  const st = remote.prepare(s.sql);
  const args = s.named_args ? Object.fromEntries(s.named_args.map(a => [a.name.slice(1), unval(a.value)])) : (s.args || []).map(unval);
  const rows = s.named_args ? (st.columns().length ? st.all(args) : (st.run(args), [])) : (st.columns().length ? st.all(...args) : (st.run(...args), []));
  const cols = st.columns().map(c => ({ name: c.name }));
  return { cols, rows: rows.map(r => cols.map(c => val(r[c.name]))), affected_row_count: 0 };
}
let writes = 0;
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    assert.equal(req.headers.authorization, 'Bearer test-token');
    const out = JSON.parse(b).requests.map(r => {
      try {
        if (r.type === 'close') return { type: 'ok', response: { type: 'close' } };
        if (r.type === 'sequence') { remote.exec(r.sql); return { type: 'ok', response: { type: 'sequence' } }; }
        if (r.type === 'execute') return { type: 'ok', response: { type: 'execute', result: exec(r.stmt) } };
        if (r.type === 'batch') {
          const ok = [], step_results = [], step_errors = [];
          const cond = (c) => !c ? true : c.type === 'ok' ? ok[c.step] === true : c.type === 'not' ? !cond(c.cond) : false;
          r.batch.steps.forEach((s, i) => {
            if (!cond(s.condition)) { ok[i] = false; step_results.push(null); step_errors.push(null); return; }
            try { if (/^(BEGIN|COMMIT|ROLLBACK)/.test(s.stmt.sql)) remote.exec(s.stmt.sql); else { exec(s.stmt); writes++; } ok[i] = true; step_results.push({ cols: [], rows: [] }); step_errors.push(null); }
            catch (e) { ok[i] = false; step_results.push(null); step_errors.push({ message: e.message }); }
          });
          return { type: 'ok', response: { type: 'batch', result: { step_results, step_errors } } };
        }
      } catch (e) { return { type: 'error', error: { message: e.message } }; }
    });
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ baton: null, base_url: null, results: out }));
  });
});

// ---- تشغيل خادم «دائرة» كعملية منفصلة ----
function start(dbName, port) {
  const env = { ...process.env, DB_PATH: path.join(dir, dbName), UPLOAD_DIR: path.join(dir, dbName + '-up'), BACKUP_DIR: path.join(dir, 'bk'), PORT: String(port),
    ADMIN_PHONES: '0590000001', TURSO_DATABASE_URL: 'http://127.0.0.1:' + fake.address().port, TURSO_AUTH_TOKEN: 'test-token' };
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; p.stdout.on('data', d => log += d); p.stderr.on('data', d => log += d);
  p.log = () => log;
  p.up = new Promise((ok, no) => { const t = setInterval(() => { if (/تعمل على المنفذ/.test(log)) { clearInterval(t); ok(); } if (p.exitCode !== null) { clearInterval(t); no(new Error(log)); } }, 50); });
  return p;
}
async function api(port, tok, method, url, body, raw) {
  const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, headers: { ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: raw || (body ? JSON.stringify(body) : undefined) });
  const ct = r.headers.get('content-type') || '';
  const j = ct.includes('json') ? await r.json() : { bytes: Buffer.from(await r.arrayBuffer()) };
  return { ...(Array.isArray(j) ? { list: j } : j), status: r.status };
}
const ok = (r, m) => { assert.equal(r.status, 200, `${m}: ${r.status} ${r.error}`); return r; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const dump = (db) => db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'rl' ORDER BY name`).all()
  .map(({ name }) => name + ':' + JSON.stringify(db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all(), (k, v) => v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v)).join('\n');

(async () => {
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  console.log('اختبار النسخة الدائمة على Turso');

  // الخادم الأول
  const A = start('a.db', 3901); await A.up;
  const adm = ok(await api(3901, null, 'POST', '/api/auth/verify', { phone: '0590000001', pin: '8152' }), 'admin');
  ok(await api(3901, adm.token, 'PUT', '/api/me', { name: 'المشرف', area: 'الشاطئ' }), 'p');
  const u = ok(await api(3901, null, 'POST', '/api/auth/verify', { phone: '0591234567', pin: '3947' }), 'user');
  ok(await api(3901, u.token, 'PUT', '/api/me', { name: 'منى', area: 'الشاطئ' }), 'p2');
  ok(await api(3901, adm.token, 'POST', '/api/admin/verify/' + u.user.id, {}), 'verify');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(300, 7)]);
  const ph = ok(await api(3901, u.token, 'POST', '/api/photos', null, png), 'photo');
  ok(await api(3901, u.token, 'POST', '/api/offers', { has: [{ t: 'طحين', q: 2, unit: 'كيس' }], needs: [{ t: 'زيت', q: 3, unit: 'لتر' }], photos: [ph.name] }), 'offer');
  await wait(1500); // حتى تصل الكتابات
  assert.ok(writes > 5, 'وصلت كتابات إلى Turso');
  const local = new DatabaseSync(path.join(dir, 'a.db'), { readOnly: true });
  assert.equal(dump(remote), dump(local)); local.close();
  pass('كل كتابة وصلت إلى Turso بالترتيب، والنسختان متطابقتان تمامًا (عدا حدود الطلبات)');
  A.kill(); await wait(300);

  // خادم جديد بقرص فارغ: مثل Render بعد النوم أو التحديث
  const B = start('b.db', 3902); await B.up;
  assert.match(B.log(), /استُعيد \d+ صفًا/);
  const again = ok(await api(3902, null, 'POST', '/api/auth/verify', { phone: '0591234567', pin: '3947' }), 'login after restart');
  assert.equal(again.user.id, u.user.id);
  assert.equal((await api(3902, null, 'POST', '/api/auth/verify', { phone: '0591234567', pin: '1111' })).status, 400);
  const me = ok(await api(3902, again.token, 'GET', '/api/me'), 'me');
  assert.equal(me.user.verified, true); assert.equal(me.offers.length, 1); assert.equal(me.offers[0].has[0].t, 'طحين');
  const img = await api(3902, null, 'GET', '/photos/' + ph.name);
  assert.equal(img.status, 200); assert.ok(img.bytes.equals(png));
  ok(await api(3902, u.token, 'GET', '/api/me'), 'old session still valid');
  pass('بعد إعادة التشغيل بقرص فارغ: الحساب والرمز السري والتوثيق والعرض والصورة والجلسة كلها رجعت');
  // الكتابة بعد الاستعادة تستمر بأرقام متطابقة (الإشعارات أرقامها تلقائية)
  ok(await api(3902, adm.token, 'POST', '/api/admin/verify/' + u.user.id, { on: false }), 'unverify');
  ok(await api(3902, adm.token, 'POST', '/api/admin/verify/' + u.user.id, {}), 'verify again');
  await wait(1500);
  const lb = new DatabaseSync(path.join(dir, 'b.db'), { readOnly: true });
  assert.equal(dump(remote), dump(lb)); lb.close();
  pass('بعد الاستعادة تبقى النسختان متطابقتين، حتى الأرقام التلقائية');
  B.kill(); fake.close();
  console.log(`\nنجحت كل الاختبارات (${n}).`);
  process.exit(0);
})().catch(e => { console.error('فشل:', e); process.exit(1); });
