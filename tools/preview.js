// للتطوير فقط: يشغّل «دائرة» بقاعدة بيانات مؤقتة ممتلئة ببيانات تجريبية لمعاينة الواجهة.
// الاستخدام: node tools/preview.js   ثم افتح الرابط المطبوع. لا يُستعمل في الإنتاج.
'use strict';
const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
if (process.env.NODE_ENV === 'production') { console.error('هذه الأداة للتطوير فقط.'); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'daira-preview-'));
Object.assign(process.env, { DB_PATH: path.join(dir, 'p.db'), UPLOAD_DIR: path.join(dir, 'up'), BACKUP_DIR: path.join(dir, 'bk'), PORT: process.env.PORT || '3000',
  ADMIN_PHONES: '0590000001', DEV_SHOW_OTP: '1', PIN_PER_IP: '1000', START_PER_IP: '1000', NEW_ACCOUNTS_PER_IP: '1000', OTP_PER_IP: '1000' });
const server = require('../server');
const wait = ms => new Promise(r => setTimeout(r, ms));
let base;
async function api(tok, method, url, body) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${url}: ${j.error || r.status}`);
  return j;
}
let pn = 10;
async function login(phone, name, area) {
  const s = await api(null, 'POST', '/api/auth/start', { phone });
  const v = await api(null, 'POST', '/api/auth/verify', { phone, pin: '4826' });
  await api(v.token, 'PUT', '/api/me', { name, area });
  return { tok: v.token, id: v.user.id };
}
const I = (t, q, unit) => ({ t, q, unit });
(async () => {
  await new Promise(r => server.on('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
  const admin = await login('0590000001', 'أم محمود', 'الشاطئ');
  const mk = async (name, area, ok = true) => { const u = await login('05920000' + pn++, name, area); if (ok) await api(admin.tok, 'POST', '/api/admin/verify/' + u.id, { on: true }); return u; };
  const khaled = await mk('أبو خالد', 'الشاطئ'), layla = await mk('ليلى', 'مدينة غزة'), sami = await mk('سامي', 'تل الهوى'),
    rahaf = await mk('رهف', 'الزيتون'), yusuf = await mk('يوسف', 'جباليا', false), mona = await mk('منى', 'الشجاعية');
  // دائرة ثلاثية: أم محمود ← ليلى ← أبو خالد
  await api(admin.tok, 'POST', '/api/offers', { has: [I('دواء ضغط', 2, 'علبة')], needs: [I('حفاضات أطفال', 2, 'عبوة')] });
  await api(layla.tok, 'POST', '/api/offers', { has: [I('حفاضات أطفال', 2, 'عبوة')], needs: [I('طحين', 10, 'كيلو')] });
  await api(khaled.tok, 'POST', '/api/offers', { has: [I('طحين', 10, 'كيلو')], needs: [{ ...I('دواء ضغط', 2, 'علبة'), u: true }] });
  // تبادل مباشر سيصير نشطًا
  await api(sami.tok, 'POST', '/api/offers', { has: [I('بطانية', 2, 'قطعة')], needs: [I('غاز طبخ', 6, 'كيلو')] });
  await api(mona.tok, 'POST', '/api/offers', { has: [I('غاز طبخ', 6, 'كيلو')], needs: [I('بطانية', 2, 'قطعة')] });
  await api(rahaf.tok, 'POST', '/api/offers', { has: [I('عدس', 3, 'كيلو'), I('أرز', 2, 'كيلو')], needs: [I('زيت', 2, 'لتر')] });
  await api(yusuf.tok, 'POST', '/api/offers', { has: [I('حليب أطفال', 2, 'علبة')], needs: [{ ...I('حفاضات', 1, 'عبوة'), u: true }] });
  await wait(1200);
  const cs = await api(sami.tok, 'GET', '/api/cycles');
  for (const c of cs) { await api(sami.tok, 'POST', `/api/cycles/${c.id}/accept`, { ack: true }); await api(mona.tok, 'POST', `/api/cycles/${c.id}/accept`, { ack: true }); }
  // أبو خالد يوافق على الدائرة الثلاثية، فتبقى أم محمود وليلى
  for (const c of await api(khaled.tok, 'GET', '/api/cycles')) await api(khaled.tok, 'POST', `/api/cycles/${c.id}/accept`, { ack: true });
  for (const c of await api(sami.tok, 'GET', '/api/cycles')) {
    const pl = await api(sami.tok, 'GET', `/api/cycles/${c.id}/places`); const d = pl.now.slice(0, 10).split('-').map(Number); const t = new Date(d[0], d[1] - 1, d[2] + 1);
    const date = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    await api(sami.tok, 'POST', `/api/cycles/${c.id}/booking`, { date, time: '10:00', place: pl.places[0].name, note: 'عند البوابة' });
    await api(sami.tok, 'POST', `/api/cycles/${c.id}/messages`, { text: 'أنا جاهز غدًا صباحًا' });
  }
  // إكمال تبادل سامي ومنى، ليظهر السجل والتقييم
  for (const c of await api(sami.tok, 'GET', '/api/cycles')) {
    const toks = { [sami.id]: sami.tok, [mona.id]: mona.tok };
    for (const e of c.edges) { const rc = (await api(toks[e.receiver], 'GET', '/api/cycles')).find(x => x.id === c.id).edges.find(x => x.pos === e.pos).my_code; await api(toks[e.giver], 'POST', `/api/cycles/${c.id}/deliver`, { pos: e.pos, code: rc }); }
  }
  // تبادل نشط جديد: رهف وهدى
  const huda = await mk('هدى', 'الزيتون');
  await api(huda.tok, 'POST', '/api/offers', { has: [I('زيت', 2, 'لتر')], needs: [I('عدس', 3, 'كيلو')] });
  await api(sami.tok, 'POST', '/api/watches', { term: 'حليب أطفال', kind: 'has' });
  await wait(1200);
  for (const c of await api(huda.tok, 'GET', '/api/cycles')) if (c.status === 'proposed') { await api(huda.tok, 'POST', `/api/cycles/${c.id}/accept`, { ack: true }); await api(rahaf.tok, 'POST', `/api/cycles/${c.id}/accept`, { ack: true }); }
  await api(layla.tok, 'POST', `/api/offers/${(await api(layla.tok, 'GET', '/api/market')).find(o => o.user.name === 'يوسف').id}/report`, { reason: 'عرض كاذب أو احتيال' }).catch(() => {});
  fs.writeFileSync(path.join(dir, 'tokens.json'), JSON.stringify({ admin: admin.tok, sami: sami.tok, yusuf: yusuf.tok, layla: layla.tok, huda: huda.tok, rahaf: rahaf.tok, none: '' }));
  console.log('PREVIEW', base, path.join(dir, 'tokens.json'));
})().catch(e => { console.error(e); process.exit(1); });
