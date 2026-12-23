// «دائرة» — واجهة تطبيق الجوال. تتحدث مع الخادم عبر /api
'use strict';
(() => {
const PH = n => (window.DAIRA_PHOTO ? window.DAIRA_PHOTO(n) : '/photos/' + n);
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const toast = t => { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove('on'), 3000); };
const she = n => /[ةىا]$/.test(String(n).trim()) || /^(أم|ام|بنت)\s/.test(String(n).trim());
const LOC = 'ar-u-nu-latn', pad = n => String(n).padStart(2, '0');
const fmtDate = s => { try { return new Date(s + 'T00:00').toLocaleDateString(LOC, { weekday: 'long', day: 'numeric', month: 'long' }); } catch { return s; } };
const fmtTime = t => { const [H, M] = t.split(':').map(Number); return `${H % 12 || 12}:${pad(M)} ${H < 12 ? 'صباحًا' : H < 14 ? 'ظهرًا' : 'مساءً'}`; };
const ago = ms => { const m = Math.round((Date.now() - ms) / 6e4); return m < 1 ? 'الآن' : m < 60 ? `قبل ${m} د` : m < 1440 ? `قبل ${Math.round(m / 60)} س` : `قبل ${Math.round(m / 1440)} يوم`; };
const left = ms => { const h = Math.max(0, Math.round((ms - Date.now()) / 36e5)); return h >= 48 ? `${Math.round(h / 24)} أيام` : `${h} ساعة`; };

/* ---------------- الاتصال بالخادم ---------------- */
let token = LS.get('daira-token', '');
let device = LS.get('daira-device', '');
if (!device) { const a = new Uint8Array(18); crypto.getRandomValues(a); device = [...a].map(x => x.toString(16).padStart(2, '0')).join(''); LS.set('daira-device', device); }
async function api(method, url, body, raw) {
  let r;
  try {
    r = await fetch(url, { method, headers: { ...(raw ? { 'Content-Type': raw.type || 'image/jpeg' } : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}), 'X-Device': device },
      body: raw ? raw : body !== undefined ? JSON.stringify(body) : undefined });
  } catch { const e = new Error('أنت غير متصل بالإنترنت.'); e.offline = true; throw e; }
  let j = {}; try { j = await r.json(); } catch {}
  if (r.status === 401 && token) { logout(); }
  if (!r.ok) { const e = new Error(j.error || 'حدث خطأ.'); e.status = r.status; throw e; }
  if (method === 'GET') LS.set('cache:' + url, j); // نسخة للقراءة دون اتصال
  return j;
}
const cached = url => LS.get('cache:' + url, null);
async function apiGet(url) { try { return await api('GET', url); } catch (e) { if (e.offline) { const c = cached(url); if (c) return c; } throw e; } }

// صندوق الصادر: العمليات المهمة التي تُحفظ دون اتصال وتُرسل لاحقًا
let outbox = LS.get('daira-outbox', []);
async function send(method, url, body, label) {
  try { return await api(method, url, body); }
  catch (e) {
    if (!e.offline) throw e;
    outbox.push({ method, url, body, label, at: Date.now() }); LS.set('daira-outbox', outbox);
    toast(`أنت غير متصل. سيُرسل «${label}» حين يعود الإنترنت.`); return null;
  }
}
async function flush() {
  if (!outbox.length || !navigator.onLine) return;
  const q = outbox; outbox = []; LS.set('daira-outbox', outbox);
  for (const x of q) {
    try { await api(x.method, x.url, x.body); toast(`أُرسل «${x.label}».`); }
    catch (e) { if (e.offline) { outbox.push(x); } else toast(`تعذّر إرسال «${x.label}»: ${e.message}`); }
  }
  LS.set('daira-outbox', outbox); refresh();
}
function netState() {
  $('#offline').hidden = navigator.onLine;
  $('#offline').textContent = `أنت غير متصل. تعرض آخر بيانات محفوظة${lastSync && Date.now() - lastSync > 6e4 ? ` (${ago(lastSync)})` : ''}، وما تحفظه الآن يُرسل حين يعود الإنترنت.`;
  if (navigator.onLine) flush();
}
addEventListener('online', netState); addEventListener('offline', netState);

/* ---------------- توفير البيانات وآخر مزامنة ---------------- */
let saver = LS.get('daira-saver', false), lastSync = LS.get('daira-sync', 0);
// في وضع توفير البيانات لا تُحمَّل الصور إلا بضغطة
const imgEl = (src, alt = '') => saver ? `<span class="phx" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></span>` : `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;

/* ---------------- الحالة ---------------- */
let STORIES = [];
let meta = LS.get('cache:/api/meta', null), ME = null, CYC = [], MARKET = [], PEOPLE = [], NOTES = [];
let PRICES = LS.get('cache:/api/prices', null), prDirty = false;
const MX = () => window.DAIRA_MATCH;
const val = (x) => { try { return x.value != null && !x._live ? x.value : (PRICES && MX() ? MX().itemValue(x, PRICES.list) : null); } catch { return null; } };
const sh = (v) => v == null ? '' : `≈ ${v.toLocaleString('ar-u-nu-latn')} ₪`;
const ilabel = (x) => `${x.t}${x.unit || (x.q && x.q != 1) ? ` (${x.q || 1}${x.unit ? ' ' + x.unit : ''})` : ''}`;
let draft = { has: [], needs: [] }, photos = [], editing = null, bk = { id: null }, lastBk = null, q = '', pq = '';

/* ---------------- التنقل ---------------- */
const TABS = ['home', 'add', 'circles', 'market', 'trust'], FLOW = ['book', 'confirm', 'done'];
const TITLES = { discover: 'اكتشف', me: 'ملفي', admin: 'لوحة المشرف', prices: 'جدول الأسعار', login: 'دائرة', profile: 'ملفك', home: 'الرئيسية', add: 'أضف عرضك', circles: 'دوائري', market: 'السوق', trust: 'الثقة', inbox: 'الإشعارات', book: 'حجز الموعد', confirm: 'تأكيد الموعد', done: 'أُرسل الموعد' };
let lastPage = null;
function route() {
  let p = location.hash.slice(1) || 'home';
  if (!token) p = 'login';
  else if (ME && (!ME.user.name || ME.user.name === 'بلا اسم' || !ME.user.area)) p = 'profile';
  else if (p === 'login' || p === 'profile' && ME?.user.area) p = 'home';
  if (!TITLES[p]) p = 'home';
  if (p === 'admin' && ME && ME.user.role !== 'admin') p = 'home';
  if (FLOW.includes(p) && (!bk.id || !CYC.find(c => c.id === bk.id))) p = 'circles';
  if (p === 'done' && !lastBk) p = 'circles';
  const flow = FLOW.includes(p), prev = lastPage;
  const apply = () => {
    // صفحات الحجز نوافذ منزلقة فوق «دوائري»
    $$('.page').forEach(s => s.classList.toggle('on', s.dataset.page === p || (flow && s.dataset.page === 'circles')));
    const cur = flow ? 'circles' : p;
    $$('#tabbar a:not(.brand)').forEach(a => a.getAttribute('href') === '#' + cur ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    const bare = p === 'login' || p === 'profile';
    document.body.classList.toggle('flow', flow || bare); document.body.classList.toggle('bare', bare);
    $('#tabbar').hidden = bare; $('#bellB').hidden = bare; $('#themeB').hidden = bare; $('#meB').hidden = bare || !ME; $('#scrim').hidden = !flow;
    $('#abT').textContent = ['home', 'circles', 'market', 'trust', 'add', 'discover'].includes(cur) && innerWidth < 1024 ? 'دائرة' : TITLES[cur]; $('#backB').hidden = !['inbox', 'prices', 'me', 'admin'].includes(p);
    // لا نعيد رسم الصفحة نفسها والمستخدم يكتب في حقل منها، حتى لا يضيع ما كتبه
    if (prev !== p) prDirty = false;
    const ae = document.activeElement, typing = prev === p && ae && ae.matches?.('input,textarea,select') && ae.closest('.page.on');
    if (!typing) ({ book: renderBook, confirm: renderConfirm, done: renderDone, inbox: renderInbox, market: loadMarket, trust: loadPeople, prices: loadPrices, circles: loadCycles, me: renderMe, admin: loadAdmin, discover: loadDiscover })[p]?.();
    // نرجع لأعلى الصفحة فقط عند الانتقال لصفحة أخرى، لا عند التحديث الدوري كل 20 ثانية
    if (prev !== p) { if (flow) { const sh = document.querySelector(`.page[data-page="${p}"]`); if (sh) sh.scrollTop = 0; } else if (!(prev && FLOW.includes(prev) && p === 'circles')) scrollTo(0, 0); }
  };
  lastPage = p;
  const vt = document.startViewTransition && prev && prev !== p && !flow && !FLOW.includes(prev) && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (vt) { const tr = document.startViewTransition(apply); tr.ready?.catch(() => {}); tr.finished?.catch(() => {}); } else apply();
}
addEventListener('hashchange', route);
const go = p => { if (location.hash === '#' + p) route(); else location.hash = p; };
$('#scrim').onclick = () => history.back();
$('#backB').onclick = () => history.length > 1 ? history.back() : go('home');
$('#bellB').onclick = () => go('inbox');
$('#meB').onclick = () => go('me');

/* ---------------- الدخول ---------------- */
// الدخول برقم الجوال ورمز سري: الرقم المسجّل يكتب رمزه، والرقم الجديد يختار رمزًا ويؤكده
let phone = '', newPin = false;
const digitsOnly = v => String(v).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '');
$('#phoneF').onsubmit = async e => {
  e.preventDefault(); $('#loginErr').textContent = ''; $('#phone').removeAttribute('aria-invalid');
  if (digitsOnly($('#phone').value).length < 9) { $('#phone').setAttribute('aria-invalid', 'true'); $('#loginErr').textContent = 'اكتب رقم جوال صحيحًا من 10 أرقام، مثل 0591234567.'; return $('#phone').focus(); }
  const b = $('#phoneB'); b.disabled = true; b.innerHTML = '<span class="spin"></span> لحظة…';
  try {
    phone = $('#phone').value.trim();
    const r = await api('POST', '/api/auth/start', { phone });
    newPin = !r.exists;
    $('#pinL').textContent = newPin ? 'اختر رمزًا سريًا من 4 إلى 8 أرقام' : 'رمزك السري';
    $('#otp').autocomplete = newPin ? 'new-password' : 'current-password';
    $('#pin2W').hidden = !newPin; $('#codeB').textContent = newPin ? 'إنشاء الحساب' : 'دخول';
    $('#devCode').textContent = r.reset ? 'أعاد المشرف ضبط رمزك. اختر رمزًا جديدًا.' : newPin ? 'احفظ رمزك ولا تعطِه لأحد. إن نسيته، يعيد المشرف ضبطه بعد التأكد منك.' : 'نسيت رمزك؟ اطلب من مشرف الحي إعادة ضبطه.';
    $('#phoneF').hidden = true; $('#codeF').hidden = false; $('#phoneShow').textContent = phone; $('#otp').focus();
  } catch (er) { $('#loginErr').textContent = er.message; }
  b.disabled = false; b.textContent = 'التالي';
};
$('#codeF').onsubmit = async e => {
  e.preventDefault(); $('#loginErr').textContent = '';
  const pin = digitsOnly($('#otp').value);
  if (pin.length < 4) { $('#otp').setAttribute('aria-invalid', 'true'); $('#loginErr').textContent = 'الرمز السري من 4 إلى 8 أرقام.'; return $('#otp').focus(); }
  if (newPin && digitsOnly($('#pin2').value) !== pin) { $('#pin2').setAttribute('aria-invalid', 'true'); $('#loginErr').textContent = 'الرمزان غير متطابقين. اكتبه مرة ثانية.'; return $('#pin2').focus(); }
  $('#otp').removeAttribute('aria-invalid'); $('#pin2').removeAttribute('aria-invalid'); const b = $('#codeB'); b.disabled = true;
  try {
    const r = await api('POST', '/api/auth/verify', { phone, pin });
    token = r.token; LS.set('daira-token', token); $('#codeF').reset();
    await refresh(); go(ME.user.area ? 'home' : 'profile');
  } catch (er) { $('#loginErr').textContent = er.message; }
  b.disabled = false;
};
$('#changePhone').onclick = () => { $('#codeF').hidden = true; $('#phoneF').hidden = false; };
function logout() { token = ''; LS.set('daira-token', ''); ME = null; go('login'); }

$('#profF').onsubmit = async e => {
  e.preventDefault(); $('#profErr').textContent = '';
  try { await api('PUT', '/api/me', { name: $('#pName').value, area: $('#pArea').value }); await refresh(); go('home'); }
  catch (er) { $('#profErr').textContent = er.message; }
};

/* ---------------- تحميل البيانات ---------------- */
async function refresh() {
  if (!token) return route();
  try {
    meta = meta || await apiGet('/api/meta');
    [ME, CYC, NOTES, PRICES, STORIES] = await Promise.all([apiGet('/api/me'), apiGet('/api/cycles'), apiGet('/api/notifications'), apiGet('/api/prices'), apiGet('/api/stories').catch(() => [])]);
    checkCelebrate(); lastSync = Date.now(); LS.set('daira-sync', lastSync);
  } catch (e) { if (e.offline) netState(); else if (e.status !== 401) toast(e.message); return; }
  fillAreas(); render(); route(); checkReveal();
  // الاقتراحات أخفّ تحديثًا: مرة كل دقيقة تقريبًا، ورد «لم يتغير» لا يستهلك بيانات
  // نحفظ نسخة من السوق للتصفح دون اتصال (إلا في وضع توفير البيانات)
  if (!saver && (!cached('/api/market') || tick % 3 === 0) && lastPage !== 'market') apiGet('/api/market').catch(() => {});
  if (!SUGG || tick % 3 === 0) apiGet('/api/suggestions').then(r => { SUGG = r; $('#nD').textContent = r.items.filter(x => x.urgent).length || ''; if (lastPage === 'discover') renderDiscover(); }).catch(() => {});
}
async function loadCycles() { if (!token || !ME) return; try { CYC = await apiGet('/api/cycles'); checkCelebrate(); renderCycles(); checkReveal(); $('#nC').textContent = todo() || ''; } catch (e) { if (e.status !== 401) toast(e.message); } }
async function loadMarket() { try { MARKET = await apiGet('/api/market'); renderMarket(); } catch (e) { toast(e.message); } }
async function loadPeople() { try { PEOPLE = await apiGet('/api/people'); renderPeople(); } catch (e) { toast(e.message); } }
// التحديث الدوري: كل 20 ثانية، أو كل دقيقة في وضع توفير البيانات
let tick = 0; setInterval(() => { tick++; if (document.visibilityState === 'visible' && token && navigator.onLine && (!saver || tick % 3 === 0)) refresh(); }, 120e3); // كل دقيقتين (وكل 6 دقائق في وضع توفير البيانات)، وعند الرجوع للتطبيق فورًا
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && token) refresh(); });

function fillAreas() {
  if (meta && !$('#hasU').options.length) ['#hasU', '#needU'].forEach(sel => $(sel).innerHTML = '<option value="">الوحدة</option>' + (meta.units || []).map(u => `<option>${esc(u)}</option>`).join(''));
  if (!meta || $('#pArea').options.length) return;
  const byR = meta.regions.map((r, i) => `<optgroup label="${esc(r)}">${meta.areas.filter(a => meta.areaRegion[a] === i).map(a => `<option>${esc(a)}</option>`).join('')}</optgroup>`).join('');
  $('#pArea').innerHTML = $('#mArea').innerHTML = '<option value="">اختر…</option>' + byR;
  if (ME) { $('#pName').value = ME.user.name === 'بلا اسم' ? '' : ME.user.name; $('#pArea').value = ME.user.area; }
}

/* ---------------- العرض العام ---------------- */
const vb = u => u.verified ? '<span class="vbadge y">موثّق</span>' : '<span class="vbadge n">غير موثّق</span>';
const tt = u => u.trust.warn ? '<span class="trust tr-w">⚠ استلم ولم يسلّم</span>' : u.trust.gave ? `<span class="trust tr-g">سلّم ${u.trust.gave}</span>${rt(u)}` : '';
const rt = u => u.rating?.n ? ` <span class="stars" title="متوسط ${u.rating.avg} من 5 في ${u.rating.n} ${u.rating.n === 1 ? 'تقييم' : 'تقييمات'}">★ ${u.rating.avg}<small>(${u.rating.n})</small></span>` : '';
function todo() {
  let n = 0;
  for (const c of CYC) {
    const m = c.members.find(x => x.me);
    if (c.status === 'proposed' && !m.accepted) n++;
    if (c.status === 'active') {
      if (!c.booking || !c.booking.accepted_by.includes(ME.user.id)) n++;
      n += c.edges.filter(e => !e.delivered && e.giver === ME.user.id).length;
    }
  }
  return n;
}
function render() {
  if (!ME) return;
  $('#nC').textContent = todo() || '';
  $('#nUnread').textContent = $('#nUnread2').textContent = ME.unread || '';
  const admin = ME.user.role === 'admin'; $('#navAdmin').hidden = $('#meAdmin').hidden = !admin;
  const mb = $('#meB'); mb.textContent = ini(ME.user.name); mb.style.background = avc(ME.user.name);
  // لافتات الحالة
  let B = '';
  if (ME.user.trust.warn) B += `<div class="banner warn"><span><b>عليك تسليم معلّق</b>استلمت غرضك في دائرة ولم تسلّم ما عليك بعد. لن تدخل دوائر جديدة حتى تسلّم.</span></div>`;
  else if (!ME.user.verified) B += `<div class="banner info"><span><b>حسابك غير موثّق بعد</b>لتدخل دوائر التبادل تحتاج تزكية من ${meta?.rules.vouches || 2} شخصين موثّقين يعرفانك (لديك ${ME.user.vouches})، أو توثيقًا من المشرف. يمكنك نشر عروضك الآن، وستدخل الدوائر فور توثيقك. <a href="#trust">اعرف المزيد</a></span></div>`;
  if ('Notification' in window && 'PushManager' in window && Notification.permission === 'default') B += `<div class="banner info"><span><b>فعّل الإشعارات</b>ليصلك تنبيه فوري حين نجد لك دائرة أو يُحجز موعد.</span><button class="pri" data-push>تفعيل</button></div>`;
  if (outbox.length) B += `<div class="banner off"><span>بانتظار الإرسال: ${outbox.map(x => esc(x.label)).join('، ')}</span></div>`;
  $('#homeBanners').innerHTML = B;
  renderBento(); renderStories();
  $('#homeInbox').innerHTML = NOTES.slice(0, 5).map(noteLi).join('') || '<li class="none">لا إشعارات بعد. أضف عرضك وسنخبرك حين نجد لك دائرة.</li>';
  if (lastPage === 'me') renderMe();
  $('#parseB').hidden = false; drawDraft(); drawShots(); renderMine(); renderCycles();
}
const noteLi = n => `<li class="${n.read ? '' : 'new'}" ${n.cycle_id ? 'data-goto="circles" role="button" tabindex="0"' : ''}>${esc(n.text)}<small>${ago(n.created_at)}</small></li>`;
function renderInbox() { $('#inboxL').innerHTML = NOTES.map(noteLi).join('') || '<li class="none">لا إشعارات بعد. سنخبرك هنا حين نجد لك دائرة أو يُحجز موعد.</li>'; if (ME?.unread) api('POST', '/api/notifications/read').then(() => { ME.unread = 0; $('#nUnread').textContent = ''; }).catch(() => {}); }

/* ---------------- رسم الدائرة ---------------- */
// لون ثابت لكل شخص مأخوذ من اسمه، ليُعرف في كل مكان من التطبيق
const AVC = ['#136b3b', '#d8323f', '#a86c00', '#2b6cb0', '#8a3ea8', '#0f7c7c', '#b4471f'];
const avc = n => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.codePointAt(0)) >>> 0; return AVC[h % AVC.length]; };
// الحرف الأول من الاسم، ومن الاسم الثاني في الكنى مثل «أبو خالد» و«أم محمود»
const ini = n => { const w = String(n).trim().split(/\s+/); return [...((w.length > 1 && /^(أبو|ابو|أم|ام|ابن|بنت)$/.test(w[0]) ? w[1] : w[0]) || '؟')][0]; };
const av = (n, cls = '', col) => `<span class="av ${cls}" style="background:${col || avc(n)}" aria-hidden="true">${esc(ini(n))}</span>`;
// ألوان الأعضاء داخل الدائرة الواحدة لا تتكرر
const ringCols = c => { const used = new Set(); return c.members.map(m => { let k = AVC.indexOf(avc(m.user.name)); while (used.has(k) && used.size < AVC.length) k = (k + 1) % AVC.length; used.add(k); return AVC[k]; }); };
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// نسبة التوافق: متوسط تقارب قيمة ما يعطيه كل عضو وما يأخذه (100٪ = متساويان تمامًا)
function compat(c) {
  const r = c.members.map(m => { const b = m.balance; if (!b || b.give == null || b.get == null) return null; const hi = Math.max(b.give, b.get); return hi ? Math.min(b.give, b.get) / hi : 1; });
  return r.some(x => x == null) ? null : Math.round(100 * r.reduce((a, x) => a + x, 0) / r.length);
}
const nextOf = (c, i) => c.members[(i + 1) % c.size], prevOf = (c, i) => c.members[(i - 1 + c.size) % c.size];
const edgeOf = (c, i) => c.edges.find(e => e.pos === i);
const getOf = (c, i) => edgeOf(c, (i - 1 + c.size) % c.size);
// الحلقة: الأشخاص حبّات عليها، والأسهم تُظهر اتجاه انتقال الأغراض، وحلقة حول كل شخص تُظهر موافقته أو تسليمه
function ring(c, anim) {
  const n = c.size, S = 440, C = S / 2, R = n === 2 ? 122 : 130, nr = 30, ang = i => -Math.PI / 2 + i * 2 * Math.PI / n, P = (a, r) => [C + r * Math.cos(a), C + r * Math.sin(a)];
  const id = 'r' + Math.random().toString(36).slice(2, 7), gap = (nr + 9) / R, act = c.status === 'active', live = !anim && !reduced();
  let arcs = '', toks = '', nodes = ''; const cols = ringCols(c);
  c.members.forEach((m, i) => {
    const e = edgeOf(c, i), done = act && e?.delivered, col = done ? 'g' : act || c.status === 'proposed' ? 'r' : 'm';
    const a0 = ang(i) + gap, a1 = ang(i + 1) - gap - .06, [x0, y0] = P(a0, R), [x1, y1] = P(a1, R);
    const d = `M${x0.toFixed(1)} ${y0.toFixed(1)}A${R} ${R} 0 ${(a1 - a0) > Math.PI ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    arcs += `<path class="arc ${col}" d="${d}" pathLength="1" marker-end="url(#${id}${col})" style="--d:${i}"/>`;
    if (live && !done) toks += `<circle r="5" class="gd ${col}"><animateMotion dur="${2.6 + i * .2}s" repeatCount="indefinite" path="${d}"/></circle>`;
    // رمز الغرض في منتصف السهم
    const am = (ang(i) + ang(i + 1)) / 2, [tx, ty] = P(am, R), k = catOf(e?.items?.[0] || { t: e?.item || '' });
    toks += `<g class="gdw" style="--d:${i}"><circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="17" fill="var(--paper)" stroke="${k[0]}" stroke-width="2.5"/><svg x="${(tx - 10).toFixed(1)}" y="${(ty - 10).toFixed(1)}" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${k[0]}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" color="${k[0]}">${k[2]}</svg><title>${esc(e?.item || '')}</title></g>`;
    const [nx, ny] = P(ang(i), R), ok = act ? e?.delivered : m.accepted, sx = nx + nr * .72, sy = ny + nr * .72;
    nodes += `<g class="node" style="--d:${i}">${m.me ? `<circle class="me-ring" cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="${nr + 10}"/>` : ''}<circle class="halo ${ok ? 'ok' : 'wait'}" cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="${nr + 4}"/>
      <circle cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="${nr}" fill="${cols[i]}"/><text class="ini" x="${nx.toFixed(1)}" y="${(ny + 9).toFixed(1)}" text-anchor="middle">${esc(ini(m.user.name))}</text>
      ${c.status === 'proposed' || act ? `<circle class="st ${ok ? 'ok' : 'wait'}" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="10"/>${ok ? `<path d="M${(sx - 4.5).toFixed(1)} ${sy.toFixed(1)}l3 3 6-6.5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>` : `<circle cx="${(sx - 4).toFixed(1)}" cy="${sy.toFixed(1)}" r="1.4" fill="#fff"/><circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="1.4" fill="#fff"/><circle cx="${(sx + 4).toFixed(1)}" cy="${sy.toFixed(1)}" r="1.4" fill="#fff"/>`}` : ''}
      <text class="nm" x="${nx.toFixed(1)}" y="${(ny + (Math.sin(ang(i)) > .3 ? nr + 30 : -nr - 16)).toFixed(1)}" text-anchor="middle">${esc(String(m.user.name).slice(0, 14))}${m.me ? ' (أنت)' : ''}</text></g>`;
  });
  const pc = compat(c), cls = pc == null ? '' : pc >= 85 ? 'g' : pc >= 60 ? 'a' : 'r';
  const ctr = `<g class="ctr"><text class="cn ${cls}" x="${C}" y="${C + 12}" text-anchor="middle">${pc == null ? n : pc + '٪'}</text><text class="cc" x="${C}" y="${C + 36}" text-anchor="middle">${pc == null ? (n === 2 ? 'شخصان' : 'أشخاص') : 'نسبة التوافق'}</text></g>`;
  const mk = k => `<marker id="${id}${k}" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" class="mk-${k}" fill="${k === 'g' ? 'var(--green)' : k === 'r' ? 'var(--red)' : 'var(--mute)'}"/></marker>`;
  const who = c.members.map(m => esc(m.user.name)).join('، ');
  return `<svg class="rg2" viewBox="0 0 ${S} ${S}" style="direction:ltr" role="img" aria-label="دائرة تبادل بين ${who}${pc == null ? '' : `، نسبة التوافق ${pc}٪`}"><defs>${mk('r')}${mk('g')}${mk('m')}</defs>
    <circle class="disc" cx="${C}" cy="${C}" r="${R + 48}"/><circle class="trk" cx="${C}" cy="${C}" r="${R}"/>${ctr}${arcs}${toks}${nodes}</svg>`;
}

/* ---------------- الدوائر ---------------- */
const pimg = p => p ? `<button type="button" class="imgb" data-lb="${esc(PH(p))}" aria-label="صورة الغرض">${imgEl(PH(p))}</button>` : '';
function renderCycles() {
  const act = CYC.filter(c => c.status === 'active'), pro = CYC.filter(c => c.status === 'proposed'), old = CYC.filter(c => !['active', 'proposed'].includes(c.status));
  let H = '';
  if (pro.length) H += `<h3 class="sec">بانتظار الموافقة <span class="cnt">${pro.filter(c => !c.members.find(m => m.me)?.accepted).length || ''}</span></h3><div class="circles">${pro.map(propCard).join('')}</div>`;
  if (act.length) H += `<h3 class="sec">قيد التسليم</h3><div class="circles">${act.map(activeCard).join('')}</div>`;
  if (!act.length && !pro.length) H += `<div class="empty">${ME.offers.length ? '<b>نبحث لك عن دائرة</b>سنرسل لك إشعارًا حين نجد أشخاصًا قريبين يكمّلون الدائرة معك.' : '<b>لا دوائر بعد</b>أضف ما عندك وما تحتاجه، ونبحث لك عن تبادل.'}<br><a class="pri btnl" href="#add">${ME.offers.length ? 'أضف عرضًا آخر' : 'أضف عرضك'}</a></div>`;
  const ST = { done: ['st-ok', 'اكتملت'], expired: ['tr-w', 'انتهت مهلتها'], cancelled: ['st-wait', 'أُلغيت'], declined: ['st-wait', 'رُفضت'] };
  if (old.length) H += `<h3 class="sec">السجل</h3><ul class="hist">${old.map(c => `<li><b class="${ST[c.status][0]}">${ST[c.status][1]}</b> ${c.members.map(m => esc(m.user.name)).join(' ← ')} <span class="note">(${c.edges.map(e => esc(e.item)).join('، ')})</span>${rateH(c)}</li>`).join('')}</ul>`;
  // نحافظ على ما يكتبه المستخدم وعلى المحادثات المفتوحة حين تصل بيانات جديدة
  const keep = {}, open = new Set(), foc = document.activeElement?.id;
  $$('#cList input[id]').forEach(i => { if (i.value) keep[i.id] = i.value; });
  $$('#cList details[open]').forEach(d => open.add(d.dataset.chat));
  $$('#cList form[data-chatf] input').forEach(i => { if (i.value) keep['chat:' + i.closest('form').dataset.chatf] = i.value; });
  $('#cList').innerHTML = H;
  for (const [k, v] of Object.entries(keep)) { const el = k.startsWith('chat:') ? document.querySelector(`form[data-chatf="${k.slice(5)}"] input`) : document.getElementById(k); if (el) el.value = v; }
  open.forEach(id => { const d = document.querySelector(`details[data-chat="${id}"]`); if (d) { d.open = true; loadMsgs(id); } });
  if (foc) document.getElementById(foc)?.focus();
}
// التقييم بعد الاكتمال: تقيّم من سلّمك غرضك، مرة واحدة
const rateH = c => !c.rate ? '' : c.rate.stars ? `<div class="rated">قيّمت ${esc(c.rate.name)}: <span class="stars">${'★'.repeat(c.rate.stars)}${'☆'.repeat(5 - c.rate.stars)}</span></div>`
  : `<div class="rateq"><span>كيف كان تسليم ${esc(c.rate.name)} لـ«${esc(c.rate.item)}»؟</span><span class="starbtns" role="group" aria-label="التقييم">${[1, 2, 3, 4, 5].map(k => `<button type="button" data-rate="${c.id}:${k}" aria-label="${k} من 5">★</button>`).join('')}</span></div>`;
const WHY = { urgent: w => `تلبّي ${w.n === 1 ? 'حاجة عاجلة' : w.n + ' حاجات عاجلة'} (دواء أو حليب أطفال)`, nodirect: () => 'لا أحد منكم يملك ما يحتاجه الآخر مباشرة، والدائرة تجمعكم',
  area: () => 'كلكم في المنطقة نفسها', region: () => 'كلكم في الإقليم نفسه', near: () => 'مناطقكم متجاورة', fair: w => `قيمة ما يعطيه كل منكم قريبة مما يأخذه (توافق ${w.v}٪)`,
  topup: w => `أضفنا ${w.n === 1 ? 'غرضًا' : w.n + ' أغراض'} من العروض نفسها ليتوازن التبادل`, waited: w => `بعضكم ينتظر منذ ${w.h >= 48 ? Math.round(w.h / 24) + ' أيام' : w.h + ' ساعة'}` };
const whyH = c => c.why?.length ? `<details class="why"><summary>لماذا اقترحنا هذه الدائرة؟</summary><ul>${c.why.map(w => WHY[w.k] ? `<li>${WHY[w.k](w)}</li>` : '').join('')}</ul></details>` : '';
// مؤشر العدالة لكل عضو: ما يعطيه مقابل ما يأخذه
const meterH = b => b && b.give != null && b.get != null ? `<div class="meter" title="يعطي ${sh(b.give)}، ويأخذ ${sh(b.get)}"><i style="--g:${Math.round(100 * b.give / Math.max(b.give, b.get, 1))}%"></i><i class="r" style="--g:${Math.round(100 * b.get / Math.max(b.give, b.get, 1))}%"></i></div><span class="mtx">يعطي ${sh(b.give)} · يأخذ ${sh(b.get)}${b.diff ? ` · الفرق ${sh(Math.abs(b.diff))}` : ''}</span>` : '';
const altH = (c, m) => { const a = m.alt; if (!a || c.status === 'done') return '';
  const txt = a.item ? `${a.who === 'self' ? esc(m.user.name) : esc(a.user)} ${she(a.who === 'self' ? m.user.name : a.user) ? 'تضيف' : 'يضيف'} «${esc(a.item)}» (${sh(a.value)}) ليتقارب الفرق` : `الفرق نحو ${sh(a.gap)}. يمكن الاتفاق على غرض إضافي في الرسائل، أو الموافقة رغم الفرق`;
  return `<div class="alt"><span>اقتراح للموازنة: ${txt}.</span>${a.item && c.status === 'proposed' ? `<button type="button" class="ghost sm" data-sugg="${c.id}" data-txt="${esc('اقتراح للموازنة: ' + (a.who === 'self' ? m.user.name : a.user) + ' يضيف «' + a.item + '»، فيتقارب الفرق. ما رأيكم؟')}">اقترحه في الرسائل</button>` : ''}</div>`; };
const itemsH = e => (e?.items || [{ t: e?.item }]).map(x => `${icon(x)}<b>${esc(ilabel(x))}</b>${x.topup ? ' <span class="tu">للموازنة</span>' : ''}`).join(' + ');
const LBL = { balanced: 'متوازنة', small: 'فرق بسيط', big: 'فرق كبير', unknown: 'قيمة غير معروفة' };
// قائمة الأعضاء: ما يعطيه كل شخص ولمن، وما يأخذه وممن، وحالة موافقته أو تسليمه
function memList(c) {
  const act = c.status === 'active', cols = ringCols(c);
  return `<ul class="mem">${c.members.map((m, i) => { const g = edgeOf(c, i), r = getOf(c, i), b = m.balance || { label: 'unknown' }, f = she(m.user.name), ok = act ? g?.delivered : m.accepted;
    const st = c.status === 'proposed' ? (ok ? '<span class="pill ok">وافق</span>' : '<span class="pill wait">ينتظر</span>') : act ? (ok ? '<span class="pill ok">سلّم</span>' : '<span class="pill wait">لم يسلّم بعد</span>') : '';
    return `<li class="${m.me ? 'me' : ''}">${av(m.user.name, 'sm', cols[i])}<div><div class="who2"><span>${esc(m.user.name)}${m.me ? '<small>أنت</small>' : ''} ${tt(m.user)}</span><span class="tags">${st}<span class="tag-b ${b.label}" title="${b.give == null ? '' : `يعطي ${sh(b.give)} ويأخذ ${sh(b.get)}`}">${LBL[b.label]}</span></span></div>
      <div class="gv">${f ? 'تعطي' : 'يعطي'} ${esc(nextOf(c, i).user.name)}: ${itemsH(g)}${g?.value != null ? ` <span class="note">(${sh(g.value)})</span>` : ''}${pimg(g?.photo)}</div>
      <div class="gv">${f ? 'وتأخذ' : 'ويأخذ'} من ${esc(prevOf(c, i).user.name)}: ${itemsH(r)}</div>${meterH(b)}${altH(c, m)}</div></li>`; }).join('')}</ul>`;
}
const sizeName = c => c.size === 2 ? 'تبادل مباشر' : `دائرة من ${c.size === 3 ? 'ثلاثة' : 'أربعة'} أشخاص`;
function propCard(c) {
  const me = c.members.find(m => m.me), big = me.balance?.label === 'big' && me.balance.diff > 0, waiting = c.members.filter(m => !m.accepted).length;
  return `<article class="cyc prop" id="cyc-${c.id}"><div class="chead"><h3>${sizeName(c)}</h3><span class="badge">${waiting ? `بانتظار ${waiting}` : 'وافق الجميع'}</span></div>
  <div class="stage">${ring(c)}</div>${whyH(c)}${memList(c)}
  <p class="countdown">تنتهي مهلة الموافقة خلال ${left(c.deadline)}</p>
  ${me.accepted ? '<div class="waitnote">✓ وافقت. ننتظر بقية الأعضاء، وسنخبرك فور موافقتهم.</div>' : (big ? `<div class="ackbox"><b>تنبيه:</b> تعطي ${sh(me.balance.give)} وتأخذ ${sh(me.balance.get)}. الفرق كبير لصالح الآخرين. وافق فقط إن كنت راضيًا بذلك، فالقرار لك.</div>` : '') + `<div class="cacts"><button class="pri" data-act="accept" data-c="${c.id}" ${big ? 'data-ack="1">أوافق رغم الفرق' : '>أوافق على الدائرة'}</button><button class="ghost" data-act="decline" data-c="${c.id}">لا أريد</button></div>`}
  ${chat(c)}</article>`;
}
function activeCard(c) {
  const myId = ME.user.id, b = c.booking, nd = c.edges.filter(e => e.delivered).length;
  let acts = '';
  for (const e of c.edges) {
    if (e.delivered) continue;
    const g = c.members[e.pos].user, r = c.members[(e.pos + 1) % c.size].user;
    if (e.receiver === myId) acts += `<div class="code"><span>رمز استلامك «${esc(e.item)}» من ${esc(g.name)}</span><strong>${esc(e.my_code.slice(0, 4))}-${esc(e.my_code.slice(4))}</strong><span class="note">أعطِه لـ${esc(g.name)} فقط بعد أن تستلم الغرض بيدك.</span><div class="codeacts"><button class="pri" data-qr="${esc(e.my_code)}" data-to="${esc(g.name)}">اعرضه كرمز QR</button><button class="ghost" data-act="received" data-c="${c.id}" data-pos="${e.pos}">استلمت، أكّد بنفسي</button></div></div>`;
    if (e.giver === myId) acts += `<div class="give">${e.demo_hint ? `<p class="note" style="color:var(--red)">${esc(e.demo_hint)}</p>` : ''}<label for="cf${c.id}${e.pos}" class="note">بعد تسليم «${esc(e.item)}» لـ${esc(r.name)}، اطلب رمزه وأدخله:</label>
      <button class="pri" style="width:100%;margin:6px 0" data-scan="${c.id}|${e.pos}" ${e.locked ? 'disabled' : ''}>امسح رمز QR من جوال ${esc(r.name)}</button><div class="conf"><input id="cf${c.id}${e.pos}" maxlength="9" autocomplete="off" placeholder="أو اكتب الرمز" aria-label="رمز الاستلام" ${e.locked ? 'disabled' : ''}><button class="pri" data-act="deliver" data-c="${c.id}" data-pos="${e.pos}" ${e.locked ? 'disabled' : ''}>تأكيد التسليم</button></div>${e.locked ? '<p class="note tr-w">قُفل التأكيد ساعة بعد محاولات خاطئة.</p>' : ''}</div>`;
  }
  const bkH = b ? `<div class="bk"><b>${b.confirmed ? 'موعد التبادل مؤكَّد' : 'موعد مقترح'}</b>${esc(fmtDate(b.date))}، ${esc(fmtTime(b.time))}<br>${esc(b.place)}${b.note ? `<br><span class="note">${esc(b.note)}</span>` : ''}
    ${b.confirmed ? '' : `<br><span class="note">وافق: ${c.members.filter(m => b.accepted_by.includes(m.user.id)).map(m => esc(m.user.name)).join('، ')}</span>`}</div>
    <div class="bkrow">${!b.accepted_by.includes(myId) ? `<button class="pri" data-act="bkaccept" data-c="${c.id}" data-ref="${esc(b.ref)}">أوافق على الموعد</button>` : ''}<button class="ghost" data-book="${c.id}">اقترح موعدًا آخر</button></div>`
    : `<button class="pri" data-book="${c.id}" style="width:100%;margin-top:12px">احجز موعد التبادل</button>`;
  return `<article class="cyc act" id="cyc-${c.id}"><div class="chead"><h3>${sizeName(c)}</h3><span class="badge g">سُلّم ${nd} من ${c.size}</span></div>
  <div class="stage">${ring(c)}</div>${memList(c)}${bkH}${acts}<p class="countdown">مهلة التسليم تنتهي خلال ${left(c.deadline)}</p>
  ${c.can_cancel ? `<div><button class="ghost" data-act="cancel" data-c="${c.id}">إلغاء الدائرة</button></div>` : ''}${chat(c)}</article>`;
}

/* ---------------- لحظة اكتشاف دائرة جديدة ---------------- */
let rvSeen = new Set(LS.get('daira-rv', []));
function checkReveal() {
  if (!ME || !$('#reveal').hidden || !$('#storyV').hidden || !$('#celebrate').hidden || document.body.classList.contains('flow') || document.visibilityState !== 'visible') return;
  const c = CYC.find(x => x.status === 'proposed' && !rvSeen.has(x.id) && !x.members.find(m => m.me)?.accepted);
  if (!c) return;
  rvSeen.add(c.id); LS.set('daira-rv', [...rvSeen].slice(-200));
  const i = c.members.findIndex(m => m.me), g = edgeOf(c, i), r = getOf(c, i), lst = e => (e?.items || [{ t: e?.item }]).map(x => esc(ilabel(x))).join(' و');
  $('#reveal').innerHTML = `<div class="rbox" role="dialog" aria-modal="true" aria-labelledby="rvT"><span class="kick">● ${c.size === 2 ? 'تبادل مباشر' : `${c.size === 3 ? 'ثلاثة' : 'أربعة'} أشخاص في دائرة واحدة`}</span>
    <h2 id="rvT">وجدنا لك دائرة!</h2>
    <div class="stage">${ring(c, true)}</div>
    <p>تعطي <b>${lst(g)}</b> لـ${esc(nextOf(c, i).user.name)}، وتأخذ <b>${lst(r)}</b> من ${esc(prevOf(c, i).user.name)}.</p>
    <p style="font-size:14px">${c.size === 2 ? 'كلٌّ منكما عنده ما يحتاجه الآخر.' : 'لا أحد منكم يملك ما يحتاجه الآخر مباشرة، والدائرة تجمعكم.'} لكل عضو 72 ساعة ليوافق.</p>
    <div class="acts"><button class="pri" data-rv="${c.id}">اعرض الدائرة</button><button class="ghost" data-rv="">لاحقًا</button></div></div>`;
  $('#reveal').hidden = false; buzz([20, 50, 20]); setTimeout(() => $('#reveal [data-rv]')?.focus(), 60);
}
function closeReveal(cid) {
  $('#reveal').hidden = true; $('#reveal').innerHTML = '';
  if (cid) { go('circles'); setTimeout(() => document.getElementById('cyc-' + cid)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }), 350); }
}
const chat = c => `<details class="chat" data-chat="${c.id}"><summary>رسائل الدائرة</summary><div class="msgs" id="msgs${c.id}"><span class="note">…</span></div>
  <form class="chatf" data-chatf="${c.id}"><input maxlength="300" placeholder="اكتب رسالة (بلا أرقام هواتف)" aria-label="رسالة"><button class="pri">أرسل</button></form></details>`;
async function loadMsgs(cid) {
  try { const L = await apiGet(`/api/cycles/${cid}/messages`);
    const box = document.getElementById('msgs' + cid); if (!box) return;
    box.innerHTML = L.map(m => `<div class="msg ${m.user_id === ME.user.id ? 'mine' : ''}"><small>${esc(m.name)} · ${ago(m.created_at)}</small>${esc(m.text)}</div>`).join('') || '<span class="note">لا رسائل بعد. اتفقوا هنا على التفاصيل.</span>';
    box.scrollTop = 1e6; } catch (e) { toast(e.message); }
}
document.addEventListener('toggle', e => { if (e.target.matches?.('details[data-chat]') && e.target.open) loadMsgs(e.target.dataset.chat); }, true);
document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-chatf]'); if (!f) return; e.preventDefault();
  const inp = f.querySelector('input'), text = inp.value.trim(); if (!text) return;
  try { const r = await send('POST', `/api/cycles/${f.dataset.chatf}/messages`, { text }, 'رسالة'); inp.value = ''; if (r) loadMsgs(f.dataset.chatf); } catch (er) { toast(er.message); }
});

/* ---------------- الإجراءات ---------------- */
document.addEventListener('click', async e => {
  const t = e.target.closest('[data-qr],[data-scan],[data-story],[data-close-d],[data-push],[data-goto],[data-lb],[data-lbclose],[data-act],[data-book],[data-back],[data-add],[data-rm],[data-rmph],[data-urg],[data-day],[data-slot],[data-place],[data-my],[data-vouch],[data-phone],[data-adm],[data-report],[data-unreport],[data-theme-set],[data-rv],[data-mf],[data-save],[data-rate],[data-sugg],[data-watchq],[data-wk],[data-wdel],[data-area],[data-rename],[data-urgfix]');
  if (!t) return;
  const d = t.dataset;
  if (t.matches('[data-push]')) return enablePush();
  if (d.qr) return showQR(d.qr, d.to);
  if (d.scan) return startScan(d.scan);
  if (d.story !== undefined) return openStory(+d.story);
  if (d.rv !== undefined) return closeReveal(d.rv);
  if (d.themeSet) { theme = d.themeSet; LS.set('daira-theme', theme); applyTheme(); renderMe(); return buzz(8); }
  if (d.mf !== undefined) { mf = d.mf; renderMarket(); return buzz(6); }
  if (d.wk) { wkind = d.wk; return renderWatches(); }
  if (d.area) { q = d.area; $('#q').value = q; mf = 'all'; go('market'); MARKET = await apiGet('/api/market?q=' + encodeURIComponent(q)).catch(() => MARKET); return renderMarket(); }
  if (d.sugg) { const det = document.querySelector(`details[data-chat="${d.sugg}"]`); if (det) { det.open = true; const inp = det.querySelector('form input'); inp.value = d.txt; inp.focus(); } return; }
  if (d.rename) { const [k, from, to] = d.rename.split('|'); const x = draft[k].find(y => y.t === from); if (x) { x.t = to; delete x.c; } return drawDraft(); }
  if (d.urgfix) { const x = draft.needs.find(y => y.t === d.urgfix); if (x) x.u = true; return drawDraft(); }
  if (t.matches('[data-close-d]')) return t.closest('dialog').close();
  if (t.classList.contains('pri') || t.classList.contains('hot')) buzz(8);
  if (d.goto) return go(d.goto);
  if (d.lb) { $('#lbImg').src = d.lb; return $('#lb').showModal(); }
  if (t.matches('[data-lbclose]')) return $('#lb').close();
  if (t.matches('[data-back]')) return history.back();
  if (d.add) return addChip(d.add);
  if (d.rm) { const [k, i] = d.rm.split(':'); draft[k].splice(+i, 1); return drawDraft(); }
  if (d.urg !== undefined) { const x = draft.needs[+d.urg]; x.u = !x.u; return drawDraft(); }
  if (d.rmph !== undefined) { photos.splice(+d.rmph, 1); return drawShots(); }
  if (d.book) return openBook(d.book);
  if (d.day) { bk.date = d.day; if (bk.time && !slotOk(bk.date, bk.time)) bk.time = null; return renderBook(); }
  if (d.slot) { bk.time = d.slot; return renderBook(); }
  if (d.place) { bk.place = d.place; if (bk.time && taken(bk.date, bk.time, bk.place)) bk.time = null; return renderBook(); }
  t.disabled = true;
  try {
    if (d.act) {
      const url = `/api/cycles/${d.c}/`;
      if (d.act === 'accept') { if (await send('POST', url + 'accept', { ack: d.ack === '1' }, 'موافقتك على الدائرة')) toast('سُجّلت موافقتك'); }
      if (d.act === 'decline') { if (!t.dataset.sure) { t.dataset.sure = 1; t.textContent = 'تأكيد الرفض'; t.disabled = false; return; } await api('POST', url + 'decline'); toast('رُفضت الدائرة، وعاد عرضك إلى السوق'); }
      if (d.act === 'cancel') { if (!t.dataset.sure) { t.dataset.sure = 1; t.textContent = 'تأكيد الإلغاء'; t.disabled = false; return; } await api('POST', url + 'cancel'); toast('أُلغيت الدائرة'); }
      if (d.act === 'bkaccept') { if (await send('POST', url + 'booking/accept', { ref: d.ref }, 'موافقتك على الموعد')) toast('وافقت على الموعد'); }
      if (d.act === 'received') { if (!t.dataset.sure) { t.dataset.sure = 1; t.textContent = 'نعم، استلمت الغرض بيدي'; t.disabled = false; return; } if (await send('POST', url + 'received', { pos: +d.pos }, 'تأكيد استلامك')) toast('تأكّد استلامك'); }
      if (d.act === 'deliver') { const v = document.getElementById('cf' + d.c + d.pos).value; if (await send('POST', url + 'deliver', { pos: +d.pos, code: v }, 'تأكيد التسليم')) { toast('تأكّد التسليم. شكرًا لأمانتك'); buzz([20, 40, 20]); } }
      await refresh();
    }
    if (d.my) await myAction(d.my, d.o, t);
    if (d.vouch) { if (!t.dataset.sure) { t.dataset.sure = 1; t.textContent = 'أعرفه شخصيًا وأتحمّل تزكيته'; t.disabled = false; return; } await api('POST', '/api/vouch/' + d.vouch); toast('سُجّلت تزكيتك'); await loadPeople(); }
    if (d.report) { t.disabled = false; return openReport(d.report); }
    if (d.save) {
      const on = t.getAttribute('aria-pressed') !== 'true';
      if (await send('POST', `/api/offers/${d.save}/save`, { on }, on ? 'حفظ العرض' : 'إزالة من المحفوظة')) {
        toast(on ? 'حُفظ في «المحفوظة»' : 'أُزيل من المحفوظة');
        for (const L2 of [MARKET, SAVED, ...(SUGG ? [SUGG.items.map(x => x.offer)] : [])]) L2.forEach(o => { if (o.id === d.save) o.saved = on; });
        if (!on) SAVED = SAVED.filter(o => o.id !== d.save);
        lastPage === 'discover' ? loadDiscover() : renderMarket();
      }
    }
    if (d.rate) { const [cid, k] = d.rate.split(':'); await api('POST', `/api/cycles/${cid}/rate`, { stars: +k }); toast('شكرًا. أُضيف تقييمك إلى سجل الثقة'); buzz([15, 30, 15]); await loadCycles(); }
    if (d.watchq) { WATCH = await api('POST', '/api/watches', { term: d.watchq, kind: 'has' }); toast(`سننبّهك حين يظهر «${d.watchq}»`); }
    if (d.wdel) { await api('DELETE', '/api/watches/' + d.wdel); WATCH = WATCH.filter(w => String(w.id) !== d.wdel); renderWatches(); }
    if (d.unreport) { await api('DELETE', `/api/offers/${d.unreport}/report`); toast('ألغيت بلاغك'); await loadMarket(); }
    if (d.phone) { PHONES[d.phone] = (await api('POST', '/api/admin/phone/' + d.phone)).phone; if (lastPage === 'admin') await loadAdmin(); else renderPeople(); }
    if (d.adm) {
      const [what, id, on] = d.adm.split(':');
      if (what === 'ban' && !t.dataset.sure) { t.dataset.sure = 1; t.textContent = 'تأكيد الحظر'; t.disabled = false; return; }
      if (what === 'reset-pin' && !t.dataset.sure) { t.dataset.sure = 1; t.textContent = 'تأكدت منه وجهًا لوجه؟ اضغط للمسح'; t.disabled = false; return; }
      await api('POST', `/api/admin/${what}/${id}`, { on: on === '1' });
      toast({ hide: on === '1' ? 'أُخفي العرض' : 'أُظهر العرض', verify: on === '1' ? 'وُثّق الحساب' : 'أُلغي التوثيق', ban: 'حُظر الحساب', 'reset-pin': 'مُسح رمزه. يختار رمزًا جديدًا حين يدخل برقمه' }[what] || 'تم');
      if (lastPage === 'admin') await loadAdmin(); else what === 'hide' ? await loadMarket() : await loadPeople();
    }
  } catch (er) { toast(er.message); }
  t.disabled = false;
});

/* ---------------- إضافة عرض ---------------- */
function drawDraft() {
  const c = (k, cls) => draft[k].map((x, i) => { const v = val({ ...x, _live: 1 });
    return `<span class="chip ${cls}">${icon(x)}${esc(ilabel(x))}${v != null ? `<span class="val">${sh(v)}</span>` : ''}${k === 'needs' ? `<button type="button" class="urg" data-urg="${i}" aria-pressed="${!!x.u}">عاجل</button>` : ''}<button type="button" data-rm="${k}:${i}" aria-label="إزالة ${esc(x.t)}">×</button></span>`; }).join('');
  $('#hasL').innerHTML = c('has', '') || '<span class="note">لا شيء بعد</span>';
  $('#needL').innerHTML = c('needs', 'need') || '<span class="note">لا شيء بعد</span>';
  const tot = (a) => { const vs = a.map(x => val({ ...x, _live: 1 })); return vs.some(v => v == null) ? null : vs.reduce((p, v) => p + v, 0); };
  const H = tot(draft.has), N = tot(draft.needs);
  assist(); fillCatalog();
  $('#valSum').innerHTML = draft.has.length && draft.needs.length ? `قيمة ما عندك <b>${H == null ? 'غير معروفة' : sh(H)}</b>، وقيمة ما تحتاجه <b>${N == null ? 'غير معروفة' : sh(N)}</b>. تُقترح لك الدوائر التي تتقارب فيها القيمتان.` : '';
}
function addChip(k) {
  const p = k === 'has' ? 'has' : 'need', inp = $('#' + p + 'I'), qi = $('#' + p + 'Q'), ui = $('#' + p + 'U'), t = inp.value.trim(); if (t.length < 2) return;
  let q = Math.max(0.25, +qi.value || 1), unit = ui.value;
  if (!unit && q === 1 && MX()) { const g = MX().inferQty(t); if (g) { q = g.q; unit = g.unit; } }
  if (draft[k].length < 8) draft[k].push({ t: t.slice(0, 40), q, unit });
  inp.value = ''; qi.value = 1; ui.value = ''; drawDraft(); inp.focus();
}
let asT; $('#fSay').addEventListener('input', () => { clearTimeout(asT); asT = setTimeout(assist, 400); });
$('#hasI').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addChip('has'); } };
$('#needI').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addChip('needs'); } };
$('#parseB').onclick = async () => {
  const b = $('#parseB'); b.disabled = true; $('#parseS').textContent = 'يفهم كلامك…';
  try {
    const text = $('#fSay').value.trim(); if (text.length < 4) throw new Error('اكتب جملة عمّا عندك وما تحتاجه أولًا.');
    // مع مفتاح الذكاء الاصطناعي يفهم الخادم الكلام، وبدونه يعمل فهم مبسّط على الجهاز نفسه
    const r = meta?.ai ? await api('POST', '/api/ai/parse', { text }) : localParse(text);
    if (!r.has.length && !r.needs.length) throw new Error('لم أفهم الأشياء. اكتب مثلًا: «عندي كيسين طحين، وبدي حفاضات».');
    draft.has = [...draft.has, ...r.has].slice(0, 8); draft.needs = [...draft.needs, ...r.needs].slice(0, 8); drawDraft();
    $('#parseS').textContent = meta?.ai ? 'فهمت. راجع القائمتين وعدّل ما تريد.' : 'فهمت بفهم مبسّط. راجع القائمتين والكميات وعدّل ما تريد.'; }
  catch (e) { $('#parseS').textContent = e.message; }
  b.disabled = false;
};

// الصوت: ميزة المتصفح للتعرّف على الكلام
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SR) {
  const rec = new SR(); rec.lang = 'ar'; rec.interimResults = true; rec.continuous = true; let base = '';
  $('#micB').hidden = false;
  rec.onresult = e => { let fin = '', tmp = ''; for (const r of e.results) (r.isFinal ? (fin += r[0].transcript + ' ') : (tmp += r[0].transcript)); $('#fSay').value = base + fin + tmp; };
  rec.onend = () => $('#micB').setAttribute('aria-pressed', 'false');
  rec.onerror = () => toast('تعذّر استخدام الميكروفون');
  $('#micB').onclick = () => { if ($('#micB').getAttribute('aria-pressed') === 'true') return rec.stop(); base = $('#fSay').value ? $('#fSay').value.trim() + ' ' : ''; try { rec.start(); $('#micB').setAttribute('aria-pressed', 'true'); } catch {} };
}

// الصور: تُصغَّر على الجهاز قبل الرفع، وإعادة الرسم تمحو بيانات الموقع من الصورة
function shrink(file, max, q) { return new Promise((ok, no) => { const i = new Image(); i.onload = () => { const k = Math.min(1, max / Math.max(i.width, i.height)), c = document.createElement('canvas');
  c.width = Math.round(i.width * k); c.height = Math.round(i.height * k); c.getContext('2d').drawImage(i, 0, 0, c.width, c.height); c.toBlob(b => b ? ok({ blob: b, url: URL.createObjectURL(b) }) : no(), 'image/jpeg', q); URL.revokeObjectURL(i.src); };
  i.onerror = no; i.src = URL.createObjectURL(file); }); }
function drawShots() {
  $('#shots').querySelectorAll('.shot:not(.add)').forEach(e => e.remove());
  photos.forEach((p, i) => $('#shotAdd').insertAdjacentHTML('beforebegin', `<div class="shot"><img src="${esc(p.url)}" alt="صورة ${i + 1}">${p.name ? '' : '<span class="spin" style="position:absolute;inset:auto auto 6px 6px;color:#fff"></span>'}<button type="button" class="rm" data-rmph="${i}" aria-label="حذف الصورة">×</button></div>`));
  $('#shotAdd').hidden = photos.length >= 3; $('#visB').hidden = !(meta?.ai && photos.some(p => p.name));
}
$('#fPh').onchange = async e => {
  for (const f of [...e.target.files].slice(0, 3 - photos.length)) {
    if (!f.type.startsWith('image/')) continue;
    try { const p = await shrink(f, 1280, .8); photos.push(p); drawShots();
      const r = await api('POST', '/api/photos', undefined, p.blob); p.name = r.name; drawShots(); }
    catch (er) { photos = photos.filter(x => x.name); drawShots(); toast(er.offline ? 'رفع الصور يحتاج اتصالًا بالإنترنت.' : er.message); }
  }
  e.target.value = '';
};
$('#visB').onclick = async () => {
  const b = $('#visB'); b.disabled = true; $('#visS').textContent = 'ينظر إلى الصورة…';
  try { const r = await api('POST', '/api/ai/vision', { photos: photos.filter(p => p.name).map(p => p.name) });
    const add = r.has.filter(x => !draft.has.some(y => (y.c || y.t) === (x.c || x.t))); draft.has = [...draft.has, ...add].slice(0, 8); drawDraft();
    $('#visS').textContent = add.length ? `أضفت ${add.length === 1 ? 'شيئًا واحدًا' : add.length + ' أشياء'} إلى «عندي». راجعها.` : 'لم أجد أشياء جديدة.'; }
  catch (er) { $('#visS').textContent = er.message; }
  b.disabled = false;
};

function resetForm() { draft = { has: [], needs: [] }; photos = []; editing = null; $('#fSay').value = ''; $('#parseS').textContent = $('#visS').textContent = $('#saveS').textContent = '';
  $('#addH').textContent = 'أضف عرضك'; $('#saveB').textContent = 'انشر عرضي'; $('#cancelEdit').hidden = true; drawDraft(); drawShots(); }
$('#cancelEdit').onclick = resetForm;
$('#addF').onsubmit = async e => {
  e.preventDefault(); $('#saveS').textContent = '';
  if (!draft.has.length || !draft.needs.length) { $('#saveS').textContent = 'أضف شيئًا واحدًا على الأقل في «عندي» وفي «أحتاج».'; return; }
  if (photos.some(p => !p.name)) { $('#saveS').textContent = 'انتظر حتى تكتمل رفع الصور.'; return; }
  const b = $('#saveB'); b.disabled = true; b.innerHTML = '<span class="spin"></span> يفحص وينشر…';
  try {
    const body = { has: draft.has, needs: draft.needs, photos: photos.map(p => p.name) };
    const r = editing ? await send('PUT', '/api/offers/' + editing, body, 'تعديل العرض') : await send('POST', '/api/offers', body, 'عرضك الجديد');
    if (r) toast(editing ? 'حُفظ التعديل' : 'نُشر عرضك. سنخبرك حين نجد لك دائرة');
    resetForm(); await refresh();
  } catch (er) { $('#saveS').textContent = er.message; }
  b.disabled = false; b.textContent = editing ? 'احفظ التعديل' : 'انشر عرضي';
};
function renderMine() {
  const L = ME.offers;
  $('#addGate').innerHTML = !ME.user.verified ? '<div class="banner info"><span>يمكنك نشر عرضك الآن، لكنه لن يدخل الدوائر حتى يُوثَّق حسابك.</span></div>' : '';
  $('#myOffers').innerHTML = L.length ? L.map(o => `<div class="myo"><div class="chips">${o.has.map(x => `<span class="chip ro">${icon(x)}${esc(ilabel(x))}<span class="val">${sh(val(x))}</span></span>`).join('')}<span class="arrowl" aria-label="مقابل">←</span>${o.needs.map(x => `<span class="chip ro need">${icon(x)}${esc(ilabel(x))}${x.u ? '<span class="u">عاجل</span>' : ''}</span>`).join('')}</div>
    <span class="mystate ${o.status === 'used' ? 'used' : o.hidden || o.expired ? 'warn' : ''}"><i></i>${o.status === 'used' ? 'داخل دائرة' : o.hidden ? 'مخفي بعد بلاغات، بانتظار المشرف' : o.expired ? 'انتهت صلاحيته، جدّده ليعود للسوق' : `مفتوح، ينتهي خلال ${left(o.expires_at)}`}</span>
    ${o.status === 'open' ? `<div class="row"><button class="ghost" data-my="edit" data-o="${o.id}">تعديل</button><button class="ghost" data-my="renew" data-o="${o.id}">تجديد أسبوعًا</button><button class="ghost" data-my="close" data-o="${o.id}">إغلاق</button></div>` : ''}</div>`).join('')
    : '<div class="empty"><b>لا عروض لك بعد</b>عرضك الأول يظهر هنا بعد نشره.</div>';
}
async function myAction(act, oid, t) {
  const o = ME.offers.find(x => x.id === oid); if (!o) return;
  if (act === 'edit') { editing = oid; draft = { has: o.has.map(({ value, ...x }) => x), needs: o.needs.map(({ value, ...x }) => x) }; photos = o.photos.map(n => ({ name: n, url: PH(n) }));
    $('#addH').textContent = 'تعديل العرض'; $('#saveB').textContent = 'احفظ التعديل'; $('#cancelEdit').hidden = false; drawDraft(); drawShots(); scrollTo(0, 0); return; }
  if (act === 'renew') { await api('POST', `/api/offers/${oid}/renew`); toast('جُدّد العرض أسبوعًا'); }
  if (act === 'close') { if (!t.dataset.sure) { t.dataset.sure = 1; t.textContent = 'تأكيد الإغلاق'; return; } await api('POST', `/api/offers/${oid}/close`); toast('أُغلق العرض'); }
  await refresh();
}

/* ---------------- الإبلاغ عن مشكلة ---------------- */
const REASONS = [['شيء ممنوع', 'سلاح، مخدرات، أدوية يُساء استخدامها، كحول'], ['مساعدات ليست للبيع', 'مكتوب عليها أنها للتوزيع المجاني'], ['عرض كاذب أو احتيال', 'الغرض غير موجود أو مختلف عن الوصف'],
  ['بيانات شخصية', 'رقم هاتف، عنوان دقيق، أو صورة تُظهر وجوه أشخاص'], ['سبب آخر', 'اكتبه باختصار']];
let repOffer = null, repPick = null;
function openReport(oid) {
  repOffer = oid; repPick = null; $('#repT').value = ''; $('#repT').hidden = true; $('#repE').textContent = ''; $('#repSend').disabled = true;
  $('#repR').innerHTML = REASONS.map(([n, h], i) => `<button type="button" class="reason" role="radio" aria-checked="false" data-ri="${i}"><i></i><span>${esc(n)}<small>${esc(h)}</small></span></button>`).join('');
  $('#repD').showModal();
}
$('#repR').onclick = e => {
  const b = e.target.closest('[data-ri]'); if (!b) return;
  repPick = +b.dataset.ri; $$('#repR .reason').forEach(x => x.setAttribute('aria-checked', x === b));
  const other = repPick === REASONS.length - 1; $('#repT').hidden = !other; if (other) $('#repT').focus();
  $('#repSend').disabled = other && $('#repT').value.trim().length < 3; buzz(6);
};
$('#repT').oninput = () => { $('#repSend').disabled = $('#repT').value.trim().length < 3; };
$('#repSend').onclick = async () => {
  if (repPick === null) return;
  const reason = repPick === REASONS.length - 1 ? $('#repT').value.trim() : REASONS[repPick][0];
  $('#repSend').disabled = true;
  try { await api('POST', `/api/offers/${repOffer}/report`, { reason }); $('#repD').close(); toast('شكرًا لك. وصل بلاغك'); buzz([15, 30, 15]); await loadMarket(); }
  catch (e) { $('#repE').textContent = e.message; $('#repSend').disabled = false; }
};

/* ---------------- السوق ---------------- */
let mf = 'all';
const offerCats = o => new Set([...o.has, ...o.needs].map(catIdx));
function renderFilters() {
  const n = k => MARKET.filter(o => k === 'urgent' ? o.needs.some(x => x.u) : offerCats(o).has(+k)).length;
  const F = [['all', 'الكل', MARKET.length, ''], ['urgent', 'عاجل', n('urgent'), ''], ...CATS.map((c, i) => [String(i), c[3], n(i), i])].filter(f => f[0] === 'all' || f[2] || mf === f[0]);
  $('#mFilt').innerHTML = F.map(([k, lab, cnt, ci]) => `<button type="button" data-mf="${k}" aria-pressed="${mf === k}">${ci !== '' ? icon({ t: CATS[ci][1][0] }) : ''}${esc(lab)}${cnt ? ` <span class="note" style="color:inherit;opacity:.7">${cnt}</span>` : ''}</button>`).join('');
}
const ochips = (a, k) => a.map(x => `<span class="chip ro ${k}">${icon(x)}${esc(ilabel(x))}${k ? '' : `<span class="val">${sh(val(x))}</span>`}${x.u ? '<span class="u">عاجل</span>' : ''}</span>`).join('');
const othumbs = o => o.photos?.length ? `<div class="thumbs">${o.photos.map(p => `<button type="button" data-lb="${esc(PH(p))}" aria-label="${saver ? 'اعرض الصورة' : 'تكبير الصورة'}">${imgEl(PH(p), 'صورة من العرض')}</button>`).join('')}</div>` : '';
const saveB = o => o.mine ? '' : `<button type="button" class="savebtn" data-save="${o.id}" aria-pressed="${!!o.saved}" aria-label="${o.saved ? 'إزالة من المحفوظة' : 'احفظ العرض'}"><svg viewBox="0 0 24 24" width="20" height="20" fill="${o.saved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6 3h12v18l-6-4-6 4z"/></svg></button>`;
// بطاقة العرض: تُستعمل في السوق وفي «اكتشف» والمحفوظة
function offerCard(o, top = '') {
  const admin = ME?.user.role === 'admin';
  return `<article class="oc ${o.hidden ? 'dn' : ''}" data-oid="${o.id}">${top}
    <div class="oh">${av(o.user.name)}<span><b>${esc(o.user.name)}</b> ${vb(o.user)}<small>${esc(o.user.area)}${o.renewed_at ? ' · ' + ago(o.renewed_at) : ''} ${tt(o.user)}</small></span>${o.in_cycle ? '<span class="badge g">في دائرة</span>' : ''}${o.hidden ? '<span class="badge">مخفي</span>' : ''}${saveB(o)}</div>
    <div class="lane"><span>عنده</span><div><div class="chips">${ochips(o.has, '')}</div>${othumbs(o)}</div></div>
    <div class="lane n"><span>يحتاج</span><div class="chips">${ochips(o.needs, 'need')}</div></div>
    ${o.reports?.length ? `<div class="repnote">${o.reports.length} ${o.reports.length === 1 ? 'بلاغ' : 'بلاغات'}: ${o.reports.map(esc).join('، ')}</div>` : ''}
    <div class="of">${o.mine ? '<span class="note">هذا عرضك</span>' : o.reported ? `<span class="note">أبلغتَ عن هذا العرض</span><button class="ghost" data-unreport="${o.id}">إلغاء البلاغ</button>` : `<span class="note">${o.in_cycle ? 'داخل دائرة الآن' : 'متاح للدوائر'}</span><button class="ghost" data-report="${o.id}">الإبلاغ عن مشكلة</button>`}
      ${admin && 'hidden' in o ? `<button class="ghost" data-adm="hide:${o.id}:${o.hidden ? 0 : 1}">${o.hidden ? 'إظهار' : 'إخفاء'}</button>` : ''}</div></article>`;
}
function renderMarket() {
  if (!ME) return;
  renderFilters();
  const L = MARKET.filter(o => mf === 'all' || (mf === 'urgent' ? o.needs.some(x => x.u) : offerCats(o).has(+mf)));
  $('#mCount').textContent = MARKET.length ? (L.length === MARKET.length ? `${L.length} ${L.length === 1 ? 'عرض مفتوح' : L.length === 2 ? 'عرضان مفتوحان' : L.length <= 10 ? 'عروض مفتوحة' : 'عرضًا مفتوحًا'}` : `${L.length} من ${MARKET.length}`) : '';
  $('#mList').innerHTML = L.length ? `<div class="ogrid">${L.map(o => offerCard(o)).join('')}</div>`
    : `<div class="empty">${q || mf !== 'all' ? '<b>لا شيء يطابق بحثك</b>جرّب كلمة أخرى أو تصنيفًا آخر، أو أضف تنبيهًا ليصلك إشعار حين يظهر.' : '<b>السوق فارغ الآن</b>كن أول من ينشر عرضه.'}${q ? `<br><button class="pri" data-watchq="${esc(q)}">نبّهني حين يظهر «${esc(q)}»</button>` : mf !== 'all' ? '' : '<br><a class="pri btnl" href="#add">أضف عرضك</a>'}</div>`;
}
let qT; $('#q').oninput = e => { clearTimeout(qT); qT = setTimeout(async () => { q = e.target.value.trim(); try { MARKET = await apiGet('/api/market?q=' + encodeURIComponent(q)); renderMarket(); } catch (er) { toast(er.message); } }, 300); };

/* ---------------- الثقة ---------------- */
// أرقام كشفها المشرف في هذه الجلسة، في الذاكرة فقط
const PHONES = {};
const phoneBtn = id => PHONES[id] ? `<a class="ghost btnl" href="tel:${esc(PHONES[id])}"><bdi dir="ltr">${esc(PHONES[id])}</bdi></a>` : `<button class="ghost" data-phone="${id}">إظهار الرقم</button>`;
function renderPeople() {
  if (!ME) return;
  const u = ME.user, admin = u.role === 'admin';
  if (admin) $('#adminSus').innerHTML = '<div class="banner info"><span><b>أنت مشرف</b>البلاغات والحسابات بانتظار التوثيق والتحذيرات في لوحة المشرف.</span><a class="btnl pri sm" href="#admin">لوحة المشرف</a></div>';
  const lv = level(u.trust);
  $('#meTrust').innerHTML = `<div class="card melvl"><div>${pring(lv.prog, 84)}</div><div><small class="note">مستواك</small><b class="ln">${esc(lv.name)}</b><small class="note"><small>${lv.next ? `${lv.need} ${lv.need === 1 ? 'مقايضة' : 'مقايضات'} حتى «${esc(lv.next)}»` : 'أعلى مستوى في الحي'}</small><div class="badges">${badgesOf(u).map(([n, on]) => `<span class="bdg ${on ? '' : 'off'}">${on ? '✓ ' : ''}${esc(n)}</span>`).join('')}</div></div></div><div class="banner ${u.trust.warn ? 'warn' : 'info'}"><span><b>${esc(u.name)} ${vb(u)}</b>
    ${u.verified ? `سلّمت ${u.trust.gave}، واستلمت ${u.trust.recv}${u.trust.open ? `، وعليك ${u.trust.open} معلّق` : ''}.${u.penalized ? ' فقدت حق التزكية لأن شخصًا زكّيته لم يسلّم ما عليه.' : u.can_vouch ? ' يمكنك تزكية من تعرفهم شخصيًا.' : ' تستطيع التزكية بعد أول مقايضة ناجحة.'}`
      : `يحتاج حسابك تزكية من شخصين موثّقين يعرفانك (لديك ${u.vouches}). اطلب منهما فتح صفحة «الثقة» والبحث عن اسمك «${esc(u.name)}» في ${esc(u.area)}.`}</span></div>`;
  const s = pq.trim();
  const L = PEOPLE.filter(p => p.id !== u.id && (!s || (p.name + ' ' + p.area).includes(s))).sort((a, b) => (b.trust.warn - a.trust.warn) || (a.verified - b.verified) || (b.trust.gave - a.trust.gave)).slice(0, 80);
  $('#tList').innerHTML = L.map(p => `<div class="pc ${p.trust.warn ? 'w' : p.trust.gave ? 'g' : ''}"><div class="ph2">${av(p.name)}<span><b>${esc(p.name)}</b> ${vb(p)}<br><span class="note">${esc(p.area)}</span></span><span class="bdg">${esc(level(p.trust).name)}</span></div>
    <div class="nums"><span><em>${p.trust.gave}</em>سلّم</span><span><em>${p.trust.recv}</em>استلم</span><span><em>${p.trust.open}</em>معلّق</span>${p.verified ? '' : `<span><em>${p.vouches}</em>تزكية</span>`}</div>
    ${p.trust.warn ? '<p class="tr-w" style="margin:0">استلم غرضه ولم يسلّم ما عليه خلال 24 ساعة.</p>' : ''}
    <div class="row">${!p.verified && u.can_vouch ? (ME.myVouches.includes(p.id) ? '<span class="note">زكّيته</span>' : `<button class="ghost" data-vouch="${p.id}">أزكّي هذا الشخص</button>`) : ''}
    ${admin ? `<button class="ghost" data-adm="verify:${p.id}:${p.verified ? 0 : 1}">${p.verified ? 'إلغاء التوثيق' : 'توثيق'}</button><button class="ghost" data-adm="ban:${p.id}:1">حظر</button><button class="ghost" data-adm="reset-pin:${p.id}:1">نسي رمزه السري</button>${phoneBtn(p.id)}` : ''}</div></div>`).join('') || `<div class="empty">${s ? '<b>لا أحد بهذا الاسم</b>تأكد من الكتابة أو ابحث بالمنطقة.' : '<b>لا أحد بعد</b>حين ينضم جيرانك يظهرون هنا.'}</div>`;
}
$('#pq').oninput = e => { pq = e.target.value; renderPeople(); };

/* ---------------- جدول الأسعار ---------------- */
let prq = '';
// تعديلات لم تُحفظ بعد في جدول الأسعار لا يمسحها التحديث الدوري
async function loadPrices() { if (prDirty && lastPage === 'prices') return; prDirty = false; try { PRICES = await apiGet('/api/prices'); renderPrices(); if (ME?.user.role === 'admin') loadSug(); } catch (e) { toast(e.message); } }
function renderPrices() {
  if (!PRICES || !ME) return;
  const edit = ME.user.role === 'admin' || PRICES.editable, units = meta?.units || [];
  $('#prInfo').innerHTML = PRICES.initial ? '<div class="banner warn"><span><b>أسعار ابتدائية تقديرية</b>هذه قيم للبدء فقط، وليست أسعار السوق الفعلية. يحدّثها المشرف حسب السوق.</span></div>'
    : `<div class="banner info"><span>آخر تحديث ${ago(PRICES.updated_at)}${PRICES.by ? ' بواسطة ' + esc(PRICES.by) : ''}.</span></div>`;
  const L = PRICES.list.map((p, i) => ({ ...p, i })).filter(p => !prq || p.name.includes(prq));
  const packs = p => Object.entries(p.packs || {}).map(([u, n]) => `${esc(u)} = ${n} ${esc(p.unit)}`).join('، ');
  $('#prList').innerHTML = `<table class="prt"><tbody>${L.map(p => edit
    ? `<tr><td><input data-pr="${p.i}:name" value="${esc(p.name)}" aria-label="السلعة"></td><td><select data-pr="${p.i}:unit" aria-label="الوحدة">${units.map(u => `<option ${u === p.unit ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></td><td><input class="pnum" type="number" min="0" step="0.5" data-pr="${p.i}:price" value="${p.price}" aria-label="السعر بالشيكل"> ₪</td></tr>`
    : `<tr><td><b>${esc(p.name)}</b>${packs(p) ? `<br><span class="note">${packs(p)}</span>` : ''}</td><td>لكل ${esc(p.unit)}</td><td style="text-align:end"><b>${p.price} ₪</b></td></tr>`).join('')}</tbody></table>
    ${prq && !L.length ? `<div class="empty"><b>«${esc(prq)}» مش موجودة بالجدول</b>اقترحها مع سعرها، والمشرف بيراجعها ويضيفها.<br><button type="button" class="pri" data-newitem style="margin-top:10px">اقترح «${esc(prq)}» مع سعرها</button></div>` : ''}
    ${edit ? '<div class="row" style="margin-top:12px"><button class="ghost" id="prAdd">إضافة سلعة</button><button class="pri" id="prSave">حفظ الأسعار</button></div>' : ''}`;
  if (edit) {
    $('#prList').oninput = $('#prList').onchange = e => { if (e.target.dataset.pr) { const [i, f] = e.target.dataset.pr.split(':'); PRICES.list[+i][f] = f === 'price' ? +e.target.value : e.target.value.trim(); prDirty = true; } };
    $('#prAdd').onclick = () => { prDirty = true; PRICES.list.push({ name: '', unit: units[0] || 'قطعة', price: 0, packs: {} }); prq = ''; $('#prq').value = ''; renderPrices(); };
    $('#prSave').onclick = async () => {
      $$('[data-pr]').forEach(el => { const [i, f] = el.dataset.pr.split(':'); PRICES.list[+i][f] = f === 'price' ? +el.value : el.value.trim(); });
      try { PRICES = await api('PUT', '/api/admin/prices', { list: PRICES.list.filter(p => p.name && p.price > 0) }); prDirty = false; toast('حُفظت الأسعار، وستُحسب الدوائر الجديدة بها'); renderPrices(); } catch (e) { toast(e.message); }
    };
  }
  renderSugForm();
}

// اقتراح سعر (للموثّقين) ومراجعة الاقتراحات (للمشرف)
function renderSugForm() {
  const units = meta?.units || [], areas = meta?.areas || [];
  if (!$('#sugUnit').options.length) {
    $('#sugUnit').innerHTML = units.map(u => `<option>${esc(u)}</option>`).join('');
    $('#sugArea').innerHTML = areas.map(a => `<option ${a === ME.user.area ? 'selected' : ''}>${esc(a)}</option>`).join('');
  }
  $('#sugNames').innerHTML = (PRICES?.list || []).map(p => `<option value="${esc(p.name)}">`).join('');
  const ok = ME.user.verified || ME.user.role === 'admin';
  $('#sugGate').innerHTML = ok ? '' : '<div class="banner info"><span>اقتراح الأسعار متاح للحسابات الموثّقة فقط. <a href="#trust">كيف أوثّق حسابي؟</a></span></div>';
  $$('#sugF input, #sugF select, #sugF button').forEach(el => el.disabled = !ok);
}
// السلعة الجديدة (غير الموجودة في الجدول) يُكتب لها عنوان واضح حتى يعرف المستخدم أنها ستصل للمشرف ليضيفها
function sugMode() {
  const v = $('#sugName').value.trim(), p = PRICES?.list.find(x => x.name === v), isNew = v.length >= 2 && !p;
  if (p) $('#sugUnit').value = p.unit;
  $('#sugH').textContent = isNew ? `اقترح سلعة جديدة: «${v}»` : 'اقترح سعر';
}
$('#sugName').oninput = sugMode;
function openNewItem(name = '') {
  $('#sugName').value = name; sugMode();
  $('#sugF').scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => (name ? $('#sugPrice') : $('#sugName')).focus({ preventScroll: true }), 350);
}
$('#newItemB').onclick = () => openNewItem(prq);
$('#prList').addEventListener('click', e => { if (e.target.closest('[data-newitem]')) openNewItem(prq); });
$('#sugF').onsubmit = async e => {
  e.preventDefault();
  const b = $('#sugB'); b.disabled = true;
  try {
    const r = await api('POST', '/api/prices/suggest', { name: $('#sugName').value.trim(), unit: $('#sugUnit').value, price: +$('#sugPrice').value, area: $('#sugArea').value });
    $('#sugName').value = ''; $('#sugPrice').value = ''; sugMode();
    toast(r.isNew ? 'شكرًا! وصل اقتراح السلعة الجديدة للمشرف، وبيضيفها بعد ما يراجعها' : 'شكرًا! وصل اقتراحك للمشرف');
    if (ME.user.role === 'admin') loadSug();
  } catch (er) { toast(er.message); } finally { b.disabled = false; }
};
let SUG = [], SUG_EDIT = {}; // تعديلات المشرف على السعر قبل الاعتماد، لا يمسحها التحديث الدوري
$('#prSug').addEventListener('input', e => { const i = e.target.dataset.sugp; if (i != null && SUG[+i]) SUG_EDIT[SUG[+i].name + '|' + SUG[+i].unit] = e.target.value; });
async function loadSug() {
  // لا نعيد الرسم والمشرف يكتب سعرًا، حتى لا يضيع مكان المؤشر مع التحديث الدوري
  if ($('#prSug').contains(document.activeElement) && document.activeElement.matches('input')) return;
  try { SUG = await apiGet('/api/admin/price-suggestions'); } catch { SUG = []; }
  $('#prSug').innerHTML = !SUG.length ? '' : `<div class="card" style="margin-bottom:14px"><h3 style="margin:0 0 6px">اقتراحات الناس (آخر 14 يوم)</h3>
    ${SUG.map((s, i) => `<div class="sugi">
      <div class="sugh"><b>${esc(s.name)}</b> <span class="note">لكل ${esc(s.unit)}</span> ${s.current != null ? `<span class="note">· الحالي ${s.current} ₪</span>` : '<span class="pill wait">سلعة جديدة</span>'}</div>
      <div class="note">${s.n} ${s.n === 1 ? 'اقتراح' : 'اقتراحات'}، من ${s.min} إلى ${s.max} ₪ (الوسط ${s.median} ₪)${s.list.some(r => r.area) ? ' · ' + [...new Set(s.list.map(r => r.area).filter(Boolean))].map(esc).join('، ') : ''}</div>
      <label class="note" for="sugp${i}" style="display:block;margin:8px 0 4px">السعر اللي بتعتمده (عدّله إذا بدك)</label>
      <div class="sugrow"><span class="sugin"><input id="sugp${i}" class="pnum" type="number" min="0.5" step="0.5" inputmode="decimal" data-sugp="${i}" value="${SUG_EDIT[s.name + '|' + s.unit] ?? s.median}"> ₪</span>
        <button class="pri sm" data-sug="ok:${i}">اعتمد</button><button class="ghost sm" data-sug="no:${i}">تجاهل</button></div>
    </div>`).join('')}</div>`;
}
$('#prSug').onclick = async e => {
  const d = e.target.dataset.sug; if (!d) return;
  const [act, i] = d.split(':'), s = SUG[+i]; if (!s) return;
  if (act === 'ok') {
    // المشرف يوافق على السعر المقترح كما هو، أو يعدّله قبل الاعتماد
    const price = Math.round(+($(`[data-sugp="${i}"]`)?.value || s.median) * 100) / 100;
    if (!(price > 0)) return toast('اكتب سعرًا صحيحًا قبل الاعتماد');
    const p = PRICES.list.find(x => x.name === s.name && x.unit === s.unit);
    if (p) p.price = price; else PRICES.list.push({ name: s.name, unit: s.unit, price, packs: {} });
    try { PRICES = await api('PUT', '/api/admin/prices', { list: PRICES.list.filter(p => p.name && p.price > 0) }); prDirty = false; } catch (er) { return toast(er.message); }
    toast(s.current == null ? `أُضيفت ${s.name} للجدول بسعر ${price} ₪` : `اعتُمد سعر ${s.name}: ${price} ₪`);
  }
  delete SUG_EDIT[s.name + '|' + s.unit];
  try { await api('POST', '/api/admin/price-suggestions/clear', { name: s.name, unit: s.unit }); } catch {}
  renderPrices(); loadSug();
};
$('#prq').oninput = e => { prq = e.target.value.trim(); renderPrices(); };

/* ---------------- ملفي ---------------- */
function renderMe() {
  if (!ME) return;
  const u = ME.user, lv = level(u.trust);
  $('#meHead').innerHTML = `${av(u.name, 'lg')}<div><small>${esc(u.area)}</small><h2>${esc(u.name)}</h2><span class="vbadge ${u.verified ? 'y' : 'n'}">${u.verified ? 'موثّق' : 'غير موثّق'}</span> <small>· ${esc(lv.name)} · سلّم ${u.trust.gave}</small></div>`;
  if (document.activeElement?.closest('#meF') == null) { $('#mName').value = u.name === 'بلا اسم' ? '' : u.name; if ($('#mArea').options.length) $('#mArea').value = u.area; }
  $$('#themeSeg [data-theme-set]').forEach(b => b.setAttribute('aria-pressed', b.dataset.themeSet === theme));
  $('#pushB').hidden = !('Notification' in window && 'PushManager' in window && Notification.permission === 'default') || !!window.DAIRA_DEMO;
  $('#meAdmin').hidden = u.role !== 'admin';
  $('#saverC').checked = saver;
  $('#syncInfo').textContent = `${lastSync ? 'آخر تحديث للبيانات ' + ago(lastSync) + '.' : ''}${outbox.length ? ` بانتظار الإرسال: ${outbox.length}.` : ''}`;
}
$('#saverC').onchange = e => { saver = e.target.checked; LS.set('daira-saver', saver); toast(saver ? 'فُعّل توفير البيانات' : 'أُوقف توفير البيانات'); render(); };
$('#logoutAllB').onclick = async () => {
  const b = $('#logoutAllB');
  if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'اضغط مرة أخرى: ستخرج من هذا الجهاز وكل الأجهزة الأخرى'; return; }
  delete b.dataset.sure; b.textContent = 'الخروج من كل الأجهزة';
  try { await api('POST', '/api/auth/logout-all'); } catch (e) { return toast(e.message); }
  try { Object.keys(localStorage).filter(k => k.startsWith('cache:') && !/\/api\/(meta|prices)$/.test(k)).forEach(k => localStorage.removeItem(k)); } catch {}
  ME = null; logout(); toast('خرجت من كل الأجهزة');
};
$('#meF').onsubmit = async e => {
  e.preventDefault(); $('#meErr').textContent = '';
  const name = $('#mName').value.trim();
  if (name.length < 2) { $('#mName').setAttribute('aria-invalid', 'true'); $('#meErr').textContent = 'اكتب اسمًا أو لقبًا من حرفين على الأقل.'; return $('#mName').focus(); }
  $('#mName').removeAttribute('aria-invalid');
  const b = $('#meSave'); b.disabled = true; b.innerHTML = '<span class="spin"></span> يحفظ…';
  try { await api('PUT', '/api/me', { name, area: $('#mArea').value }); document.activeElement?.blur(); await refresh(); toast('حُفظت بياناتك'); }
  catch (er) { $('#meErr').textContent = er.message; }
  b.disabled = false; b.textContent = 'احفظ التعديل';
};
$('#pushB').onclick = () => enablePush();
$('#logoutB').onclick = async () => {
  const b = $('#logoutB');
  if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = outbox.length ? `لديك ${outbox.length} عملية لم تُرسل بعد. اضغط مرة أخرى للخروج` : 'اضغط مرة أخرى لتأكيد الخروج'; return; }
  delete b.dataset.sure; b.textContent = 'تسجيل الخروج';
  try { await api('POST', '/api/auth/logout'); } catch {}
  // نمسح البيانات المحفوظة على هذا الجهاز، فلا يراها من يستعمله بعدك
  try { Object.keys(localStorage).filter(k => k.startsWith('cache:') && !/\/api\/(meta|prices)$/.test(k)).forEach(k => localStorage.removeItem(k)); } catch {}
  outbox = []; LS.set('daira-outbox', outbox); ME = null; CYC = []; NOTES = []; MARKET = []; PEOPLE = [];
  logout(); toast('سجّلت خروجك');
};

/* ---------------- لوحة المشرف ---------------- */
async function loadAdmin() {
  if (!ME || ME.user.role !== 'admin') return;
  try {
    const [R, P, M, S, ST, CY, LG] = await Promise.all([apiGet('/api/admin/reports'), apiGet('/api/people'), apiGet('/api/market'), apiGet('/api/admin/suspicious'), apiGet('/api/admin/stats'), apiGet('/api/admin/cycles'), apiGet('/api/admin/log')]);
    PEOPLE = P; renderAdmin(R, P, M, S); renderAdmin2(ST, CY, LG);
  } catch (e) { toast(e.message); }
}
const ACT = { verify: 'وثّق', unverify: 'ألغى توثيق', ban: 'حظر', unban: 'رفع الحظر عن', hide: 'أخفى', unhide: 'أظهر', prices: 'حدّث جدول الأسعار', resetpin: 'مسح الرمز السري لـ', phone: 'اطّلع على رقم' };
$('#pinF').onsubmit = async e => {
  e.preventDefault(); $('#pinErr').textContent = '';
  const pin = digitsOnly($('#pinN').value);
  if (pin !== digitsOnly($('#pinN2').value)) { $('#pinErr').textContent = 'الرمزان الجديدان غير متطابقين.'; return $('#pinN2').focus(); }
  try { await api('PUT', '/api/me/pin', { old: digitsOnly($('#pinO').value), pin }); $('#pinF').reset(); document.activeElement?.blur(); toast('تغيّر رمزك السري، وخرجت الأجهزة الأخرى من حسابك'); }
  catch (er) { $('#pinErr').textContent = er.message; }
};
function renderAdmin2(ST, CY, LG) {
  const st = (v, lab, cls = '', hint = '') => `<div class="stat ${cls}"${hint ? ` title="${esc(hint)}"` : ''}><b>${v ?? '—'}</b><small>${lab}</small></div>`;
  $('#aStats').innerHTML = st(ST.users, `عضو، ${ST.new7} جديد هذا الأسبوع`) + st(ST.active7, 'نشط خلال 7 أيام', 'g') + st(ST.verified, 'حساب موثّق') + st(ST.offers_open, 'عرض مفتوح', 'g')
    + st(ST.completion30 == null ? '—' : ST.completion30 + '٪', 'نسبة الدوائر المكتملة (30 يومًا)', ST.completion30 != null && ST.completion30 < 50 ? 'w' : 'g', 'من الدوائر التي انتهت خلال 30 يومًا')
    + st(ST.done30, 'مقايضة مكتملة (30 يومًا)') + st(ST.avg_hours == null ? '—' : ST.avg_hours + ' س', 'متوسط مدة إتمام الدائرة') + st(ST.rating_avg ? (Math.round(ST.rating_avg * 10) / 10) + ' ★' : '—', `متوسط التقييم (${ST.ratings})`)
    + st(ST.reports_open, 'عرض ظاهر عليه بلاغات', ST.reports_open ? 'w' : '') + st(ST.warns, 'استلم ولم يسلّم', ST.warns ? 'w' : '');
  const t = Date.now();
  $('#aCycles').innerHTML = CY.length ? CY.map(c => { const late = c.due - t < 12 * 36e5;
    return `<div class="adm"><div class="ah"><b>${esc(c.names.join(' ← '))}</b><span class="badge ${c.status === 'active' ? 'g' : ''}">${c.status === 'active' ? `سُلّم ${c.delivered} من ${c.size}` : `وافق ${c.accepted} من ${c.size}`}</span></div>
      <span class="note">${c.items.map(esc).join('، ')}</span><span class="note ${late ? 'tr-w' : ''}">${late ? '⚠ ' : ''}تنتهي المهلة خلال ${left(c.due)}${c.status === 'active' ? (c.booked ? ' · الموعد محجوز' : ' · لم يُحجز موعد') : ''}</span></div>`; }).join('')
    : '<div class="empty"><b>لا تبادلات جارية</b>ستظهر هنا الدوائر المقترحة وقيد التسليم.</div>';
  $('#aLog').innerHTML = LG.length ? LG.map(l => `<li><span><b>${esc(l.admin || 'مشرف')}</b> ${ACT[l.action] || esc(l.action)} ${esc(l.detail || '')}</span><small>${ago(l.created_at)}</small></li>`).join('') : '<li class="none">لم تُسجَّل عمليات إدارية بعد.</li>';
}
function renderAdmin(R, P, M, S) {
  const pend = P.filter(p => !p.verified), warn = P.filter(p => p.trust.warn), hid = M.filter(o => o.hidden).length, J = (v) => { try { return JSON.parse(v) || []; } catch { return []; } };
  const items = a => a.map(x => `<span class="chip ro">${icon(x)}${esc(ilabel(x))}</span>`).join('');
  $('#aReports').innerHTML = R.length ? R.map(r => `<div class="adm"><div class="ah"><b>عرض ${esc(r.name)}</b><span class="badge">${r.n} ${r.n === 1 ? 'بلاغ' : 'بلاغات'}</span></div>
      <div class="chips">${items(J(r.has_json))}<span class="arrowl">←</span>${items(J(r.needs_json))}</div><div class="repnote">${esc(String(r.reasons || '').split(' | ').join('، '))}</div>
      <div class="row"><button class="${r.hidden ? 'pri' : 'hot'}" data-adm="hide:${r.id}:${r.hidden ? 0 : 1}">${r.hidden ? 'أظهر العرض' : 'أخفِ العرض'}</button><span class="note">${r.hidden ? 'مخفي الآن عن السوق' : 'ظاهر في السوق'}</span></div></div>`).join('')
    : '<div class="empty"><b>لا بلاغات</b>العروض كلها نظيفة الآن.</div>';
  $('#aPending').innerHTML = pend.length ? pend.map(p => `<div class="adm"><div class="ah"><span style="display:flex;align-items:center;gap:10px">${av(p.name, 'sm')}<b>${esc(p.name)}</b><span class="note">${esc(p.area)}</span></span><span class="note">${p.vouches} من 2 تزكية</span></div>
      <div class="row"><button class="pri" data-adm="verify:${p.id}:1">وثّق الحساب</button>${phoneBtn(p.id)}<button class="ghost" data-adm="ban:${p.id}:1">حظر</button></div></div>`).join('')
    : '<div class="empty"><b>لا أحد بانتظار التوثيق</b>كل الأعضاء موثّقون.</div>';
  const sus = [...S.shared_devices.map(d => `جهاز واحد عليه ${d.count} حسابات: ${esc(d.names)}`), ...S.vouch_rings.map(v => `${esc(v.vouchers.join(' و'))} زكّيا ${v.count} حسابات: ${esc(v.accounts.join('، '))}`)];
  $('#aWarn').innerHTML = (warn.map(p => `<div class="adm"><div class="ah"><span style="display:flex;align-items:center;gap:10px">${av(p.name, 'sm')}<b>${esc(p.name)}</b></span><span class="tr-w">استلم ولم يسلّم</span></div>
      <div class="row"><button class="ghost" data-adm="verify:${p.id}:0">إلغاء التوثيق</button><button class="ghost" data-adm="ban:${p.id}:1">حظر</button></div></div>`).join('')
    + sus.map(t => `<div class="adm"><div class="banner warn" style="margin:0"><span>${t}</span></div></div>`).join('')) || '<div class="empty"><b>لا تحذيرات</b>لا أحد استلم دون أن يسلّم، ولا حسابات مشبوهة.</div>';
}

/* ---------------- اكتشف: الاقتراحات والخريطة والتنبيهات والمحفوظة ---------------- */
let SUGG = null, MAP = null, WATCH = [], SAVED = [], wkind = 'has';
async function loadDiscover() {
  if (!ME) return;
  const [sg, mp, w, sv] = await Promise.allSettled([apiGet('/api/suggestions'), apiGet('/api/map'), apiGet('/api/watches'), apiGet('/api/saved')]);
  if (sg.status === 'fulfilled') SUGG = sg.value; if (mp.status === 'fulfilled') MAP = mp.value; if (w.status === 'fulfilled') WATCH = w.value; if (sv.status === 'fulfilled') SAVED = sv.value;
  if ([sg, mp, w, sv].every(x => x.status === 'rejected')) toast(sg.reason?.message || 'تعذّر التحميل.');
  renderDiscover();
}
const KIND = { both: ['تبادل مباشر محتمل', 'g'], has: ['عنده ما تحتاجه', 'g'], wants: ['يحتاج ما عندك', 'a'] };
function renderDiscover() {
  if (!SUGG) return;
  const lst = a => a.map(x => esc(ilabel(x))).join(' و');
  $('#dSuggN').textContent = SUGG.items.length ? `(${SUGG.items.length})` : '';
  $('#nD').textContent = SUGG.items.filter(x => x.urgent).length || '';
  $('#dSugg').innerHTML = !SUGG.mine ? '<div class="empty"><b>أضف عرضك أولًا</b>نقترح لك الفرص بناءً على ما عندك وما تحتاجه.<br><a class="pri btnl" href="#add">أضف عرضك</a></div>'
    : SUGG.items.length ? `<div class="ogrid">${SUGG.items.map(x => { const k = KIND[x.kind];
      const why = x.kind === 'both' ? `عنده <b>${lst(x.give)}</b> الذي تحتاجه، ويحتاج <b>${lst(x.want)}</b> الذي عندك` : x.kind === 'has' ? `عنده <b>${lst(x.give)}</b> الذي تحتاجه${x.urgent ? '، وهو عاجل لك' : ''}` : `يحتاج <b>${lst(x.want)}</b> الذي عندك`;
      const fair = x.kind === 'both' && x.value.give != null && x.value.want != null ? `<div class="meter" title="ما تأخذه مقابل ما تعطيه"><i style="--g:${Math.round(100 * x.value.give / Math.max(x.value.give, x.value.want, 1))}%"></i><i class="r" style="--g:${Math.round(100 * x.value.want / Math.max(x.value.give, x.value.want, 1))}%"></i></div>` : '';
      return offerCard(x.offer, `<div class="sgtop ${k[1]}"><span class="pill ${k[1] === 'g' ? 'ok' : 'wait'}">${k[0]}</span>${x.urgent ? '<span class="chip ro need" style="padding:0 8px"><span class="u" style="margin:0">عاجل لك</span></span>' : ''}<p>${why}.</p>${fair}</div>`); }).join('')}</div>
      <p class="note" style="margin-top:10px">حين تكتمل حلقة بينكم وبين آخرين، يقترحها التطبيق تلقائيًا في «دوائري». يمكنك حفظ أي عرض لتعود إليه.</p>`
    : '<div class="empty"><b>لا فرص قريبة الآن</b>أضف تنبيهًا ليصلك إشعار فور ظهور ما تحتاجه.</div>';
  $('#dSaved').innerHTML = SAVED.length ? `<div class="ogrid">${SAVED.map(o => offerCard(o)).join('')}</div>` : '<div class="empty"><b>لا عروض محفوظة</b>اضغط علامة الحفظ في أي عرض لتجده هنا.</div>';
  renderWatches(); renderMap();
}
function renderWatches() {
  $$('[data-wk]').forEach(b => b.setAttribute('aria-pressed', b.dataset.wk === wkind));
  $('#wT').placeholder = wkind === 'has' ? 'مثل: حليب أطفال' : 'مثل: طحين (مما عندك)';
  $('#wList').innerHTML = WATCH.map(w => `<li><span><b>${esc(w.term)}</b><small>${w.kind === 'needs' ? 'من يحتاج ما عندي' : 'شيء أحتاجه'}${w.last_hit ? ' · آخر تنبيه ' + ago(w.last_hit) : ''}</small></span><button type="button" class="ghost sm" data-wdel="${w.id}" aria-label="حذف تنبيه ${esc(w.term)}">حذف</button></li>`).join('') || '<li class="none">لا تنبيهات بعد. سنرسل لك إشعارًا حين يُنشر ما تنتظره في منطقة قريبة.</li>';
}
$('#wF').onsubmit = async e => {
  e.preventDefault(); $('#wErr').textContent = '';
  const term = $('#wT').value.trim(); if (term.length < 2) { $('#wErr').textContent = 'اكتب اسم الشيء.'; return $('#wT').focus(); }
  try { WATCH = await api('POST', '/api/watches', { term, kind: wkind }); $('#wT').value = ''; renderWatches(); toast('أُضيف التنبيه'); } catch (er) { $('#wErr').textContent = er.message; }
};
// خريطة تقريبية لقطاع غزة: المناطق فقط، بأعداد العروض. لا أسماء ولا عناوين
const MAPXY = { 'بيت لاهيا': [176, 34, 'l'], 'بيت حانون': [230, 46, 'r'], 'جباليا': [200, 80, 'r'], 'الشاطئ': [126, 108, 'l'], 'مدينة غزة': [170, 116, 'r'], 'تل الهوى': [128, 150, 'l'], 'الشجاعية': [216, 138, 'r'], 'الزيتون': [180, 174, 'r'],
  'النصيرات': [118, 222, 'l'], 'البريج': [158, 232, 'r'], 'الزوايدة': [102, 270, 'l'], 'المغازي': [146, 268, 'r'], 'دير البلح': [96, 308, 'l'], 'خان يونس': [100, 358, 'r'], 'المواصي': [46, 380, 'l'], 'رفح': [62, 428, 'r'] };
function renderMap() {
  if (!MAP) return;
  const by = Object.fromEntries(MAP.areas.map(a => [a.area, a])), mx = Math.max(1, ...MAP.areas.map(a => a.offers)), me = ME?.user.area;
  const dots = Object.entries(MAPXY).map(([n, [x, y, side]]) => { const a = by[n], c = a?.offers || 0, r = c ? 7 + 13 * Math.sqrt(c / mx) : 4;
    return `<g class="mpt ${c ? 'on' : ''} ${n === me ? 'me' : ''}" data-area="${esc(n)}" tabindex="${c ? 0 : -1}" role="button" aria-label="${esc(n)}: ${c} ${c === 1 ? 'عرض' : 'عروض'}${a?.urgent ? `، ${a.urgent} فيها حاجة عاجلة` : ''}"><circle cx="${x}" cy="${y}" r="${r.toFixed(1)}"/>${a?.urgent ? `<circle class="urg" cx="${x}" cy="${y}" r="${(r + 4).toFixed(1)}"/>` : ''}<text x="${(x + (side === 'l' ? -r - 6 : r + 6)).toFixed(1)}" y="${y + 4}" text-anchor="${side === 'l' ? 'end' : 'start'}">${esc(n)}${c ? ` · ${c}` : ''}</text></g>`; }).join('');
  const top = MAP.areas.filter(a => a.offers).sort((a, b) => b.offers - a.offers).slice(0, 4);
  $('#dMap').innerHTML = `<svg class="gmap" viewBox="-20 0 320 460" style="direction:ltr" role="img" aria-label="خريطة تقريبية لعدد العروض في كل منطقة"><path class="strip" d="M168 14 L252 40 L246 96 L230 156 L196 216 L168 282 L132 356 L98 422 L74 452 L26 446 L28 400 L54 336 L80 268 L96 204 L104 140 L126 72 Z"/>${dots}</svg>
    <div class="mlegend"><span><i class="lg1"></i>حجم الدائرة = عدد العروض</span><span><i class="lg2"></i>فيها حاجة عاجلة</span><span><i class="lg3"></i>منطقتك</span></div>
    ${top.length ? `<ul class="mtop">${top.map(a => `<li><button type="button" data-area="${esc(a.area)}"><b>${esc(a.area)}</b><span>${a.offers} ${a.offers === 1 ? 'عرض' : 'عروض'}${a.items.length ? ' · ' + a.items.map(esc).join('، ') : ''}</span></button></li>`).join('')}</ul>` : '<p class="note">لا عروض مفتوحة الآن.</p>'}
    <p class="note" style="margin:8px 0 0">تظهر المنطقة فقط، لا عنوان أحد ولا موقعه. اضغط منطقة لترى عروضها في السوق.</p>`;
}

/* ---------------- مساعد العرض: نصائح فورية وفهم مبسّط دون اتصال بالذكاء الاصطناعي ---------------- */
function localParse(text) {
  // فهم مبسّط للعامية: «عندي …» تبدأ قائمة ما عندك، و«بدي/أحتاج …» تبدأ قائمة ما تحتاجه، والفاصلة و«و» تفصل الأشياء
  const NEED = new Set(['بدي', 'بدنا', 'احتاج', 'أحتاج', 'نحتاج', 'محتاج', 'محتاجة', 'محتاجين', 'بحاجة', 'ناقصني', 'ناقصنا', 'نفسي', 'اريد', 'أريد', 'نريد', 'بدو', 'بدها', 'مطلوب', 'ابغى', 'أبغى']);
  const HAS = new Set(['عندي', 'عندنا', 'معي', 'معنا', 'فائض', 'زايد', 'زيادة', 'اعطي', 'أعطي', 'ببدل', 'بقايض', 'متوفر']);
  const KEEPW = new Set(['وقود', 'ورق', 'وجبة', 'وجبات', 'وسادة', 'وسائد', 'ولاعة', 'وعاء']);
  const FILL = /^(لل|ل|في|من|على|شي|شيء|اشي|إشي|كمان|ايضا|أيضا|أيضًا|يا|الله|بس|حوالي|تقريبا|تقريبًا|للبيت|للعيلة|للعائلة)$/;
  const UW = /^(ب?(كيس|كيسين|اكياس|أكياس|شوال|علبة|علبه|علبتين|علب|كيلو|كيلوين|كيلوات|لتر|لترين|ليتر|عبوة|عبوه|عبوتين|عبوات|كرتونة|كرتونه|قطعة|قطعه|قطعتين|قطع|حبة|حبه|حبتين|حبات|ربطة|ربطه|ربطتين|جرة|جره|جرتين|اسطوانة|قلم|قلمين|زوج|زوجين|شوية|شويه|كمية))$/;
  const out = { has: [], needs: [] }; let mode = 'has', cur = [];
  const push = () => {
    if (!cur.length) return; const chunk = cur.join(' '); cur = [];
    const g = MX()?.inferQty(chunk) || null, words = chunk.replace(/[0-9٠-٩]+([.,][0-9]+)?/g, ' ').split(/\s+/).filter(w => w && !UW.test(w) && !FILL.test(w));
    const extra = words.filter(w => /^لل./.test(w)).map(w => w.slice(2)), base = words.filter(w => !/^لل./.test(w));
    // «دوا للضغط» = دواء ضغط، و«حليب للبيبي» = حليب أطفال
    for (const e of extra) base.push(/^(بيبي|رضيع|اطفال|أطفال|اولاد|أولاد|صغار)$/.test(e) ? 'أطفال' : e);
    const name = base.join(' ').slice(0, 40); if (name.length < 2) return;
    const item = { t: name, q: g?.q || 1, unit: g?.unit || '' };
    if (mode === 'needs') { item.u = !!MX()?.isUrgent(name); out.needs.push(item); } else out.has.push(item);
  };
  for (let w of String(text).replace(/([،,.!؟?\n])/g, ' $1 ').split(/\s+/).filter(Boolean)) {
    if (/^[،,.!؟?\n]$/.test(w)) { push(); continue; }
    let conj = false;
    if (w === 'و') { push(); continue; }
    if (/^و[0-9٠-٩]/.test(w)) { w = w.slice(1); conj = true; }
    else if (/^و../.test(w) && !KEEPW.has(w)) { const r = w.slice(1); if (NEED.has(r) || HAS.has(r) || r.length >= 2) { w = r; conj = true; } }
    if (NEED.has(w)) { push(); mode = 'needs'; continue; }
    if (HAS.has(w)) { push(); mode = 'has'; continue; }
    if (/^(او|أو)$/.test(w)) { push(); continue; }
    if (conj) push();
    cur.push(w);
  }
  push();
  return out;
}
function closestNames(t) {
  if (!PRICES?.list || !MX()) return [];
  const k = MX().norm(t).split(' ');
  return PRICES.list.filter(p => { const n = MX().norm(p.name).split(' '); return n.some(w => k.some(x => x.length > 2 && (w.startsWith(x) || x.startsWith(w)))); }).slice(0, 3).map(p => p.name);
}
function assist() {
  const T = [], all = [...draft.has.map(x => ['has', x]), ...draft.needs.map(x => ['needs', x])];
  const say = $('#fSay').value;
  if (/\d{7,}|واتس|whats|@|فيسبوك|تلغرام|telegram/i.test(say)) T.push(['w', 'لا تكتب رقمك أو حساباتك في العرض. التواصل يتم داخل الدائرة فقط، حفاظًا على سلامتك.']);
  if (!all.length && say.trim().length > 6) T.push(['i', 'اضغط «افهم كلامي» لأحوّل كلامك إلى قائمتين، ثم راجعهما.']);
  for (const [k, x] of all) {
    const v = val({ ...x, _live: 1 });
    if (v == null) { const c = closestNames(x.t); T.push(['a', `لا نعرف قيمة «${esc(x.t)}» بعد${c.length ? `. هل تقصد: ${c.map(n => `<button type="button" class="linkb" data-rename="${k}|${esc(x.t)}|${esc(n)}">${esc(n)}</button>`).join(' أو ')}؟` : '. يمكن نشره، لكن ميزان العدل سيكون تقريبيًا.'}`]); }
    else if (!x.unit && (+x.q || 1) === 1 && !MX()?.inferQty(x.t)) T.push(['i', `كم «${esc(x.t)}»؟ حدّد الكمية والوحدة ليُحسب العدل بدقة.`]);
    if (k === 'needs' && !x.u && MX()?.isUrgent(x.t)) T.push(['a', `«${esc(x.t)}» يبدو حاجة عاجلة. <button type="button" class="linkb" data-urgfix="${esc(x.t)}">علّمه «عاجل»</button> لتُقدَّم دوائره أولًا.`]);
  }
  const sum = a => { const v = a.map(x => val({ ...x, _live: 1 })); return v.some(z => z == null) ? null : v.reduce((p, z) => p + z, 0); };
  const H = sum(draft.has), N = sum(draft.needs);
  if (H && N && N > H * 2) T.push(['a', `ما تحتاجه (${sh(N)}) أكبر بكثير مما عندك (${sh(H)}). قد يصعب إيجاد دائرة عادلة؛ أضف شيئًا آخر أو قلّل الكمية.`]);
  if (H && N && H > N * 2.5) T.push(['i', `ما عندك (${sh(H)}) أكثر بكثير مما تحتاجه. يمكنك إضافة حاجة أخرى، أو إبقاء الباقي لعرض ثانٍ.`]);
  const cats = [...new Set(all.map(([, x]) => catOf(x)[3]))].filter(c => c !== 'أخرى');
  if (cats.length) T.push(['c', `التصنيف: ${cats.join('، ')}`]);
  $('#assist').innerHTML = T.length ? `<b class="ah">مساعد العرض</b><ul>${T.map(([k, t]) => `<li class="${k}">${t}</li>`).join('')}</ul>` : '';
}
function fillCatalog() {
  if (!PRICES?.list || $('#catalog').options.length) return;
  $('#catalog').innerHTML = PRICES.list.map(p => `<option value="${esc(p.name)}">`).join('');
}

/* ---------------- الإشعارات الفورية ---------------- */
async function enablePush() {
  try {
    if (await Notification.requestPermission() !== 'granted') return toast('لم تُفعَّل الإشعارات. يمكنك تفعيلها من إعدادات المتصفح.');
    const reg = await navigator.serviceWorker.ready, k = ME.pushKey.replace(/-/g, '+').replace(/_/g, '/');
    const key = Uint8Array.from(atob(k + '='.repeat((4 - k.length % 4) % 4)), ch => ch.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await api('POST', '/api/push/subscribe', sub.toJSON()); toast('فُعّلت الإشعارات الفورية'); render();
  } catch (e) { toast('تعذّر تفعيل الإشعارات على هذا الجهاز.'); }
}

/* ---------------- الحجز ---------------- */
let PL = null;
const SLOTS = () => meta?.slots || [];
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const slotOk = (date, t) => !PL || `${date} ${t}` > PL.nowPlus;
const taken = (date, t, p) => PL?.taken.includes(`${date}|${t}|${p}`);
async function openBook(cid) {
  const c = CYC.find(x => x.id === cid); if (!c) return;
  try { PL = await api('GET', `/api/cycles/${cid}/places`); const [d, t] = PL.now.split(' '), [H, M] = t.split(':').map(Number), m = H * 60 + M + 60; PL.nowPlus = `${d} ${pad(m / 60 | 0)}:${pad(m % 60)}`; }
  catch (e) { return toast(e.message); }
  const b = c.booking || {}; bk = { id: cid, date: b.date || null, time: b.time || null, place: b.place || null, note: b.note || '' }; go('book');
}
function renderBook() {
  const c = CYC.find(x => x.id === bk.id); if (!c || !PL) return;
  $('#bkSum').innerHTML = c.edges.map(e => `${esc(c.members[e.pos].user.name)} ← ${esc(c.members[(e.pos + 1) % c.size].user.name)}: <b>${esc(e.item)}</b>`).join('<br>');
  const base = new Date(PL.now.slice(0, 10) + 'T00:00'); let ds = '';
  for (let i = 0; i < 14; i++) {
    const x = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i), v = iso(x);
    ds += `<button class="day" data-day="${v}" aria-pressed="${bk.date === v}" aria-label="${esc(fmtDate(v))}"><small>${i === 0 ? 'اليوم' : i === 1 ? 'غدًا' : esc(x.toLocaleDateString(LOC, { weekday: 'short' }))}</small><b>${x.getDate()}</b><small>${esc(x.toLocaleDateString(LOC, { month: 'short' }))}</small></button>`;
  }
  $('#days').innerHTML = ds;
  const grp = (lab, a) => `<div class="slotg">${lab}</div><div class="slots">${a.map(t => { const off = !bk.date || !slotOk(bk.date, t) || (bk.place && taken(bk.date, t, bk.place));
    return `<button class="slot" data-slot="${t}" aria-pressed="${bk.time === t}" ${off ? 'disabled' : ''} aria-label="${fmtTime(t)}">${t}</button>`; }).join('')}</div>`;
  $('#slots').innerHTML = bk.date ? grp('صباحًا', SLOTS().filter(t => t < '12:00')) + grp('ظهرًا وبعد الظهر', SLOTS().filter(t => t >= '12:00')) : '<p class="note">اختر اليوم أولًا.</p>';
  $('#places').innerHTML = PL.places.map(p => { const off = bk.date && bk.time && taken(bk.date, bk.time, p.name);
    return `<button class="place" data-place="${esc(p.name)}" aria-pressed="${bk.place === p.name}" ${off ? 'disabled' : ''}><i></i><span>${esc(p.name)}<small>${off ? 'محجوز في هذا الوقت' : esc(p.hint)}</small></span></button>`; }).join('');
  $('#bkNote').value = bk.note || '';
  const ready = bk.date && bk.time && bk.place; $('#toConfirm').disabled = !ready;
  $('#bkPick').textContent = ready ? `${fmtDate(bk.date)}، ${fmtTime(bk.time)}` : !bk.date ? 'اختر اليوم' : !bk.time ? 'اختر الوقت' : 'اختر المكان';
}
$('#bkNote').oninput = e => bk.note = e.target.value;
$('#toConfirm').onclick = () => go('confirm');
function ticket(c, b, ref) {
  return `<div class="ticket"><div class="top"><small>موعد التبادل</small><b>${esc(fmtDate(b.date))}</b><span>${esc(fmtTime(b.time))}</span></div><div class="tear"></div>
  <div class="rows"><div><span>المكان</span><b>${esc(b.place)}</b></div><div><span>المشاركون</span><b>${c.members.map(m => esc(m.user.name)).join('، ')}</b></div>
  <div><span>التبادل</span><b>${c.edges.map(e => `${esc(c.members[e.pos].user.name)} ← ${esc(c.members[(e.pos + 1) % c.size].user.name)}: ${esc(e.item)}`).join('<br>')}</b></div>
  ${b.note ? `<div><span>ملاحظة</span><b>${esc(b.note)}</b></div>` : ''}${ref ? `<div><span>رقم الموعد</span><b class="ref">${esc(ref)}</b></div>` : ''}</div></div>`;
}
function renderConfirm() {
  const c = CYC.find(x => x.id === bk.id); if (!c || !bk.date || !bk.time || !bk.place) return go('book');
  $('#cfErr').textContent = '';
  $('#cfBody').innerHTML = ticket(c, bk) + `<h3 class="lbl">قبل الموعد</h3><ul class="checks"><li>يتأكد الموعد حين يوافق عليه كل الأعضاء.</li><li>أحضر الغرض الذي ستعطيه كاملًا.</li><li>لا تعطِ رمز استلامك لأحد قبل أن تستلم غرضك بيدك.</li></ul>`;
}
$('#bkConfirm').onclick = async () => {
  const b = $('#bkConfirm'); b.disabled = true; $('#cfErr').textContent = '';
  try { const c = await api('POST', `/api/cycles/${bk.id}/booking`, { date: bk.date, time: bk.time, place: bk.place, note: bk.note });
    lastBk = c; await refresh(); go('done'); }
  catch (e) { $('#cfErr').textContent = e.message; }
  b.disabled = false;
};
function renderDone() {
  const c = lastBk, b = c.booking;
  $('#doneBody').innerHTML = `<svg class="okmark" viewBox="0 0 110 110" aria-hidden="true"><circle cx="55" cy="55" r="48" fill="none" stroke="var(--green)" stroke-width="6"/><path d="M34 57l14 14 28-30" fill="none" stroke="var(--green)" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>
  <h2>أُرسل الموعد</h2><p class="sub" style="margin-inline:auto">أرسلنا الموعد لأعضاء الدائرة بإشعار. يتأكد حين يوافقون جميعًا.</p><div style="text-align:start">${ticket(c, b, b.ref)}</div>
  <div class="row" style="margin-top:22px;justify-content:center"><button class="pri" data-goto="circles">عرض الدائرة</button><button class="ghost" data-goto="home">الرئيسية</button></div>`;
}

/* ---------------- الاهتزاز ---------------- */
const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };

/* ---------------- الوضع الليلي ---------------- */
// كل ضغطة تقلب المظهر إلى عكس الظاهر الآن. نضبط color-scheme مباشرة على الصفحة
// فلا تُلغيه إعدادات الصفحة المحيطة (مثل عارض Claude الذي يضبط data-theme بنفسه)
let theme = LS.get('daira-theme', 'dark'); // الوضع الليلي أول ما يُفتح التطبيق، حتى يختار المستخدم غيره
const sysDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
const isDark = () => theme === 'dark' || (theme === 'auto' && (document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : sysDark()));
function applyTheme() {
  const root = document.documentElement;
  if (theme === 'auto') { root.style.colorScheme = ''; if (root.dataset.dt) { delete root.dataset.theme; delete root.dataset.dt; } }
  else { root.style.colorScheme = theme; root.dataset.theme = theme; root.dataset.dt = '1'; }
  const dark = isDark();
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0b110d' : '#1d6a3d');
  $('#themeB').setAttribute('aria-label', dark ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي');
  $('#themeB').innerHTML = dark ? '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
    : '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>';
}
$('#themeB').onclick = () => { theme = isDark() ? 'light' : 'dark'; LS.set('daira-theme', theme); applyTheme(); buzz(8); toast(theme === 'dark' ? 'الوضع الليلي' : 'الوضع النهاري'); };
// إن ضبطت الصفحة المحيطة data-theme من جديد، نعيد اختيار المستخدم
new MutationObserver(() => { if (theme !== 'auto' && document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme; })
  .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
applyTheme();

/* ---------------- أيقونات السلع ---------------- */
const CATS = [
  ['#d4313d', ['دواء', 'ادويه', 'انسولين', 'ضغط', 'سكري', 'بخاخ', 'شاش', 'مضاد', 'مستلزمات طبيه'], '<path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7z" fill="currentColor" stroke="none"/>', 'أدوية'],
  ['#c2569b', ['حليب اطفال', 'حليب رضع', 'حفاض', 'رضع', 'بيبي'], '<path d="M9 3h6M10 3v3l-2 3v11h8V9l-2-3V3M8 13h8"/>', 'أطفال'],
  ['#b7791f', ['طحين', 'سكر', 'ارز', 'عدس', 'زيت', 'فول', 'حمص', 'تونه', 'معلبات', 'معكرونه', 'خبز', 'شاي', 'قهوه', 'ملح', 'بندوره', 'بصل', 'خضار', 'لحم', 'دجاج', 'جبنه', 'بسكويت'], '<path d="M7 7c0-2 2-4 5-4s5 2 5 4l1 13H6z"/><path d="M9 7h6"/>', 'طعام'],
  ['#2b6cb0', ['بطانيه', 'فرشه', 'خيمه', 'شادر', 'ملابس', 'جاكيت', 'حذاء'], '<path d="M3 7l4-3 2 2h6l2-2 4 3-3 3v10H6V10z"/>', 'ملابس وأغطية'],
  ['#d69e2e', ['غاز', 'حطب', 'فحم', 'بطاريه', 'باور', 'شمسي', 'سولار', 'بنزين'], '<path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 3 3 0-2 0-4 0-6z"/>', 'طاقة ووقود'],
  ['#319795', ['صابون', 'شامبو', 'فوط', 'معجون', 'منظف'], '<path d="M12 3c3 4 6 7 6 11a6 6 0 0 1-12 0c0-4 3-7 6-11z"/>', 'نظافة'],
];
const OTHER = ['#5e6f63', [], '<rect x="5" y="7" width="14" height="12" rx="2"/><path d="M9 7V5h6v2"/>', 'أخرى'];
function catIdx(x) { const n = MX() ? MX().norm(x.c || x.t) : String(x.c || x.t); return CATS.findIndex(([, words]) => words.some(w => n.includes(MX() ? MX().norm(w) : w))); }
const catOf = x => CATS[catIdx(x)] || OTHER;
function icon(x) {
  const c = catOf(x);
  return `<span class="ico" style="background:color-mix(in srgb,${c[0]} 15%,transparent);color:${c[0]}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${c[2]}</svg></span>`;
}

/* ---------------- مستويات الثقة والشارات ---------------- */
const LEVELS = [[0, 'جار جديد'], [1, 'جار موثوق'], [5, 'سند الحي'], [15, 'ركن الحي']];
function level(t) {
  let i = 0; LEVELS.forEach((l, k) => { if (t.gave >= l[0]) i = k; });
  const next = LEVELS[i + 1];
  return { i, name: LEVELS[i][1], next: next && next[1], need: next ? next[0] - t.gave : 0, prog: next ? (t.gave - LEVELS[i][0]) / (next[0] - LEVELS[i][0]) : 1 };
}
// الشارات مبنية على بيانات حقيقية: التسليمات المؤكدة، والتوثيق، وتقييمات من سلّموا واستلموا فعلًا
const badgesOf = (u) => [['أول مقايضة', u.trust.gave >= 1], ['5 مقايضات', u.trust.gave >= 5], ['10 مقايضات', u.trust.gave >= 10], ['حساب موثّق', u.verified],
  ['لا تأخير', u.trust.gave >= 1 && !u.trust.warn && !u.trust.open], ['محبوب الحي: 4.5★ من 3 تقييمات فأكثر', (u.rating?.n || 0) >= 3 && u.rating.avg >= 4.5]];
function pring(prog, size = 64, col = 'var(--green)') {
  const r = size / 2 - 6, C = 2 * Math.PI * r;
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--line)" stroke-width="7"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - Math.max(0.03, Math.min(1, prog)))}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
}

/* ---------------- رئيسية البطاقات ---------------- */
function renderBento() {
  const u = ME.user, lv = level(u.trust), act = CYC.filter(c => c.status === 'active'), pro = CYC.filter(c => c.status === 'proposed');
  const up = act.filter(c => c.booking).sort((a, b) => (a.booking.date + a.booking.time).localeCompare(b.booking.date + b.booking.time))[0];
  const openOffers = ME.offers.filter(o => o.status === 'open' && !o.expired).length;
  const HR = '<svg class="hring" viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="64" fill="none" stroke="rgb(255 255 255/.18)" stroke-width="14"/><circle cx="100" cy="100" r="64" fill="none" stroke="rgb(255 255 255/.55)" stroke-width="3" stroke-dasharray="4 10" stroke-linecap="round"/><circle cx="100" cy="36" r="15" fill="#ff7b86"/><circle cx="155.4" cy="132" r="15" fill="#fff" fill-opacity=".9"/><circle cx="44.6" cy="132" r="15" fill="#f0b84a"/></svg>';
  let H = `<div class="tile hero wide">${HR}<small>أهلًا</small><h2>${esc(u.name)}</h2><small>أعطِ ما عندك، وخذ ما تحتاجه.</small><span class="lvl">${esc(lv.name)}${u.verified ? ' · موثّق' : ''}</span></div>`;
  // أهم دائرة الآن: التي تنتظر موافقتك، ثم التي قيد التسليم
  const top = pro.find(c => !c.members.find(m => m.me)?.accepted) || act[0] || pro[0];
  if (top) { const i = top.members.findIndex(m => m.me), mine = top.status === 'proposed' && !top.members[i].accepted;
    H += `<button class="tile ctile wide ${top.status === 'active' ? 'act' : ''}" data-goto="circles"><span class="mring">${ring(top, true)}</span><span><small>${mine ? 'دائرة بانتظار موافقتك' : top.status === 'active' ? 'دائرة قيد التسليم' : 'بانتظار بقية الأعضاء'}</small><b class="t">${sizeName(top)}</b><small>تعطي ${esc(edgeOf(top, i)?.item || '')}، وتأخذ ${esc(getOf(top, i)?.item || '')}</small></span></button>`; }
  if (up) { const b = up.booking, x = new Date(b.date + 'T00:00');
    H += `<button class="tile appt wide" data-goto="circles"><span class="arrow">‹</span><small>${b.confirmed ? 'موعدك القادم' : 'موعد مقترح بانتظار الموافقة'}</small><b class="big">${x.getDate()} ${esc(x.toLocaleDateString(LOC, { month: 'long' }))}</b><span>${esc(fmtTime(b.time))}، ${esc(b.place)}</span><small>مع ${up.members.filter(m => !m.me).map(m => esc(m.user.name)).join('، ')}</small></button>`; }
  H += `<button class="tile" data-goto="circles"><span class="arrow">‹</span><small>دوائري</small><b class="big">${act.length + pro.length}</b><small>${pro.length ? `${pro.length} بانتظار موافقتك` : act.length ? 'قيد التسليم' : 'لا دوائر الآن'}</small></button>`;
  H += `<button class="tile" data-goto="trust"><small>الثقة</small><div class="tring">${pring(lv.prog, 58)}<span><b>${u.trust.gave}</b> تسليم<br><small>${lv.next ? `${lv.need} حتى «${esc(lv.next)}»` : 'أعلى مستوى'}</small></span></div></button>`;
  H += `<a class="tile addt" href="#add"><small>${openOffers ? `${openOffers} عرض مفتوح` : 'لا عروض لك بعد'}</small><b class="big">+ أضف عرضًا</b></a>`;
  H += `<a class="tile" href="#prices"><span class="arrow">‹</span><small>الأسعار</small><b class="big" style="font-size:22px">جدول الأسعار</b><small>${PRICES?.initial ? 'قيم ابتدائية' : PRICES?.updated_at ? 'حُدّث ' + ago(PRICES.updated_at) : ''}</small></a>`;
  // شريط أسعار متحرك بعرض البطاقات، نسختان متتاليتان ليدور بلا انقطاع
  const tk = (PRICES?.list || []).filter(p => p.price > 0).slice(0, 14).map(p => `<span><b>${esc(p.name)}</b> ${p.price} ₪<small>/${esc(p.unit)}</small></span>`).join('');
  if (tk) H += `<a class="tile ticker wide" href="#prices" aria-label="جدول الأسعار"><small class="tkh">أسعار اليوم</small><div class="tkv"><div class="tkt">${tk}${tk.replace(/<span>/g, '<span aria-hidden="true">')}</div></div></a>`;
  else if (!PRICES) apiGet('/api/prices').then(p => { PRICES = p; renderBento(); }).catch(() => {});
  $('#bento').innerHTML = H;
}

/* ---------------- قصص الحي ---------------- */
let seenStories = new Set(LS.get('daira-seen', [])), sIdx = 0, sTimer = null;
function renderStories() {
  $('#stories').innerHTML = STORIES.map((st, i) => `<button class="story-b ${seenStories.has(st.id) ? 'seen' : ''}" data-story="${i}"><span class="ring"><span>${st.size}</span></span>${esc(st.areas[0] || 'الحي')}<small class="note">${ago(st.at)}</small></button>`).join('');
}
function openStory(i) {
  if (!STORIES[i]) return closeStory();
  sIdx = i; const st = STORIES[i]; seenStories.add(st.id); LS.set('daira-seen', [...seenStories].slice(-100));
  $('#sBars').innerHTML = STORIES.map((_, k) => `<i class="${k < i ? 'done' : k === i ? 'on' : ''}"><b></b></i>`).join('');
  const names = Array.from({ length: st.size }, (_, k) => '•');
  $('#sBody').innerHTML = `<div style="width:170px;margin:0 auto;filter:drop-shadow(0 10px 20px rgb(0 0 0/.3))">${ringStory(st.size)}</div><h3>اكتملت دائرة من ${st.size === 2 ? 'شخصين' : st.size === 3 ? 'ثلاثة أشخاص' : 'أربعة أشخاص'}</h3><p>في ${esc(st.areas.join(' و'))}، ${ago(st.at)}</p><div class="chips">${st.items.map(t => `<span class="chip ro">${icon({ t })}${esc(t)}</span>`).join('')}</div>`;
  $('#storyV').hidden = false; void names;
  clearTimeout(sTimer); sTimer = setTimeout(() => openStory(sIdx + 1), 5000);
}
function ringStory(n) {
  const R = 60, C = 80; let s = `<svg viewBox="0 0 160 160"><circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="rgb(255 255 255/.85)" stroke-width="5"/>`;
  for (let k = 0; k < n; k++) { const a = -Math.PI / 2 + k * 2 * Math.PI / n; s += `<circle cx="${C + R * Math.cos(a)}" cy="${C + R * Math.sin(a)}" r="15" fill="#fff"/><circle cx="${C + R * Math.cos(a)}" cy="${C + R * Math.sin(a)}" r="9" fill="var(--red)"/>`; }
  return s + '</svg>';
}
function closeStory() { clearTimeout(sTimer); $('#storyV').hidden = true; renderStories(); }
$('#sClose').onclick = closeStory; $('#sNext').onclick = () => openStory(sIdx + 1); $('#sPrev').onclick = () => openStory(Math.max(0, sIdx - 1));
addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('g[data-area]')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); return; } if (e.key === 'Escape' && !$('#reveal').hidden) return closeReveal(''); if ($('#storyV').hidden) return; if (e.key === 'Escape') closeStory(); if (e.key === 'ArrowLeft') openStory(sIdx + 1); if (e.key === 'ArrowRight') openStory(Math.max(0, sIdx - 1)); });

/* ---------------- الاحتفال عند اكتمال الدائرة ---------------- */
function checkCelebrate() {
  const prev = LS.get('daira-st', null), cur = {};
  CYC.forEach(c => cur[c.id] = c.status);
  if (prev) { const c = CYC.find(x => x.status === 'done' && prev[x.id] && prev[x.id] !== 'done'); if (c) celebrate(c); }
  LS.set('daira-st', cur);
}
function celebrate(c) {
  buzz([30, 60, 30, 60, 80]);
  const el = $('#celebrate');
  el.innerHTML = `<div class="cbox"><svg width="130" height="130" viewBox="0 0 160 160" aria-hidden="true"><circle class="rg" cx="80" cy="80" r="70" fill="none" stroke="var(--green)" stroke-width="10" stroke-linecap="round" transform="rotate(-90 80 80)"/>${Array.from({ length: c.size }, (_, k) => { const a = -Math.PI / 2 + k * 2 * Math.PI / c.size; return `<circle cx="${80 + 70 * Math.cos(a)}" cy="${80 + 70 * Math.sin(a)}" r="13" fill="var(--red)" stroke="var(--paper)" stroke-width="4"/>`; }).join('')}<path d="M55 82l17 17 33-36" fill="none" stroke="var(--green)" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <h2>اكتملت الدائرة!</h2><p class="sub" style="margin:0 auto 16px">${c.members.map(m => esc(m.user.name)).join(' و')} أخذ كلٌّ منهم ما يحتاجه. أُضيفت المقايضة إلى سجل ثقتك.</p><button class="pri" style="width:100%" id="celebOk">رائع</button></div>`;
  el.hidden = false; $('#celebOk').onclick = () => { el.hidden = true; }; confetti();
}
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cv = $('#confetti'), x = cv.getContext('2d'), W = cv.width = innerWidth * devicePixelRatio, H = cv.height = innerHeight * devicePixelRatio;
  const cols = ['#22804c', '#d4313d', '#7ad9a2', '#f6c343', '#ffffff', '#e8505a'];
  const P = Array.from({ length: 160 }, () => ({ x: W / 2 + (Math.random() - .5) * W * .3, y: H * .45, vx: (Math.random() - .5) * 22 * devicePixelRatio, vy: (-Math.random() * 22 - 8) * devicePixelRatio, r: Math.random() * 6.28, vr: (Math.random() - .5) * .3, w: (6 + Math.random() * 6) * devicePixelRatio, h: (10 + Math.random() * 8) * devicePixelRatio, c: cols[Math.random() * cols.length | 0] }));
  const t0 = performance.now();
  (function f(t) {
    x.clearRect(0, 0, W, H);
    for (const p of P) { p.vy += .55 * devicePixelRatio; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += p.vr; x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.fillStyle = p.c; x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); x.restore(); }
    if (t - t0 < 3200) requestAnimationFrame(f); else x.clearRect(0, 0, W, H);
  })(t0);
}

/* ---------------- رمز QR: العرض والمسح ---------------- */
function showQR(code, to) {
  $('#qrBody').innerHTML = `<h3 class="lbl" style="margin-top:6px;text-align:center">أرِ هذا الرمز لـ${esc(to)}<br><small class="note">فقط بعد أن تستلم غرضك بيدك</small></h3><div class="qrbig">${window.DAIRA_QR ? window.DAIRA_QR('DAIRA:' + code) : ''}</div><p class="qrcode-t">${esc(code.slice(0, 4))}-${esc(code.slice(4))}</p><p class="note" style="text-align:center">ارفع إضاءة الشاشة إن لم يُقرأ الرمز.</p>`;
  $('#qrD').showModal(); buzz(10);
}
let scanStream = null, scanTimer = null, scanTarget = null;
const parseQR = v => { const m = String(v || '').trim().toUpperCase().match(/^DAIRA:([A-Z0-9]{8})$/); return m && m[1]; };
function scanDone(code) {
  stopScan(); $('#scanD').close();
  const [cid, pos] = scanTarget.split('|'), inp = document.getElementById('cf' + cid + pos);
  if (inp) { inp.value = code.slice(0, 4) + '-' + code.slice(4); buzz([15, 30, 15]); document.querySelector(`[data-act=deliver][data-c="${cid}"][data-pos="${pos}"]`)?.click(); }
}
async function startScan(target) {
  scanTarget = target; $('#scanD').showModal();
  const S = $('#scanS'), V = $('#scanV');
  if (!('BarcodeDetector' in window)) { S.textContent = 'جهازك لا يدعم المسح بالكاميرا. التقط صورة للرمز أو اكتبه يدويًا.'; V.parentElement.hidden = true; return; }
  V.parentElement.hidden = false;
  try {
    const det = new BarcodeDetector({ formats: ['qr_code'] });
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    V.srcObject = scanStream; await V.play(); S.textContent = 'وجّه الكاميرا نحو الرمز على جوال المستلم.';
    const tick = async () => { try { const r = await det.detect(V); const code = r.map(x => parseQR(x.rawValue)).find(Boolean); if (code) return scanDone(code); } catch {} scanTimer = setTimeout(tick, 250); };
    tick();
  } catch { V.parentElement.hidden = true; S.textContent = 'لم نتمكن من فتح الكاميرا. التقط صورة للرمز أو اكتبه يدويًا.'; }
}
function stopScan() { clearTimeout(scanTimer); scanStream?.getTracks().forEach(t => t.stop()); scanStream = null; }
$('#scanD').addEventListener('close', stopScan);
$('#scanF').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const det = new BarcodeDetector({ formats: ['qr_code'] }), img = await createImageBitmap(f), r = await det.detect(img), code = r.map(x => parseQR(x.rawValue)).find(Boolean);
    if (code) scanDone(code); else $('#scanS').textContent = 'لم نجد رمزًا في الصورة. حاول مرة أخرى بإضاءة أفضل.'; }
  catch { $('#scanS').textContent = 'جهازك لا يدعم قراءة الرمز من الصور. اكتب الرمز يدويًا.'; }
};

/* ---------------- السحب لإغلاق النوافذ المنزلقة ---------------- */
function dragClose(handle, panel, close) {
  let y0 = null, dy = 0;
  handle.addEventListener('pointerdown', e => { y0 = e.clientY; dy = 0; handle.setPointerCapture(e.pointerId); panel.style.transition = 'none'; });
  handle.addEventListener('pointermove', e => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); panel.style.transform = `translateY(${dy}px)`; });
  const end = () => { if (y0 === null) return; y0 = null; panel.style.transition = 'transform .2s'; panel.style.transform = ''; if (dy > 110) close(); };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
}
$$('.page.sheet').forEach(p => dragClose(p.querySelector('.grab'), p, () => history.back()));
$$('dialog.sheetd').forEach(d => dragClose(d.querySelector('.grab'), d, () => d.close()));

/* ---------------- السحب للتحديث ---------------- */
let ptrY = null, ptrD = 0;
addEventListener('touchstart', e => { if (scrollY <= 0 && token && !document.body.classList.contains('flow') && $('#storyV').hidden) { ptrY = e.touches[0].clientY; ptrD = 0; } }, { passive: true });
addEventListener('touchmove', e => { if (ptrY === null) return; ptrD = Math.max(0, e.touches[0].clientY - ptrY); $('#ptr').style.transform = `translate(-50%,${Math.min(ptrD, 120) - 100}px) rotate(${ptrD * 3}deg)`; }, { passive: true });
addEventListener('touchend', async () => {
  if (ptrY === null) return; const doIt = ptrD > 90; ptrY = null;
  if (doIt) { $('#ptr').classList.add('spin'); $('#ptr').style.transform = 'translate(-50%,24px)'; buzz(10); await refresh(); }
  $('#ptr').classList.remove('spin'); $('#ptr').style.transform = '';
});

/* ---------------- البدء ---------------- */
window.dairaRefresh = () => refresh();
window.dairaToast = toast;
if ('serviceWorker' in navigator && !window.DAIRA_DEMO) navigator.serviceWorker.register('/sw.js').catch(() => {});
netState(); drawDraft();
if (meta) fillAreas();
route();
apiGet('/api/meta').then(m => { meta = m; fillAreas(); }).catch(() => {});
refresh();
})();
