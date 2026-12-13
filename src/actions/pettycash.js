const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { q, one, exec } = require('../db');
const { reqUser } = require('../auth');
const { toJalali, jalaliToGregorian, pad } = require('../jalali');
const { parseBankSms, maskAccounts } = require('../bank-sms');

const DIR = path.join(__dirname, '..', '..', 'private', 'petty');
const MAX_IMG = 4 * 1024 * 1024;
const FILE_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

const _role = (u) => String(u.role || '').trim();
const _code = (u) => String(u.personnelCode || u.personnel_code || '').trim();
const _isMgr = (u) => _role(u) === 'مدیر' || _role(u) === 'مدیرعامل' || _role(u) === 'حسابدار';

async function _petFlag(u) {
  const r = await one('SELECT can_petty AS c FROM personnel WHERE personnel_code = ?', [_code(u)]);
  return !!(r && Number(r.c));
}

async function _reqPetty(t) {
  const u = await reqUser(t);
  if (_role(u) !== 'سرپرست' && !_isMgr(u) && !(await _petFlag(u))) throw new Error('فقط سرپرست یا مدیریت');
  return u;
}
function _parseJ(s) {
  const m = String(s || '').replace(/-/g, '/').match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  return m ? { jy: +m[1], jm: +m[2], jd: +m[3] } : null;
}
function _jToIso(s) {
  const j = _parseJ(s);
  if (!j || j.jy < 1300 || j.jy > 1500) return '';
  const want = j.jy + '/' + pad(j.jm) + '/' + pad(j.jd);
  const g = jalaliToGregorian(j.jy, j.jm, j.jd);
  for (const off of [0, -1, 1]) {
    const dt = new Date(g.gy, g.gm - 1, g.gd + off);
    if (toJalali(dt) === want) return dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());
  }
  return '';
}
function _isoToJ(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? toJalali(new Date(+m[1], +m[2] - 1, +m[3])) : '';
}
function _isoPlus(days) {
  const n = new Date(); n.setDate(n.getDate() + days);
  return n.getFullYear() + '-' + pad(n.getMonth() + 1) + '-' + pad(n.getDate());
}

async function pettyParseSms(p) {
  await _reqPetty(p.t);
  const r = parseBankSms(String(p.text || '').slice(0, 2000), _parseJ(toJalali(new Date())));
  r.dateIso = r.jalali ? _jToIso(r.jalali) : '';
  if (r.jalali && !r.dateIso) { r.ok = false; r.problems.push('تاریخ نامعتبر'); }
  return r;
}

function _saveImage(dataUrl) {
  const m = String(dataUrl || '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+\/=]+)$/);
  if (!m) throw new Error('فرمت عکس نامعتبر است');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_IMG) throw new Error('حجم عکس زیاد است');
  const ok = (m[1] === 'jpeg' && buf[0] === 0xFF && buf[1] === 0xD8)
    || (m[1] === 'png' && buf.slice(1, 4).toString() === 'PNG')
    || (m[1] === 'webp' && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP');
  if (!ok) throw new Error('فایل عکس معتبر نیست');
  const name = crypto.randomBytes(16).toString('hex') + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(path.join(DIR, name), buf, { flag: 'wx' });
  return name;
}

async function pettyAdd(p) {
  const u = await _reqPetty(p.t);
  const _acc = _role(u) === 'حسابدار';
  if (_role(u) !== 'سرپرست' && !_acc && !(await _petFlag(u))) throw new Error('ثبت تنخواه فقط برای سرپرست یا حسابدار است');
  if (_acc && p.type !== 'deposit') throw new Error('حسابدار فقط واریز ثبت می‌کند');
  if (!_acc && p.type === 'deposit') throw new Error('واریز را حسابداری ثبت می‌کند');
  let _sup = _code(u);
  if (_acc) {
    _sup = String(p.supervisorCode || '').trim();
    if (!_sup || !(await one("SELECT us.personnel_code FROM users us LEFT JOIN personnel pp ON pp.personnel_code COLLATE utf8mb4_unicode_ci = us.personnel_code COLLATE utf8mb4_unicode_ci WHERE us.personnel_code = ? AND (TRIM(us.role) = 'سرپرست' OR pp.can_petty = 1)", [_sup]))) throw new Error('سرپرست را انتخاب کنید');
  }
  if (_acc && !p.receipt) throw new Error('عکس فیش واریزی الزامی است');
  const iso = _jToIso(p.date);
  if (!iso) throw new Error('تاریخ نامعتبر است');
  if (iso > _isoPlus(1)) throw new Error('تاریخ نمی‌تواند در آینده باشد');
  const tp = String(p.time || '').match(/^(\d{1,2}):(\d{2})$/);
  const tm = tp ? pad(tp[1]) + ':' + tp[2] : null;
  const amt = Math.round(Number(p.amount));
  if (!isFinite(amt) || amt <= 0 || amt > 1e12) throw new Error('مبلغ نامعتبر است');
  if (p.type !== 'deposit' && p.type !== 'withdraw') throw new Error('نوع باید واریز یا برداشت باشد');
  const desc = String(p.description || '').trim().slice(0, 300);
  if (p.type === 'withdraw' && desc.length < 2) throw new Error('شرح را بنویسید');
  const pc = String(p.projectCode || '').trim() || null;
  if (pc && !(await one('SELECT project_code FROM projects WHERE project_code = ?', [pc]))) throw new Error('پروژه پیدا نشد');
  if (!_acc && _role(u) === 'ناظر' && pc && !(await one('SELECT 1 AS x FROM user_projects WHERE personnel_code = ? AND project_code = ?', [_code(u), pc]))) throw new Error('این پروژه برای شما مجاز نیست');
  const file = p.receipt ? _saveImage(p.receipt) : null;
  const balNum = (p.balanceAfter === null || p.balanceAfter === undefined || p.balanceAfter === '') ? NaN : Number(p.balanceAfter);
  const bal = isFinite(balNum) ? Math.round(balNum) : null;
  const src = p.source === 'sms' ? 'sms' : 'manual';
  const raw = src === 'sms' ? maskAccounts(String(p.rawSms || '').slice(0, 1500)) : null;
  const r = await exec(
    'INSERT INTO petty_cash (supervisor_code, entry_date, entry_time, amount, description, project_code, receipt_file, source, balance_after, raw_sms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [_sup, iso, tm, p.type === 'withdraw' ? -amt : amt, desc || null, pc, file, src, bal, raw]
  );
  return { ok: true, id: r && r.insertId };
}

async function pettyDelete(p) {
  const u = await _reqPetty(p.t);
  const _acc = _role(u) === 'حسابدار';
  if (_role(u) !== 'سرپرست' && !_acc && !(await _petFlag(u))) throw new Error('فقط سرپرست یا حسابدار');
  const id = parseInt(p.id, 10);
  if (!id) throw new Error('شناسه الزامی است');
  const r = _acc
    ? await one('SELECT id, receipt_file FROM petty_cash WHERE id = ? AND amount > 0 AND DATE(created_at) = CURDATE()', [id])
    : await one('SELECT id, receipt_file FROM petty_cash WHERE id = ? AND supervisor_code = ? AND amount < 0 AND DATE(created_at) = CURDATE()', [id, _code(u)]);
  if (!r) throw new Error(_acc ? 'فقط واریزهای امروز قابل حذف است' : 'فقط برداشت‌های امروزِ خودتان قابل حذف است');
  await exec('DELETE FROM petty_cash WHERE id = ?', [id]);
  if (r.receipt_file && FILE_RE.test(r.receipt_file)) { try { fs.unlinkSync(path.join(DIR, r.receipt_file)); } catch (e) {} }
  return { ok: true };
}

async function pettyList(p) {
  const u = await _reqPetty(p.t);
  const sup = _isMgr(u) ? String(p.supervisorCode || '').trim() : _code(u);
  if (!sup) throw new Error('سرپرست را انتخاب کنید');
  const where = ['pc.supervisor_code = ?']; const args = [sup];
  const pcode = String(p.projectCode || '').trim();
  if (pcode) { where.push('pc.project_code = ?'); args.push(pcode); }
  if (p.from) { const f = _jToIso(p.from); if (!f) throw new Error('تاریخ شروع نامعتبر است'); where.push('pc.entry_date >= ?'); args.push(f); }
  if (p.to) { const t2 = _jToIso(p.to); if (!t2) throw new Error('تاریخ پایان نامعتبر است'); where.push('pc.entry_date <= ?'); args.push(t2); }
  if (p.regDate) { const ri = _jToIso(String(p.regDate).trim()); if (!ri) throw new Error('تاریخ نامعتبر است'); where.push('DATE(pc.created_at) = ?'); args.push(ri); }
  const dir = p.order === 'asc' ? 'ASC' : 'DESC';
  const rows = await q(
    'SELECT pc.id, pc.entry_date, pc.entry_time, pc.amount, pc.description, pc.project_code, pr.name AS project_name, (pc.receipt_file IS NOT NULL) AS has_receipt, pc.source, (DATE(pc.created_at) = CURDATE()) AS today, DATE(pc.created_at) AS created_iso, CAST(TIME(pc.created_at) AS CHAR) AS created_time FROM petty_cash pc LEFT JOIN projects pr ON pr.project_code COLLATE utf8mb4_unicode_ci = pc.project_code COLLATE utf8mb4_unicode_ci WHERE ' + where.join(' AND ') + ' ORDER BY pc.entry_date ' + dir + ', pc.entry_time ' + dir + ', pc.id ' + dir + ' LIMIT 1000',
    args
  );
  const tot = await one('SELECT COALESCE(SUM(amount), 0) AS bal FROM petty_cash WHERE supervisor_code = ?', [sup]);
  let dep = 0, wd = 0;
  const list = rows.map((r) => {
    const a = Number(r.amount);
    if (a >= 0) dep += a; else wd += -a;
    return { id: r.id, date: _isoToJ(r.entry_date), dateIso: r.entry_date, time: r.entry_time || '', amount: a, description: r.description || '', projectCode: r.project_code || '', projectName: r.project_name || '', hasReceipt: !!Number(r.has_receipt), source: r.source, canDelete: !_isMgr(u) && !!Number(r.today), canEdit: (_role(u) === 'حسابدار' ? a > 0 : (!_isMgr(u) && a < 0)), createdDate: _isoToJ(r.created_iso), createdTime: String(r.created_time || '').substring(0, 5) };
  });
  return { supervisorCode: sup, balance: Number(tot.bal), deposit: dep, withdraw: wd, truncated: rows.length >= 1000, rows: list };
}

async function pettyReceipt(p) {
  const u = await _reqPetty(p.t);
  const r = await one('SELECT supervisor_code, receipt_file FROM petty_cash WHERE id = ?', [parseInt(p.id, 10) || 0]);
  if (!r || !r.receipt_file || !FILE_RE.test(r.receipt_file)) throw new Error('رسید پیدا نشد');
  if (!_isMgr(u) && String(r.supervisor_code) !== _code(u)) throw new Error('دسترسی ندارید');
  const buf = fs.readFileSync(path.join(DIR, r.receipt_file));
  const ext = r.receipt_file.split('.').pop();
  return { dataUrl: 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + buf.toString('base64') };
}

async function pettySupervisors(p) {
  const u = await _reqPetty(p.t);
  if (!_isMgr(u)) throw new Error('فقط مدیریت');
  const rows = await q("SELECT DISTINCT p.personnel_code AS code, p.name AS name FROM users us JOIN personnel p ON p.personnel_code = us.personnel_code WHERE (TRIM(us.role) = 'سرپرست' OR p.can_petty = 1) ORDER BY p.name");
  return { list: rows.map((r) => ({ code: r.code, name: r.name })) };
}

async function pettyEdit(p) {
  const u = await _reqPetty(p.t);
  const acc = _role(u) === 'حسابدار';
  if (_isMgr(u) && !acc) throw new Error('ویرایش فقط توسط ثبت‌کننده یا حسابدار انجام می‌شود');
  const id = parseInt(p.id, 10);
  if (!id) throw new Error('شناسه الزامی است');
  const r = acc
    ? await one('SELECT id, receipt_file, amount FROM petty_cash WHERE id = ? AND amount > 0', [id])
    : await one('SELECT id, receipt_file, amount FROM petty_cash WHERE id = ? AND supervisor_code = ? AND amount < 0', [id, _code(u)]);
  if (!r) throw new Error('ردیف پیدا نشد یا اجازه ویرایش ندارید');
  const iso = _jToIso(p.date);
  if (!iso) throw new Error('تاریخ نامعتبر است');
  if (iso > _isoPlus(1)) throw new Error('تاریخ نمی‌تواند در آینده باشد');
  const amt = Math.round(Number(p.amount));
  if (!isFinite(amt) || amt <= 0 || amt > 1e12) throw new Error('مبلغ نامعتبر است');
  const desc = String(p.description || '').trim().slice(0, 300);
  if (!acc && desc.length < 2) throw new Error('شرح را بنویسید');
  const pc = String(p.projectCode || '').trim() || null;
  if (pc && !(await one('SELECT project_code FROM projects WHERE project_code = ?', [pc]))) throw new Error('پروژه پیدا نشد');
  if (!acc && _role(u) === 'ناظر' && pc && !(await one('SELECT 1 AS x FROM user_projects WHERE personnel_code = ? AND project_code = ?', [_code(u), pc]))) throw new Error('این پروژه برای شما مجاز نیست');
  let file = r.receipt_file;
  if (p.receipt) {
    const nf = _saveImage(p.receipt);
    if (r.receipt_file && FILE_RE.test(r.receipt_file)) { try { fs.unlinkSync(path.join(DIR, r.receipt_file)); } catch (e) {} }
    file = nf;
  }
  await exec('UPDATE petty_cash SET entry_date = ?, amount = ?, description = ?, project_code = ?, receipt_file = ? WHERE id = ?',
    [iso, r.amount > 0 ? amt : -amt, desc || null, pc, file, id]);
  return { ok: true };
}

async function pettyWho(p) {
  const u = await reqUser(p.t);
  const ok = _role(u) === 'سرپرست' || _isMgr(u) || (await _petFlag(u));
  return { can: !!ok };
}

async function pettyProjects(p) {
  await _reqPetty(p.t);
  const rows = await q("SELECT project_code AS code, name FROM projects WHERE TRIM(status) = 'فعال' ORDER BY name");
  return { list: rows.map((r) => ({ code: String(r.code), name: r.name || '' })) };
}

module.exports = { pettyParseSms, pettyAdd, pettyDelete, pettyList, pettyReceipt, pettySupervisors, pettyWho, pettyProjects, pettyEdit };
