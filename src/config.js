// الإعدادات تُقرأ من متغيرات البيئة. انظر .env.example
'use strict';
const path = require('node:path');
const crypto = require('node:crypto');

const env = process.env;
const DEV = env.NODE_ENV !== 'production';

let SECRET = env.APP_SECRET || '';
if (!SECRET) {
  if (!DEV) { console.error('APP_SECRET مطلوب في وضع الإنتاج'); process.exit(1); }
  SECRET = 'dev-secret-change-me-dev-secret-change-me';
}

module.exports = {
  DEV,
  PORT: +(env.PORT || 3000),
  DB_PATH: env.DB_PATH || path.join(__dirname, '..', 'data', 'daira.db'),
  UPLOAD_DIR: env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads'),
  // مفتاحا التشفير والبصمة مشتقّان من سرّ التطبيق
  ENC_KEY: crypto.createHash('sha256').update('enc|' + SECRET).digest(),
  HMAC_KEY: crypto.createHash('sha256').update('mac|' + SECRET).digest(),
  // أرقام المشرفين (موثّقون تلقائيًا ويستطيعون التوثيق والإخفاء)، مفصولة بفواصل
  ADMIN_PHONES: (env.ADMIN_PHONES || '').split(',').map(s => s.trim()).filter(Boolean),
  // الرسائل النصية: console (للتجربة) أو twilio
  SMS_PROVIDER: env.SMS_PROVIDER || 'console',
  TWILIO_SID: env.TWILIO_ACCOUNT_SID || '',
  TWILIO_TOKEN: env.TWILIO_AUTH_TOKEN || '',
  TWILIO_FROM: env.TWILIO_FROM || '',
  SMS_NOTIFY: env.SMS_NOTIFY === '1',          // إرسال الإشعارات المهمة برسالة نصية أيضًا
  DEV_SHOW_OTP: DEV && env.DEV_SHOW_OTP !== '0', // في التطوير يظهر رمز التحقق في الواجهة
  // الذكاء الاصطناعي (اختياري): بدونه يعمل التطبيق بقواعد بسيطة
  AI_KEY: env.ANTHROPIC_API_KEY || '',
  AI_MODEL: env.AI_MODEL || 'claude-haiku-5-5',
  // قواعد المقايضة
  RULES: {
    OFFER_LIFE: 7 * 864e5,        // العرض ينتهي بعد أسبوع إن لم يُجدَّد
    MAX_OPEN_OFFERS: 3,
    PROPOSAL_LIFE: 72 * 36e5,     // الدائرة المقترحة تنتهي إن لم يوافق الجميع خلال 72 ساعة
    ACTIVE_LIFE: 48 * 36e5,       // مهلة التسليم بعد موافقة الجميع
    TRUST_LIMIT: 24 * 36e5,       // من استلم ولم يسلّم خلال 24 ساعة يُحذَّر
    VOUCHES_NEEDED: 2,
    MAX_VOUCHES_PER_WEEK: 5,
    REPORTS_TO_HIDE: 3,
    CODE_FAILS: 5,                // محاولات رمز الاستلام قبل القفل
    CODE_LOCK: 60 * 6e4,
    DECLINE_COOLDOWN: 7 * 864e5,
    MAX_ACCOUNTS_PER_DEVICE: 2,
  },
};
