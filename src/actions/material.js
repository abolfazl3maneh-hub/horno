// درخواست مصالح: ثبت، پاراف، تایید، خرید، دریافت با مدرک، حسابداری
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { q } = require('../db');
const auth = require('../auth');

const DIR = path.join(__dirname, '..', '..', 'private', 'material');
const MAX_IMG = 6 * 1024 * 1024;
const MAX_FILES = 12;
const FILE_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
const KINDS = ['receipt', 'weigh', 'invoice', 'other'];
const MGRS = ['مدیر', 'مدیرعامل'];
const STATUS_FA = {
  new: 'در انتظار بررسی',
  returned: 'برگشت‌خورده',
  approved: 'تایید شد – در انتظار خرید',
  purchased: 'خریداری‌شد – در انتظار تایید مدیر',
  mgr_ok: 'تایید خرید توسط مدیر – در انتظار ناظر',
  w_ok: 'در انتظار دریافت سرپرست',
  delivered: 'دریافت شد – در انتظار حسابداری',
  accounted: 'ثبت حسابداری شد',
  rejected: 'ردشده'
};
const COLS = "r.req_id AS reqId, r.project_code AS projectCode, r.item, r.qty, r.unit, DATE_FORMAT(r.need_date,'%Y-%m-%d') AS needDate, r.description, r.urgency, r.requester_code AS requesterCode, r.status, r.buyer_code AS buyerCode, DATE_FORMAT(r.created_at,'%Y-%m-%d %H:%i') AS createdAt";

const one = async (s, p) => { const r = await q(s, p || []); return r && r[0] ? r[0] : null; };
const isMgr = (u) => MGRS.includes(u.role);
const isCeo = (u) => u.role === 'مدیرعامل';
const ph = (a) => a.map(() => '?').join(',');

async function _me(t) {
  const u = await auth.userByToken(t);
  if (!u) throw new Error('دسترسی غیرمجاز');
  const b = await one('SELECT can_procure FROM personnel WHERE personnel_code = ?', [u.personnelCode]);
  u.canProc = !!(b && Number(b.can_procure));
  return u;
}
async function _myProjects(u) {
  const r = await q('SELECT project_code FROM user_projects WHERE personnel_code = ?', [String(u.personnelCode)]);
  return r.map((x) => x.project_code);
}
async function _nameMap(codes) {
  const cs = [...new Set(codes.filter(Boolean).map(String))];
  const nm = {};
  if (cs.length) {
    const ps = await q('SELECT personnel_code, name FROM personnel WHERE personnel_code IN (' + ph(cs) + ')', cs);
    ps.forEach((x) => { nm[String(x.personnel_code)] = x.name; });
  }
  return nm;
}
async function _decorate(rows) {
  const nm = await _nameMap(rows.flatMap((r) => [r.requesterCode, r.buyerCode]));
  const pcs = [...new Set(rows.map((r) => r.projectCode).filter(Boolean))];
  const pn = {};
  if (pcs.length) {
    const ps = await q('SELECT project_code, name FROM projects WHERE project_code IN (' + ph(pcs) + ')', pcs);
    ps.forEach((x) => { pn[x.project_code] = x.name; });
  }
  const wset = new Set();
  if (rows.length) {
    const ids = rows.map((r) => r.reqId);
    const wd = await q("SELECT DISTINCT req_id FROM material_log WHERE action = 'w_ok' AND req_id IN (" + ph(ids) + ')', ids);
    wd.forEach((x) => wset.add(x.req_id));
  }
  return rows.map((r) => Object.assign({}, r, {
    watcherOk: wset.has(r.reqId),
    qty: Number(r.qty),
    requesterName: nm[String(r.requesterCode)] || r.requesterCode,
    buyerName: r.buyerCode ? (nm[String(r.buyerCode)] || r.buyerCode) : '',
    projectName: pn[r.projectCode] || r.projectCode,
    statusFa: (r.status === 'new' && wset.has(r.reqId)) ? 'تایید ناظر – در انتظار مدیر' : (STATUS_FA[r.status] || r.status)
  }));
}
function _canSee(u, r, mp) {
  const me = String(u.personnelCode);
  if (isMgr(u)) return true;
  if (String(r.requesterCode) === me) return true;
  if (u.role === 'ناظر' && mp.includes(r.projectCode)) return true;
  if (u.canProc && String(r.buyerCode || '') === me) return true;
  if (u.role === 'حسابدار' && (r.status === 'delivered' || r.status === 'accounted')) return true;
  return false;
}
function _actions(u, r, mp, wDone) {
  const me = String(u.personnelCode), st = r.status;
  const mgr = isMgr(u);
  const isReq = String(r.requesterCode) === me;
  const isW = u.role === 'ناظر' && mp.includes(r.projectCode);
  const isBuyer = u.canProc && String(r.buyerCode || '') === me;
  const all = [], todo = [];
  const add = (a, t) => { if (!all.includes(a)) all.push(a); if (t && !todo.includes(a)) todo.push(a); };
  if (st !== 'rejected' && st !== 'accounted' && !(isW && !mgr && !isReq && !isBuyer)) add('comment');
  if (st === 'new') {
    if (isW && !wDone) { add('w_review', true); add('edit_qty'); }
    if (isCeo(u)) add('m_decide', true);
    if (mgr) add('edit_qty');
  }
  if (st === 'returned' && (isReq || mgr)) add('resubmit', isReq);
  if (st === 'approved') {
    if (mgr) { add('assign'); if (!r.buyerCode) add('buy', true); }
    if (isBuyer) add('buy', true);
  }
  if (st === 'purchased' && isCeo(u)) add('m_confirm', true);
  if (st === 'mgr_ok' && (isW || mgr)) add('w_confirm', isW);
  if (['approved', 'purchased', 'mgr_ok', 'w_ok'].includes(st) && (isReq || mgr || isBuyer)) add('upload');
  if (st === 'w_ok' && (isReq || mgr)) add('receive', isReq);
  if (st === 'delivered' && (u.role === 'حسابدار' || mgr)) add('account', u.role === 'حسابدار');
  return { all, todo };
}
async function _load(p) {
  const u = await _me(p.t);
  const r = await one('SELECT ' + COLS + ' FROM material_requests r WHERE r.req_id = ?', [String(p.reqId || '')]);
  if (!r) throw new Error('درخواست پیدا نشد');
  const mp = await _myProjects(u);
  if (!_canSee(u, r, mp)) throw new Error('دسترسی ندارید');
  let wd = false;
  if (u.role === 'ناظر') {
    const x = await one("SELECT 1 AS k FROM material_log WHERE req_id = ? AND actor_code = ? AND action = 'w_ok' LIMIT 1", [r.reqId, String(u.personnelCode)]);
    wd = !!x;
  }
  const a = _actions(u, r, mp, wd);
  return { u, r, mp, act: a.all };
}
function _need(act, a) {
  if (!act.includes(a)) throw new Error('این عملیات در وضعیت فعلی برای شما مجاز نیست');
}
async function _log(reqId, u, action, note, oq, nq) {
  await q('INSERT INTO material_log (req_id, actor_code, actor_role, action, note, old_qty, new_qty) VALUES (?,?,?,?,?,?,?)',
    [reqId, String(u.personnelCode), u.role, action, note || '', oq == null ? null : oq, nq == null ? null : nq]);
}
async function _move(r, from, to) {
  const closed = (to === 'accounted' || to === 'rejected') ? ', closed_at = NOW()' : '';
  await q('UPDATE material_requests SET status = ?' + closed + ' WHERE req_id = ? AND status = ?', [to, r.reqId, from]);
  const c = await one('SELECT status FROM material_requests WHERE req_id = ?', [r.reqId]);
  if (!c || c.status !== to) throw new Error('وضعیت درخواست تغییر کرده؛ صفحه را تازه کنید');
}
function _note(p, min, req) {
  const s = String(p.note || '').trim().slice(0, 1000);
  if (req && s.length < min) throw new Error('توضیح الزامی است (حداقل ' + min + ' حرف)');
  return s;
}
function _qty(v) {
  const n = Math.round(Number(v) * 100) / 100;
  if (!(n > 0) || n > 1e9) throw new Error('مقدار نامعتبر است');
  return n;
}
function _date(s) {
  s = String(s || '').trim().replace(/\//g, '-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const y = Number(s.slice(0, 4));
  if (y < 2000 || y > 2100 || isNaN(new Date(s + 'T00:00:00Z').getTime())) return null;
  return s;
}
async function _applyQty(r, u, p) {
  if (p.item !== undefined && p.item !== null) {
    const it = String(p.item).trim().slice(0, 200);
    if (it && it !== r.item) {
      if (it.length < 2) throw new Error('نوع مصالح را بنویسید');
      await q('UPDATE material_requests SET item = ? WHERE req_id = ?', [it, r.reqId]);
      await _log(r.reqId, u, 'item', 'از «' + r.item + '» به «' + it + '»');
      r.item = it;
    }
  }
  if (p.qty === undefined || p.qty === null || p.qty === '') return;
  const nq = _qty(p.qty);
  if (nq === Number(r.qty)) return;
  await q('UPDATE material_requests SET qty = ? WHERE req_id = ?', [nq, r.reqId]);
  await _log(r.reqId, u, 'qty', '', Number(r.qty), nq);
  r.qty = nq;
}
async function _checkBuyer(code) {
  if (!code) return null;
  const b = await one("SELECT personnel_code FROM personnel WHERE personnel_code = ? AND can_procure = 1 AND TRIM(status) = 'فعال'", [String(code)]);
  if (!b) throw new Error('این فرد مسئول خرید نیست');
  return String(code);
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

// ---------- فهرست‌های کمکی ----------
async function matSetProcure(p) {
  const u = await _me(p.t);
  if (!isMgr(u)) throw new Error('فقط مدیر');
  const code = String(p.code || '').trim();
  const v = Number(p.value) ? 1 : 0;
  const pe = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [code]);
  if (!pe) throw new Error('پرسنل پیدا نشد');
  await q('UPDATE personnel SET can_procure = ? WHERE personnel_code = ?', [v, code]);
  return { code, canProcure: v };
}
async function matWho(p) {
  const u = await _me(p.t);
  return { canProc: !!u.canProc, role: u.role };
}
async function matProjects(p) {
  const u = await _me(p.t);
  if (isMgr(u)) return await q('SELECT project_code AS code, name FROM projects ORDER BY project_code');
  const mp = await _myProjects(u);
  if (!mp.length) return [];
  return await q('SELECT project_code AS code, name FROM projects WHERE project_code IN (' + ph(mp) + ') ORDER BY project_code', mp);
}
async function matBuyers(p) {
  const u = await _me(p.t);
  if (!isMgr(u)) throw new Error('فقط مدیر');
  return await q("SELECT personnel_code AS code, name FROM personnel WHERE can_procure = 1 AND TRIM(status) = 'فعال' ORDER BY name");
}

// ---------- ثبت ----------
async function matCreate(p) {
  const u = await _me(p.t);
  if (u.role !== 'سرپرست' && u.role !== 'ناظر' && !isMgr(u)) throw new Error('فقط سرپرست یا مدیر می‌تواند درخواست ثبت کند');
  const code = String(p.projectCode || '').trim();
  const proj = await one('SELECT project_code FROM projects WHERE project_code = ?', [code]);
  if (!proj) throw new Error('پروژه نامعتبر است');
  if (!isMgr(u)) { const mp = await _myProjects(u); if (!mp.includes(code)) throw new Error('این پروژه به شما اختصاص ندارد'); }
  const item = String(p.item || '').trim().slice(0, 200);
  if (item.length < 2) throw new Error('نوع مصالح را بنویسید');
  const qty = _qty(p.qty);
  const unit = String(p.unit || '').trim().slice(0, 30);
  if (!unit) throw new Error('واحد را بنویسید');
  const nd = _date(p.needDate);
  if (!nd) throw new Error('تاریخ نیاز نامعتبر است');
  const desc = String(p.description || '').trim().slice(0, 2000);
  if (desc.length < 3) throw new Error('شرح نیاز را بنویسید');
  const urg = p.urgency === 'فوری' ? 'فوری' : 'عادی';
  const reqId = 'MR' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
  await q("INSERT INTO material_requests (req_id, project_code, item, qty, unit, need_date, description, urgency, requester_code, status) VALUES (?,?,?,?,?,?,?,?,?, 'new')",
    [reqId, code, item, qty, unit, nd, desc, urg, String(u.personnelCode)]);
  await _log(reqId, u, 'create', desc, null, qty);
  if (u.role === 'ناظر') await _log(reqId, u, 'w_ok', 'تایید ناظر (ثبت‌کننده)', null, null);
  return { reqId, status: 'new' };
}

// ---------- فهرست و جزئیات ----------
async function matList(p) {
  const u = await _me(p.t);
  const mp = await _myProjects(u);
  let cl = ['r.requester_code = ?'];
  const pr = [String(u.personnelCode)];
  if (isMgr(u)) { cl = ['1=1']; pr.length = 0; }
  else {
    if (u.role === 'ناظر' && mp.length) { cl.push('r.project_code IN (' + ph(mp) + ')'); pr.push(...mp); }
    if (u.canProc) { cl.push('r.buyer_code = ?'); pr.push(String(u.personnelCode)); }
    if (u.role === 'حسابدار') cl.push("r.status IN ('delivered','accounted')");
  }
  let where = '(' + cl.join(' OR ') + ')';
  if (p.status === 'open') where += " AND r.status NOT IN ('delivered','accounted','rejected')";
  else if (p.status === 'done') where += " AND r.status IN ('delivered','accounted','rejected')";
  else if (p.status && STATUS_FA[p.status]) { where += ' AND r.status = ?'; pr.push(p.status); }
  if (p.projectCode) { where += ' AND r.project_code = ?'; pr.push(String(p.projectCode)); }
  const rows = await q('SELECT ' + COLS + ' FROM material_requests r WHERE ' + where + ' ORDER BY r.id DESC LIMIT 300', pr);
  const wdone = new Set();
  if (u.role === 'ناظر' && rows.length) {
    const ids = rows.map((r) => r.reqId);
    const d = await q("SELECT DISTINCT req_id FROM material_log WHERE actor_code = ? AND action = 'w_ok' AND req_id IN (" + ph(ids) + ')', [String(u.personnelCode), ...ids]);
    d.forEach((x) => wdone.add(x.req_id));
  }
  const list = await _decorate(rows);
  const out = [];
  for (const r of list) {
    const a = _actions(u, r, mp, wdone.has(r.reqId));
    r.actions = a.all; r.todo = a.todo;
    if (p.inbox && !a.todo.length) continue;
    out.push(r);
  }
  return { rows: out, count: out.length };
}
async function matGet(p) {
  const { u, r, mp } = await _load(p);
  const [d] = await _decorate([r]);
  const logs = await q("SELECT actor_code, actor_role, action, note, old_qty, new_qty, DATE_FORMAT(created_at,'%Y-%m-%d %H:%i') AS at FROM material_log WHERE req_id = ? ORDER BY id", [r.reqId]);
  const files = await q("SELECT file_id AS fileId, kind, uploader_code, DATE_FORMAT(created_at,'%Y-%m-%d %H:%i') AS at FROM material_files WHERE req_id = ? ORDER BY id", [r.reqId]);
  const nm = await _nameMap(logs.map((l) => l.actor_code).concat(files.map((f) => f.uploader_code)));
  const wd = logs.some((l) => l.action === 'w_ok' && String(l.actor_code) === String(u.personnelCode));
  const a = _actions(u, r, mp, wd);
  return {
    req: d,
    log: logs.map((l) => ({ actor: nm[String(l.actor_code)] || l.actor_code, role: l.actor_role, action: l.action, note: l.note, oldQty: l.old_qty == null ? null : Number(l.old_qty), newQty: l.new_qty == null ? null : Number(l.new_qty), at: l.at })),
    files: files.map((f) => ({ fileId: f.fileId, kind: f.kind, by: nm[String(f.uploader_code)] || f.uploader_code, at: f.at })),
    actions: a.all, todo: a.todo
  };
}

// ---------- پاراف و تصمیم ----------
async function matComment(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'comment');
  const note = _note(p, 2, true);
  await _log(r.reqId, u, 'note', note);
  return { reqId: r.reqId, status: r.status };
}
async function matEdit(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'edit_qty');
  if ((p.qty === undefined || p.qty === null || p.qty === '') && (p.item === undefined || p.item === null || p.item === '')) throw new Error('مقدار یا نوع مصالح را وارد کنید');
  await _applyQty(r, u, p);
  const note = _note(p, 0, false);
  if (note) await _log(r.reqId, u, 'note', note);
  return { reqId: r.reqId, qty: Number(r.qty) };
}
async function matWatcherReview(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'w_review');
  await _applyQty(r, u, p);
  if (p.decision === 'return') {
    const note = _note(p, 3, true);
    await _move(r, 'new', 'returned');
    await _log(r.reqId, u, 'w_return', note);
    return { reqId: r.reqId, status: 'returned' };
  }
  if (p.decision !== 'ok') throw new Error('تصمیم نامعتبر');
  await _log(r.reqId, u, 'w_ok', _note(p, 0, false));
  return { reqId: r.reqId, status: r.status };
}
async function matMgrDecide(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'm_decide');
  await _applyQty(r, u, p);
  if (p.decision === 'approve') {
    const note = _note(p, 3, true);
    const buyer = await _checkBuyer(p.buyerCode);
    await q('UPDATE material_requests SET buyer_code = ? WHERE req_id = ?', [buyer, r.reqId]);
    await _move(r, 'new', 'approved');
    await _log(r.reqId, u, 'm_approve', note);
    return { reqId: r.reqId, status: 'approved' };
  }
  if (p.decision === 'return') {
    const note = _note(p, 3, true);
    await _move(r, 'new', 'returned');
    await _log(r.reqId, u, 'm_return', note);
    return { reqId: r.reqId, status: 'returned' };
  }
  if (p.decision === 'reject') {
    const note = _note(p, 3, true);
    await _move(r, 'new', 'returned');
    await _log(r.reqId, u, 'm_return', note);
    return { reqId: r.reqId, status: 'returned' };
  }
  throw new Error('تصمیم نامعتبر');
}
async function matResubmit(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'resubmit');
  const sets = [], vals = [];
  if (p.item !== undefined) { const v = String(p.item).trim().slice(0, 200); if (v.length < 2) throw new Error('نوع مصالح را بنویسید'); sets.push('item = ?'); vals.push(v); }
  if (p.unit !== undefined) { const v = String(p.unit).trim().slice(0, 30); if (!v) throw new Error('واحد را بنویسید'); sets.push('unit = ?'); vals.push(v); }
  if (p.description !== undefined) { const v = String(p.description).trim().slice(0, 2000); if (v.length < 3) throw new Error('شرح نیاز را بنویسید'); sets.push('description = ?'); vals.push(v); }
  if (p.needDate !== undefined) { const v = _date(p.needDate); if (!v) throw new Error('تاریخ نیاز نامعتبر است'); sets.push('need_date = ?'); vals.push(v); }
  if (p.urgency !== undefined) { sets.push('urgency = ?'); vals.push(p.urgency === 'فوری' ? 'فوری' : 'عادی'); }
  if (sets.length) await q('UPDATE material_requests SET ' + sets.join(', ') + ' WHERE req_id = ?', [...vals, r.reqId]);
  await _applyQty(r, u, p);
  await _move(r, 'returned', 'new');
  await _log(r.reqId, u, 'resubmit', _note(p, 0, false));
  return { reqId: r.reqId, status: 'new' };
}

// ---------- خرید ----------
async function matAssign(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'assign');
  const buyer = await _checkBuyer(p.buyerCode);
  await q('UPDATE material_requests SET buyer_code = ? WHERE req_id = ?', [buyer, r.reqId]);
  await _log(r.reqId, u, 'assign', buyer ? 'ارجاع به ' + buyer : 'خریدار برداشته شد');
  return { reqId: r.reqId, buyerCode: buyer };
}
async function matBuy(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'buy');
  const note = _note(p, 5, true);
  await _move(r, 'approved', 'purchased');
  await _log(r.reqId, u, 'buy', note);
  if (isCeo(u)) {
    const w = await one("SELECT COUNT(*) AS c FROM users us JOIN user_projects up ON up.personnel_code COLLATE utf8mb4_unicode_ci = us.personnel_code COLLATE utf8mb4_unicode_ci WHERE TRIM(us.role) = 'ناظر' AND TRIM(us.status) = 'فعال' AND up.project_code = ?", [r.projectCode]);
    const hasW = w && Number(w.c) > 0;
    await _move(r, 'purchased', hasW ? 'mgr_ok' : 'w_ok');
    await _log(r.reqId, u, 'm_confirm', 'خرید توسط مدیرعامل؛ تایید خودکار' + (hasW ? '' : ' (ناظری برای پروژه تعریف نشده؛ مرحله ناظر رد شد)'));
    return { reqId: r.reqId, status: hasW ? 'mgr_ok' : 'w_ok' };
  }
  return { reqId: r.reqId, status: 'purchased' };
}
async function matMgrConfirm(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'm_confirm');
  if (p.decision === 'back') {
    const note = _note(p, 3, true);
    await _move(r, 'purchased', 'approved');
    await _log(r.reqId, u, 'm_back', note);
    return { reqId: r.reqId, status: 'approved' };
  }
  if (p.decision !== 'ok') throw new Error('تصمیم نامعتبر');
  const w = await one("SELECT COUNT(*) AS c FROM users us JOIN user_projects up ON up.personnel_code COLLATE utf8mb4_unicode_ci = us.personnel_code COLLATE utf8mb4_unicode_ci WHERE TRIM(us.role) = 'ناظر' AND TRIM(us.status) = 'فعال' AND up.project_code = ?", [r.projectCode]);
  const hasW = w && Number(w.c) > 0;
  await _move(r, 'purchased', hasW ? 'mgr_ok' : 'w_ok');
  await _log(r.reqId, u, 'm_confirm', _note(p, 0, false) + (hasW ? '' : ' (ناظری برای پروژه تعریف نشده؛ مرحله ناظر رد شد)'));
  return { reqId: r.reqId, status: hasW ? 'mgr_ok' : 'w_ok' };
}
async function matWatcherConfirm(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'w_confirm');
  await _move(r, 'mgr_ok', 'w_ok');
  await _log(r.reqId, u, 'w_confirm', _note(p, 0, false));
  return { reqId: r.reqId, status: 'w_ok' };
}

// ---------- مدارک و دریافت ----------
async function matUpload(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'upload');
  const kind = KINDS.includes(p.kind) ? p.kind : 'other';
  const cnt = await one('SELECT COUNT(*) AS c FROM material_files WHERE req_id = ?', [r.reqId]);
  if (Number(cnt.c) >= MAX_FILES) throw new Error('حداکثر ' + MAX_FILES + ' مدرک برای هر درخواست');
  const name = _saveImage(p.img);
  const fileId = 'MF' + crypto.randomBytes(8).toString('hex');
  await q('INSERT INTO material_files (file_id, req_id, kind, file_name, uploader_code) VALUES (?,?,?,?,?)', [fileId, r.reqId, kind, name, String(u.personnelCode)]);
  await _log(r.reqId, u, 'file', kind);
  return { fileId, kind };
}
async function matFile(p) {
  const u = await _me(p.t);
  const f = await one('SELECT req_id, kind, file_name FROM material_files WHERE file_id = ?', [String(p.fileId || '')]);
  if (!f || !FILE_RE.test(f.file_name)) throw new Error('مدرک پیدا نشد');
  const r = await one('SELECT ' + COLS + ' FROM material_requests r WHERE r.req_id = ?', [f.req_id]);
  if (!r) throw new Error('درخواست پیدا نشد');
  const mp = await _myProjects(u);
  if (!_canSee(u, r, mp)) throw new Error('دسترسی ندارید');
  const buf = fs.readFileSync(path.join(DIR, f.file_name));
  const ext = f.file_name.split('.').pop();
  return { kind: f.kind, dataUrl: 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + buf.toString('base64') };
}
async function matReceive(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'receive');
  const cnt = await one('SELECT COUNT(*) AS c FROM material_files WHERE req_id = ?', [r.reqId]);
  if (!Number(cnt.c)) throw new Error('ثبت حداقل یک مدرک (رسید، قبض باسکول یا فاکتور) الزامی است');
  await _move(r, 'w_ok', 'delivered');
  await _log(r.reqId, u, 'receive', _note(p, 0, false));
  return { reqId: r.reqId, status: 'delivered' };
}
async function matAccount(p) {
  const { u, r, act } = await _load(p);
  _need(act, 'account');
  await _move(r, 'delivered', 'accounted');
  await _log(r.reqId, u, 'account', _note(p, 0, false));
  return { reqId: r.reqId, status: 'accounted' };
}

module.exports = {
  matWho, matSetProcure, matProjects, matBuyers, matCreate, matList, matGet, matComment, matEdit,
  matWatcherReview, matMgrDecide, matResubmit, matAssign, matBuy, matMgrConfirm,
  matWatcherConfirm, matUpload, matFile, matReceive, matAccount
};
