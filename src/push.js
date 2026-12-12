// الإشعارات الفورية (Web Push) بدون مكتبات: توقيع VAPID وتشفير aes128gcm حسب RFC 8291 و RFC 8292
'use strict';
const crypto = require('node:crypto');
const C = require('./config');

let _db = null;
const dbx = () => (_db = _db || require('./db'));
const b64u = (b) => Buffer.from(b).toString('base64url');

// مفاتيح VAPID: من متغيرات البيئة، أو تُولَّد مرة وتُحفظ في قاعدة البيانات
let keys = null;
function vapid() {
  if (keys) return keys;
  const { get, run } = dbx();
  let pem = process.env.VAPID_PRIVATE_PEM || get(`SELECT v FROM settings WHERE k='vapid'`)?.v;
  if (!pem) {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    run(`INSERT OR REPLACE INTO settings (k, v) VALUES ('vapid', ?)`, pem);
  }
  const priv = crypto.createPrivateKey(pem), jwk = crypto.createPublicKey(priv).export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return (keys = { priv, pub, pubB64: b64u(pub) });
}

function jwt(aud) {
  const { priv } = vapid();
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: process.env.VAPID_SUBJECT || 'mailto:admin@daira.app' }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: priv, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

// تشفير الرسالة لجهاز المستخدم (RFC 8291)
function encrypt(payload, p256dhB64, authB64) {
  const ua = Buffer.from(p256dhB64, 'base64url'), auth = Buffer.from(authB64, 'base64url');
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPub = ecdh.getPublicKey(), secret = ecdh.computeSecret(ua);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPub]), 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body]);
}

const hasSubs = (uid) => !!dbx().get('SELECT 1 FROM push_subs WHERE user_id=? LIMIT 1', uid);

async function send(uid, msg) {
  const { all, run } = dbx();
  const subs = all('SELECT * FROM push_subs WHERE user_id=?', uid);
  if (!subs.length) return;
  const payload = JSON.stringify(msg);
  await Promise.all(subs.map(async (s) => {
    try {
      const r = await fetch(s.endpoint, {
        method: 'POST',
        headers: { Authorization: `vapid t=${jwt(new URL(s.endpoint).origin)}, k=${vapid().pubB64}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
        body: encrypt(payload, s.p256dh, s.auth),
      });
      if (r.status === 404 || r.status === 410) run('DELETE FROM push_subs WHERE endpoint=?', s.endpoint); // اشتراك منتهٍ
    } catch (e) { if (C.DEV) console.log('push skipped:', e.message); }
  }));
}

function subscribe(uid, sub) {
  const ep = String(sub?.endpoint || ''), k = sub?.keys || {};
  if (!/^https:\/\//.test(ep) || ep.length > 800 || !k.p256dh || !k.auth) return false;
  if (Buffer.from(String(k.p256dh), 'base64url').length !== 65 || Buffer.from(String(k.auth), 'base64url').length !== 16) return false;
  dbx().run('INSERT OR REPLACE INTO push_subs (endpoint, user_id, p256dh, auth, created_at) VALUES (?,?,?,?,?)', ep, uid, String(k.p256dh), String(k.auth), Date.now());
  return true;
}

module.exports = { vapid, send, subscribe, hasSubs, encrypt, jwt };
