// الذكاء الاصطناعي عبر Claude API (اختياري).
// بدون مفتاح ANTHROPIC_API_KEY يعمل التطبيق بقواعد بسيطة بدل الذكاء الاصطناعي.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const C = require('./config');
const { norm } = require('./match');

const enabled = () => !!C.AI_KEY;

async function ask(prompt, images = []) {
  const content = [];
  for (const im of images) content.push({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data } });
  content.push({ type: 'text', text: prompt });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': C.AI_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: C.AI_MODEL, max_tokens: 1024, messages: [{ role: 'user', content }] }),
  });
  if (!r.ok) throw new Error('AI ' + r.status);
  const j = await r.json();
  const text = (j.content || []).map(b => b.text || '').join('');
  const m = text.match(/[\[{][\s\S]*[\]}]/);
  return JSON.parse(m ? m[0] : text);
}

const ITEM_RULES = `"t" الشيء بكلمات قصيرة كما قاله.
"c" اسم عام موحّد للشيء بلا كمية (مثل: طحين، حفاضات اطفال، حليب اطفال، دواء ضغط، بطانية، غاز طبخ).
"q" الكمية رقمًا (1 إن لم يذكرها). "unit" وحدة واحدة من: قطعة، كيلو، لتر، علبة، عبوة، كيس، ربطة، اسطوانة، قلم، زوج (اتركها فارغة إن لم تتضح).`;
const NEED_RULES = `${ITEM_RULES}
"u" true إن كانت الحاجة عاجلة صحيًا (أدوية الأمراض المزمنة، حليب الرضّع، الأنسولين، مستلزمات طبية)، وإلا false.`;

// استخراج "عندي" و"أحتاج" من كلام حرّ (قد يكون بالعامية)
async function parse(text, vocab) {
  if (!enabled()) return null;
  return ask(`أنت مساعد في تطبيق مقايضة في غزة. استخرج من كلام الشخص ما عنده ليعطيه وما يحتاجه.
أعد JSON فقط: {"has":[{"t":"","c":"","q":1,"unit":""}],"needs":[{"t":"","c":"","q":1,"unit":"","u":false}]}
${NEED_RULES}
إن كان المعنى مطابقًا لاسم في هذه القائمة فاستعمله حرفيًا في "c": ${JSON.stringify(vocab)}
كلام الشخص: """${text}"""`);
}

// توحيد الأسماء وتقدير القيمة والاستعجال
async function canon(items, vocab, isNeed) {
  if (!enabled()) return null;
  return ask(`وحّد هذه الأشياء لتطبيق مقايضة في غزة. أعد JSON فقط: مصفوفة بنفس الترتيب والعدد من {"c":"","ppu":0${isNeed ? ',"u":false' : ''}}.
"c" اسم عام موحّد بلا كمية. إن طابق المعنى اسمًا في هذه القائمة فاستعمله حرفيًا: ${JSON.stringify(vocab)}
"ppu" فقط إن لم يكن الاسم في القائمة: سعر تقريبي بالشيكل للوحدة المذكورة في غزة حاليًا، وإلا 0.${isNeed ? '\n"u" true إن كانت الحاجة عاجلة صحيًا.' : ''}
الأشياء (مع الكمية والوحدة): ${JSON.stringify(items)}`);
}

function loadImages(names) {
  const out = [];
  for (const n of names.slice(0, 3)) {
    try {
      const buf = fs.readFileSync(path.join(C.UPLOAD_DIR, n));
      out.push({ mime: buf[0] === 0x89 ? 'image/png' : buf[0] === 0x52 ? 'image/webp' : 'image/jpeg', data: buf.toString('base64') });
    } catch { /* صورة مفقودة */ }
  }
  return out;
}

// التعرّف على الأشياء من الصور
async function vision(photoNames, vocab) {
  if (!enabled()) return null;
  return ask(`أنت مساعد في تطبيق مقايضة في غزة. حدّد الأشياء الظاهرة في الصور التي يمكن أن يقايض بها صاحبها. تجاهل الخلفية والأثاث الثابت.
أعد JSON فقط: {"has":[{"t":"","c":"","q":1,"unit":""}]}
${ITEM_RULES}
إن طابق المعنى اسمًا في هذه القائمة فاستعمله حرفيًا في "c": ${JSON.stringify(vocab)}`, loadImages(photoNames));
}

// فحص المحتوى قبل النشر
const BLOCK = ['سلاح', 'اسلحه', 'ذخيره', 'رصاص', 'متفجر', 'مخدر', 'حشيش', 'ترامادول', 'ترامدول', 'كبتاجون', 'كحول', 'خمر', 'عمله مزوره'];
async function moderate(texts, photoNames) {
  const n = norm(texts.join(' '));
  const hit = BLOCK.find(w => n.includes(norm(w)));
  if (hit) return { ok: false, reason: 'العرض يحتوي على شيء ممنوع في «دائرة».' };
  if (!enabled()) return { ok: true };
  try {
    const r = await ask(`أنت مشرف محتوى لتطبيق مقايضة إنساني في غزة. افحص هذا العرض${photoNames.length ? ' والصور المرفقة' : ''}.
ارفضه إن احتوى: أسلحة أو ذخيرة، مخدرات أو مسكّنات يُساء استخدامها (مثل الترامادول)، كحول، مساعدات إنسانية مكتوب عليها أنها ليست للبيع أو للتوزيع المجاني فقط، صورًا تُظهر وجوه أشخاص بوضوح، أو بيانات شخصية (أرقام هواتف، عناوين دقيقة).
أعد JSON فقط: {"ok":true} أو {"ok":false,"reason":"سبب قصير بالعربية موجّه للمستخدم"}
العرض: ${JSON.stringify(texts)}`, loadImages(photoNames));
    return r && typeof r.ok === 'boolean' ? r : { ok: true };
  } catch { return { ok: true }; } // عند تعطل الخدمة لا نمنع النشر، وتبقى البلاغات والإشراف
}

module.exports = { enabled, parse, canon, vision, moderate };
