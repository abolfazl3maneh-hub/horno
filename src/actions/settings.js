const { q, one, exec } = require('../db');
const { reqAdm, reqMgr, reqViewer, reqAcc, reqAdmAcc } = require('../auth');
const DEVICE_KEYS = ['بازه_فراموشی_ساعت', 'حداقل_فاصله_اسکن_تکراری_دقیقه', 'حداقل_کارکرد_روزانه', 'حداکثر_ورود_روزانه', 'ساعت_شروع_شیفت_صبح', 'ساعت_پایان_شیفت_صبح', 'ساعت_شروع_شیفت_شب', 'ساعت_پایان_شیفت_شب'];

const ALLOWED_SETTINGS = {
  'بازه_فراموشی_ساعت':               { default: 18,      type: 'number' },
  'حداقل_فاصله_اسکن_تکراری_دقیقه':    { default: 5,       type: 'number' },
  'حداقل_کارکرد_روزانه':               { default: '07:33', type: 'time' },
  'ساعت_شروع_شیفت_صبح':               { default: '07:30', type: 'time' },
  'ساعت_پایان_شیفت_صبح':              { default: '15:00', type: 'time' },
  'حداکثر_ورود_روزانه':                { default: 2,       type: 'number' },
  'حداقل_فاصله_دو_ورود_ساعتی_دقیقه':   { default: 450,     type: 'number' },
  'ساعت_شروع_شیفت_شب':                 { default: '23:00', type: 'time' },
  'ساعت_پایان_شیفت_شب':                { default: '07:00', type: 'time' }
};

async function getAllSettings() {
  const rows = await q('SELECT setting_key, setting_value FROM settings');
  const out = {};
  Object.keys(ALLOWED_SETTINGS).forEach(k => { out[k] = ALLOWED_SETTINGS[k].default; });
  rows.forEach(r => {
    const meta = ALLOWED_SETTINGS[r.setting_key];
    if (!meta) return;
    if (r.setting_value === null || r.setting_value === '') return;
    out[r.setting_key] = meta.type === 'number' ? Number(r.setting_value) : String(r.setting_value);
  });
  return out;
}

async function getSettings(p) {
  let u;
  try { u = await reqViewer(p.t); } catch (e) { u = await reqAcc(p.t); }
  const all = await getAllSettings();
  if (String(u.role || '').trim() === 'حسابدار') {
    const only = {};
    DEVICE_KEYS.forEach(k => { only[k] = all[k]; });
    return only;
  }
  return all;
}

async function saveSettings(p) {
  const _u = await reqAdmAcc(p.t);
  const _isAcc = String(_u.role || '').trim() === 'حسابدار';
  const settings = p.settings || {};
  const saved = [];
  const errors = [];

  for (const [k, v] of Object.entries(settings)) {
    const meta = ALLOWED_SETTINGS[k];
    if (!meta) { errors.push(k + ': کلید نامعتبر'); continue; }
    if (_isAcc && !DEVICE_KEYS.includes(k)) { errors.push(k + ': فقط مدیر'); continue; }

    let val = v;
    if (meta.type === 'number') {
      val = Number(v);
      if (isNaN(val) || val < 0) { errors.push(k + ': عدد نامعتبر'); continue; }
    } else if (meta.type === 'time') {
      val = String(v || '').trim();
      if (!/^\d{1,2}:\d{2}$/.test(val)) { errors.push(k + ': فرمت HH:MM لازم است'); continue; }
      const [hh, mm] = val.split(':').map(Number);
      if (hh < 0 || hh > 23 || mm < 0 || mm > 59) { errors.push(k + ': ساعت نامعتبر'); continue; }
      val = ('0' + hh).slice(-2) + ':' + ('0' + mm).slice(-2);
    }

    const existing = await one('SELECT id FROM settings WHERE setting_key = ?', [k]);
    if (existing) {
      await exec('UPDATE settings SET setting_value = ? WHERE setting_key = ?', [String(val), k]);
    } else {
      await exec(
        'INSERT INTO settings (setting_key, setting_value, description) VALUES (?, ?, ?)',
        [k, String(val), meta.type === 'time' ? 'ساعت:دقیقه' : (meta.type === 'number' ? 'عدد' : 'متن')]
      );
    }
    saved.push(k);
  }
  return { saved, errors };
}

async function setPersonnelDeviceCode(p) {
  await reqAdm(p.t);
  const personnelCode = String(p.personnelCode || '').trim();
  const deviceCode = String(p.deviceCode || '').trim();
  if (!personnelCode) throw new Error('کد پرسنلی الزامی');

  if (deviceCode) {
    const conflict = await one(
      'SELECT personnel_code FROM personnel WHERE device_code = ? AND personnel_code != ? LIMIT 1',
      [deviceCode, personnelCode]
    );
    if (conflict) throw new Error('این کد دستگاه قبلاً برای کد ' + conflict.personnel_code + ' ثبت شده');
  }

  const r = await exec(
    'UPDATE personnel SET device_code = ? WHERE personnel_code = ?',
    [deviceCode || null, personnelCode]
  );
  if (!r.affectedRows) throw new Error('کد پرسنلی پیدا نشد');
  return { ok: true, deviceCode };
}

async function getDevicePersonnelMap(p) {
  await reqAcc(p.t);
  const rows = await q(
    "SELECT personnel_code, name, position, device_code FROM personnel WHERE device_code IS NOT NULL AND TRIM(device_code) != ''"
  );
  const out = {};
  rows.forEach(r => {
    out[r.device_code] = {
      personnelCode: r.personnel_code,
      name: r.name,
      position: r.position || ''
    };
  });
  return out;
}

async function ping() {
  return { pong: 'pong', at: new Date().toISOString() };
}

module.exports = {
  getSettings,
  saveSettings,
  setPersonnelDeviceCode,
  getDevicePersonnelMap,
  ping,
  getAllSettings
};