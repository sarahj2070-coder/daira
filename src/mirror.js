// نسخة دائمة من قاعدة البيانات على Turso (مجاني)، لأن قرص Render المجاني يُمحى عند كل إعادة تشغيل.
// الفكرة: التطبيق يعمل كما هو على SQLite المحلية (سريعة ومتزامنة)، وكل عملية كتابة تُرسَل بالترتيب نفسه إلى Turso.
// وعند التشغيل، إن كانت القاعدة المحلية فارغة، تُستعاد كل الجداول من Turso قبل استقبال أي طلب.
// بلا مكتبات: نستعمل واجهة Turso عبر HTTP (Hrana v2).
'use strict';

const URL_ = (process.env.TURSO_DATABASE_URL || '').trim().replace(/^libsql:\/\//, 'https://').replace(/\/$/, '');
const TOKEN = (process.env.TURSO_AUTH_TOKEN || '').trim();
const enabled = () => !!(URL_ && TOKEN);
// جداول لا تحتاج نسخة دائمة: حدود الطلبات تتجدد وحدها
const SKIP = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b[\s\S]*?\b(rl)\b/i;

let capturing = false, inTx = false, pending = [], chain = Promise.resolve(), failures = 0, lastError = '';

// تحويل القيم إلى صيغة Hrana
function val(v) {
  if (v === null || v === undefined) return { type: 'null' };
  if (typeof v === 'bigint') return { type: 'integer', value: v.toString() };
  if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return { type: 'blob', base64: Buffer.from(v).toString('base64') };
  return { type: 'text', value: String(v) };
}
function stmt(sql, args) {
  if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Buffer.isBuffer(args[0]) && !(args[0] instanceof Uint8Array))
    return { sql, named_args: Object.entries(args[0]).map(([k, v]) => ({ name: /^[:@$]/.test(k) ? k : ':' + k, value: val(v) })) };
  return { sql, args: args.map(val) };
}
function unval(c) {
  if (!c || c.type === 'null') return null;
  if (c.type === 'integer') { const n = Number(c.value); return Number.isSafeInteger(n) ? n : BigInt(c.value); }
  if (c.type === 'float') return Number(c.value);
  if (c.type === 'blob') return Buffer.from(c.base64 || '', 'base64');
  return c.value;
}

async function pipeline(requests) {
  const r = await fetch(URL_ + '/v2/pipeline', {
    method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [...requests, { type: 'close' }] }),
  });
  if (!r.ok) throw new Error('Turso HTTP ' + r.status + ' ' + (await r.text()).slice(0, 300));
  const j = await r.json();
  return j.results.slice(0, requests.length).map(x => {
    if (x.type === 'error') throw new Error('Turso: ' + (x.error?.message || 'error'));
    return x.response;
  });
}
async function query(sql, args = []) {
  const [res] = await pipeline([{ type: 'execute', stmt: stmt(sql, args) }]);
  const { cols, rows } = res.result;
  return rows.map(r => Object.fromEntries(cols.map((c, i) => [c.name, unval(r[i])])));
}
// عدة عمليات كوحدة واحدة: إما تُطبَّق كلها أو لا شيء
async function atomic(list) {
  const steps = [{ stmt: { sql: 'BEGIN' } }];
  list.forEach(s => steps.push({ stmt: s, condition: { type: 'ok', step: steps.length - 1 } }));
  const last = steps.length - 1;
  steps.push({ stmt: { sql: 'COMMIT' }, condition: { type: 'ok', step: last } });
  steps.push({ stmt: { sql: 'ROLLBACK' }, condition: { type: 'not', cond: { type: 'ok', step: last + 1 } } });
  const [res] = await pipeline([{ type: 'batch', batch: { steps } }]);
  const errs = res.result.step_errors || [];
  const bad = errs.findIndex(e => e);
  if (bad >= 0) throw new Error('Turso: ' + errs[bad].message);
  if (!res.result.step_results[last + 1]) throw new Error('Turso: لم تكتمل المعاملة');
}

// إرسال الدفعات بالترتيب، مع إعادة المحاولة حتى تنجح: الترتيب مهم لتبقى النسختان متطابقتين
function send(list) {
  chain = chain.then(async () => {
    for (let wait = 1000; ; wait = Math.min(wait * 2, 60e3)) {
      try { await atomic(list); failures = 0; return; }
      catch (e) {
        failures++; lastError = e.message;
        if (failures === 1 || failures % 20 === 0) console.error('مزامنة Turso فشلت، نعيد المحاولة:', e.message);
        await new Promise(r => setTimeout(r, wait));
      }
    }
  });
  return chain;
}

// تُستدعى من db.js
function onRun(sql, args) {
  if (!capturing || SKIP.test(sql)) return;
  pending.push(stmt(sql, args));
  if (!inTx) flush();
}
function onBegin() { inTx = true; pending = []; }
function onCommit() { inTx = false; flush(); }
function onRollback() { inTx = false; pending = []; }
function flush() { if (pending.length) { const list = pending; pending = []; send(list); } }

// يُستدعى مرة عند التشغيل، قبل استقبال الطلبات
async function ready(db, schemaSql) {
  if (!enabled()) return { enabled: false };
  // 1) إنشاء الجداول على Turso إن لم تكن موجودة (كل جملة وحدها، والأخطاء متوقعة لإضافات الأعمدة الموجودة)
  for (const sql of schemaSql) { try { await pipeline([{ type: 'sequence', sql }]); } catch { /* موجود مسبقًا */ } }
  // 2) الاستعادة إن كانت القاعدة المحلية فارغة
  let restored = 0;
  const empty = db.prepare('SELECT COUNT(*) n FROM users').get().n === 0;
  if (empty) {
    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> 'rl'`).all().map(r => r.name);
    db.exec('PRAGMA foreign_keys = OFF; BEGIN');
    try {
      for (const t of tables) {
        const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map(c => c.name);
        const ins = db.prepare(`INSERT OR REPLACE INTO "${t}" (${cols.map(c => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
        // على دفعات حتى لا يكبر الرد (الصور خاصة)
        for (let off = 0; ; off += 200) {
          const rows = await query(`SELECT ${cols.map(c => `"${c}"`).join(',')} FROM "${t}" ORDER BY rowid LIMIT 200 OFFSET ${off}`);
          for (const r of rows) ins.run(...cols.map(c => r[c]));
          restored += rows.length;
          if (rows.length < 200) break;
        }
      }
      // عدّادات الأرقام التلقائية، لتعطي النسختان الرقم نفسه للصف الجديد
      try {
        for (const s of await query('SELECT name, seq FROM sqlite_sequence'))
          if (!db.prepare('UPDATE sqlite_sequence SET seq=? WHERE name=?').run(s.seq, s.name).changes) db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?,?)').run(s.name, s.seq);
      } catch { /* لا جداول بأرقام تلقائية بعد */ }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
  capturing = true;
  return { enabled: true, restored };
}

// انتظار وصول كل الكتابات إلى Turso (عند الإيقاف)
const drain = () => chain;
const status = () => ({ enabled: enabled(), failures, lastError });

module.exports = { enabled, ready, onRun, onBegin, onCommit, onRollback, drain, status, query, pipeline };
