// منطق المطابقة واكتشاف دوائر التبادل
'use strict';

// المناطق مقسومة إلى أربعة أقاليم. لا تُقترح دائرة تمتد على أكثر من إقليمين متجاورين.
const AREAS = {
  'بيت حانون': 0, 'بيت لاهيا': 0, 'جباليا': 0,
  'مدينة غزة': 1, 'الشاطئ': 1, 'الشجاعية': 1, 'الزيتون': 1, 'تل الهوى': 1,
  'النصيرات': 2, 'البريج': 2, 'المغازي': 2, 'دير البلح': 2, 'الزوايدة': 2,
  'خان يونس': 3, 'المواصي': 3, 'رفح': 3,
};
const REGIONS = ['الشمال', 'مدينة غزة', 'الوسطى', 'الجنوب'];

const UNITS = new Set(['كيس', 'كيسين', 'كيسا', 'اكياس', 'علبه', 'علبتين', 'علبتا', 'علب', 'كرتونه', 'حبه', 'حبات', 'شوال', 'قنينه', 'زجاجه', 'كيلو', 'لتر', 'بدي', 'عندي', 'شويه']);
function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[0-9٠-٩]+/g, ' ').split(/\s+/).filter(Boolean)
    .map(w => w.replace(/^(وال|بال|لل|ال)/, '')).filter(w => w.length > 1 && !UNITS.has(w)).join(' ');
}
// مرادفات عامية شائعة تُوحَّد قبل المقارنة، فتعمل المطابقة حتى دون الذكاء الاصطناعي
const SYN = { بامبرز: 'حفاضات', بمبرز: 'حفاضات', حفايض: 'حفاضات', حفاضه: 'حفاضات', حفاظات: 'حفاضات', رز: 'ارز', طحينه: 'طحين', دقيق: 'طحين',
  ادويه: 'دواء', دوا: 'دواء', علاج: 'دواء', حرامات: 'بطانيه', حرام: 'بطانيه', بطانيات: 'بطانيه', فرشات: 'فرشه', جره: 'غاز', كاز: 'سولار',
  معلبه: 'معلبات', تن: 'تونه', تونا: 'تونه', بندوره: 'بندوره', طماطم: 'بندوره', بطاطا: 'بطاطس', صابونه: 'صابون', مناديل: 'محارم', رضيع: 'اطفال', رضع: 'اطفال', اولاد: 'اطفال', بيبي: 'اطفال' };
const key = (i) => norm(i.c || i.t).split(' ').map(w => SYN[w] || w).join(' ');
// أصناف لا يصح فيها أن يُعطى العام لمن طلب المحدد: من يحتاج «دواء ضغط» لا يفيده «دواء» غير محدد
const STRICT = new Set(['دواء', 'انسولين', 'مضاد', 'بخاخ', 'حليب']);
function fits(h, n) {
  const a = key(h), b = key(n);
  if (!a || !b) return false;
  if (a === b) return true;
  const A = a.split(' '), B = b.split(' ');
  if (B.every(w => A.includes(w))) return true;            // ما عندي أدق مما يحتاجه أو مثله
  if (A.every(w => B.includes(w))) return !A.some(w => STRICT.has(w)); // ما عندي أعمّ: مقبول إلا في الأدوية والحليب
  return false;
}

// ---------------- القيمة ----------------
// الوحدات التي يختار منها المستخدم الكمية
const UNITS_LIST = ['قطعة', 'كيلو', 'لتر', 'علبة', 'عبوة', 'كيس', 'ربطة', 'اسطوانة', 'قلم', 'زوج'];
// جدول أسعار ابتدائي بالشيكل لكل وحدة. قيم تقديرية للبدء فقط، ويحدّثها المشرف حسب السوق.
// [الاسم، الوحدة الأساسية، السعر للوحدة، { وحدة بديلة: كم وحدة أساسية فيها }]
const DEFAULT_PRICES = [
  ['طحين', 'كيلو', 5, { 'كيس': 25 }], ['سكر', 'كيلو', 15, {}], ['ارز', 'كيلو', 12, { 'كيس': 5 }], ['عدس', 'كيلو', 10, { 'كيس': 1 }],
  ['زيت', 'لتر', 20, { 'علبة': 1 }], ['حليب اطفال', 'علبة', 60, {}], ['حفاضات اطفال', 'عبوة', 50, {}], ['دواء ضغط', 'علبة', 40, {}],
  ['انسولين', 'قلم', 80, { 'علبة': 5 }], ['بطانية', 'قطعة', 60, {}], ['فرشة', 'قطعة', 120, {}], ['غاز طبخ', 'كيلو', 12, { 'اسطوانة': 12 }],
  ['حطب', 'كيلو', 3, { 'كيس': 20 }], ['معلبات', 'علبة', 8, {}], ['فول', 'علبة', 6, {}], ['تونه', 'علبة', 10, {}], ['حمص', 'علبة', 6, {}],
  ['شاي', 'علبة', 15, {}], ['قهوه', 'كيلو', 60, {}], ['ملح', 'كيلو', 3, {}], ['معكرونه', 'كيلو', 10, {}], ['خبز', 'ربطة', 5, {}],
  ['بندوره', 'كيلو', 10, {}], ['بصل', 'كيلو', 8, {}], ['صابون', 'قطعة', 5, {}], ['فوط صحيه', 'عبوة', 25, {}], ['شامبو', 'عبوة', 20, {}],
  ['بطاريه', 'قطعة', 30, {}], ['باور بنك', 'قطعة', 120, {}], ['خيمه', 'قطعة', 800, {}], ['ملابس شتويه', 'قطعة', 50, {}], ['جاكيت', 'قطعة', 70, {}], ['حذاء', 'زوج', 60, {}],
].map(([name, unit, price, packs]) => ({ name, unit, price, packs }));

const URGENT = ['دواء', 'ادويه', 'انسولين', 'مضاد حيوي', 'حليب اطفال', 'حليب رضع', 'حفاضات', 'ضغط', 'سكري', 'ربو', 'بخاخ', 'شاش', 'مستلزمات طبيه'];
const isUrgent = (name) => { const n = norm(name); return URGENT.some(w => n.includes(norm(w))); };

// استنتاج الكمية والوحدة من النص إن لم يحددهما المستخدم: «كيسين طحين» = 2 كيس، «3 علب فول» = 3 علبة
const UNIT_WORDS = { 'كيس': ['كيس', 'كيسين', 'كيسا', 'اكياس', 'شوال'], 'علبة': ['علبه', 'علبتين', 'علبتا', 'علب'], 'كيلو': ['كيلو', 'كيلوين', 'كغ', 'كيلوغرام', 'كيلوات'],
  'لتر': ['لتر', 'لترين', 'ليتر', 'لترات'], 'عبوة': ['عبوه', 'عبوتين', 'عبوات', 'كرتونه', 'باكيت'], 'قطعة': ['قطعه', 'قطعتين', 'قطع', 'حبه', 'حبتين', 'حبات'],
  'ربطة': ['ربطه', 'ربطتين', 'ربطات'], 'اسطوانة': ['اسطوانه', 'جره', 'جرتين'], 'قلم': ['قلم', 'قلمين', 'اقلام'], 'زوج': ['زوج', 'زوجين'] };
function inferQty(text) {
  const raw = String(text || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const words = raw.toLowerCase().replace(/[\u064B-\u0652]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').split(/\s+/);
  const num = +(raw.match(/\d+(\.\d+)?/) || [])[0] || 0;
  for (const [unit, forms] of Object.entries(UNIT_WORDS)) for (const w of words) {
    const f = forms.find(x => w === x || w === 'و' + x || w === 'ب' + x);
    if (f) return { unit, q: num || (/(ين|تا)$/.test(f) ? 2 : 1) };
  }
  return num ? { unit: '', q: num } : null;
}

function priceOf(item, prices) {
  const k = key(item);
  if (!k) return null;
  return prices.find(p => norm(p.name) === k) || prices.find(p => fits({ c: p.name }, { c: k }));
}
// قيمة الغرض بالشيكل حسب الكمية والوحدة. null = غير معروفة
function itemValue(item, prices) {
  if (!item.unit && (!+item.q || +item.q === 1)) { const g = inferQty(item.t); if (g) item = { ...item, q: g.q, unit: g.unit || item.unit }; }
  const q = +item.q > 0 ? +item.q : 1, e = priceOf(item, prices);
  if (e) {
    if (!item.unit || item.unit === e.unit) return Math.round(q * e.price);
    if (e.packs && e.packs[item.unit]) return Math.round(q * e.packs[item.unit] * e.price);
    if (+item.ppu > 0) return Math.round(q * item.ppu);
    return Math.round(q * e.price);
  }
  return +item.ppu > 0 ? Math.round(q * item.ppu) : null;
}
const label = (x) => x.unit || (x.q && x.q !== 1) ? labelQ(x) : x.t;
const labelQ = (x) => `${x.t}${x.q && (x.q !== 1 || x.unit) ? ` (${x.q}${x.unit ? ' ' + x.unit : ''})` : ''}`;

// ميزان العدل: هل يعطي كل عضو ما يقارب ما يأخذ؟
function tolerance(a, b) { const m = Math.max(a, b); return { ok: Math.max(10, m * 0.2), small: Math.max(20, m * 0.4) }; }
function balanceOf(gives) {
  const n = gives.length;
  return gives.map((g, i) => {
    const r = gives[(i - 1 + n) % n];
    if (g === null || r === null) return { give: g, get: r, diff: null, label: 'unknown' };
    const t = tolerance(g, r), d = g - r;
    return { give: g, get: r, diff: d, label: Math.abs(d) <= t.ok ? 'balanced' : Math.abs(d) <= t.small ? 'small' : 'big' };
  });
}
const sumOrNull = (items) => items.some(x => x.value === null) ? null : items.reduce((a, x) => a + x.value, 0);

const ckey = (offerIds) => [...offerIds].sort().join('+');

/**
 * offers: [{id, user_id, area, has:[{t,c,v}], needs:[{t,c,v,u}]}]
 * skipKeys: مفاتيح لا تُقترح (مرفوضة مؤخرًا أو موجودة)
 * يعيد دوائر متفرقة (لا يتكرر عرض في دائرتين) مرتّبة بالأولوية.
 */
function findCycles(offers, skipKeys = new Set(), prices = DEFAULT_PRICES, maxLen = 4) {
  const n = offers.length, E = offers.map(() => []);
  offers.forEach((a, i) => offers.forEach((b, j) => {
    if (i === j || a.user_id === b.user_id) return;
    // كل ما يملكه a ويحتاجه b يدخل في الخطوة، لا غرض واحد فقط
    const items = a.has.filter(h => b.needs.some(nd => fits(h, nd)));
    if (!items.length) return;
    const urgent = b.needs.some(nd => nd.u && items.some(h => fits(h, nd)));
    E[i].push({ j, items, urgent });
  }));

  const found = [], seen = new Set();
  for (let s = 0; s < n && found.length < 500; s++) {
    const path = [s], edges = [];
    (function dfs(u) {
      for (const e of E[u]) {
        if (e.j === s && path.length >= 2) {
          const k = ckey(path.map(x => offers[x].id));
          if (!seen.has(k) && !skipKeys.has(k)) {
            seen.add(k);
            const c = build(path.map(x => offers[x]), [...edges, e], prices);
            if (c) found.push({ key: k, ...c });
          }
        } else if (e.j > s && !path.includes(e.j) && path.length < maxLen &&
                   !path.some(x => offers[x].user_id === offers[e.j].user_id)) {
          path.push(e.j); edges.push(e); dfs(e.j); path.pop(); edges.pop();
        }
      }
    })(s);
  }
  found.sort((a, b) => b.score - a.score);
  const used = new Set(), out = [];
  for (const c of found) {
    if (c.members.some(m => used.has(m.id))) continue;
    c.members.forEach(m => used.add(m.id));
    out.push(c);
  }
  return out;
}

// يبني الدائرة: قيود الجغرافيا، ثم الموازنة بأغراض إضافية، ثم حساب الميزان
function build(members, rawEdges, prices) {
  const r = members.map(m => AREAS[m.area]);
  if (r.some(x => x === undefined) || Math.max(...r) - Math.min(...r) > 1) return null;
  const n = members.length;
  const edges = rawEdges.map(e => ({ urgent: e.urgent, items: e.items.map(x => ({ ...x, value: itemValue(x, prices) })) }));
  // الموازنة: من يعطي أقل بكثير مما يأخذ يُضاف من عرضه غرض آخر (إن وُجد) حتى يتقارب الميزان
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
    const give = sumOrNull(edges[i].items), get = sumOrNull(edges[(i - 1 + n) % n].items);
    if (give === null || get === null) continue;
    let g = give;
    const extras = members[i].has.filter(h => !edges[i].items.some(x => x.t === h.t))
      .map(h => ({ ...h, value: itemValue(h, prices), topup: true })).filter(x => x.value !== null).sort((a, b) => a.value - b.value);
    for (const x of extras) {
      if (get - g <= tolerance(g, get).ok) break;
      if (g + x.value - get > tolerance(g + x.value, get).ok) continue; // لا نضيف ما يقلب الفرق
      edges[i].items.push(x); g += x.value;
    }
  }
  const gives = edges.map(e => sumOrNull(e.items)), balance = balanceOf(gives);
  // فرق مبالغ فيه (أكثر من 4 أضعاف) لا يُقترح أصلًا
  if (balance.some(b => b.give !== null && b.get !== null && Math.min(b.give, b.get) > 0 && Math.max(b.give, b.get) / Math.min(b.give, b.get) > 4)) return null;
  const urgent = edges.filter(e => e.urgent).length, unfair = balance.reduce((a, b) => a + (b.diff === null ? 30 : Math.abs(b.diff)), 0);
  // الأولوية: الحاجات العاجلة، ثم قرب المناطق، ثم من انتظر أطول، ثم توازن القيمة، ثم الدوائر الأقصر
  const sameArea = new Set(members.map(m => m.area)).size === 1, sameRegion = Math.max(...r) === Math.min(...r);
  const waitedH = Math.min(...members.map(m => (Date.now() - (m.renewed_at || m.created_at || Date.now())) / 36e5));
  const topups = edges.reduce((a, e) => a + e.items.filter(x => x.topup).length, 0);
  const known = balance.filter(b => b.give !== null && b.get !== null);
  const fair = known.length === n ? Math.round(100 * known.reduce((a, b) => a + (Math.max(b.give, b.get) ? Math.min(b.give, b.get) / Math.max(b.give, b.get) : 1), 0) / n) : null;
  const why = [];
  if (urgent) why.push({ k: 'urgent', n: urgent });
  if (n > 2) why.push({ k: 'nodirect', n });
  why.push({ k: sameArea ? 'area' : sameRegion ? 'region' : 'near' });
  if (fair !== null) why.push({ k: 'fair', v: fair });
  if (topups) why.push({ k: 'topup', n: topups });
  if (waitedH >= 24) why.push({ k: 'waited', h: Math.round(waitedH) });
  const score = urgent * 1000 + (sameArea ? 60 : sameRegion ? 30 : 0) + Math.min(72, waitedH) - n * 10 - unfair / 5 + (fair || 0) / 4;
  return { members, edges, balance, score, why, fair };
}

/**
 * اقتراحات مباشرة لعرض واحد: من عنده ما أحتاجه، ومن يحتاج ما عندي، ومن يجمع الأمرين (تبادل مباشر محتمل).
 * mine: عرضي، others: عروض الآخرين المفتوحة. يعيد قائمة مرتّبة بالأهمية.
 */
function suggest(mine, others, prices = DEFAULT_PRICES) {
  const out = [];
  for (const o of others) {
    if (o.user_id === mine.user_id) continue;
    const give = o.has.filter(h => mine.needs.some(n => fits(h, n)));   // عنده ما أحتاجه
    const want = mine.has.filter(h => o.needs.some(n => fits(h, n)));   // يحتاج ما عندي
    if (!give.length && !want.length) continue;
    const urgent = mine.needs.some(n => n.u && give.some(h => fits(h, n)));
    const r1 = AREAS[mine.area], r2 = AREAS[o.area], near = r1 !== undefined && r2 !== undefined && Math.abs(r1 - r2) <= 1;
    if (!near) continue;
    const kind = give.length && want.length ? 'both' : give.length ? 'has' : 'wants';
    const score = (kind === 'both' ? 300 : kind === 'has' ? 150 : 100) + (urgent ? 200 : 0) + (o.area === mine.area ? 40 : r1 === r2 ? 20 : 0);
    out.push({ offer: o, kind, give, want, urgent, score, value: { give: sumOrNull(give.map(x => ({ value: itemValue(x, prices) }))), want: sumOrNull(want.map(x => ({ value: itemValue(x, prices) }))) } });
  }
  return out.sort((a, b) => b.score - a.score);
}

module.exports = { suggest, key, SYN, inferQty, AREAS, REGIONS, norm, fits, findCycles, ckey, isUrgent, itemValue, priceOf, balanceOf, sumOrNull, label, DEFAULT_PRICES, UNITS_LIST };
