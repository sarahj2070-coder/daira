'use strict';
const crypto = require('node:crypto');
const { ENC_KEY, HMAC_KEY } = require('./config');

const id = (n = 12) => crypto.randomBytes(n).toString('base64url');
const now = () => Date.now();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const hmac = (s) => crypto.createHmac('sha256', HMAC_KEY).update(String(s)).digest('hex');

// تشفير AES-256-GCM للبيانات الحساسة (أرقام الجوال ورموز الاستلام)
function enc(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', ENC_KEY, iv);
  const out = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), out].map(b => b.toString('base64url')).join('.');
}
function dec(s) {
  const [iv, tag, data] = String(s).split('.').map(x => Buffer.from(x, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', ENC_KEY, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}
const safeEq = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// رمز من أحرف وأرقام لا تتشابه (بلا O/0 و I/1)
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function code(n) { const b = crypto.randomBytes(n); return [...b].map(x => ABC[x % ABC.length]).join(''); }
const digits = (n) => String(crypto.randomInt(0, 10 ** n)).padStart(n, '0');

// توحيد رقم الجوال إلى الصيغة الدولية. يقبل الأرقام الفلسطينية المحلية (059/056)
function normPhone(raw) {
  let p = String(raw || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d+]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (/^05\d{8}$/.test(p)) p = '+970' + p.slice(1);
  if (!p.startsWith('+')) p = '+' + p;
  return /^\+\d{9,15}$/.test(p) ? p : null;
}

// محدِّد المعدّل محفوظ في قاعدة البيانات: يبقى بعد إعادة التشغيل ويعمل مع عدة عمليات
let _db = null;
const dbx = () => (_db = _db || require('./db'));
function limit(key, max, windowMs) {
  const { get, run } = dbx(), t = now();
  if (get('SELECT COUNT(*) n FROM rl WHERE k=? AND at>?', key, t - windowMs).n >= max) return false;
  run('INSERT INTO rl (k, at) VALUES (?,?)', key, t);
  return true;
}

// كشف وسائل التواصل في النص: أرقام (حتى المكتوبة بالحروف)، بريد، روابط، تطبيقات مراسلة
const WORDS = [['صفر',0],['زيرو',0],['واحد',1],['وحده',1],['اثنين',2],['اثنان',2],['اتنين',2],['تنين',2],['ثلاثه',3],['ثلاث',3],['تلاته',3],['تلات',3],['اربعه',4],['اربع',4],['خمسه',5],['خمس',5],['سته',6],['ست',6],['سبعه',7],['سبع',7],['ثمانيه',8],['تمانيه',8],['ثمان',8],['تمن',8],['تسعه',9],['تسع',9],
  ['zero',0],['one',1],['two',2],['three',3],['four',4],['five',5],['six',6],['seven',7],['eight',8],['nine',9]];
function hasContact(text) {
  let t = String(text || '').toLowerCase().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  if (/[\w.-]+@[\w-]+\.[a-z]{2,}/.test(t) || /(https?:\/\/|www\.|\.com\b|t\.me|wa\.me)/.test(t)) return true;
  for (const [w, d] of WORDS) t = t.replace(new RegExp('(^|[^\\p{L}])(و)?' + w + '(?=$|[^\\p{L}])', 'gu'), `$1 ${d} `);
  const digits = t.replace(/[^\d]+/g, m => (m.length <= 3 && !/[\p{L}]/u.test(m) ? '' : '|')).split('|').reduce((a, x) => Math.max(a, x.length), 0);
  if (digits >= 7) return true;
  if (/(واتس|واتساب|whatsapp|telegram|تلغرام|تيليجرام|تيلجرام|سناب|انستا|فيسبوك|ماسنجر|اتصل علي|رقمي)/.test(t) && /\d{3,}/.test(t.replace(/\s+/g, ''))) return true;
  return false;
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };

const clean = (v, max) => str(v, max).replace(/[<>]/g, '');
const str = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

module.exports = { id, now, sha, hmac, enc, dec, safeEq, code, digits, normPhone, limit, hasContact, HttpError, fail, str, clean };
