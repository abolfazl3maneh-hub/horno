const crypto = require('crypto');
const auth = require('../auth');
const { q, one } = require('../db');
const { toJalali } = require('../jalali');

const isoOf = d => { const n = d instanceof Date ? d : new Date(d); return n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+'-'+String(n.getDate()).padStart(2,'0'); };
const timeOf = d => { const n = d instanceof Date ? d : new Date(d); return String(n.getHours()).padStart(2,'0')+':'+String(n.getMinutes()).padStart(2,'0'); };

async function addPersonnel(p) {
  const adm = await auth.reqAdm(p.t);
  const name = String(p.name||'').trim();
  const email = String(p.email||'').trim().toLowerCase();
  const role = p.role || 'نیرو';
  if (!name) throw new Error('نام الزامی');
  if (!email) throw new Error('ایمیل الزامی');
  if (!['مدیر','مدیرعامل','سرپرست','نیرو','اپراتور چیلر','ناظر','کارگر','حسابدار'].includes(role)) throw new Error('نقش نامعتبر');

  const dup = await one('SELECT 1 AS x FROM users WHERE LOWER(email) = ?', [email]);
  if (dup) throw new Error('ایمیل تکراری');

  const mx = await one("SELECT MAX(CAST(personnel_code AS UNSIGNED)) AS m FROM personnel WHERE personnel_code REGEXP '^[0-9]+$'");
  const nc = String((mx && mx.m ? mx.m : 1000) + 1);
  const nt = auth.newToken();
  const today = isoOf(new Date());

  await q('INSERT INTO personnel (personnel_code, name, position, supervisor, status, start_date) VALUES (?,?,?,?,?,?)',
    [nc, name, p.pos||'', p.sup||'', 'فعال', today]);
  await q('INSERT INTO users (user_id, personnel_code, role, email, status, token_link) VALUES (?,?,?,?,?,?)',
    ['U'+nc, nc, role, email, 'فعال', nt]);

  return { code: nc, email, role, token: nt };
}

async function setStatus(p) {
  const adm = await auth.reqAdm(p.t);
  const code = String(p.code||'').trim();
  const status = String(p.status||'').trim();
  if (!['فعال','غیرفعال'].includes(status)) throw new Error('وضعیت نامعتبر');
  const r1 = await q('UPDATE personnel SET status = ? WHERE personnel_code = ?', [status, code]);
  await q('UPDATE users SET status = ? WHERE personnel_code = ?', [status, code]);
  if (!r1.affectedRows) throw new Error('کد پیدا نشد');
  return true;
}

async function deletePersonnel(p) {
  const adm = await auth.reqAdm(p.t);
  const code = String(p.code||'').trim();
  await q('DELETE FROM personnel WHERE personnel_code = ?', [code]);
  await q('DELETE FROM users WHERE personnel_code = ?', [code]);
  return true;
}

async function updateRole(p) {
  const adm = await auth.reqAdm(p.t);
  const allowed = ['نیرو','سرپرست','مدیر','مدیرعامل','اپراتور چیلر','ناظر','کارگر','حسابدار'];
  if (!allowed.includes(p.role)) throw new Error('نقش نامعتبر');
  const r = await q('UPDATE users SET role = ? WHERE personnel_code = ?', [p.role, p.code]);
  if (!r.affectedRows) throw new Error('کاربر پیدا نشد');
  return true;
}

async function setPin(p) {
  const adm = await auth.reqAdm(p.t);
  const pin = String(p.pin||'').trim();
  if (!/^\d{4}$/.test(pin)) throw new Error('PIN باید چهار رقم باشد');
  const salt = crypto.randomBytes(8).toString('hex');
  const hash = crypto.createHash('sha256').update(salt + '::' + pin).digest('hex');
  const r = await q('UPDATE users SET pin_hash = ?, pin_salt = ? WHERE personnel_code = ?', [hash, salt, p.code]);
  if (!r.affectedRows) throw new Error('کد پیدا نشد');
  await q('DELETE FROM devices WHERE personnel_code = ?', [p.code]);
  return true;
}

async function regenToken(p) {
  await auth.reqAdm(p.t);
  const nt = auth.newToken();
  const r = await q('UPDATE users SET token_link = ? WHERE personnel_code = ?', [nt, p.code]);
  if (!r.affectedRows) throw new Error('کاربر پیدا نشد');
  return { token: nt };
}

async function getOrCreateLink(p) {
  await auth.reqAdm(p.t);
  const existing = await one('SELECT token_link FROM users WHERE personnel_code = ?', [p.code]);
  if (existing && existing.token_link) return { token: existing.token_link };
  const email = String(p.email||'').trim().toLowerCase();
  if (!email) throw new Error('ایمیل الزامی');
  const nt = auth.newToken();
  if (existing) {
    await q('UPDATE users SET token_link = ? WHERE personnel_code = ?', [nt, p.code]);
  } else {
    await q('INSERT INTO users (user_id, personnel_code, role, email, status, token_link) VALUES (?,?,?,?,?,?)',
      ['U'+p.code, p.code, p.role||'نیرو', email, 'فعال', nt]);
  }
  return { token: nt };
}

async function savePhoto(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  if (!p.reportId) throw new Error('شناسه گزارش الزامی');
  if (!p.img) throw new Error('عکس دریافت نشد');
  const fs = require('fs');
  const path = require('path');
  const mime = p.mime || 'image/jpeg';
  const b64 = String(p.img).replace(/^data:image\/\w+;base64,/, '');
  const buf = Buffer.from(b64, 'base64');
  const ext = mime.includes('png') ? '.png' : '.jpg';
  const fname = p.reportId + '_' + (p.type||'before') + '_' + Date.now() + ext;
  const dir = path.join(__dirname, '..', '..', 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fname), buf);
  const url = '/uploads/' + fname;
  const id = 'PH' + Date.now();
  await q('INSERT INTO photos (photo_id, report_id, type, file_url, upload_date) VALUES (?,?,?,?,?)',
    [id, p.reportId, p.type||'', url, isoOf(new Date())]);
  return { id, url };
}

async function getUserProjects(p) {
  await auth.reqAdm(p.t);
  const all = await q('SELECT project_code AS code, name FROM projects ORDER BY project_code');
  const mine = await q('SELECT project_code FROM user_projects WHERE personnel_code = ?', [String(p.code)]);
  return { all, mine: mine.map(x => x.project_code) };
}

async function setUserProjects(p) {
  await auth.reqAdm(p.t);
  const code = String(p.code || '');
  const per = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [code]);
  if (!per) throw new Error('پرسنل پیدا نشد');
  const list = [...new Set((Array.isArray(p.projects) ? p.projects : []).map(String))];
  if (list.length) {
    const ok = await q('SELECT project_code FROM projects WHERE project_code IN (' + list.map(() => '?').join(',') + ')', list);
    if (ok.length !== list.length) throw new Error('پروژه نامعتبر');
  }
  await q('DELETE FROM user_projects WHERE personnel_code = ?', [code]);
  for (const pc of list) await q('INSERT INTO user_projects (personnel_code, project_code) VALUES (?,?)', [code, pc]);
  return true;
}

module.exports = { addPersonnel, setStatus, deletePersonnel, updateRole, setPin, regenToken, getOrCreateLink, savePhoto, getUserProjects, setUserProjects };
