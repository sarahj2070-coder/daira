// إرسال الرسائل النصية. console للتجربة، twilio للإنتاج.
'use strict';
const C = require('./config');

async function sendSms(to, body) {
  if (C.SMS_PROVIDER === 'twilio') {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${C.TWILIO_SID}/Messages.json`;
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${C.TWILIO_SID}:${C.TWILIO_TOKEN}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: C.TWILIO_FROM, Body: body }),
    });
    if (!r.ok) throw new Error('SMS failed: ' + r.status + ' ' + (await r.text()).slice(0, 200));
    return;
  }
  // وضع التجربة: يُطبع في سجل الخادم فقط
  console.log(`[SMS → ${to.slice(0, 5)}…${to.slice(-2)}] ${body}`);
}

module.exports = { sendSms };
