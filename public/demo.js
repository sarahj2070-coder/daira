// نسخة تجريبية: خادم «دائرة» مصغّر يعمل داخل المتصفح، مع أعضاء يتفاعلون تلقائيًا
'use strict';
(() => {
window.DAIRA_DEMO = true;
// تخزين معزول: /demo على نطاق التطبيق الحقيقي نفسه، فلا يجوز أن تلمس جلسة المستخدم أو بياناته المحفوظة
Object.defineProperty(window, 'localStorage', { value: window.sessionStorage });
const MX = window.DAIRA_MATCH;
const H = 36e5, now = () => Date.now();
const rid = (n = 8) => Math.random().toString(36).slice(2, 2 + n);
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', code = n => Array.from({ length: n }, () => ABC[Math.random() * ABC.length | 0]).join('');
const AREAS = { 'بيت حانون': 0, 'بيت لاهيا': 0, 'جباليا': 0, 'مدينة غزة': 1, 'الشاطئ': 1, 'الشجاعية': 1, 'الزيتون': 1, 'تل الهوى': 1, 'النصيرات': 2, 'البريج': 2, 'المغازي': 2, 'دير البلح': 2, 'الزوايدة': 2, 'خان يونس': 3, 'المواصي': 3, 'رفح': 3 };
const REGIONS = ['الشمال', 'مدينة غزة', 'الوسطى', 'الجنوب'];
const SLOTS = []; for (let m = 480; m <= 990; m += 30) SLOTS.push(`${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
const UNITS = new Set(['كيس', 'كيسين', 'كيسا', 'اكياس', 'علبه', 'علبتين', 'علبتا', 'علب', 'كرتونه', 'حبه', 'حبات', 'شوال', 'قنينه', 'زجاجه', 'كيلو', 'لتر', 'بدي', 'عندي', 'شويه']);
const norm = s => String(s || '').toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[0-9٠-٩]+/g, ' ')
  .split(/\s+/).filter(Boolean).map(w => w.replace(/^(وال|بال|لل|ال)/, '')).filter(w => w.length > 1 && !UNITS.has(w)).join(' ');
const ikey = i => norm(i.c || i.t);
const fits = (h, n) => { const a = ikey(h), b = ikey(n); if (!a || !b) return false; if (a === b) return true; const A = a.split(' '), B = b.split(' '); return B.every(w => A.includes(w)) || A.every(w => B.includes(w)); };
const URGENT = ['دواء', 'ادويه', 'انسولين', 'حليب اطفال', 'حفاضات', 'ضغط', 'سكري'];
const BLOCK = ['سلاح', 'ذخيره', 'رصاص', 'مخدر', 'حشيش', 'ترامادول', 'كبتاجون', 'كحول', 'خمر'];

/* ---------- الصور التجريبية (مرسومة) ---------- */
const svgPhoto = (bg, inner) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="${bg}"/>${inner}</svg>`);
const PHOTOS = {
  blanket: svgPhoto('#46698f', Array.from({ length: 7 }, (_, i) => `<rect x="${i * 60}" y="0" width="30" height="300" fill="#c9505a"/>`).join('') + '<rect x="0" y="120" width="400" height="24" fill="#f2e6c9" opacity=".8"/>'),
  milk: svgPhoto('#e7edf1', '<rect x="150" y="40" width="100" height="230" rx="16" fill="#fff" stroke="#3c78be" stroke-width="8"/><rect x="150" y="120" width="100" height="60" fill="#3c78be"/><rect x="40" y="70" width="90" height="200" rx="14" fill="#fff" stroke="#3c78be" stroke-width="6"/><rect x="40" y="140" width="90" height="50" fill="#3c78be"/>'),
  meds: svgPhoto('#f1ece4', '<rect x="110" y="90" width="180" height="120" rx="12" fill="#fff" stroke="#c0392b" stroke-width="6"/><rect x="185" y="115" width="30" height="70" fill="#c0392b"/><rect x="165" y="135" width="70" height="30" fill="#c0392b"/>'),
};
let userPhotos = {}; try { userPhotos = JSON.parse(localStorage.getItem('daira-demo-photos')) || {}; } catch {}
const savePhotos = () => { try { localStorage.setItem('daira-demo-photos', JSON.stringify(userPhotos)); } catch {} };
window.DAIRA_PHOTO = n => PHOTOS[n] || userPhotos[n] || '';

/* ---------- البيانات ---------- */
const KEY = 'daira-demo-v6';
let D = load() || seed();
function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } }
function save() { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch {} }
function seed() {
  const t = now(), U = (id, name, area, verified = true) => ({ id, name, area, role: 'user', verified, banned: false, created_at: t });
  const d = { users: [U('ahmad', 'أحمد', 'مدينة غزة'), U('layla', 'ليلى', 'الزيتون'), U('mona', 'منى', 'الشجاعية'), U('yusuf', 'يوسف', 'جباليا', false), U('rahaf', 'رهف', 'الزيتون'), U('khaled', 'أبو خالد', 'الشاطئ')],
    offers: [], cycles: [], messages: [], notes: [], vouches: [{ voucher: 'mona', vouchee: 'yusuf', at: t }], reports: [], otp: null, me: null, sessions: {} };
  const I = ([t, q, unit, c]) => ({ t, c: c || t, q, unit });
  const O = (user_id, has, needs, photos = []) => d.offers.push({ id: rid(), user_id, has: has.map(I), needs: needs.map(x => ({ ...I(x), u: MX.isUrgent(x[0]) })), photos, status: 'open', hidden: false, created_at: t, renewed_at: t });
  O('ahmad', [['حفاضات أطفال', 1, 'عبوة', 'حفاضات اطفال']], [['دواء ضغط', 1, 'علبة']]);
  O('layla', [['دواء ضغط', 1, 'علبة']], [['طحين', 8, 'كيلو']], ['meds']);
  O('mona', [['بطانية صوف', 1, 'قطعة', 'بطانية']], [['غاز طبخ', 5, 'كيلو']], ['blanket']);
  O('yusuf', [['حليب أطفال', 2, 'علبة', 'حليب اطفال']], [['بطانية', 2, 'قطعة']], ['milk']);
  O('rahaf', [['عدس', 2, 'كيلو']], [['زيت', 1, 'لتر']]);
  O('khaled', [['غاز طبخ', 5, 'كيلو']], [['بطانية', 1, 'قطعة']]);  // تبادل مباشر بين شخصين مع منى
  // سجل سابق: مقايضة مكتملة بين منى وأبي خالد، ومقايضة استلمت فيها رهف ولم تسلّم
  const past = (members, items, delivered, ago) => {
    const id = rid(); d.cycles.push({ id, status: delivered.every(Boolean) ? 'done' : 'expired', created_at: t - ago, activated_at: t - ago, finished_at: t - ago + H,
      members: members.map((u, i) => ({ pos: i, user_id: u, offer_id: 'old' + rid(4), accepted_at: t - ago })),
      edges: members.map((u, i) => ({ pos: i, giver: u, receiver: members[(i + 1) % members.length], item: items[i], items: [{ t: items[i], value: null }], code: code(8), delivered_at: delivered[i] ? t - ago + H : null, confirmed_by: delivered[i] ? 'code' : null, fails: 0, locked_until: 0 })), booking: null, accepts: [] });
  };
  past(['mona', 'khaled'], ['حليب أطفال', 'غاز طبخ'], [true, true], 120 * H);
  past(['khaled', 'rahaf'], ['زيت', 'عدس'], [true, false], 80 * H);
  return d;
}
const user = id => D.users.find(u => u.id === id);
// تخطّي الدخول برقم الجوال والتوثيق في النسخة التجريبية: حساب جاهز وموثّق
(() => {
  let tok = ''; try { tok = JSON.parse(localStorage.getItem('daira-token')) || ''; } catch {}
  if (tok && D.sessions[tok] && user(D.sessions[tok])) { D.me = D.sessions[tok]; user(D.me).verified = true; save(); return; }
  let u = D.users.find(x => x.id.startsWith('me'));
  if (!u) {
    // زائر جاهز بعرض يكمّل دائرة مع أحمد وليلى، فيرى الزائر دائرة حقيقية خلال ثوانٍ
    u = { id: 'me' + rid(4), phone: '', name: 'ضيف دائرة', area: 'الشاطئ', role: 'user', verified: true, created_at: now() }; D.users.push(u);
    D.offers.unshift({ id: rid(), user_id: u.id, has: [{ t: 'طحين', c: 'طحين', q: 8, unit: 'كيلو' }], needs: [{ t: 'حفاضات أطفال', c: 'حفاضات اطفال', q: 1, unit: 'عبوة', u: MX.isUrgent('حفاضات أطفال') }], photos: [], status: 'open', hidden: false, created_at: now(), renewed_at: now() });
  }
  u.verified = true; D.me = u.id; tok = rid(16); D.sessions[tok] = u.id; save();
  try { localStorage.setItem('daira-token', JSON.stringify(tok)); } catch {}
})();
setTimeout(() => { match(); refreshUI(); }, 2500); // عند كل فتح، حتى لو أُعيد التحميل قبل أول مطابقة
const offer = id => D.offers.find(o => o.id === id);
function notify(uid, text, cycle_id = null) { D.notes.unshift({ id: rid(), user_id: uid, text, cycle_id, created_at: now(), read: 0 }); }

/* ---------- الثقة ---------- */
function status() {
  const T = {}, t = now(), tr = u => (T[u] = T[u] || { gave: 0, recv: 0, open: 0, warn: false });
  for (const c of D.cycles) if (['active', 'done', 'expired'].includes(c.status)) for (const e of c.edges) {
    if (e.delivered_at) { tr(e.giver).gave++; tr(e.receiver).recv++; continue; }
    tr(e.giver).open++;
    const into = c.edges.find(x => x.receiver === e.giver && x.delivered_at);
    if (into && t - into.delivered_at > 24 * H) tr(e.giver).warn = true;
  }
  const pen = new Set(D.vouches.filter(v => T[v.vouchee]?.warn).map(v => v.voucher));
  const ver = new Set(D.users.filter(u => u.verified || u.role === 'admin').map(u => u.id));
  let ch = true;
  while (ch) { ch = false; for (const u of D.users) { if (ver.has(u.id)) continue; if (D.vouches.filter(v => v.vouchee === u.id && ver.has(v.voucher) && !pen.has(v.voucher)).length >= 2) { ver.add(u.id); ch = true; } } }
  const vc = {}; D.vouches.forEach(v => { if (ver.has(v.voucher)) vc[v.vouchee] = (vc[v.vouchee] || 0) + 1; });
  return { T, ver, pen, vc };
}
const ratingOf = id => { const r = (D.ratings || []).filter(x => x.ratee === id); return r.length ? { n: r.length, avg: Math.round(10 * r.reduce((a, x) => a + x.stars, 0) / r.length) / 10 } : null; };
const pub = (u, S = status()) => u && ({ id: u.id, name: u.name || 'بلا اسم', area: u.area || '', verified: S.ver.has(u.id), vouches: S.vc[u.id] || 0, trust: S.T[u.id] || { gave: 0, recv: 0, open: 0, warn: false }, admin: u.role === 'admin', rating: ratingOf(u.id) });
const locked = () => new Set(D.cycles.filter(c => ['proposed', 'active'].includes(c.status)).flatMap(c => c.members.map(m => m.offer_id)));
const offerOut = o => ({ ...o, expires_at: o.renewed_at + 7 * 24 * H, expired: now() - o.renewed_at > 7 * 24 * H });

/* ---------- المطابقة ---------- */
const prices = () => (D.prices && D.prices.list) || MX.DEFAULT_PRICES;
function match() {
  const S = status(), L = locked();
  const cands = D.offers.filter(o => o.status === 'open' && !o.hidden && !L.has(o.id) && S.ver.has(o.user_id) && !S.T[o.user_id]?.warn && user(o.user_id)?.area)
    .map(o => ({ ...o, area: user(o.user_id).area }));
  const skip = new Set(D.cycles.filter(c => !['done', 'expired'].includes(c.status)).map(c => c.members.map(m => m.offer_id).sort().join('+')));
  for (const c of MX.findCycles(cands, skip, prices())) {
    const id = rid(), k = c.members.length;
    D.cycles.unshift({ id, status: 'proposed', created_at: now(), members: c.members.map((m, i) => ({ pos: i, user_id: m.user_id, offer_id: m.id, accepted_at: null })),
      edges: c.edges.map((e, i) => ({ pos: i, giver: c.members[i].user_id, receiver: c.members[(i + 1) % k].user_id, item: e.items.map(MX.label).join(' + '), items: e.items, code: null, delivered_at: null, confirmed_by: null, fails: 0, locked_until: 0 })), booking: null, accepts: [], why: c.why, fair: c.fair });
    c.members.forEach((m, i) => notify(m.user_id, `وجدنا لك دائرة تبادل: تعطي «${c.edges[i].items.map(MX.label).join(' + ')}» وتأخذ «${c.edges[(i - 1 + k) % k].items.map(MX.label).join(' + ')}». وافق خلال 72 ساعة.`, id));
    if (c.members.some(m => m.user_id === D.me)) sim(() => { const cy = D.cycles.find(x => x.id === id); others(cy).forEach((m, i) => sim(() => accept(cy, m.user_id, true), 1800 * (i + 1))); }, 0);
  }
}

/* ---------- الدائرة ---------- */
const others = c => c.members.filter(m => m.user_id !== D.me);
const nameOf = id => user(id)?.name || '';
function view(c) {
  const S = status(), me = D.me;
  const bal = MX.balanceOf(c.edges.map(e => MX.sumOrNull(e.items || [{ value: null }])));
  const deadline = c.status === 'proposed' ? c.created_at + 72 * H : c.status === 'active' ? c.activated_at + 48 * H : null;
  const n = c.members.length, eIn = c.edges.find(e => e.receiver === me);
  const altFor = i => { const b = bal[i]; if (!b || !['small', 'big'].includes(b.label) || b.diff === null) return null;
    const sh = b.diff < 0 ? i : (i - 1 + n) % n, gap = Math.abs(b.diff), m = c.members[sh], given = new Set((c.edges[sh].items || []).map(x => x.t));
    const pool = (offer(m.offer_id)?.has || []).filter(h => !given.has(h.t)).map(h => ({ ...h, value: MX.itemValue(h, prices()) })).filter(h => h.value && h.value <= gap * 1.25).sort((a, z) => Math.abs(gap - a.value) - Math.abs(gap - z.value));
    return { who: sh === i ? 'self' : 'prev', user: nameOf(m.user_id), gap, item: pool[0] ? MX.label(pool[0]) : null, value: pool[0]?.value ?? null }; };
  const myR = (D.ratings || []).find(r => r.cycle_id === c.id && r.rater === me);
  return { id: c.id, status: c.status, created_at: c.created_at, activated_at: c.activated_at, finished_at: c.finished_at, deadline, size: c.members.length, why: c.why || [], fair: c.fair ?? null,
    rate: c.status === 'done' && eIn ? { ratee: eIn.giver, name: nameOf(eIn.giver), item: eIn.item, stars: myR ? myR.stars : null } : null,
    members: c.members.map(m => ({ pos: m.pos, user: pub(user(m.user_id), S), offer_id: m.offer_id, accepted: !!m.accepted_at, me: m.user_id === me, balance: bal[m.pos], alt: altFor(m.pos) })),
    edges: c.edges.map(e => ({ pos: e.pos, giver: e.giver, receiver: e.receiver, item: e.item, items: e.items, value: MX.sumOrNull(e.items || [{ value: null }]), photo: (offer(c.members[e.pos].offer_id)?.photos || [])[0] || null,
      delivered: !!e.delivered_at, delivered_at: e.delivered_at, confirmed_by: e.confirmed_by, locked: e.locked_until > now() && e.giver === me,
      my_code: c.status === 'active' && e.receiver === me && !e.delivered_at ? e.code : undefined,
      demo_hint: c.status === 'active' && e.giver === me && !e.delivered_at ? `وضع التجربة: في الواقع تأخذ هذا الرمز من ${nameOf(e.receiver)} عند التسليم. رمزها هنا: ${e.code.slice(0, 4)}-${e.code.slice(4)}` : undefined })),
    booking: c.booking ? { ...c.booking, accepted_by: c.accepts.filter(a => a.ref === c.booking.ref).map(a => a.user_id), confirmed: c.members.every(m => c.accepts.some(a => a.ref === c.booking.ref && a.user_id === m.user_id)) } : null,
    can_cancel: c.status === 'active' && !c.edges.some(e => e.delivered_at) };
}
function accept(c, uid, simulated) {
  const m = c.members.find(x => x.user_id === uid); if (!m || c.status !== 'proposed' || m.accepted_at) return;
  m.accepted_at = now();
  if (simulated) toastLater(`وصلت موافقة ${nameOf(uid)} على الدائرة`);
  if (c.members.every(x => x.accepted_at)) {
    c.status = 'active'; c.activated_at = now(); c.edges.forEach(e => e.code = code(8));
    c.members.forEach(x => { const o = offer(x.offer_id); if (o) o.status = 'used'; notify(x.user_id, 'وافق الجميع على الدائرة. احجزوا موعد التبادل، ورمز استلامك جاهز في التطبيق.', c.id); });
  }
  save(); refreshUI();
}
function end(c, st, msg) {
  c.status = st; c.finished_at = now();
  c.members.forEach(m => { if (!c.edges.find(e => e.giver === m.user_id)?.delivered_at) { const o = offer(m.offer_id); if (o) { o.status = 'open'; o.renewed_at = now(); } } notify(m.user_id, msg, c.id); });
  match();
}
function deliverEdge(c, e, by, simulated) {
  e.delivered_at = now(); e.confirmed_by = by;
  notify(e.receiver, `تأكّد استلامك «${e.item}».`, c.id); notify(e.giver, `تأكّد تسليمك «${e.item}». شكرًا لأمانتك.`, c.id);
  if (simulated) toastLater(`سلّم ${nameOf(e.giver)} «${e.item}» إلى ${nameOf(e.receiver)}`);
  if (c.edges.every(x => x.delivered_at)) { c.status = 'done'; c.finished_at = now(); c.members.forEach(m => notify(m.user_id, 'اكتملت المقايضة! أُضيفت إلى سجل الثقة.', c.id)); if (simulated || true) toastLater('اكتملت الدائرة بالكامل 🎉', 600); }
  save(); refreshUI();
}
function placesFor(c) {
  const A = [...new Set(c.members.map(m => user(m.user_id)?.area).filter(Boolean))];
  const P = [];
  A.forEach((a, i) => { P.push({ name: `ساحة السوق في ${a}`, hint: 'مكان عام مزدحم نهارًا، مناسب للتبادل السريع' });
    if (i === 0) { P.push({ name: `أمام المسجد الكبير في ${a}`, hint: 'معروف للجميع وسهل الوصول إليه' }); P.push({ name: `بوابة مدرسة الإيواء في ${a}`, hint: 'قريب من أماكن تجمّع العائلات' }); } });
  return P.slice(0, 5);
}
const stamp = ms => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Gaza', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };

/* ---------- المحاكاة ---------- */
const sim = (fn, ms) => setTimeout(() => { try { fn(); } catch (e) { console.error(e); } }, ms);
function refreshUI() { save(); window.dairaRefresh && window.dairaRefresh(); }
function toastLater(t, ms = 200) { setTimeout(() => window.dairaToast && window.dairaToast(t), ms); }

/* ---------- واجهة البرمجة ---------- */
class E extends Error { constructor(s, m) { super(m); this.status = s; } }
const fail = (s, m) => { throw new E(s, m); };
const meU = () => user(D.me);
const S30 = s => String(s ?? '').trim();
const clean = (a, need) => (Array.isArray(a) ? a : []).slice(0, 8).map(x => { const it = { t: S30(x?.t).slice(0, 40), c: S30(x?.c || x?.t).slice(0, 30), q: Math.max(0.25, +x?.q || 1), unit: MX.UNITS_LIST.includes(x?.unit) ? x.unit : '', ...(need ? { u: !!x?.u || MX.isUrgent(x?.c || x?.t) } : {}) }; it.value = MX.itemValue(it, prices()); return it; }).filter(x => x.t.length >= 2);
const myCycle = id => { const c = D.cycles.find(x => x.id === id); if (!c || !c.members.some(m => m.user_id === D.me)) fail(404, 'الدائرة غير موجودة.'); return c; };

const R = [];
const on = (m, p, fn) => R.push({ m, re: new RegExp('^' + p.replace(/:(\w+)/g, '([^/]+)') + '$'), fn });
on('GET', '/api/meta', () => ({ areas: Object.keys(AREAS), regions: REGIONS, areaRegion: AREAS, ai: false, rules: { offerDays: 7, proposalHours: 72, activeHours: 48, trustHours: 24, vouches: 2 }, slots: SLOTS, units: MX.UNITS_LIST }));
on('GET', '/api/prices', () => ({ list: prices(), updated_at: D.prices?.updated_at || null, by: D.prices?.by || null, initial: !D.prices, editable: true }));
on('PUT', '/api/admin/prices', b => { const list = (b.list || []).map(x => ({ name: S30(x.name).slice(0, 30), unit: MX.UNITS_LIST.includes(x.unit) ? x.unit : 'قطعة', price: +x.price, packs: x.packs || {} })).filter(x => x.name.length >= 2 && x.price > 0);
  if (!list.length) fail(400, 'قائمة الأسعار فارغة.'); D.prices = { list, updated_at: now(), by: nameOf(D.me) || 'أنت' }; save(); setTimeout(() => { match(); refreshUI(); }, 300); return { list, updated_at: D.prices.updated_at, by: D.prices.by, initial: false, editable: true }; });
// أي رقم وأي رمز يدخلان إلى حساب الضيف نفسه
on('POST', '/api/auth/start', b => { if (S30(b.phone).replace(/\D/g, '').length < 9) fail(400, 'اكتب رقم جوال صحيحًا، مثل 0591234567.'); return { ok: true, exists: true }; });
on('POST', '/api/auth/verify', () => { const u = D.users.find(x => x.id.startsWith('me')), tok = rid(16); D.me = u.id; D.sessions[tok] = u.id; save(); return { token: tok, user: pub(u) }; });
on('PUT', '/api/me/pin', () => ({ ok: true }));
on('POST', '/api/prices/suggest', b => ({ ok: true, isNew: !prices().some(p => p.name === S30(b.name)) }));
on('POST', '/api/auth/logout', () => ({ ok: true }));
on('GET', '/api/me', () => { const u = meU(), S = status(); return { user: { ...pub(u, S), penalized: S.pen.has(u.id), role: u.role }, offers: D.offers.filter(o => o.user_id === u.id && ['open', 'used'].includes(o.status)).map(offerOut),
  unread: D.notes.filter(n => n.user_id === u.id && !n.read).length, myVouches: D.vouches.filter(v => v.voucher === u.id).map(v => v.vouchee) }; });
on('PUT', '/api/me', b => {
  const u = meU(), first = !u.area, name = S30(b.name).slice(0, 30), area = S30(b.area);
  if (name.length < 2) fail(400, 'اكتب اسمًا أو لقبًا من حرفين على الأقل.'); if (!(area in AREAS)) fail(400, 'اختر منطقتك من القائمة.');
  u.name = name; u.area = area; save();
  if (first) setTimeout(() => { match(); refreshUI(); }, 300);
  if (first && !status().ver.has(u.id)) { // محاكاة: شخصان يعرفانك يزكّيانك
    sim(() => { D.vouches.push({ voucher: 'ahmad', vouchee: u.id, at: now() }); notify(u.id, 'زكّاك أحمد.'); toastLater('زكّاك أحمد'); refreshUI(); }, 5000);
    sim(() => { D.vouches.push({ voucher: 'layla', vouchee: u.id, at: now() }); notify(u.id, 'زكّتك ليلى. اكتمل توثيق حسابك، ويمكنك الآن دخول دوائر التبادل.'); toastLater('اكتمل توثيق حسابك ✓'); match(); refreshUI(); }, 9000);
  }
  return { ok: true };
});
function offerBody(b) {
  const u = meU(); if (!u.name || !u.area) fail(400, 'أكمل اسمك ومنطقتك أولًا.');
  const has = clean(b.has, false), needs = clean(b.needs, true);
  if (!has.length || !needs.length) fail(400, 'أضف شيئًا واحدًا على الأقل في «عندي» وفي «أحتاج».');
  if ([...has, ...needs].some(x => BLOCK.some(w => norm(x.t).includes(norm(w))))) fail(422, 'العرض يحتوي على شيء ممنوع في «دائرة».');
  return { has, needs, photos: (Array.isArray(b.photos) ? b.photos : []).slice(0, 3).filter(n => userPhotos[n] || PHOTOS[n]) };
}
on('POST', '/api/offers', b => {
  const u = meU();
  if (D.offers.filter(o => o.user_id === u.id && o.status === 'open').length >= 3) fail(409, 'لديك 3 عروض مفتوحة. أغلق أحدها أولًا.');
  const o = { id: rid(), user_id: u.id, ...offerBody(b), status: 'open', hidden: false, created_at: now(), renewed_at: now() };
  D.offers.unshift(o); save(); setTimeout(() => { match(); refreshUI(); }, 600); return offerOut(o);
});
const mine = id => { const o = offer(id); if (!o || o.user_id !== D.me) fail(404, 'العرض غير موجود.'); if (locked().has(id)) fail(409, 'هذا العرض داخل دائرة الآن، فلا يمكن تغييره.'); return o; };
on('PUT', '/api/offers/:id', (b, p) => { const o = mine(p[0]); Object.assign(o, offerBody(b), { renewed_at: now(), status: 'open' }); save(); setTimeout(match, 300); return offerOut(o); });
on('POST', '/api/offers/:id/renew', (b, p) => { const o = mine(p[0]); o.renewed_at = now(); save(); return { ok: true }; });
on('POST', '/api/offers/:id/close', (b, p) => { const o = mine(p[0]); o.status = 'closed'; save(); return { ok: true }; });
on('DELETE', '/api/offers/:id', (b, p) => { mine(p[0]); D.offers = D.offers.filter(o => o.id !== p[0]); save(); return { ok: true }; });
on('POST', '/api/offers/:id/report', (b, p) => { if (!status().ver.has(D.me)) fail(403, 'الإبلاغ متاح للحسابات الموثّقة فقط.'); if (S30(b.reason).length < 3) fail(400, 'اختر سبب البلاغ.'); D.reports.push({ offer_id: p[0], user_id: D.me, reason: S30(b.reason).slice(0, 120) }); save(); return { ok: true }; });
on('DELETE', '/api/offers/:id/report', (b, p) => { D.reports = D.reports.filter(r => !(r.offer_id === p[0] && r.user_id === D.me)); save(); return { ok: true }; });
on('GET', '/api/market', (b, p, q) => {
  const S = status(), L = locked(), qn = norm(q.get('q') || '');
  return D.offers.filter(o => o.status === 'open' && !o.hidden).map(o => ({ ...offerOut(o), user: pub(user(o.user_id), S), in_cycle: L.has(o.id), reported: D.reports.some(r => r.offer_id === o.id && r.user_id === D.me), saved: (D.saves || []).includes(o.id), mine: o.user_id === D.me }))
    .filter(o => !qn || norm([o.user.name, o.user.area, ...o.has.map(x => x.t), ...o.needs.map(x => x.t)].join(' ')).includes(qn));
});
on('POST', '/api/photos', async (b) => { const name = 'u' + rid(10); userPhotos[name] = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); savePhotos(); return { name }; });
on('POST', '/api/ai/parse', () => fail(503, 'الذكاء الاصطناعي يعمل في النسخة المرفوعة على السيرفر. أضف الأشياء يدويًا هنا.'));
on('POST', '/api/ai/vision', () => fail(503, 'الذكاء الاصطناعي يعمل في النسخة المرفوعة على السيرفر.'));
on('GET', '/api/cycles', () => D.cycles.filter(c => c.members.some(m => m.user_id === D.me)).map(view));
on('POST', '/api/cycles/:id/accept', (b, p) => { const c = myCycle(p[0]); if (c.status !== 'proposed') fail(409, 'لم تعد هذه الدائرة بانتظار الموافقة.');
  const mb = view(c).members.find(m => m.me).balance; if (mb.label === 'big' && mb.diff > 0 && !b.ack) fail(409, `تعطي في هذه الدائرة نحو ${mb.give} ₪ وتأخذ نحو ${mb.get} ₪. وافق فقط إن كنت راضيًا بهذا الفرق.`);
  accept(c, D.me); return view(c); });
on('POST', '/api/cycles/:id/decline', (b, p) => { const c = myCycle(p[0]); end(c, 'declined', 'رُفضت الدائرة، وعادت العروض إلى السوق.'); save(); return { ok: true }; });
on('POST', '/api/cycles/:id/cancel', (b, p) => { const c = myCycle(p[0]); if (c.edges.some(e => e.delivered_at)) fail(409, 'بدأ التسليم، فلا يمكن الإلغاء.'); end(c, 'cancelled', 'أُلغيت الدائرة، وعادت العروض إلى السوق.'); save(); return { ok: true }; });
on('POST', '/api/cycles/:id/deliver', (b, p) => {
  const c = myCycle(p[0]), e = c.edges.find(x => x.pos === +b.pos);
  if (c.status !== 'active') fail(409, 'الدائرة ليست في مرحلة التسليم.'); if (!e || e.giver !== D.me) fail(403, 'هذا التسليم ليس عليك.');
  if (e.locked_until > now()) fail(429, 'محاولات خاطئة كثيرة. حاول بعد ساعة.');
  const g = S30(b.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (g !== e.code) { e.fails++; if (e.fails >= 5) { e.locked_until = now() + H; e.fails = 0; } save(); fail(400, e.locked_until > now() ? 'محاولات خاطئة كثيرة. قُفل التأكيد ساعة.' : `الرمز غير صحيح. بقيت ${5 - e.fails} محاولات.`); }
  deliverEdge(c, e, 'code');
  // محاكاة: بقية الأعضاء يسلّمون بعدك
  c.edges.filter(x => !x.delivered_at && x.giver !== D.me).forEach((x, i) => sim(() => deliverEdge(c, x, 'code', true), 2500 * (i + 1)));
  return view(c);
});
on('POST', '/api/cycles/:id/received', (b, p) => { const c = myCycle(p[0]), e = c.edges.find(x => x.pos === +b.pos); if (!e || e.receiver !== D.me) fail(403, 'هذا الاستلام ليس لك.'); if (!e.delivered_at) deliverEdge(c, e, 'receiver'); return view(c); });
on('GET', '/api/cycles/:id/places', (b, p) => { const c = myCycle(p[0]); return { places: placesFor(c), taken: D.cycles.filter(x => x !== c && x.status === 'active' && x.booking).map(x => `${x.booking.date}|${x.booking.time}|${x.booking.place}`), now: stamp(now()), slots: SLOTS }; });
on('POST', '/api/cycles/:id/booking', (b, p) => {
  const c = myCycle(p[0]); if (c.status !== 'active') fail(409, 'يمكن حجز الموعد بعد موافقة الجميع فقط.');
  if (!SLOTS.includes(b.time) || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) fail(400, 'اختر يومًا ووقتًا صحيحين.');
  if (`${b.date} ${b.time}` < stamp(now() + H)) fail(400, 'اختر موعدًا بعد ساعة على الأقل من الآن.');
  if (!placesFor(c).some(x => x.name === b.place)) fail(400, 'اختر مكانًا من الأماكن المقترحة.');
  c.booking = { date: b.date, time: b.time, place: b.place, note: S30(b.note).slice(0, 120), ref: code(6), by: D.me, at: now() }; c.accepts.push({ ref: c.booking.ref, user_id: D.me });
  others(c).forEach(m => notify(m.user_id, `اقترح ${nameOf(D.me)} موعد التبادل.`, c.id));
  const ref = c.booking.ref;
  others(c).forEach((m, i) => sim(() => { if (c.booking?.ref !== ref) return; c.accepts.push({ ref, user_id: m.user_id }); toastLater(`وصلت موافقة ${nameOf(m.user_id)} على الموعد`);
    if (c.members.every(x => c.accepts.some(a => a.ref === ref && a.user_id === x.user_id))) { notify(D.me, `تأكّد موعد التبادل: ${c.booking.date} الساعة ${c.booking.time} في ${c.booking.place}.`, c.id); } refreshUI(); }, 3000 + 1800 * i));
  others(c).slice(-1).forEach(m => sim(() => { D.messages.push({ id: D.messages.length + 1, cycle_id: c.id, user_id: m.user_id, text: 'تمام، سأكون هناك في الموعد إن شاء الله', created_at: now() }); notify(D.me, `رسالة جديدة من ${nameOf(m.user_id)} في دائرتكم.`, c.id); refreshUI(); }, 7000));
  save(); return view(c);
});
on('POST', '/api/cycles/:id/booking/accept', (b, p) => { const c = myCycle(p[0]); if (!c.booking || c.booking.ref !== b.ref) fail(409, 'تغيّر الموعد المقترح.'); c.accepts.push({ ref: b.ref, user_id: D.me }); save(); return view(c); });
on('GET', '/api/cycles/:id/messages', (b, p) => { myCycle(p[0]); return D.messages.filter(m => m.cycle_id === p[0]).map(m => ({ ...m, name: nameOf(m.user_id) })); });
on('POST', '/api/cycles/:id/messages', (b, p) => {
  const c = myCycle(p[0]), text = S30(b.text).slice(0, 300); if (!text) fail(400, 'اكتب رسالة.');
  if (/(\+?\d[\d\s-]{8,})/.test(text)) fail(400, 'لا تكتب أرقام هواتف في الرسائل حفاظًا على سلامتكم.');
  D.messages.push({ id: D.messages.length + 1, cycle_id: c.id, user_id: D.me, text, created_at: now() }); save();
  const m = others(c)[0]; sim(() => { D.messages.push({ id: D.messages.length + 1, cycle_id: c.id, user_id: m.user_id, text: 'وصلت رسالتك 👍', created_at: now() }); refreshUI(); const box = document.getElementById('msgs' + c.id); if (box) box.closest('details').dispatchEvent(new Event('toggle')); }, 2500);
  return { ok: true };
});
on('GET', '/api/people', () => { const S = status(); return D.users.filter(u => u.name).map(u => pub(u, S)); });
on('POST', '/api/vouch/:id', (b, p) => { const S = status(); if (!S.ver.has(D.me)) fail(403, 'التزكية متاحة للحسابات الموثّقة فقط.'); if (p[0] === D.me) fail(400, 'لا يمكنك تزكية نفسك.');
  if (!D.vouches.some(v => v.voucher === D.me && v.vouchee === p[0])) D.vouches.push({ voucher: D.me, vouchee: p[0], at: now() }); save(); setTimeout(match, 300); return { ok: true }; });
on('GET', '/api/stories', () => D.cycles.filter(c => c.status === 'done').slice(0, 20).map(c => ({ id: c.id, size: c.members.length, areas: [...new Set(c.members.map(m => user(m.user_id)?.area).filter(Boolean))],
  items: [...new Set(c.edges.flatMap(e => (e.items || [{ t: e.item }]).map(x => x.c || x.t)))].slice(0, 6), at: c.finished_at })));
on('GET', '/api/notifications', () => D.notes.filter(n => n.user_id === D.me).slice(0, 50));
on('POST', '/api/notifications/read', () => { D.notes.forEach(n => { if (n.user_id === D.me) n.read = 1; }); save(); return { ok: true }; });

/* ---------- الإصدار 5: المفضلة، التنبيهات، الاقتراحات، الخريطة، التقييم ---------- */
const openOffers = () => D.offers.filter(o => o.status === 'open' && !o.hidden);
const pubO = o => ({ ...offerOut(o), user: pub(user(o.user_id)), in_cycle: locked().has(o.id), saved: (D.saves || []).includes(o.id), mine: o.user_id === D.me });
on('POST', '/api/offers/:id/save', (b, p) => { const o = offer(p[0]); if (!o) fail(404, 'العرض غير موجود.'); if (o.user_id === D.me) fail(400, 'هذا عرضك.'); D.saves = (D.saves || []).filter(x => x !== p[0]); if (b.on !== false) D.saves.push(p[0]); save(); return { ok: true }; });
on('GET', '/api/saved', () => openOffers().filter(o => (D.saves || []).includes(o.id)).map(pubO));
on('GET', '/api/watches', () => D.watches || []);
on('POST', '/api/watches', b => { const term = S30(b.term).slice(0, 30); if (term.length < 2) fail(400, 'اكتب اسم الشيء الذي تنتظره.'); D.watches = D.watches || []; if (D.watches.length >= 10) fail(409, 'لديك 10 تنبيهات. احذف أحدها أولًا.');
  if (!D.watches.some(w => w.term === term && w.kind === b.kind)) D.watches.unshift({ id: Date.now(), term, kind: b.kind === 'needs' ? 'needs' : 'has', created_at: now(), last_hit: 0 }); save(); return D.watches; });
on('DELETE', '/api/watches/:id', (b, p) => { D.watches = (D.watches || []).filter(w => String(w.id) !== p[0]); save(); return { ok: true }; });
on('GET', '/api/suggestions', () => { const me = meU(), mine = openOffers().filter(o => o.user_id === me.id).map(o => ({ ...o, area: me.area }));
  if (!mine.length) return { items: [], mine: 0 };
  const others = openOffers().filter(o => o.user_id !== me.id && user(o.user_id)?.area).map(o => ({ ...pubO(o), area: user(o.user_id).area })), seen = new Set(), items = [];
  for (const m of mine) for (const x of MX.suggest(m, others, prices())) { if (seen.has(x.offer.id)) continue; seen.add(x.offer.id); items.push({ ...x, offer: x.offer, for: m.id }); }
  return { items: items.sort((a, z) => z.score - a.score).slice(0, 20), mine: mine.length }; });
on('GET', '/api/map', () => { const A = {};
  for (const o of openOffers()) { const a = user(o.user_id)?.area; if (!(a in AREAS)) continue; const x = A[a] = A[a] || { area: a, region: AREAS[a], offers: 0, urgent: 0, items: {}, done30: 0 };
    x.offers++; if (o.needs.some(n => n.u)) x.urgent++; o.has.forEach(h => { const k = h.c || h.t; x.items[k] = (x.items[k] || 0) + 1; }); }
  return { regions: REGIONS, areas: Object.values(A).map(x => ({ ...x, items: Object.entries(x.items).sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => e[0]) })) }; });
on('POST', '/api/cycles/:id/rate', (b, p) => { const c = myCycle(p[0]); if (c.status !== 'done') fail(409, 'التقييم متاح بعد اكتمال المقايضة فقط.'); const e = c.edges.find(x => x.receiver === D.me); if (!e) fail(403, 'تقيّم من سلّمك غرضك فقط.');
  const n = Math.round(+b.stars); if (!(n >= 1 && n <= 5)) fail(400, 'اختر من نجمة إلى خمس نجوم.'); D.ratings = D.ratings || []; if (D.ratings.some(r => r.cycle_id === c.id && r.rater === D.me)) fail(409, 'قيّمت هذه المقايضة من قبل.');
  D.ratings.push({ cycle_id: c.id, rater: D.me, ratee: e.giver, stars: n }); save(); return { ok: true }; });
on('POST', '/api/auth/logout-all', () => { D.sessions = {}; save(); return { ok: true }; });

/* ---------- اعتراض الطلبات ---------- */
const realFetch = window.fetch.bind(window);
window.fetch = async (url, opts = {}) => {
  const u = new URL(url, location.href);
  if (!u.pathname.startsWith('/api/') && !String(url).startsWith('/api/')) return realFetch(url, opts);
  const path = String(url).split('?')[0], method = opts.method || 'GET', q = new URLSearchParams(String(url).split('?')[1] || '');
  const r = R.find(x => x.m === method && x.re.test(path));
  const reply = (s, b) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
  await new Promise(r => setTimeout(r, 120)); // زمن شبكة واقعي
  if (!r) return reply(404, { error: 'غير موجود' });
  const auth = (opts.headers || {}).Authorization || '';
  if (!path.startsWith('/api/auth/') && path !== '/api/meta' && !(auth && D.sessions[auth.slice(7)])) return reply(401, { error: 'سجّل الدخول أولًا.' });
  let body = opts.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  try { return reply(200, await r.fn(body || {}, path.match(r.re).slice(1).map(decodeURIComponent), q)); }
  catch (e) { if (!(e instanceof E)) console.error(e); return reply(e.status || 500, { error: e.status ? e.message : 'حدث خطأ.' }); }
};
window.dairaDemoReset = () => { try { localStorage.removeItem(KEY); localStorage.removeItem('daira-demo-photos'); localStorage.removeItem('daira-token'); Object.keys(localStorage).filter(k => k.startsWith('cache:') || k === 'daira-outbox').forEach(k => localStorage.removeItem(k)); } catch {} location.hash = 'home'; location.reload(); };

document.addEventListener('DOMContentLoaded', () => {
  const home = document.querySelector('[data-page="home"]');
  if (home) home.insertAdjacentHTML('afterbegin', '<div class="banner info" style="margin-bottom:14px"><span><b>نسخة تجريبية</b>الأشخاص والعروض هنا للعرض فقط. ستصلك دائرة تبادل خلال ثوانٍ: وافق عليها، واحجز الموعد، وتابع التسليم.</span></div>');
  const login = document.querySelector('[data-page="login"]');
  if (login) login.insertAdjacentHTML('beforeend', '<p class="note" style="text-align:center">نسخة تجريبية: أي رقم وأي رمز من 4 أرقام يعملان. لا تكتب رقمك الحقيقي.</p>');
  const foot = document.querySelector('[data-page="home"]');
  if (foot) foot.insertAdjacentHTML('beforeend', '<p style="text-align:center;margin-top:24px"><button class="ghost" id="demoReset">إعادة التجربة من البداية</button></p>');
  document.getElementById('demoReset')?.addEventListener('click', () => window.dairaDemoReset());
});
})();
