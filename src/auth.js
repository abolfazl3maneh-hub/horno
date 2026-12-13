const crypto = require('crypto');
const { q, one } = require('./db');

const MGR = ['مدیر', 'مدیرعامل', 'سرپرست'];
const ADM = ['مدیر', 'مدیرعامل'];
const SUP = ['سرپرست', 'مدیر', 'مدیرعامل'];
const WATCHER = 'ناظر';

const newToken = () => crypto.randomUUID().replace(/-/g, '');
const cleanToken = (t) => String(t || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
const trim = (s) => String(s == null ? '' : s).trim();
const hashPin = (pin, salt) =>
  crypto.createHash('sha256').update(trim(salt) + '::' + trim(pin)).digest('hex');

const fails = new Map();
function checkLock(key) {
  const s = fails.get(key);
  if (s && s.until > Date.now())
    throw new Error('تلاش‌های ناموفق زیاد بود. چند دقیقه بعد دوباره تلاش کنید');
}
function registerFail(key) {
  const s = fails.get(key) || { n: 0, until: 0 };
  s.n++;
  if (s.n >= 5) { s.until = Date.now() + 10 * 60 * 1000; s.n = 0; }
  fails.set(key, s);
}
const clearFail = (key) => fails.delete(key);

async function userByToken(tk) {
  tk = cleanToken(tk);
  if (!tk) return null;
  const r = await one(
    `SELECT u.personnel_code, u.role, u.email, p.name, p.position
       FROM users u JOIN personnel p ON p.personnel_code = u.personnel_code
      WHERE u.token_link = ? AND TRIM(u.status) = 'فعال' AND TRIM(p.status) = 'فعال'`,
    [tk]
  );
  if (!r) return null;
  return {
    email: trim(r.email).toLowerCase(),
    personnelCode: r.personnel_code,
    role: trim(r.role),
    name: r.name,
    position: r.position,
    token: tk
  };
}

async function reqUser(tk) {
  const u = await userByToken(tk);
  if (!u) throw new Error('دسترسی غیرمجاز');
  return u;
}
async function reqMgr(tk) {
  const u = await reqUser(tk);
  if (!MGR.includes(u.role)) throw new Error('فقط مدیریت/سرپرست');
  return u;
}
async function reqSup(tk) {
  const u = await reqUser(tk);
  if (!SUP.includes(u.role)) throw new Error('فقط سرپرست/مدیریت');
  return u;
}
async function reqAdm(tk) {
  const u = await reqUser(tk);
  if (!ADM.includes(u.role)) throw new Error('فقط مدیر/مدیرعامل');
  return u;
}
async function reqViewer(tk) {
  const u = await reqUser(tk);
  if (!MGR.includes(u.role) && u.role !== WATCHER) throw new Error('دسترسی ندارد');
  return u;
}

async function isDeviceValid(personnelCode, deviceToken) {
  if (!deviceToken) return false;
  const r = await one(
    'SELECT id FROM devices WHERE device_token = ? AND personnel_code = ?',
    [trim(deviceToken), trim(personnelCode)]
  );
  if (!r) return false;
  q('UPDATE devices SET last_used = NOW() WHERE id = ?', [r.id]).catch(() => {});
  return true;
}

async function revokeAllDevices(personnelCode) {
  await q('DELETE FROM devices WHERE personnel_code = ?', [trim(personnelCode)]);
}

async function verifyPinAndIssueDevice(tk, pin) {
  tk = cleanToken(tk);
  if (!tk) throw new Error('لینک نامعتبر');
  pin = trim(pin);
  if (!/^\d{4}$/.test(pin)) throw new Error('PIN باید چهار رقم باشد');
  checkLock('pv_' + tk);

  const u = await one(
    'SELECT personnel_code, status, pin_hash, pin_salt FROM users WHERE token_link = ?',
    [tk]
  );
  if (!u) throw new Error('لینک نامعتبر');
  if (trim(u.status) !== 'فعال') throw new Error('حساب غیرفعال است');
  if (!u.pin_hash) throw new Error('PIN تعیین نشده؛ با مدیر تماس بگیرید');
  if (hashPin(pin, u.pin_salt) !== trim(u.pin_hash)) {
    registerFail('pv_' + tk);
    throw new Error('PIN اشتباه است');
  }
  clearFail('pv_' + tk);
  const dev = newToken();
  await q('INSERT INTO devices (device_token, personnel_code) VALUES (?, ?)', [dev, u.personnel_code]);
  return { deviceToken: dev };
}

async function setToken(code) {
  const t = newToken();
  const r = await q('UPDATE users SET token_link = ? WHERE personnel_code = ?', [t, trim(code)]);
  return r.affectedRows ? t : null;
}

async function loginWithPin(code, pin) {
  code = trim(code); pin = trim(pin);
  const key = 'lf_' + code;
  checkLock(key);
  let res = null;
  if (/^\d{1,12}$/.test(code) && /^\d{4}$/.test(pin)) {
    const u = await one(
      `SELECT u.token_link, u.status, p.status AS pstatus
         FROM users u JOIN personnel p ON p.personnel_code = u.personnel_code
        WHERE u.personnel_code = ?`,
      [code]
    );
    if (u && trim(u.status) === 'فعال' && trim(u.pstatus) === 'فعال') {
      const tk = u.token_link || (await setToken(code));
      try {
        const r = await verifyPinAndIssueDevice(tk, pin);
        res = { token: cleanToken(tk), deviceToken: r.deviceToken };
      } catch (e) { /* ورود ناموفق */ }
    }
  }
  if (!res) { registerFail(key); throw new Error('کد پرسنلی یا رمز اشتباه است'); }
  clearFail(key);
  return res;
}

async function setUserPin(tk, code, pin) {
  await reqAdm(tk);
  pin = trim(pin);
  if (!/^\d{4}$/.test(pin)) throw new Error('PIN باید چهار رقم باشد');
  const salt = crypto.randomBytes(8).toString('hex');
  const r = await q(
    'UPDATE users SET pin_hash = ?, pin_salt = ? WHERE personnel_code = ?',
    [hashPin(pin, salt), salt, trim(code)]
  );
  if (!r.affectedRows) throw new Error('کد پرسنلی پیدا نشد');
  await revokeAllDevices(code);
  return true;
}

module.exports = {
  MGR, ADM, SUP, WATCHER, newToken, cleanToken, hashPin,
  userByToken, reqUser, reqMgr, reqSup, reqAdm, reqViewer,
  isDeviceValid, revokeAllDevices,
  verifyPinAndIssueDevice, loginWithPin, setToken, setUserPin
};


// حسابدار: مدیریت/سرپرست + حسابدار (فقط اکشن‌های مالی خواندنی و بارگذاری دستگاه)
async function reqAcc(tk) {
  const u = await reqUser(tk);
  if (!MGR.includes(u.role) && u.role !== 'حسابدار') throw new Error('دسترسی ندارد');
  return u;
}
module.exports.reqAcc = reqAcc;

// نوشتن داده‌ی مالی: مدیر، مدیرعامل و حسابدار (بدون سرپرست)
async function reqAdmAcc(tk) {
  const u = await reqUser(tk);
  if (!ADM.includes(u.role) && u.role !== 'حسابدار') throw new Error('فقط مدیر/حسابدار');
  return u;
}
module.exports.reqAdmAcc = reqAdmAcc;
