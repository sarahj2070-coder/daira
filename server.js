// «دائرة» — خادم المقايضة الذكية. يعمل بـ Node.js 22.13+ بدون أي مكتبات خارجية.
'use strict';
const cluster = require('node:cluster');
// عدة عمليات على الخادم نفسه (WORKERS=4 مثلًا): العملية الرئيسية للمهام الدورية فقط، والبقية تخدم الطلبات
// مع Turso تعمل عملية واحدة فقط، ليبقى ترتيب الكتابات واحدًا في النسختين
const WORKERS = process.env.TURSO_DATABASE_URL ? 1 : +(process.env.WORKERS || 1);
if (WORKERS > 1 && cluster.isPrimary) {
  require('./src/config');
  for (let i = 0; i < WORKERS; i++) cluster.fork();
  cluster.on('exit', (w, code) => { console.error(`عملية ${w.process.pid} توقفت (${code})، تُعاد`); cluster.fork(); });
  const L = require('./src/logic');
  setInterval(() => { try { L.sweep(); } catch (e) { console.error('sweep', e); } }, 5 * 6e4);
  setTimeout(() => L.sweep(), 2000);
  console.log(`دائرة: ${WORKERS} عمليات تعمل`);
  return;
}
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const C = require('./src/config');
fs.mkdirSync(C.UPLOAD_DIR, { recursive: true });
const { routes, sessionUser } = require('./src/routes');
const L = require('./src/logic');
const { HttpError, limit } = require('./src/util');

const crypto = require('node:crypto');
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.apk': 'application/vnd.android.package-archive' };

const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), microphone=(self), camera=(self)',
  ...(C.DEV ? {} : { 'Strict-Transport-Security': 'max-age=31536000' }),
};

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(status, { ...SECURITY, 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(isBuf ? body : JSON.stringify(body));
}

function readBody(req, max) {
  return new Promise((ok, no) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > max) { if (!req.tooBig) { req.tooBig = true; no(new HttpError(413, 'الطلب كبير جدًا.')); } } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', no);
  });
}

function serveStatic(req, res, pathname) {
  if (pathname === '/match.js') { // منطق القيمة نفسه يعمل في المتصفح للتقدير الفوري
    const code = fs.readFileSync(path.join(__dirname, 'src', 'match.js'), 'utf8');
    res.writeHead(200, { ...SECURITY, 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(`window.DAIRA_MATCH=(function(){var module={exports:{}};${code}\nreturn module.exports})();`);
  }
  if (pathname === '/demo' || pathname === '/demo/') { // نسخة العرض: الواجهة نفسها مع خادم وهمي داخل المتصفح، بلا أي اتصال بالبيانات الحقيقية
    const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace('<link rel="manifest" href="/manifest.webmanifest">', '').replace('<script src="/app.js">', '<script src="/demo.js"></script>\n<script src="/app.js">');
    res.writeHead(200, { ...SECURITY, 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' });
    return res.end(html);
  }
  let file = path.normalize(path.join(PUBLIC, decodeURIComponent(pathname)));
  if (!file.startsWith(PUBLIC)) return send(res, 403, { error: 'ممنوع' });
  if (pathname.startsWith('/photos/')) {
    const name = path.basename(pathname);
    if (!/^[\w-]+\.(jpg|png|webp)$/.test(name)) return send(res, 404, { error: 'غير موجود' });
    file = path.join(C.UPLOAD_DIR, name);
  } else if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html'); // تطبيق صفحة واحدة
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'غير موجود' });
    const ext = path.extname(file);
    // الصفحة والكود يُتحقَّق منهما في كل فتح (ردّ 304 صغير إن لم يتغيّرا)، فلا تجتمع صفحة جديدة مع كود قديم بعد التحديث
    const etag = '"' + crypto.createHash('sha1').update(data).digest('base64url').slice(0, 16) + '"';
    const fresh = ['.html', '.js', '.css', '.apk', '.webmanifest'].includes(ext);
    if (fresh && req.headers['if-none-match'] === etag) { res.writeHead(304, { ...SECURITY, ETag: etag, 'Cache-Control': 'no-cache' }); return res.end(); }
    const cache = fresh ? 'no-cache' : pathname.startsWith('/photos/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';
    // ملف تطبيق أندرويد: يُنزَّل باسم ثابت بدل أن يُفتح في المتصفح
    const dl = ext === '.apk' ? { 'Content-Disposition': 'attachment; filename="daira.apk"' } : {};
    res.writeHead(200, { ...SECURITY, 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': cache, ...(fresh ? { ETag: etag } : {}), ...dl });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  req.ip = (C.DEV ? null : String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress;
  req.query = url.searchParams;
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
  try {
    if (!limit('ip:' + req.ip, 300, 6e4)) throw new HttpError(429, 'طلبات كثيرة. تمهّل قليلًا.');
    const r = routes.find(x => x.method === req.method && x.re.test(url.pathname));
    if (!r) throw new HttpError(404, 'غير موجود');
    const p = {}; const m = url.pathname.match(r.re); r.keys.forEach((k, i) => p[k] = decodeURIComponent(m[i + 1]));
    let u = null;
    if (r.auth) {
      u = sessionUser(req);
      if (!u) throw new HttpError(401, 'سجّل الدخول أولًا.');
      if (u.banned) throw new HttpError(403, 'هذا الحساب موقوف.');
      if (r.admin && u.role !== 'admin') throw new HttpError(403, 'للمشرفين فقط.');
    }
    let body = {};
    if (req.method !== 'GET') {
      const buf = await readBody(req, r.raw ? 2.6e6 : 64e3);
      if (r.raw) body = buf;
      else if (buf.length) { try { body = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'بيانات غير صالحة.'); } }
    }
    const out = await r.fn(req, body, u, p);
    if (req.method === 'GET') {
      // توفير البيانات: إن لم يتغير الرد منذ آخر مرة، يُرسل «لم يتغير» (304) بلا محتوى
      const json = JSON.stringify(out), tag = 'W/"' + require('node:crypto').createHash('sha1').update(json).digest('base64url').slice(0, 22) + '"';
      const h = { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-cache', Vary: 'Authorization', ETag: tag };
      if (req.headers['if-none-match'] === tag) { res.writeHead(304, h); return res.end(); }
      res.writeHead(200, h); return res.end(json);
    }
    send(res, 200, out);
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    send(res, e.status || 500, { error: e.status ? e.message : 'حدث خطأ في الخادم. حاول مرة أخرى.' }, req.tooBig ? { Connection: 'close' } : {});
  }
});

(async () => {
  // قبل استقبال أي طلب: استعادة البيانات من Turso إن كان القرص فارغًا (بعد كل إعادة تشغيل على Render)
  const D = require('./src/db');
  try {
    const m = await D.ready();
    if (m.enabled) console.log(`Turso مفعّل — استُعيد ${m.restored} صفًا`);
  } catch (e) { console.error('تعذّر الاتصال بـ Turso. تأكد من TURSO_DATABASE_URL و TURSO_AUTH_TOKEN:', e.message); process.exit(1); }
  // الصور محفوظة في القاعدة: نعيد كتابة الناقص منها على القرص
  for (const { name } of D.all('SELECT name FROM photo_data')) {
    const f = path.join(C.UPLOAD_DIR, path.basename(name));
    if (!fs.existsSync(f)) fs.writeFileSync(f, D.get('SELECT data FROM photo_data WHERE name=?', name).data);
  }
  if (WORKERS <= 1) {
    setInterval(() => { try { L.sweep(); } catch (e) { console.error('sweep', e); } }, 5 * 6e4).unref();
    setTimeout(() => L.sweep(), 2000).unref();
  }
  server.listen(C.PORT, () => console.log(`دائرة تعمل على المنفذ ${C.PORT} (${C.DEV ? 'تطوير' : 'إنتاج'}) — الدخول: رقم الجوال ورمز سري — AI: ${C.AI_KEY ? 'مفعّل' : 'غير مفعّل'}`));
})();
// عند إيقاف الخادم (Render يوقفه حين ينام): ننتظر وصول آخر الكتابات إلى Turso
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, async () => {
  server.close();
  await Promise.race([require('./src/mirror').drain(), new Promise(r => setTimeout(r, 8000))]);
  process.exit(0);
});
module.exports = server;
