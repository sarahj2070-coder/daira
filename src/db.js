// قاعدة البيانات: SQLite المدمجة في Node.js (بدون مكتبات خارجية)
'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

fs.mkdirSync(path.dirname(config.DB_PATH), { recursive: true });
const db = new DatabaseSync(config.DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
// جمل إنشاء الجداول تُحفظ لتُنشأ أيضًا على Turso (انظر mirror.js)
const SCHEMA = [];
const schema = (sql) => { SCHEMA.push(sql); db.exec(sql); };

schema(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  phone_hash TEXT UNIQUE NOT NULL,      -- لمنع تكرار الرقم دون تخزينه مكشوفًا
  phone_enc TEXT NOT NULL,              -- الرقم مشفّرًا (لإرسال الإشعارات فقط)
  name TEXT DEFAULT '',
  area TEXT DEFAULT '',
  role TEXT DEFAULT 'user',             -- user | admin
  admin_verified INTEGER DEFAULT 0,
  banned INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS otps (
  phone_hash TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER DEFAULT 0,
  sends_in_window INTEGER DEFAULT 0,
  window_start INTEGER NOT NULL,
  last_sent INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vouches (
  voucher TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vouchee TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (voucher, vouchee)
);
CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  has_json TEXT NOT NULL,
  needs_json TEXT NOT NULL,
  photos_json TEXT DEFAULT '[]',
  status TEXT DEFAULT 'open',           -- open | closed | used
  hidden INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  renewed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  offer_id TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (offer_id, user_id)
);
CREATE TABLE IF NOT EXISTS cycles (
  id TEXT PRIMARY KEY,
  ckey TEXT NOT NULL,                   -- مفتاح ثابت لمجموعة العروض
  status TEXT NOT NULL,                 -- proposed | active | done | expired | cancelled | declined
  created_at INTEGER NOT NULL,
  activated_at INTEGER,
  finished_at INTEGER,
  booking_json TEXT
);
CREATE TABLE IF NOT EXISTS cycle_members (
  cycle_id TEXT NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  offer_id TEXT NOT NULL,
  accepted_at INTEGER,
  PRIMARY KEY (cycle_id, pos)
);
CREATE TABLE IF NOT EXISTS edges (
  cycle_id TEXT NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL,                 -- العضو pos يعطي العضو pos+1
  giver TEXT NOT NULL,
  receiver TEXT NOT NULL,
  item TEXT NOT NULL,
  code_enc TEXT,                        -- رمز الاستلام مشفّرًا، لا يراه إلا المستلم
  delivered_at INTEGER,
  confirmed_by TEXT,                    -- code | receiver
  fails INTEGER DEFAULT 0,
  locked_until INTEGER DEFAULT 0,
  PRIMARY KEY (cycle_id, pos)
);
CREATE TABLE IF NOT EXISTS booking_accepts (
  cycle_id TEXT NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (cycle_id, ref, user_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cycle_id TEXT NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  cycle_id TEXT,
  created_at INTEGER NOT NULL,
  read INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS photos (
  name TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_usage (
  user_id TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS i_offers_user ON offers(user_id);
CREATE INDEX IF NOT EXISTS i_cm_user ON cycle_members(user_id);
CREATE INDEX IF NOT EXISTS i_cycles_status ON cycles(status);
CREATE INDEX IF NOT EXISTS i_notif_user ON notifications(user_id, read);
CREATE INDEX IF NOT EXISTS i_msgs ON messages(cycle_id, id);
`);

// إضافات الإصدار 2
schema(`
CREATE TABLE IF NOT EXISTS devices (device_id TEXT NOT NULL, user_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (device_id, user_id));
CREATE TABLE IF NOT EXISTS rl (k TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS i_rl ON rl(k, at);
CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`);
for (const sql of [
  "ALTER TABLE edges ADD COLUMN items_json TEXT",                  // الأغراض بكمياتها وقيمها في كل خطوة
  "ALTER TABLE cycles ADD COLUMN meta_json TEXT",                  // الإصدار 5: سبب اقتراح الدائرة ونسبة توافقها
]) { SCHEMA.push(sql); try { db.exec(sql); } catch { /* موجود مسبقًا */ } }

// إضافات الإصدار 5
schema(`
CREATE TABLE IF NOT EXISTS saves (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, offer_id TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, offer_id));
CREATE TABLE IF NOT EXISTS watches (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, term TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'has', created_at INTEGER NOT NULL, last_hit INTEGER DEFAULT 0, UNIQUE (user_id, term, kind));
CREATE TABLE IF NOT EXISTS ratings (cycle_id TEXT NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, rater TEXT NOT NULL, ratee TEXT NOT NULL, stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5), created_at INTEGER NOT NULL, PRIMARY KEY (cycle_id, rater));
CREATE TABLE IF NOT EXISTS admin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS i_ratings_ratee ON ratings(ratee);
CREATE INDEX IF NOT EXISTS i_offers_open ON offers(status, hidden, renewed_at);
CREATE INDEX IF NOT EXISTS i_reports_offer ON reports(offer_id);
CREATE INDEX IF NOT EXISTS i_cm_offer ON cycle_members(offer_id);
CREATE INDEX IF NOT EXISTS i_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS i_admin_log ON admin_log(created_at);
`);

// الإصدار 6: الدخول برمز سري (PIN) بدل رسائل SMS، والصور داخل قاعدة البيانات (لتُحفظ على Turso)
schema(`CREATE TABLE IF NOT EXISTS photo_data (name TEXT PRIMARY KEY, data BLOB NOT NULL);`);
for (const sql of [
  "ALTER TABLE users ADD COLUMN pin_hash TEXT",                    // scrypt مع ملح، لا يُحفظ الرمز نفسه
  "ALTER TABLE users ADD COLUMN pin_fails INTEGER DEFAULT 0",
  "ALTER TABLE users ADD COLUMN pin_locked_until INTEGER DEFAULT 0",
]) { SCHEMA.push(sql); try { db.exec(sql); } catch { /* موجود مسبقًا */ } }

// اقتراحات الأسعار من الحسابات الموثّقة: يراجعها المشرف ويعتمد ما يراه
schema(`
CREATE TABLE IF NOT EXISTS price_suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, unit TEXT NOT NULL, price REAL NOT NULL, area TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS i_price_sug ON price_suggestions(name, unit, created_at);
`);

// أدوات صغيرة. كل كتابة تمر من run() فتُنسخ إلى Turso إن كان مفعّلًا
const mirror = require('./mirror');
const q = (sql) => db.prepare(sql);
const all = (sql, ...a) => q(sql).all(...a);
const get = (sql, ...a) => q(sql).get(...a);
const run = (sql, ...a) => { const r = q(sql).run(...a); if (r.changes) mirror.onRun(sql, a); return r; };
function tx(fn) {
  db.exec('BEGIN IMMEDIATE'); mirror.onBegin();
  try { const r = fn(); db.exec('COMMIT'); mirror.onCommit(); return r; }
  catch (e) { db.exec('ROLLBACK'); mirror.onRollback(); throw e; }
}
const ready = () => mirror.ready(db, SCHEMA);

module.exports = { db, all, get, run, tx, ready };
