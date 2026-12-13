// واجهة البرمجة (API). كل عملية تُتحقَّق صلاحيتها هنا على الخادم.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const C = require('./config');
const R = C.RULES;
const { all, get, run, tx } = require('./db');
const { id, now, sha, hmac, enc, dec, normPhone, digits, limit, fail, str, clean: cleanTxt, safeEq, hasContact } = require('./util');
const { sendSms } = require('./sms');
const ai = require('./ai');
const L = require('./logic');
const push = require('./push');
const { AREAS, REGIONS, norm, isUrgent, priceOf, itemValue, UNITS_LIST, suggest } = require('./match');

const routes = [];
const on = (method, pattern, opts, fn) => {
  if (typeof opts === 'function') { fn = opts; opts = {}; }
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, fn, auth: opts.auth !== false, admin: !!opts.admin, raw: !!opts.raw });
};

/* ---------------- الهوية ---------------- */
function sessionUser(req) {
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!tok) return null;
  const s = get('SELECT * FROM sessions WHERE token_hash=?', sha(tok));
  if (!s || now() - s.last_seen > 60 * 864e5) return null;
  if (now() - s.last_seen > 36e5) run('UPDATE sessions SET last_seen=? WHERE token_hash=?', now(), s.token_hash);
  return get('SELECT * FROM users WHERE id=?', s.user_id);
}

const deviceOf = (req) => { const d = String(req.headers['x-device'] || ''); return /^[A-Za-z0-9_-]{16,64}$/.test(d) ? d : ''; };

// فحص نوع الرقم عبر Twilio Lookup (اختياري): يرفض الأرقام الافتراضية (VoIP) التي تُشترى بالجملة
async function lineTypeOk(phone) {
  if (process.env.TWILIO_LOOKUP !== '1' || !C.TWILIO_SID) return true;
  try {
    const r = await fetch(`https://lookups.twilio.com/v2/PhoneNumbers/${encodeURIComponent(phone)}?Fields=line_type_intelligence`,
      { headers: { Authorization: 'Basic ' + Buffer.from(`${C.TWILIO_SID}:${C.TWILIO_TOKEN}`).toString('base64') } });
    if (!r.ok) return true;
    const t = (await r.json())?.line_type_intelligence?.type;
    return !['nonFixedVoip', 'fixedVoip', 'tollFree', 'pager', 'voicemail'].includes(t);
  } catch { return true; }
}

on('GET', '/api/meta', { auth: false }, () => ({
  areas: Object.keys(AREAS), regions: REGIONS, areaRegion: AREAS, ai: ai.enabled(),
  rules: { offerDays: R.OFFER_LIFE / 864e5, proposalHours: R.PROPOSAL_LIFE / 36e5, activeHours: R.ACTIVE_LIFE / 36e5, trustHours: R.TRUST_LIMIT / 36e5, vouches: R.VOUCHES_NEEDED },
  slots: L.SLOTS, units: UNITS_LIST,
}));

/* ---------------- الدخول برقم الجوال ورمز سري (PIN) ----------------
   بلا رسائل SMS (مجاني). رقم واحد = حساب واحد. الرمز يُحفظ مشفّرًا بـ scrypt مع ملح.
   خمس محاولات خاطئة تقفل الحساب ربع ساعة، ويُبلَّغ صاحبه. ونسيان الرمز: المشرف يعيد ضبطه بعد التأكد من الشخص. */
const PIN_FAILS = 5, PIN_LOCK = 15 * 6e4;
const pinOf = (v) => String(v ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\s/g, '');
function pinProblem(pin) {
  if (!/^\d{4,8}$/.test(pin)) return 'الرمز السري من 4 إلى 8 أرقام.';
  if (/^(\d)\1+$/.test(pin) || '01234567890'.includes(pin) || '09876543210'.includes(pin)) return 'هذا الرمز سهل التخمين. اختر رمزًا آخر (لا تكرار ولا تسلسل).';
  return '';
}
const pinHash = (pin) => { const salt = crypto.randomBytes(16).toString('base64url'); return `s1$${salt}$${crypto.scryptSync(pin, salt, 32).toString('base64url')}`; };
const pinOk = (pin, h) => { const [, salt, hash] = String(h).split('$'); return !!hash && safeEq(crypto.scryptSync(pin, salt, 32).toString('base64url'), hash); };

on('POST', '/api/auth/start', { auth: false }, async (req, b) => {
  const phone = normPhone(b.phone);
  if (!phone) fail(400, 'اكتب رقم جوال صحيحًا، مثل 0591234567.');
  if (!limit('start-ip:' + req.ip, +(process.env.START_PER_IP || 60), 36e5)) fail(429, 'طلبات كثيرة من هذا الجهاز. حاول بعد ساعة.');
  const u = get('SELECT pin_hash FROM users WHERE phone_hash=?', hmac(phone));
  if (!u && !(await lineTypeOk(phone))) fail(400, 'هذا النوع من الأرقام (الأرقام الافتراضية) غير مقبول. استخدم رقم جوال حقيقيًا.');
  // exists: له حساب برمز سري، فيكتب رمزه. وإلا يختار رمزًا جديدًا
  return { ok: true, exists: !!u?.pin_hash, reset: !!u && !u.pin_hash };
});

on('POST', '/api/auth/verify', { auth: false }, (req, b) => {
  const phone = normPhone(b.phone);
  if (!phone) fail(400, 'رقم الجوال غير صحيح.');
  if (!limit('pin-ip:' + req.ip, +(process.env.PIN_PER_IP || 30), 36e5)) fail(429, 'محاولات كثيرة من هذا الجهاز. حاول بعد ساعة.');
  const ph = hmac(phone), pin = pinOf(b.pin), t = now();
  // رقم الجوال فريد: رقم واحد = حساب واحد
  let u = get('SELECT * FROM users WHERE phone_hash=?', ph);
  const isAdmin = C.ADMIN_PHONES.map(normPhone).includes(phone), dev = deviceOf(req);
  if (u?.pin_hash) {
    if (u.pin_locked_until > t) fail(429, `الحساب مقفول مؤقتًا بعد محاولات خاطئة. حاول بعد ${Math.ceil((u.pin_locked_until - t) / 6e4)} دقيقة.`);
    if (!pinOk(pin, u.pin_hash)) {
      const fails = (u.pin_fails || 0) + 1;
      if (fails >= PIN_FAILS) {
        run('UPDATE users SET pin_fails=0, pin_locked_until=? WHERE id=?', t + PIN_LOCK, u.id);
        L.notify(u.id, 'security', 'حاول أحدهم الدخول إلى حسابك برمز سري خاطئ عدة مرات، فقفلناه ربع ساعة. إن لم تكن أنت، لا تعطِ رمزك لأحد.');
        fail(429, 'محاولات خاطئة كثيرة. قفلنا الحساب ربع ساعة.');
      }
      run('UPDATE users SET pin_fails=? WHERE id=?', fails, u.id);
      fail(400, `الرمز السري غير صحيح. بقي ${PIN_FAILS - fails} ${PIN_FAILS - fails === 1 ? 'محاولة' : 'محاولات'}.`);
    }
    if (u.pin_fails) run('UPDATE users SET pin_fails=0 WHERE id=?', u.id);
  } else {
    // حساب جديد، أو حساب أعاد المشرف ضبط رمزه: يختار رمزًا جديدًا
    const bad = pinProblem(pin); if (bad) fail(400, bad);
  }
  if (!u) {
    // حدود إنشاء الحسابات: حسابان لكل جهاز خلال 30 يومًا، و5 حسابات جديدة لكل شبكة في اليوم
    if (dev && !isAdmin && get('SELECT COUNT(DISTINCT user_id) n FROM devices WHERE device_id=? AND at>?', dev, now() - 30 * 864e5).n >= R.MAX_ACCOUNTS_PER_DEVICE)
      fail(403, 'أُنشئ من هذا الجهاز حسابان مؤخرًا. لكل شخص حساب واحد.');
    if (!isAdmin && !limit('newacct-ip:' + req.ip, +(process.env.NEW_ACCOUNTS_PER_IP || 5), 864e5)) fail(429, 'أُنشئت حسابات كثيرة من هذه الشبكة اليوم.');
    const uid = id(9);
    run('INSERT INTO users (id, phone_hash, phone_enc, role, created_at, pin_hash) VALUES (?,?,?,?,?,?)', uid, ph, enc(phone), isAdmin ? 'admin' : 'user', now(), pinHash(pin));
    u = get('SELECT * FROM users WHERE id=?', uid);
  } else {
    if (!u.pin_hash) run('UPDATE users SET pin_hash=?, pin_fails=0, pin_locked_until=0 WHERE id=?', pinHash(pin), u.id);
    if (isAdmin && u.role !== 'admin') run(`UPDATE users SET role='admin' WHERE id=?`, u.id);
  }
  if (dev) run('INSERT OR REPLACE INTO devices (device_id, user_id, at) VALUES (?,?,?)', dev, u.id, now());
  const token = id(32);
  run('INSERT INTO sessions (token_hash, user_id, created_at, last_seen) VALUES (?,?,?,?)', sha(token), u.id, now(), now());
  L.invalidate();
  return { token, user: L.publicUser(get('SELECT * FROM users WHERE id=?', u.id)) };
});

on('POST', '/api/auth/logout', (req) => {
  run('DELETE FROM sessions WHERE token_hash=?', sha(req.headers.authorization.slice(7)));
  return { ok: true };
});
// الخروج من كل الأجهزة: إن فُقد الجوال أو استُعمل الحساب من جهاز آخر
on('POST', '/api/auth/logout-all', (req, b, u) => ({ ok: true, ended: run('DELETE FROM sessions WHERE user_id=?', u.id).changes }));

// تغيير الرمز السري: يحتاج الرمز الحالي، وينهي الجلسات على الأجهزة الأخرى
on('PUT', '/api/me/pin', (req, b, u) => {
  if (!limit('pinchange:' + u.id, 10, 36e5)) fail(429, 'محاولات كثيرة. حاول بعد ساعة.');
  if (u.pin_hash && !pinOk(pinOf(b.old), u.pin_hash)) fail(400, 'الرمز السري الحالي غير صحيح.');
  const pin = pinOf(b.pin), bad = pinProblem(pin); if (bad) fail(400, bad);
  tx(() => {
    run('UPDATE users SET pin_hash=?, pin_fails=0, pin_locked_until=0 WHERE id=?', pinHash(pin), u.id);
    run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', u.id, sha(req.headers.authorization.slice(7)));
  });
  return { ok: true };
});

/* ---------------- الملف الشخصي ---------------- */
on('GET', '/api/me', (req, b, u) => {
  const S = L.status();
  return {
    user: { ...L.publicUser(u, S), penalized: S.penalized.has(u.id), role: u.role, can_vouch: S.canVouch.has(u.id) },
    pushKey: push.vapid().pubB64,
    offers: all(`SELECT * FROM offers WHERE user_id=? AND status IN ('open','used') ORDER BY created_at DESC`, u.id).map(L.offerRow),
    unread: get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0', u.id).n,
    myVouches: all('SELECT vouchee FROM vouches WHERE voucher=?', u.id).map(r => r.vouchee),
  };
});
on('PUT', '/api/me', (req, b, u) => {
  const name = cleanTxt(b.name, 30), area = str(b.area, 30);
  if (name.length < 2) fail(400, 'اكتب اسمًا أو لقبًا من حرفين على الأقل.');
  if (!(area in AREAS)) fail(400, 'اختر منطقتك من القائمة.');
  if (hasContact(name) || /\d{4,}/.test(name)) fail(400, 'لا تكتب أرقامًا أو وسائل تواصل في الاسم.');
  run('UPDATE users SET name=?, area=? WHERE id=?', name, area, u.id);
  L.invalidate(); L.scheduleMatch();
  return { ok: true };
});

/* ---------------- العروض ---------------- */
function cleanItems(a, need) {
  if (!Array.isArray(a)) return [];
  return a.slice(0, 8).map(x => ({ t: cleanTxt(x?.t, 40), c: cleanTxt(x?.c, 30), q: Math.min(999, Math.max(0.25, Math.round((+x?.q || 1) * 4) / 4)), unit: UNITS_LIST.includes(x?.unit) ? x.unit : '', ...(+x?.ppu > 0 && +x.ppu < 100000 ? { ppu: Math.round(+x.ppu) } : {}), ...(need ? { u: !!x?.u } : {}) })).filter(x => x.t.length >= 2);
}
const vocab = () => [...new Set(L.getPrices().map(p => p.name).concat(all(`SELECT has_json, needs_json FROM offers WHERE status='open' ORDER BY created_at DESC LIMIT 300`)
  .flatMap(o => [...L.J(o.has_json, []), ...L.J(o.needs_json, [])]).map(x => x.c).filter(Boolean)))].slice(0, 200);

async function enrich(items, need) {
  const prices = L.getPrices();
  // الأسماء الموحّدة، وتقدير سعر الوحدة للأشياء غير الموجودة في جدول الأسعار
  const miss = items.filter(x => !x.c || x.c === x.t || !priceOf(x, prices));
  if (miss.length && ai.enabled()) {
    try {
      const r = await ai.canon(miss.map(x => ({ t: x.t, q: x.q, unit: x.unit })), vocab(), need);
      if (Array.isArray(r)) miss.forEach((x, i) => {
        if (!r[i]) return;
        if (r[i].c) x.c = cleanTxt(r[i].c, 30);
        if (!priceOf(x, prices) && +r[i].ppu > 0 && +r[i].ppu < 100000) x.ppu = Math.round(+r[i].ppu);
        if (need && r[i].u) x.u = true;
      });
    } catch (e) { console.error('ai canon', e.message); }
  }
  for (const x of items) {
    if (!x.c) x.c = x.t;
    if (need && !x.u && isUrgent(x.c || x.t)) x.u = true;
    x.value = itemValue(x, prices); // للعرض فقط؛ المطابقة تعيد الحساب بأسعار يومها
  }
  return items;
}
function ownPhotos(list, uid) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 3).map(n => str(n, 60)).filter(n => get('SELECT 1 FROM photos WHERE name=? AND user_id=?', n, uid));
}
async function offerInput(b, u) {
  if (!u.name || !u.area) fail(400, 'أكمل اسمك ومنطقتك أولًا.');
  const raw = [...(Array.isArray(b.has) ? b.has : []), ...(Array.isArray(b.needs) ? b.needs : [])].slice(0, 16).map(x => str(x?.t, 200));
  if (raw.some(hasContact)) fail(400, 'لا تكتب أرقام هواتف أو وسائل تواصل في العرض حفاظًا على سلامتك.');
  const has = cleanItems(b.has, false), needs = cleanItems(b.needs, true), photos = ownPhotos(b.photos, u.id);
  if (!has.length || !needs.length) fail(400, 'أضف شيئًا واحدًا على الأقل في «عندي» وفي «أحتاج».');
  if ([...has, ...needs].some(x => hasContact(x.t))) fail(400, 'لا تكتب أرقام هواتف أو وسائل تواصل في العرض حفاظًا على سلامتك.');
  const mod = await ai.moderate([...has, ...needs].map(x => x.t), photos);
  if (!mod.ok) fail(422, mod.reason || 'لم يُقبل العرض.');
  return { has: await enrich(has, false), needs: await enrich(needs, true), photos };
}

on('POST', '/api/offers', async (req, b, u) => {
  if (!limit('offer:' + u.id, 10, 864e5)) fail(429, 'نشرت عروضًا كثيرة اليوم.');
  const open = get(`SELECT COUNT(*) n FROM offers WHERE user_id=? AND status='open' AND renewed_at > ?`, u.id, now() - R.OFFER_LIFE).n;
  const maxOpen = (L.status().trust[u.id]?.gave || 0) >= 1 ? R.MAX_OPEN_OFFERS : 1; // الحساب الجديد: عرض واحد حتى أول تسليم ناجح
  if (open >= maxOpen) fail(409, maxOpen === 1 ? 'الحساب الجديد يبدأ بعرض واحد مفتوح. بعد أول مقايضة ناجحة يمكنك فتح ثلاثة.' : `لديك ${R.MAX_OPEN_OFFERS} عروض مفتوحة. أغلق أحدها أولًا.`);
  const o = await offerInput(b, u), oid = id(9), t = now();
  run('INSERT INTO offers (id,user_id,has_json,needs_json,photos_json,created_at,renewed_at) VALUES (?,?,?,?,?,?,?)', oid, u.id, JSON.stringify(o.has), JSON.stringify(o.needs), JSON.stringify(o.photos), t, t);
  L.scheduleMatch();
  if (L.status().verified.has(u.id)) try { L.checkWatches(o, u.id, u.area); } catch (e) { console.error('watches', e.message); }
  return L.offerRow(get('SELECT * FROM offers WHERE id=?', oid));
});
function myOffer(oid, u) {
  const o = get('SELECT * FROM offers WHERE id=?', oid);
  if (!o || o.user_id !== u.id) fail(404, 'العرض غير موجود.');
  if (L.lockedOfferIds().has(oid)) fail(409, 'هذا العرض داخل دائرة الآن، فلا يمكن تغييره.');
  if (o.status === 'used') fail(409, 'استُخدم هذا العرض في مقايضة.');
  return o;
}
on('PUT', '/api/offers/:id', async (req, b, u, p) => {
  myOffer(p.id, u);
  const o = await offerInput(b, u);
  run('UPDATE offers SET has_json=?, needs_json=?, photos_json=?, renewed_at=?, status=? WHERE id=?', JSON.stringify(o.has), JSON.stringify(o.needs), JSON.stringify(o.photos), now(), 'open', p.id);
  L.scheduleMatch();
  return L.offerRow(get('SELECT * FROM offers WHERE id=?', p.id));
});
on('POST', '/api/offers/:id/renew', (req, b, u, p) => { myOffer(p.id, u); run(`UPDATE offers SET renewed_at=?, status='open' WHERE id=?`, now(), p.id); L.scheduleMatch(); return { ok: true }; });
on('POST', '/api/offers/:id/close', (req, b, u, p) => { myOffer(p.id, u); run(`UPDATE offers SET status='closed' WHERE id=?`, p.id); return { ok: true }; });
on('DELETE', '/api/offers/:id', (req, b, u, p) => { myOffer(p.id, u); run('DELETE FROM offers WHERE id=?', p.id); return { ok: true }; });

on('POST', '/api/offers/:id/report', (req, b, u, p) => {
  const S = L.status();
  if (!S.verified.has(u.id)) fail(403, 'الإبلاغ متاح للحسابات الموثّقة فقط.');
  const o = get('SELECT * FROM offers WHERE id=?', p.id);
  if (!o || o.user_id === u.id) fail(404, 'العرض غير موجود.');
  const reason = cleanTxt(b.reason, 120);
  if (reason.length < 3) fail(400, 'اختر سبب البلاغ.');
  if (hasContact(reason)) fail(400, 'لا تكتب أرقام هواتف في البلاغ.');
  run('INSERT OR IGNORE INTO reports (offer_id,user_id,reason,created_at) VALUES (?,?,?,?)', p.id, u.id, reason, now());
  const n = get('SELECT COUNT(*) n FROM reports WHERE offer_id=?', p.id).n;
  if (n >= R.REPORTS_TO_HIDE && !o.hidden) {
    run('UPDATE offers SET hidden=1 WHERE id=?', p.id);
    notify(o.user_id, 'hidden', 'أُخفي أحد عروضك بعد بلاغات من المستخدمين، وسيراجعه المشرف.');
    all(`SELECT id FROM users WHERE role='admin'`).forEach(a => L.notify(a.id, 'report', 'عرض أُخفي بعد بلاغات ويحتاج مراجعة.'));
  }
  return { ok: true };
});
on('DELETE', '/api/offers/:id/report', (req, b, u, p) => { run('DELETE FROM reports WHERE offer_id=? AND user_id=?', p.id, u.id); return { ok: true }; });
const notify = (...a) => L.notify(...a);

on('GET', '/api/market', (req, b, u) => {
  const S = L.status(), locked = L.lockedOfferIds(), qn = norm(req.query.get('q') || ''), admin = u.role === 'admin';
  const rows = all(`SELECT o.*, u.name, u.area, u.role, u.id uid FROM offers o JOIN users u ON u.id=o.user_id
    WHERE o.status='open' AND o.renewed_at > ? AND u.banned=0 ${admin ? '' : 'AND o.hidden=0'} ORDER BY o.renewed_at DESC LIMIT 300`, now() - R.OFFER_LIFE);
  const myReports = new Set(all('SELECT offer_id FROM reports WHERE user_id=?', u.id).map(r => r.offer_id)), mySaves = new Set(all('SELECT offer_id FROM saves WHERE user_id=?', u.id).map(r => r.offer_id));
  const reasons = admin ? all('SELECT offer_id, reason FROM reports').reduce((m, r) => ((m[r.offer_id] = m[r.offer_id] || []).push(r.reason), m), {}) : {};
  return rows.map(o => ({ ...L.offerRow(o), user: L.publicUser({ id: o.uid, name: o.name, area: o.area, role: o.role }, S), in_cycle: locked.has(o.id), reported: myReports.has(o.id), saved: mySaves.has(o.id), mine: o.user_id === u.id, ...(admin && reasons[o.id] ? { reports: reasons[o.id] } : {}) }))
    .filter(o => !qn || norm([o.user.name, o.user.area, ...o.has.map(x => x.t + ' ' + x.c), ...o.needs.map(x => x.t + ' ' + x.c)].join(' ')).includes(qn));
});

/* ---------------- الصور ---------------- */
on('POST', '/api/photos', { raw: true }, (req, buf, u) => {
  if (!limit('photo:' + u.id, 30, 864e5)) fail(429, 'رفعت صورًا كثيرة اليوم.');
  if (!buf || buf.length < 100 || buf.length > 2.5e6) fail(400, 'حجم الصورة غير مقبول.');
  const jpg = buf[0] === 0xff && buf[1] === 0xd8, png = buf[0] === 0x89 && buf[1] === 0x50, webp = buf.slice(8, 12).toString() === 'WEBP';
  if (!jpg && !png && !webp) fail(400, 'نوع الصورة غير مدعوم.');
  const name = id(16) + (jpg ? '.jpg' : png ? '.png' : '.webp');
  fs.writeFileSync(path.join(C.UPLOAD_DIR, name), buf);
  tx(() => {
    run('INSERT INTO photos (name,user_id,mime,created_at) VALUES (?,?,?,?)', name, u.id, jpg ? 'image/jpeg' : png ? 'image/png' : 'image/webp', now());
    run('INSERT INTO photo_data (name, data) VALUES (?,?)', name, buf); // نسخة دائمة تبقى بعد إعادة تشغيل الخادم
  });
  return { name };
});

/* ---------------- الذكاء الاصطناعي ---------------- */
function aiQuota(u) {
  if (!ai.enabled()) fail(503, 'الذكاء الاصطناعي غير مفعّل على هذا الخادم. أضف الأشياء يدويًا.');
  if (get('SELECT COUNT(*) n FROM ai_usage WHERE user_id=? AND at>?', u.id, now() - 36e5).n >= 20) fail(429, 'استخدمت المساعد كثيرًا هذه الساعة.');
  run('INSERT INTO ai_usage (user_id, at) VALUES (?,?)', u.id, now());
}
on('POST', '/api/ai/parse', async (req, b, u) => {
  aiQuota(u);
  const text = str(b.text, 600);
  if (text.length < 4) fail(400, 'اكتب ما عندك وما تحتاجه أولًا.');
  const r = await ai.parse(text, vocab()).catch(() => null);
  if (!r) fail(502, 'لم أفهم الكلام. جرّب صياغة أوضح أو أضف يدويًا.');
  return { has: cleanItems(r.has, false), needs: cleanItems(r.needs, true) };
});
on('POST', '/api/ai/vision', async (req, b, u) => {
  aiQuota(u);
  const photos = ownPhotos(b.photos, u.id);
  if (!photos.length) fail(400, 'ارفع صورة أولًا.');
  const r = await ai.vision(photos, vocab()).catch(() => null);
  if (!r) fail(502, 'لم أتعرّف على أشياء واضحة في الصورة.');
  return { has: cleanItems(r.has, false) };
});

/* ---------------- الدوائر ---------------- */
on('GET', '/api/cycles', (req, b, u) => {
  const ids = all(`SELECT DISTINCT c.id FROM cycles c JOIN cycle_members m ON m.cycle_id=c.id WHERE m.user_id=? AND (c.status IN ('proposed','active') OR c.finished_at > ?) ORDER BY c.created_at DESC`, u.id, now() - 30 * 864e5);
  return ids.map(r => L.cycleView(L.loadCycle(r.id), u.id));
});
const view = (c, u) => L.cycleView(c, u.id);
on('POST', '/api/cycles/:id/accept', (req, b, u, p) => view(L.acceptCycle(p.id, u.id, !!b.ack), u));
on('POST', '/api/cycles/:id/decline', (req, b, u, p) => { L.declineCycle(p.id, u.id); return { ok: true }; });
on('POST', '/api/cycles/:id/cancel', (req, b, u, p) => { L.cancelCycle(p.id, u.id); return { ok: true }; });
on('POST', '/api/cycles/:id/deliver', (req, b, u, p) => {
  if (!limit('deliver:' + u.id, 20, 36e5)) fail(429, 'محاولات كثيرة. حاول لاحقًا.');
  return view(L.deliver(p.id, u.id, b.pos, b.code), u);
});
on('POST', '/api/cycles/:id/received', (req, b, u, p) => view(L.selfReceived(p.id, u.id, b.pos), u));
on('GET', '/api/cycles/:id/places', (req, b, u, p) => {
  const c = L.requireMember(p.id, u.id);
  return { places: L.placesFor(c), taken: L.takenSlots(p.id), now: L.gazaStamp(now()), slots: L.SLOTS };
});
on('POST', '/api/cycles/:id/booking', (req, b, u, p) => view(L.proposeBooking(p.id, u.id, b), u));
on('POST', '/api/cycles/:id/booking/accept', (req, b, u, p) => view(L.acceptBooking(p.id, u.id, str(b.ref, 10)), u));
on('GET', '/api/cycles/:id/messages', (req, b, u, p) => {
  L.requireMember(p.id, u.id);
  const after = +req.query.get('after') || 0;
  return all('SELECT m.id, m.user_id, m.text, m.created_at, u.name FROM messages m JOIN users u ON u.id=m.user_id WHERE cycle_id=? AND m.id>? ORDER BY m.id LIMIT 200', p.id, after);
});
on('POST', '/api/cycles/:id/messages', (req, b, u, p) => {
  const c = L.requireMember(p.id, u.id);
  if (!['proposed', 'active'].includes(c.status)) fail(409, 'انتهت هذه الدائرة.');
  if (!limit('msg:' + u.id, 30, 6e5)) fail(429, 'رسائل كثيرة. تمهّل قليلًا.');
  const text = cleanTxt(b.text, 300);
  if (!text) fail(400, 'اكتب رسالة.');
  if (hasContact(text)) fail(400, 'لا تكتب أرقام هواتف أو وسائل تواصل في الرسائل، حتى بالحروف، حفاظًا على سلامتكم.');
  run('INSERT INTO messages (cycle_id,user_id,text,created_at) VALUES (?,?,?,?)', p.id, u.id, text, now());
  c.members.filter(m => m.user_id !== u.id).forEach(m => {
    if (limit(`msgnote:${m.user_id}:${p.id}`, 1, 6e5)) L.notify(m.user_id, 'message', `رسالة جديدة من ${u.name} في دائرتكم.`, p.id);
  });
  return { ok: true };
});

/* ---------------- الثقة والتزكية ---------------- */
on('GET', '/api/people', (req, b, u) => {
  const S = L.status();
  return all(`SELECT id, name, area, role FROM users WHERE name<>'' AND banned=0 ORDER BY created_at DESC LIMIT 500`).map(x => L.publicUser(x, S));
});
on('POST', '/api/vouch/:id', (req, b, u, p) => {
  const S = L.status();
  if (!S.verified.has(u.id)) fail(403, 'التزكية متاحة للحسابات الموثّقة فقط.');
  if (S.penalized.has(u.id)) fail(403, 'فقدت حق التزكية لأنك زكّيت شخصًا لم يسلّم ما عليه.');
  if (S.trust[u.id]?.warn) fail(403, 'لا يمكنك التزكية وعليك تسليم معلّق.');
  if (!S.canVouch.has(u.id)) fail(403, 'تستطيع التزكية بعد أن تُكمل أول مقايضة ناجحة.');
  const myDev = all('SELECT device_id FROM devices WHERE user_id=?', u.id).map(r => r.device_id);
  if (myDev.length && get(`SELECT 1 FROM devices WHERE user_id=? AND device_id IN (${myDev.map(() => '?').join(',')})`, p.id, ...myDev)) fail(403, 'لا يمكنك تزكية حساب أُنشئ من جهازك نفسه.');
  if (p.id === u.id) fail(400, 'لا يمكنك تزكية نفسك.');
  if (!get('SELECT 1 FROM users WHERE id=? AND banned=0', p.id)) fail(404, 'الحساب غير موجود.');
  if (get('SELECT COUNT(*) n FROM vouches WHERE voucher=? AND created_at>?', u.id, now() - 7 * 864e5).n >= R.MAX_VOUCHES_PER_WEEK) fail(429, 'وصلت إلى حد التزكيات هذا الأسبوع.');
  run('INSERT OR IGNORE INTO vouches (voucher, vouchee, created_at) VALUES (?,?,?)', u.id, p.id, now());
  L.invalidate(); L.scheduleMatch();
  L.notify(p.id, 'vouch', `زكّاك ${u.name}.`);
  return { ok: true };
});

/* ---------------- الإشعارات ---------------- */
on('GET', '/api/notifications', (req, b, u) => all('SELECT id, kind, text, cycle_id, created_at, read FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50', u.id));
on('POST', '/api/notifications/read', (req, b, u) => { run('UPDATE notifications SET read=1 WHERE user_id=?', u.id); return { ok: true }; });

/* ---------------- الإشراف ---------------- */
const target = (uid) => { const t = get('SELECT id, name, role FROM users WHERE id=?', uid); if (!t) fail(404, 'الحساب غير موجود.'); return t; };
on('POST', '/api/admin/verify/:id', { admin: true }, (req, b, u, p) => {
  const t = target(p.id);
  run('UPDATE users SET admin_verified=? WHERE id=?', b.on === false ? 0 : 1, p.id);
  L.adminLog(u.id, b.on === false ? 'unverify' : 'verify', p.id, t.name);
  L.invalidate(); L.scheduleMatch();
  if (b.on !== false) L.notify(p.id, 'verified', 'وثّق المشرف حسابك. يمكنك الآن دخول دوائر التبادل.');
  return { ok: true };
});
// نسي الرمز السري: يمسحه المشرف بعد التأكد من الشخص وجهًا لوجه، فيختار رمزًا جديدًا عند دخوله التالي
on('POST', '/api/admin/reset-pin/:id', { admin: true }, (req, b, u, p) => {
  const t = target(p.id);
  if (t.role === 'admin' && p.id !== u.id) fail(403, 'لا يعيد مشرف ضبط رمز مشرف آخر.');
  tx(() => {
    run('UPDATE users SET pin_hash=NULL, pin_fails=0, pin_locked_until=0 WHERE id=?', p.id);
    run('DELETE FROM sessions WHERE user_id=?', p.id);
  });
  L.adminLog(u.id, 'resetpin', p.id, t.name);
  return { ok: true };
});
// رقم الجوال للمشرف فقط، عند الطلب. POST حتى لا يُحفظ الرد في ذاكرة المتصفح، وكل كشف يُسجَّل
on('POST', '/api/admin/phone/:id', { admin: true }, (req, b, u, p) => {
  const t = target(p.id);
  const phone = dec(get('SELECT phone_enc FROM users WHERE id=?', p.id).phone_enc);
  L.adminLog(u.id, 'phone', p.id, t.name);
  return { phone };
});
on('POST', '/api/admin/ban/:id', { admin: true }, (req, b, u, p) => {
  if (p.id === u.id) fail(400, 'لا يمكنك حظر نفسك.');
  const t = target(p.id);
  if (t.role === 'admin') fail(403, 'لا يمكن حظر مشرف من التطبيق. يُزال من قائمة المشرفين في إعدادات الخادم.');
  L.adminLog(u.id, b.on === false ? 'unban' : 'ban', p.id, t.name);
  tx(() => {
    run('UPDATE users SET banned=? WHERE id=?', b.on === false ? 0 : 1, p.id);
    if (b.on !== false) { run(`UPDATE offers SET status='closed' WHERE user_id=? AND status='open'`, p.id); run('DELETE FROM sessions WHERE user_id=?', p.id); }
  });
  if (b.on !== false) for (const c of all(`SELECT c.id FROM cycles c JOIN cycle_members m ON m.cycle_id=c.id WHERE m.user_id=? AND c.status='proposed'`, p.id)) L.declineCycle(c.id, p.id);
  L.invalidate();
  return { ok: true };
});
on('POST', '/api/admin/hide/:id', { admin: true }, (req, b, u, p) => {
  const o = get('SELECT o.id, u.name FROM offers o JOIN users u ON u.id=o.user_id WHERE o.id=?', p.id);
  if (!o) fail(404, 'العرض غير موجود.');
  run('UPDATE offers SET hidden=? WHERE id=?', b.on === false ? 0 : 1, p.id); L.scheduleMatch();
  L.adminLog(u.id, b.on === false ? 'unhide' : 'hide', p.id, 'عرض ' + o.name);
  return { ok: true };
});
on('GET', '/api/admin/reports', { admin: true }, () => all(`SELECT o.id, o.has_json, o.needs_json, o.hidden, u.name, COUNT(r.user_id) n, GROUP_CONCAT(r.reason, ' | ') reasons
  FROM reports r JOIN offers o ON o.id=r.offer_id JOIN users u ON u.id=o.user_id GROUP BY o.id ORDER BY n DESC LIMIT 100`));

/* ---------------- قصص الحي ---------------- */
on('GET', '/api/stories', () => L.stories());

/* ---------------- جدول الأسعار ---------------- */
on('GET', '/api/prices', () => L.pricesInfo());
on('PUT', '/api/admin/prices', { admin: true }, (req, b, u) => {
  if (!Array.isArray(b.list) || !b.list.length || b.list.length > 300) fail(400, 'قائمة الأسعار غير صالحة.');
  const list = b.list.map(x => ({ name: cleanTxt(x?.name, 30), unit: UNITS_LIST.includes(x?.unit) ? x.unit : 'قطعة', price: Math.round(+x?.price * 100) / 100,
    packs: Object.fromEntries(Object.entries(x?.packs || {}).filter(([k, v]) => UNITS_LIST.includes(k) && +v > 0).map(([k, v]) => [k, +v])) }))
    .filter(x => x.name.length >= 2 && x.price > 0 && x.price < 100000);
  if (!list.length) fail(400, 'قائمة الأسعار فارغة.');
  run(`INSERT OR REPLACE INTO settings (k, v) VALUES ('prices', ?)`, JSON.stringify({ list, updated_at: now(), by: u.name }));
  L.adminLog(u.id, 'prices', null, `${list.length} سلعة`);
  L.scheduleMatch();
  return L.pricesInfo();
});

// اقتراح سعر: للحسابات الموثّقة. اقتراح واحد لكل شخص لكل سلعة (الأحدث يحلّ محل الأقدم)
const SUG_DAYS = 14;
on('POST', '/api/prices/suggest', (req, b, u) => {
  const S = L.status();
  if (u.role !== 'admin' && !S.verified.has(u.id)) fail(403, 'اقتراح الأسعار متاح للحسابات الموثّقة فقط.');
  const name = cleanTxt(b.name, 30), unit = UNITS_LIST.includes(b.unit) ? b.unit : '', price = Math.round(+b.price * 100) / 100;
  if (name.length < 2) fail(400, 'اكتب اسم السلعة.');
  if (!unit) fail(400, 'اختر الوحدة.');
  if (!(price > 0 && price < 100000)) fail(400, 'اكتب سعرًا صحيحًا بالشيكل.');
  const area = AREAS[b.area] !== undefined ? b.area : (u.area || null);
  if (get('SELECT COUNT(*) n FROM price_suggestions WHERE user_id=? AND created_at > ?', u.id, now() - 864e5).n >= 30) fail(429, 'وصلت حد الاقتراحات لليوم. جرّب بكرة.');
  // سلعة ليست في الجدول: أول اقتراح لها يُبلَّغ به المشرفون
  const isNew = !L.getPrices().some(p => p.name === name);
  const first = isNew && !get('SELECT 1 FROM price_suggestions WHERE name=?', name);
  tx(() => {
    run('DELETE FROM price_suggestions WHERE user_id=? AND name=? AND unit=?', u.id, name, unit);
    run('INSERT INTO price_suggestions (user_id, name, unit, price, area, created_at) VALUES (?,?,?,?,?,?)', u.id, name, unit, price, area, now());
  });
  if (first) for (const a of all(`SELECT id FROM users WHERE role='admin' AND id<>?`, u.id))
    L.notify(a.id, 'price', `اقتراح سلعة جديدة: «${name}» بسعر ${price} ₪ لكل ${unit}${area ? ' في ' + area : ''}. راجعها في جدول الأسعار.`);
  return { ok: true, isNew };
});
const sugGroups = () => {
  const rows = all(`SELECT s.name, s.unit, s.price, s.area, s.created_at, u.name who FROM price_suggestions s JOIN users u ON u.id=s.user_id
    WHERE s.created_at > ? ORDER BY s.created_at DESC`, now() - SUG_DAYS * 864e5);
  const cur = Object.fromEntries(L.getPrices().map(p => [p.name + '|' + p.unit, p.price])), g = new Map();
  for (const r of rows) { const k = r.name + '|' + r.unit; if (!g.has(k)) g.set(k, { name: r.name, unit: r.unit, current: cur[k] ?? null, list: [] }); g.get(k).list.push(r); }
  return [...g.values()].map(x => {
    const ps = x.list.map(r => r.price).sort((a, b) => a - b), m = ps.length >> 1;
    return { ...x, n: ps.length, min: ps[0], max: ps[ps.length - 1], median: ps.length % 2 ? ps[m] : Math.round((ps[m - 1] + ps[m]) * 50) / 100, last: x.list[0].created_at, list: x.list.slice(0, 8) };
  }).sort((a, b) => b.n - a.n || b.last - a.last);
};
on('GET', '/api/admin/price-suggestions', { admin: true }, () => sugGroups());
on('POST', '/api/admin/price-suggestions/clear', { admin: true }, (req, b) => {
  run('DELETE FROM price_suggestions WHERE name=? AND unit=?', String(b.name || ''), String(b.unit || ''));
  return { ok: true };
});

/* ---------------- الإشعارات الفورية ---------------- */
on('POST', '/api/push/subscribe', (req, b, u) => { if (!push.subscribe(u.id, b)) fail(400, 'اشتراك غير صالح.'); return { ok: true }; });
on('POST', '/api/push/unsubscribe', (req, b, u) => { run('DELETE FROM push_subs WHERE user_id=? AND endpoint=?', u.id, str(b.endpoint, 800)); return { ok: true }; });

// حسابات مشبوهة: أجهزة عليها أكثر من حساب، وحسابات زكّاها الشخصان أنفسهما
on('GET', '/api/admin/suspicious', { admin: true }, () => {
  const shared = all(`SELECT device_id, GROUP_CONCAT(u.name, '، ') names, COUNT(*) n FROM devices d JOIN users u ON u.id=d.user_id GROUP BY device_id HAVING n>1 ORDER BY n DESC LIMIT 50`);
  const rings = all(`SELECT GROUP_CONCAT(vouchee) ids, pair, COUNT(*) n FROM (SELECT vouchee, GROUP_CONCAT(voucher) pair FROM (SELECT * FROM vouches ORDER BY voucher) GROUP BY vouchee) GROUP BY pair HAVING n>=3 LIMIT 50`)
    .map(r => ({ count: r.n, vouchers: r.pair.split(',').map(x => get('SELECT name FROM users WHERE id=?', x)?.name), accounts: r.ids.split(',').map(x => get('SELECT name FROM users WHERE id=?', x)?.name) }));
  return { shared_devices: shared.map(r => ({ count: r.n, names: r.names })), vouch_rings: rings };
});

/* ======================= الإصدار 5 ======================= */
const openOfferRows = (extra = '', ...a) => all(`SELECT o.*, u.name, u.area, u.role, u.id uid FROM offers o JOIN users u ON u.id=o.user_id
  WHERE o.status='open' AND o.hidden=0 AND u.banned=0 AND o.renewed_at > ? ${extra}`, now() - R.OFFER_LIFE, ...a);
const pubOffer = (o, S, locked) => ({ ...L.offerRow(o), user: L.publicUser({ id: o.uid, name: o.name, area: o.area, role: o.role }, S), in_cycle: locked.has(o.id) });

/* المفضلة */
on('POST', '/api/offers/:id/save', (req, b, u, p) => {
  const o = get('SELECT user_id FROM offers WHERE id=?', p.id);
  if (!o) fail(404, 'العرض غير موجود.');
  if (o.user_id === u.id) fail(400, 'هذا عرضك.');
  if (b.on === false) run('DELETE FROM saves WHERE user_id=? AND offer_id=?', u.id, p.id);
  else {
    if (get('SELECT COUNT(*) n FROM saves WHERE user_id=?', u.id).n >= 50) fail(409, 'حفظت 50 عرضًا. احذف بعضها أولًا.');
    run('INSERT OR IGNORE INTO saves (user_id, offer_id, created_at) VALUES (?,?,?)', u.id, p.id, now());
  }
  return { ok: true, saved: b.on !== false };
});
on('GET', '/api/saved', (req, b, u) => {
  const S = L.status(), locked = L.lockedOfferIds();
  return openOfferRows('AND o.id IN (SELECT offer_id FROM saves WHERE user_id=?) ORDER BY o.renewed_at DESC', u.id).map(o => ({ ...pubOffer(o, S, locked), saved: true }));
});

/* التنبيهات الذكية: «نبّهني حين يظهر …» */
on('GET', '/api/watches', (req, b, u) => all('SELECT id, term, kind, created_at, last_hit FROM watches WHERE user_id=? ORDER BY id DESC', u.id));
on('POST', '/api/watches', (req, b, u) => {
  const term = cleanTxt(b.term, 30), kind = b.kind === 'needs' ? 'needs' : 'has';
  if (term.length < 2) fail(400, 'اكتب اسم الشيء الذي تنتظره.');
  if (hasContact(term)) fail(400, 'لا تكتب أرقامًا أو وسائل تواصل.');
  if (get('SELECT COUNT(*) n FROM watches WHERE user_id=?', u.id).n >= 10) fail(409, 'لديك 10 تنبيهات. احذف أحدها أولًا.');
  run('INSERT OR IGNORE INTO watches (user_id, term, kind, created_at) VALUES (?,?,?,?)', u.id, term, kind, now());
  return all('SELECT id, term, kind, created_at, last_hit FROM watches WHERE user_id=? ORDER BY id DESC', u.id);
});
on('DELETE', '/api/watches/:id', (req, b, u, p) => { run('DELETE FROM watches WHERE id=? AND user_id=?', +p.id || 0, u.id); return { ok: true }; });

/* الاقتراحات الذكية: عروض قريبة تكمّل عرضك، حتى لو لم تكتمل دائرة بعد */
on('GET', '/api/suggestions', (req, b, u) => {
  const S = L.status(), locked = L.lockedOfferIds(), prices = L.getPrices();
  const mine = all(`SELECT * FROM offers WHERE user_id=? AND status='open' AND renewed_at > ?`, u.id, now() - R.OFFER_LIFE).map(o => ({ ...L.offerRow(o), area: u.area }));
  if (!mine.length) return { items: [], mine: 0 };
  const others = openOfferRows('AND o.user_id<>? ORDER BY o.renewed_at DESC LIMIT 400', u.id).map(o => ({ ...pubOffer(o, S, locked), area: o.area }));
  const seen = new Set(), items = [];
  for (const m of mine) for (const x of suggest(m, others, prices)) {
    if (seen.has(x.offer.id)) continue; seen.add(x.offer.id);
    items.push({ kind: x.kind, urgent: x.urgent, give: x.give, want: x.want, value: x.value, score: x.score, offer: { ...x.offer, area: undefined }, for: m.id });
  }
  items.sort((a, z) => z.score - a.score);
  return { items: items.slice(0, 20), mine: mine.length };
});

/* خريطة التبادل: أعداد لكل منطقة فقط، دون أسماء أو عناوين أو مواقع دقيقة */
on('GET', '/api/map', () => {
  const rows = openOfferRows(), A = {};
  const z = a => (A[a] = A[a] || { area: a, region: AREAS[a], offers: 0, urgent: 0, items: {}, done30: 0 });
  for (const o of rows) {
    if (!(o.area in AREAS)) continue;
    const x = z(o.area); x.offers++;
    if (L.J(o.needs_json, []).some(n => n.u)) x.urgent++;
    for (const h of L.J(o.has_json, [])) { const k = h.c || h.t; x.items[k] = (x.items[k] || 0) + 1; }
  }
  for (const r of all(`SELECT u.area, COUNT(DISTINCT c.id) n FROM cycles c JOIN cycle_members m ON m.cycle_id=c.id JOIN users u ON u.id=m.user_id WHERE c.status='done' AND c.finished_at > ? GROUP BY u.area`, now() - 30 * 864e5))
    if (r.area in AREAS) z(r.area).done30 = r.n;
  return { regions: REGIONS, areas: Object.values(A).map(x => ({ ...x, items: Object.entries(x.items).sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => e[0]) })) };
});

/* التقييم بعد اكتمال المقايضة */
on('POST', '/api/cycles/:id/rate', (req, b, u, p) => L.rateCycle(p.id, u.id, b.stars));

/* لوحة المشرف: مؤشرات، ومراقبة التبادلات، وسجل العمليات */
on('GET', '/api/admin/stats', { admin: true }, () => {
  const t = now(), S = L.status(), d30 = t - 30 * 864e5, n = (sql, ...a) => get(sql, ...a).n;
  const byStatus = Object.fromEntries(all('SELECT status, COUNT(*) n FROM cycles GROUP BY status').map(r => [r.status, r.n]));
  const ended30 = all(`SELECT status FROM cycles WHERE finished_at > ? AND status IN ('done','expired','cancelled','declined')`, d30);
  const done30 = ended30.filter(r => r.status === 'done').length;
  const avgH = get(`SELECT AVG(finished_at - created_at) a FROM cycles WHERE status='done' AND finished_at > ?`, d30).a;
  const users = all('SELECT id, created_at, banned FROM users');
  return {
    users: users.length, new7: users.filter(x => x.created_at > t - 7 * 864e5).length, banned: users.filter(x => x.banned).length,
    verified: S.verified.size, active7: n('SELECT COUNT(DISTINCT user_id) n FROM sessions WHERE last_seen > ?', t - 7 * 864e5),
    offers_open: n(`SELECT COUNT(*) n FROM offers WHERE status='open' AND hidden=0 AND renewed_at > ?`, t - R.OFFER_LIFE), offers_hidden: n('SELECT COUNT(*) n FROM offers WHERE hidden=1'),
    cycles: byStatus, done30, completion30: ended30.length ? Math.round(100 * done30 / ended30.length) : null, avg_hours: avgH ? Math.round(avgH / 36e5) : null,
    warns: Object.values(S.trust).filter(x => x.warn).length, ratings: n('SELECT COUNT(*) n FROM ratings'), rating_avg: get('SELECT AVG(stars) a FROM ratings').a,
    reports_open: n('SELECT COUNT(DISTINCT r.offer_id) n FROM reports r JOIN offers o ON o.id=r.offer_id WHERE o.hidden=0'),
  };
});
on('GET', '/api/admin/cycles', { admin: true }, () => all(`SELECT id FROM cycles WHERE status IN ('proposed','active') ORDER BY created_at DESC LIMIT 100`).map(r => {
  const c = L.loadCycle(r.id), names = c.members.map(m => get('SELECT name FROM users WHERE id=?', m.user_id)?.name || '؟');
  const due = c.status === 'proposed' ? c.created_at + R.PROPOSAL_LIFE : c.activated_at + R.ACTIVE_LIFE;
  return { id: c.id, status: c.status, names, items: c.edges.map(e => e.item), accepted: c.members.filter(m => m.accepted_at).length, delivered: c.edges.filter(e => e.delivered_at).length, size: c.members.length, created_at: c.created_at, due, booked: !!c.booking };
}));
on('GET', '/api/admin/log', { admin: true }, () => all(`SELECT l.id, l.action, l.target, l.detail, l.created_at, u.name admin FROM admin_log l LEFT JOIN users u ON u.id=l.admin_id ORDER BY l.id DESC LIMIT 100`));

module.exports = { routes, sessionUser };
