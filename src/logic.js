// قواعد العمل: الثقة، التوثيق، دورة حياة الدائرة، الحجز، الإشعارات
'use strict';
const { all, get, run, tx } = require('./db');
const C = require('./config');
const R = C.RULES;
const { id, now, enc, dec, safeEq, code, fail, str, clean, hasContact } = require('./util');
const push = require('./push');
const fs = require('node:fs');
const path = require('node:path');
const { findCycles, AREAS, ckey, DEFAULT_PRICES, label, sumOrNull, balanceOf, itemValue, fits } = require('./match');
const { sendSms } = require('./sms');

const J = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

/* ---------------- الإشعارات ---------------- */
function notify(userId, kind, text, cycleId = null, sms = false) {
  run('INSERT INTO notifications (user_id, kind, text, cycle_id, created_at) VALUES (?,?,?,?,?)', userId, kind, text, cycleId, now());
  push.send(userId, { title: 'دائرة', body: text, url: cycleId ? '/#circles' : '/#inbox' }).catch(() => {});
  if (sms && C.SMS_NOTIFY && !push.hasSubs(userId)) { // الرسالة النصية لمن لم يفعّل الإشعارات الفورية
    const u = get('SELECT phone_enc FROM users WHERE id=?', userId);
    if (u) sendSms(dec(u.phone_enc), 'دائرة: ' + text).catch(e => console.error(e.message));
  }
}

/* ---------------- الثقة والتوثيق ---------------- */
let cache = null;
const invalidate = () => { cache = null; };

function status() {
  if (cache && now() - cache.at < 10e3) return cache;
  const t = now(), trust = {};
  const T = (u) => (trust[u] = trust[u] || { gave: 0, recv: 0, open: 0, warn: false });
  const edges = all(`SELECT e.*, c.status FROM edges e JOIN cycles c ON c.id=e.cycle_id WHERE c.status IN ('active','done','expired')`);
  const byCycle = {};
  for (const e of edges) (byCycle[e.cycle_id] = byCycle[e.cycle_id] || []).push(e);
  for (const es of Object.values(byCycle)) {
    for (const e of es) {
      if (e.delivered_at) { T(e.giver).gave++; T(e.receiver).recv++; continue; }
      T(e.giver).open++;
      const into = es.find(x => x.receiver === e.giver && x.delivered_at); // هل استلم المعطي غرضه؟
      if (into && t - into.delivered_at > R.TRUST_LIMIT) T(e.giver).warn = true;
    }
  }
  const users = all('SELECT id, role, admin_verified, banned FROM users');
  const vouches = all('SELECT voucher, vouchee FROM vouches');
  // المزكّي يفقد حق التزكية إن زكّى شخصًا تبيّن أنه استلم ولم يسلّم
  const penalized = new Set(vouches.filter(v => trust[v.vouchee]?.warn).map(v => v.voucher));
  const verified = new Set(users.filter(u => !u.banned && (u.role === 'admin' || u.admin_verified)).map(u => u.id));
  // يحق التزكية لمن وثّقه المشرف مباشرة، أو لمن أكمل تسليمًا واحدًا على الأقل
  const strong = new Set(users.filter(u => u.role === 'admin' || u.admin_verified).map(u => u.id));
  const canVouch = (u) => verified.has(u) && !penalized.has(u) && !trust[u]?.warn && (strong.has(u) || (trust[u]?.gave || 0) >= 1);
  let changed = true;
  while (changed) {
    changed = false;
    for (const u of users) {
      if (verified.has(u.id) || u.banned) continue;
      const n = vouches.filter(v => v.vouchee === u.id && canVouch(v.voucher)).length;
      if (n >= R.VOUCHES_NEEDED) { verified.add(u.id); changed = true; }
    }
  }
  const vouchCount = {};
  for (const v of vouches) if (canVouch(v.voucher)) vouchCount[v.vouchee] = (vouchCount[v.vouchee] || 0) + 1;
  const ratings = {};
  for (const r of all('SELECT ratee, COUNT(*) n, AVG(stars) a FROM ratings GROUP BY ratee')) ratings[r.ratee] = { n: r.n, avg: Math.round(r.a * 10) / 10 };
  cache = { at: t, trust, verified, penalized, vouchCount, ratings, canVouch: new Set(users.map(u => u.id).filter(canVouch)), banned: new Set(users.filter(u => u.banned).map(u => u.id)) };
  return cache;
}

function publicUser(u, S = status()) {
  if (!u) return null;
  const t = S.trust[u.id] || { gave: 0, recv: 0, open: 0, warn: false };
  return { id: u.id, name: u.name || 'بلا اسم', area: u.area || '', verified: S.verified.has(u.id), vouches: S.vouchCount[u.id] || 0, trust: t, admin: u.role === 'admin', rating: S.ratings?.[u.id] || null };
}

/* ---------------- جدول الأسعار ---------------- */
function getPrices() {
  const r = get(`SELECT v FROM settings WHERE k='prices'`);
  const p = r ? J(r.v, null) : null;
  return Array.isArray(p?.list) && p.list.length ? p.list : DEFAULT_PRICES;
}
function pricesInfo() {
  const r = get(`SELECT v FROM settings WHERE k='prices'`), p = r ? J(r.v, null) : null;
  return { list: getPrices(), updated_at: p?.updated_at || null, by: p?.by || null, initial: !p };
}

/* ---------------- العروض ---------------- */
function offerRow(o) {
  return { id: o.id, user_id: o.user_id, has: J(o.has_json, []), needs: J(o.needs_json, []), photos: J(o.photos_json, []),
    status: o.status, hidden: !!o.hidden, created_at: o.created_at, renewed_at: o.renewed_at,
    expires_at: o.renewed_at + R.OFFER_LIFE, expired: now() - o.renewed_at > R.OFFER_LIFE };
}
const lockedOfferIds = () => new Set(all(`SELECT m.offer_id FROM cycle_members m JOIN cycles c ON c.id=m.cycle_id WHERE c.status IN ('proposed','active')`).map(r => r.offer_id));

/* ---------------- المطابقة ---------------- */
let matchTimer = null;
function scheduleMatch() { clearTimeout(matchTimer); matchTimer = setTimeout(() => { try { matchNow(); } catch (e) { console.error('match', e); } }, 400); }

function matchNow() {
  // كل الحساب والإدراج داخل معاملة واحدة، فلا تتكرر الدوائر حتى مع عدة عمليات تعمل معًا
  const created = tx(() => {
    const S = status(), t = now(), locked = lockedOfferIds();
    const rows = all(`SELECT o.*, u.area FROM offers o JOIN users u ON u.id=o.user_id WHERE o.status='open' AND o.hidden=0 AND u.banned=0 AND u.area<>''`);
    const cands = rows.filter(o => t - o.renewed_at <= R.OFFER_LIFE && !locked.has(o.id) && S.verified.has(o.user_id) && !S.trust[o.user_id]?.warn)
      .map(o => ({ ...offerRow(o), area: o.area }));
    const skip = new Set(all(`SELECT ckey FROM cycles WHERE status IN ('proposed','active') OR (status IN ('declined','cancelled') AND COALESCE(finished_at,created_at) > ?)`, t - R.DECLINE_COOLDOWN).map(r => r.ckey));
    const cycles = findCycles(cands, skip, getPrices()), out = [];
    for (const c of cycles) {
      const cid = id(9);
      run('INSERT INTO cycles (id, ckey, status, created_at, meta_json) VALUES (?,?,?,?,?)', cid, c.key, 'proposed', t, JSON.stringify({ why: c.why, fair: c.fair, score: Math.round(c.score) }));
      c.members.forEach((m, i) => run('INSERT INTO cycle_members (cycle_id,pos,user_id,offer_id) VALUES (?,?,?,?)', cid, i, m.user_id, m.id));
      c.edges.forEach((e, i) => run('INSERT INTO edges (cycle_id,pos,giver,receiver,item,items_json) VALUES (?,?,?,?,?,?)', cid, i, c.members[i].user_id, c.members[(i + 1) % c.members.length].user_id, e.items.map(label).join(' + '), JSON.stringify(e.items)));
      out.push({ cid, c });
    }
    return out;
  });
  for (const { cid, c } of created)
    c.members.forEach((m, i) => notify(m.user_id, 'cycle', `وجدنا لك دائرة تبادل: تعطي «${c.edges[i].items.map(label).join(' + ')}» وتأخذ «${c.edges[(i - 1 + c.members.length) % c.members.length].items.map(label).join(' + ')}». وافق خلال 72 ساعة.`, cid, true));
  return created.length;
}

/* ---------------- الدائرة ---------------- */
function loadCycle(cid) {
  const c = get('SELECT * FROM cycles WHERE id=?', cid);
  if (!c) return null;
  c.members = all('SELECT * FROM cycle_members WHERE cycle_id=? ORDER BY pos', cid);
  c.edges = all('SELECT * FROM edges WHERE cycle_id=? ORDER BY pos', cid);
  c.booking = J(c.booking_json, null);
  return c;
}
function memberOf(c, uid) { return c && c.members.some(m => m.user_id === uid); }
function requireMember(cid, uid) {
  const c = loadCycle(cid);
  if (!memberOf(c, uid)) fail(404, 'الدائرة غير موجودة.');
  return c;
}

function cycleView(c, uid) {
  const S = status(), n = c.members.length;
  const users = Object.fromEntries(all(`SELECT * FROM users WHERE id IN (${c.members.map(() => '?').join(',')})`, ...c.members.map(m => m.user_id)).map(u => [u.id, u]));
  const offers = Object.fromEntries(c.members.map(m => [m.offer_id, get('SELECT photos_json, has_json FROM offers WHERE id=?', m.offer_id)]));
  const accepts = c.booking ? all('SELECT user_id FROM booking_accepts WHERE cycle_id=? AND ref=?', c.id, c.booking.ref).map(r => r.user_id) : [];
  const edgeItems = c.edges.map(e => J(e.items_json, null) || [{ t: e.item, value: null }]);
  const bal = balanceOf(edgeItems.map(sumOrNull));
  const deadline = c.status === 'proposed' ? c.created_at + R.PROPOSAL_LIFE : c.status === 'active' ? c.activated_at + R.ACTIVE_LIFE : null;
  const meta = J(c.meta_json, null) || {};
  // بدائل للموازنة: غرض من عرض من يعطي أقل، يقترب من الفرق. اقتراح فقط، والأعضاء يتفقون عليه في الرسائل
  const prices = getPrices();
  const altFor = (i) => {
    const b = bal[i]; if (!b || !['small', 'big'].includes(b.label) || b.diff === null) return null;
    const short = b.diff < 0 ? i : (i - 1 + n) % n, gap = Math.abs(b.diff), m = c.members[short];
    const given = new Set((edgeItems[short] || []).map(x => x.t));
    const pool = J(offers[m.offer_id]?.has_json, []).filter(h => !given.has(h.t)).map(h => ({ ...h, value: itemValue(h, prices) })).filter(h => h.value && h.value <= gap * 1.25);
    pool.sort((a, z) => Math.abs(gap - a.value) - Math.abs(gap - z.value));
    return { who: short === i ? 'self' : 'prev', user: users[m.user_id]?.name || '', gap, item: pool[0] ? label(pool[0]) : null, value: pool[0]?.value ?? null };
  };
  const myEdgeIn = c.edges.find(e => e.receiver === uid);
  const myRating = c.status === 'done' && myEdgeIn ? get('SELECT stars FROM ratings WHERE cycle_id=? AND rater=?', c.id, uid)?.stars ?? null : null;
  return {
    id: c.id, status: c.status, created_at: c.created_at, activated_at: c.activated_at, finished_at: c.finished_at, deadline,
    why: meta.why || [], fair: meta.fair ?? null,
    rate: c.status === 'done' && myEdgeIn ? { ratee: myEdgeIn.giver, name: users[myEdgeIn.giver]?.name || '', item: myEdgeIn.item, stars: myRating } : null,
    members: c.members.map(m => ({ pos: m.pos, user: publicUser(users[m.user_id], S), offer_id: m.offer_id, accepted: !!m.accepted_at, me: m.user_id === uid, balance: bal[m.pos], alt: altFor(m.pos) })),
    edges: c.edges.map(e => ({
      pos: e.pos, giver: e.giver, receiver: e.receiver, item: e.item, items: edgeItems[e.pos], value: sumOrNull(edgeItems[e.pos]),
      photo: (J(offers[c.members[e.pos].offer_id]?.photos_json, [])[0]) || null,
      delivered: !!e.delivered_at, delivered_at: e.delivered_at, confirmed_by: e.confirmed_by,
      locked: e.locked_until > now() && e.giver === uid,
      // رمز الاستلام لا يُرسل إلا للمستلم نفسه
      my_code: c.status === 'active' && e.receiver === uid && !e.delivered_at && e.code_enc ? dec(e.code_enc) : undefined,
    })),
    booking: c.booking ? { ...c.booking, accepted_by: accepts, confirmed: c.members.every(m => accepts.includes(m.user_id)) } : null,
    can_cancel: c.status === 'active' && !c.edges.some(e => e.delivered_at),
    size: n,
  };
}

function acceptCycle(cid, uid, ack) {
  const c = requireMember(cid, uid);
  if (c.status !== 'proposed') fail(409, 'لم تعد هذه الدائرة بانتظار الموافقة.');
  // من يعطي أكثر بكثير مما يأخذ يجب أن يوافق صراحة على الفرق
  const m = c.members.find(x => x.user_id === uid), gives = c.edges.map(e => sumOrNull(J(e.items_json, null) || [{ value: null }]));
  const b = balanceOf(gives)[m.pos];
  if (b.label === 'big' && b.diff > 0 && !ack) fail(409, `تعطي في هذه الدائرة نحو ${b.give} ₪ وتأخذ نحو ${b.get} ₪. وافق فقط إن كنت راضيًا بهذا الفرق.`);
  run('UPDATE cycle_members SET accepted_at=? WHERE cycle_id=? AND user_id=? AND accepted_at IS NULL', now(), cid, uid);
  const fresh = loadCycle(cid);
  if (fresh.members.every(m => m.accepted_at)) activate(fresh);
  return loadCycle(cid);
}

function activate(c) {
  const S = status();
  // تحقق أخير: كل العروض ما زالت مفتوحة وكل الأعضاء موثّقون
  const ok = c.members.every(m => {
    const o = get('SELECT status FROM offers WHERE id=?', m.offer_id);
    return o && o.status === 'open' && S.verified.has(m.user_id) && !S.trust[m.user_id]?.warn;
  });
  if (!ok) { endCycle(c, 'cancelled', 'أُلغيت الدائرة لأن أحد العروض لم يعد متاحًا.'); return; }
  // الحالة تُغيَّر مرة واحدة فقط، حتى لو وافق آخر عضوين في اللحظة نفسها، فلا تتغير رموز الاستلام بعد ظهورها
  const won = tx(() => {
    if (run(`UPDATE cycles SET status='active', activated_at=? WHERE id=? AND status='proposed'`, now(), c.id).changes !== 1) return false;
    for (const e of c.edges) run('UPDATE edges SET code_enc=? WHERE cycle_id=? AND pos=?', enc(code(8)), c.id, e.pos);
    for (const m of c.members) run(`UPDATE offers SET status='used' WHERE id=?`, m.offer_id);
    return true;
  });
  if (!won) return;
  invalidate();
  c.members.forEach(m => notify(m.user_id, 'active', 'وافق الجميع على الدائرة. احجزوا موعد التبادل، ورمز استلامك جاهز في التطبيق.', c.id, true));
}

function endCycle(c, st, msg) {
  // لا تُنهى دائرة اكتملت أو انتهت من قبل (مثل مهلة تنتهي في لحظة تأكيد آخر تسليم)
  const ok = tx(() => {
    if (run(`UPDATE cycles SET status=?, finished_at=? WHERE id=? AND status IN ('proposed','active')`, st, now(), c.id).changes !== 1) return false;
    // العروض التي لم يُسلَّم منها شيء تعود إلى السوق
    for (const m of c.members) {
      const gave = c.edges.find(e => e.giver === m.user_id)?.delivered_at;
      if (!gave) run(`UPDATE offers SET status='open', renewed_at=? WHERE id=? AND status IN ('open','used')`, now(), m.offer_id);
    }
    return true;
  });
  if (!ok) return;
  invalidate();
  if (msg) c.members.forEach(m => notify(m.user_id, st, msg, c.id));
  scheduleMatch();
}

function declineCycle(cid, uid) {
  const c = requireMember(cid, uid);
  if (c.status !== 'proposed') fail(409, 'لا يمكن رفض هذه الدائرة الآن.');
  endCycle(c, 'declined', 'رفض أحد الأعضاء الدائرة، وعادت العروض إلى السوق.');
}

function cancelCycle(cid, uid) {
  const c = requireMember(cid, uid);
  if (c.status !== 'active') fail(409, 'لا يمكن إلغاء هذه الدائرة.');
  if (c.edges.some(e => e.delivered_at)) fail(409, 'بدأ التسليم في هذه الدائرة، فلا يمكن إلغاؤها. أكملوا التسليم.');
  endCycle(c, 'cancelled', 'أُلغيت الدائرة قبل بدء التسليم، وعادت العروض إلى السوق.');
}

function deliver(cid, uid, pos, rawCode) {
  const c = requireMember(cid, uid);
  if (c.status !== 'active') fail(409, 'الدائرة ليست في مرحلة التسليم.');
  const e = c.edges.find(x => x.pos === +pos);
  if (!e || e.giver !== uid) fail(403, 'هذا التسليم ليس عليك.');
  if (e.delivered_at) return loadCycle(cid);
  if (e.locked_until > now()) fail(429, 'محاولات خاطئة كثيرة. حاول بعد ساعة.');
  const given = String(rawCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!safeEq(given, dec(e.code_enc))) {
    const f = e.fails + 1, lock = f >= R.CODE_FAILS ? now() + R.CODE_LOCK : 0;
    run('UPDATE edges SET fails=?, locked_until=? WHERE cycle_id=? AND pos=?', lock ? 0 : f, lock, cid, e.pos);
    if (lock) notify(e.receiver, 'warn', 'جرّب أحدهم رموزًا خاطئة كثيرة لتأكيد تسليم غرضك. لا تعطِ رمزك قبل أن تستلم.', cid);
    fail(400, lock ? 'محاولات خاطئة كثيرة. قُفل التأكيد ساعة.' : `الرمز غير صحيح. بقيت ${R.CODE_FAILS - f} محاولات.`);
  }
  markDelivered(c, e, 'code');
  return loadCycle(cid);
}

function selfReceived(cid, uid, pos) {
  const c = requireMember(cid, uid);
  if (c.status !== 'active') fail(409, 'الدائرة ليست في مرحلة التسليم.');
  const e = c.edges.find(x => x.pos === +pos);
  if (!e || e.receiver !== uid) fail(403, 'هذا الاستلام ليس لك.');
  if (!e.delivered_at) markDelivered(c, e, 'receiver');
  return loadCycle(cid);
}

function markDelivered(c, e, by) {
  // تأكيد التسليم يُحسب مرة واحدة: الضغطة المكررة أو الرمز المستعمل مرتين لا يكرران الإشعارات ولا الإتمام
  if (run(`UPDATE edges SET delivered_at=?, confirmed_by=? WHERE cycle_id=? AND pos=? AND delivered_at IS NULL AND EXISTS (SELECT 1 FROM cycles WHERE id=? AND status='active')`, now(), by, c.id, e.pos, c.id).changes !== 1) return;
  invalidate();
  notify(e.receiver, 'delivered', `تأكّد استلامك «${e.item}».`, c.id);
  notify(e.giver, 'delivered', `تأكّد تسليمك «${e.item}». شكرًا لأمانتك.`, c.id);
  const fresh = loadCycle(c.id);
  if (fresh.edges.every(x => x.delivered_at)) {
    if (run(`UPDATE cycles SET status='done', finished_at=? WHERE id=? AND status='active'`, now(), c.id).changes !== 1) return;
    invalidate();
    fresh.members.forEach(m => notify(m.user_id, 'done', 'اكتملت المقايضة! أُضيفت إلى سجل الثقة. قيّم من سلّمك غرضك.', c.id));
  }
}

/* ---------------- الحجز ---------------- */
const SLOTS = []; for (let m = 8 * 60; m <= 16 * 60 + 30; m += 30) SLOTS.push(`${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
function gazaStamp(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Gaza', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
function placesFor(c) {
  const areas = [...new Set(c.members.map(m => get('SELECT area FROM users WHERE id=?', m.user_id)?.area).filter(Boolean))];
  const P = [];
  areas.forEach((a, i) => {
    P.push({ name: `ساحة السوق في ${a}`, hint: 'مكان عام مزدحم نهارًا، مناسب للتبادل السريع' });
    if (i === 0) {
      P.push({ name: `أمام المسجد الكبير في ${a}`, hint: 'معروف للجميع وسهل الوصول إليه' });
      P.push({ name: `بوابة مدرسة الإيواء في ${a}`, hint: 'قريب من أماكن تجمّع العائلات' });
    }
  });
  return P.slice(0, 5);
}
function takenSlots(exceptCid) {
  return all(`SELECT id, booking_json FROM cycles WHERE status='active' AND booking_json IS NOT NULL AND id<>?`, exceptCid)
    .map(r => J(r.booking_json, null)).filter(Boolean).map(b => `${b.date}|${b.time}|${b.place}`);
}
function proposeBooking(cid, uid, body) {
  const c = requireMember(cid, uid);
  if (c.status !== 'active') fail(409, 'يمكن حجز الموعد بعد موافقة الجميع فقط.');
  const date = str(body.date, 10), time = str(body.time, 5), place = str(body.place, 80), note = clean(body.note, 120);
  if (hasContact(note)) fail(400, 'لا تكتب أرقام هواتف أو وسائل تواصل في الملاحظة.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !SLOTS.includes(time)) fail(400, 'اختر يومًا ووقتًا صحيحين.');
  const when = `${date} ${time}`;
  if (when < gazaStamp(now() + 36e5)) fail(400, 'اختر موعدًا بعد ساعة على الأقل من الآن.');
  if (when > gazaStamp(now() + 14 * 864e5)) fail(400, 'اختر موعدًا خلال أسبوعين.');
  const pl = placesFor(c).find(p => p.name === place);
  if (!pl) fail(400, 'اختر مكانًا من الأماكن المقترحة.');
  if (takenSlots(cid).includes(`${date}|${time}|${place}`)) fail(409, 'حُجز هذا الوقت في المكان نفسه. اختر وقتًا آخر.');
  const booking = { date, time, place, note, ref: code(6), by: uid, at: now() };
  tx(() => {
    run('UPDATE cycles SET booking_json=? WHERE id=?', JSON.stringify(booking), cid);
    run('INSERT OR IGNORE INTO booking_accepts (cycle_id, ref, user_id) VALUES (?,?,?)', cid, booking.ref, uid);
  });
  const by = get('SELECT name FROM users WHERE id=?', uid)?.name || 'أحد الأعضاء';
  c.members.filter(m => m.user_id !== uid).forEach(m => notify(m.user_id, 'booking', `اقترح ${by} موعد التبادل: ${date} الساعة ${time} في ${place}. وافق عليه في التطبيق.`, cid, true));
  return loadCycle(cid);
}
function acceptBooking(cid, uid, ref) {
  const c = requireMember(cid, uid);
  if (!c.booking || c.booking.ref !== ref) fail(409, 'تغيّر الموعد المقترح. راجعه من جديد.');
  run('INSERT OR IGNORE INTO booking_accepts (cycle_id, ref, user_id) VALUES (?,?,?)', cid, ref, uid);
  const acc = all('SELECT user_id FROM booking_accepts WHERE cycle_id=? AND ref=?', cid, ref).map(r => r.user_id);
  if (c.members.every(m => acc.includes(m.user_id))) {
    c.members.forEach(m => notify(m.user_id, 'booking', `تأكّد موعد التبادل: ${c.booking.date} الساعة ${c.booking.time} في ${c.booking.place}.`, cid, true));
  }
  return loadCycle(cid);
}

/* ---------------- التقييم بعد اكتمال المقايضة ---------------- */
function rateCycle(cid, uid, stars) {
  const c = requireMember(cid, uid);
  if (c.status !== 'done') fail(409, 'التقييم متاح بعد اكتمال المقايضة فقط.');
  const e = c.edges.find(x => x.receiver === uid);
  if (!e || !e.delivered_at) fail(403, 'تقيّم من سلّمك غرضك فقط.');
  const n = Math.round(+stars);
  if (!(n >= 1 && n <= 5)) fail(400, 'اختر من نجمة إلى خمس نجوم.');
  if (run('INSERT OR IGNORE INTO ratings (cycle_id, rater, ratee, stars, created_at) VALUES (?,?,?,?,?)', cid, uid, e.giver, n, now()).changes !== 1) fail(409, 'قيّمت هذه المقايضة من قبل.');
  invalidate();
  return { ok: true };
}

/* ---------------- سجل العمليات الإدارية ---------------- */
function adminLog(adminId, action, target, detail = '') {
  run('INSERT INTO admin_log (admin_id, action, target, detail, created_at) VALUES (?,?,?,?,?)', adminId, action, target || null, String(detail).slice(0, 200), now());
}

/* ---------------- التنبيهات الذكية ---------------- */
// حين يُنشر عرض جديد: ننبّه من ينتظر شيئًا يملكه صاحب العرض، أو من يملك شيئًا يحتاجه
function checkWatches(offer, ownerId, area) {
  const ws = all('SELECT w.*, u.area FROM watches w JOIN users u ON u.id=w.user_id WHERE w.user_id<>? AND u.banned=0', ownerId);
  const t = now(), hit = new Set();
  for (const w of ws) {
    if (hit.has(w.user_id) || t - w.last_hit < 10 * 6e4) continue;
    const ra = AREAS[w.area], rb = AREAS[area];
    if (ra === undefined || rb === undefined || Math.abs(ra - rb) > 1) continue;
    const list = w.kind === 'needs' ? offer.needs : offer.has, m = list.find(x => fits(x, { t: w.term }) || fits({ t: w.term }, x));
    if (!m) continue;
    hit.add(w.user_id); run('UPDATE watches SET last_hit=? WHERE id=?', t, w.id);
    notify(w.user_id, 'watch', w.kind === 'needs' ? `أحدهم في ${area} يحتاج «${m.t}» الذي تملكه. افتح السوق.` : `ظهر «${m.t}» في ${area}، وهو ما تنتظره. افتح السوق.`);
  }
}

/* ---------------- قصص الحي ---------------- */
// المقايضات المكتملة بلا أسماء: عدد الأعضاء، المناطق، الأغراض، والوقت
function stories() {
  return all(`SELECT id, finished_at FROM cycles WHERE status='done' AND finished_at > ? ORDER BY finished_at DESC LIMIT 20`, now() - 30 * 864e5).map(r => {
    const c = loadCycle(r.id);
    const areas = [...new Set(c.members.map(m => get('SELECT area FROM users WHERE id=?', m.user_id)?.area).filter(Boolean))];
    const items = c.edges.flatMap(e => (J(e.items_json, null) || [{ c: e.item }]).map(x => x.c || x.t)).filter(Boolean);
    return { id: c.id, size: c.members.length, areas, items: [...new Set(items)].slice(0, 6), at: c.finished_at };
  });
}

/* ---------------- النسخ الاحتياطي ---------------- */
function backup() {
  const dir = process.env.BACKUP_DIR || path.join(path.dirname(C.DB_PATH), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10), file = path.join(dir, `daira-${day}.db`);
  if (fs.existsSync(file)) return null;
  require('./db').db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const old = fs.readdirSync(dir).filter(f => /^daira-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(+(process.env.BACKUP_KEEP || 14));
  old.forEach(f => fs.unlinkSync(path.join(dir, f)));
  return file;
}

/* ---------------- المهام الدورية ---------------- */
function sweep() {
  const t = now();
  for (const c of all(`SELECT id FROM cycles WHERE status='proposed' AND created_at < ?`, t - R.PROPOSAL_LIFE))
    endCycle(loadCycle(c.id), 'expired', 'انتهت مهلة الموافقة على الدائرة، وعادت العروض إلى السوق.');
  for (const c of all(`SELECT id FROM cycles WHERE status='active' AND activated_at < ?`, t - R.ACTIVE_LIFE)) {
    endCycle(loadCycle(c.id), 'expired', 'انتهت مهلة التسليم. من استلم ولم يسلّم ظهرت عليه علامة تحذير.');
  }
  // تذكير قبل انتهاء العروض بيوم
  for (const o of all(`SELECT id, user_id FROM offers WHERE status='open' AND renewed_at BETWEEN ? AND ?`, t - R.OFFER_LIFE + 864e5 - 36e5, t - R.OFFER_LIFE + 864e5))
    notify(o.user_id, 'expiring', 'ينتهي أحد عروضك غدًا. جدّده إن كان ما زال متاحًا.');
  run('DELETE FROM notifications WHERE created_at < ?', t - 60 * 864e5);
  run('DELETE FROM ai_usage WHERE at < ?', t - 864e5);
  run('DELETE FROM rl WHERE at < ?', t - 864e5);
  try { const f = backup(); if (f) console.log('نسخة احتياطية:', f); } catch (e) { console.error('backup', e.message); }
  invalidate();
  scheduleMatch();
}

module.exports = {
  J, notify, status, invalidate, publicUser, offerRow, lockedOfferIds, scheduleMatch, matchNow,
  loadCycle, requireMember, cycleView, acceptCycle, declineCycle, cancelCycle, deliver, selfReceived,
  proposeBooking, acceptBooking, placesFor, takenSlots, SLOTS, gazaStamp, sweep, AREAS, ckey,
  backup, getPrices, pricesInfo, stories, rateCycle, adminLog, checkWatches,
};
