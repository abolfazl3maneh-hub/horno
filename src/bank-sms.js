function norm(s) {
  const fa = '۰۱۲۳۴۵۶۷۸۹', ar = '٠١٢٣٤٥٦٧٨٩';
  return String(s || '')
    .replace(/[۰-۹]/g, d => fa.indexOf(d))
    .replace(/[٠-٩]/g, d => ar.indexOf(d))
    .replace(/ي/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[\u200c\u200e\u200f]/g, ' ')
    .replace(/[٬،]/g, ',');
}
const num = (s) => parseInt(String(s).replace(/[,\s]/g, ''), 10);
const p2 = (n) => String(n).padStart(2, '0');
const AMT = '(\\d{1,3}(?:,\\d{3})+|\\d{4,})';

function parseBankSms(text, today) {
  const t = norm(text);
  const out = { ok: false, bank: null, type: null, amount: null, balance: null, jalali: null, time: null, yearGuessed: false, problems: [] };
  out.bank = /تجارت/.test(t) ? 'تجارت' : /ملی/.test(t) ? 'ملی' : null;

  let m = t.match(/مانده\s*[:：]?\s*([\d,]+)/);
  if (m) out.balance = num(m[1]);

  m = t.match(new RegExp('(برداشت|واریز|سپرده|خرید|پرداخت)\\s*[:：]?\\s*' + AMT));
  if (m) {
    out.type = /برداشت|خرید|پرداخت/.test(m[1]) ? 'withdraw' : 'deposit';
    out.amount = num(m[2]);
  }
  if (!out.amount) {
    for (const line of t.split(/\r?\n/)) {
      if (/مانده|حساب/.test(line)) continue;
      const a = line.match(new RegExp(AMT + '\\s*([+\\-])')) || null;
      const b = line.match(new RegExp('([+\\-])\\s*' + AMT)) || null;
      if (a) { out.amount = num(a[1]); out.type = a[2] === '+' ? 'deposit' : 'withdraw'; break; }
      if (b) { out.amount = num(b[2]); out.type = b[1] === '+' ? 'deposit' : 'withdraw'; break; }
    }
  }
  if (!out.amount) out.problems.push('مبلغ پیدا نشد');
  if (!out.type) out.problems.push('نوع (واریز/برداشت) مشخص نشد');

  let jy = null, jm = null, jd = null;
  m = t.match(/(?<!\d)(1[34]\d{2})[\/.\-](\d{1,2})[\/.\-](\d{1,2})(?!\d)/);
  if (m) { jy = +m[1]; jm = +m[2]; jd = +m[3]; }
  if (!jy) {
    m = t.match(/(?<!\d)(\d{2})(\d{2})\s*[-\s]\s*\d{1,2}:\d{2}/);
    if (m) { jm = +m[1]; jd = +m[2]; }
  }
  if (!jy && !jm) {
    m = t.match(/(?<![\d\/.])(\d{1,2})[\/.](\d{1,2})(?![\d\/.])/);
    if (m) { jm = +m[1]; jd = +m[2]; }
  }
  if (jm && jd && (jm < 1 || jm > 12 || jd < 1 || jd > 31)) { jy = jm = jd = null; }
  if (jm && jd && !jy) {
    if (today) {
      jy = today.jy;
      if (jm > today.jm || (jm === today.jm && jd > today.jd + 1)) jy -= 1;
      out.yearGuessed = true;
    }
  }
  if (jy && jm && jd) out.jalali = jy + '/' + p2(jm) + '/' + p2(jd);
  else out.problems.push('تاریخ پیدا نشد');

  m = t.match(/(?<!\d)(\d{1,2}):(\d{2})(?!\d)/);
  if (m && +m[1] < 24 && +m[2] < 60) out.time = p2(m[1]) + ':' + m[2];

  out.ok = !!(out.amount && out.type && out.jalali);
  return out;
}

function maskAccounts(text) {
  return String(text || '').replace(/\d{6,}/g, (d) => '*'.repeat(d.length - 4) + d.slice(-4));
}

module.exports = { parseBankSms, maskAccounts };
