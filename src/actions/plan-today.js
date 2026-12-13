// plan-today.js — برنامهٔ امروز در داشبورد (مدیر/مدیرعامل/ناظر): ورود نزده‌ها + ثبت ورود
const auth = require('../auth');
const scope = require('../scope');
const { q, one } = require('../db');
const ADM = ['مدیر', 'مدیرعامل'];
const OKST = 'تایید\u200cشده';
const C = ' COLLATE utf8mb4_unicode_ci';

async function _assertViewer(u){
  const role = String(u.role || '').trim();
  if (ADM.includes(role)) return role;
  if (role === 'ناظر' && (await scope.permFlag(u, 'can_workerplan'))) return role;
  throw new Error('دسترسی ندارید');
}
function _today(){ const n = new Date(); return n.getFullYear() + '-' + String(n.getMonth()+1).padStart(2,'0') + '-' + String(n.getDate()).padStart(2,'0'); }
function _nowHm(){ const n = new Date(); return String(n.getHours()).padStart(2,'0') + ':' + String(n.getMinutes()).padStart(2,'0'); }
function _allowed(vis, code){ return !Array.isArray(vis) || vis.map(String).includes(String(code)); }

async function planToday(p){
  const u = await auth.reqUser(p.t);
  await _assertViewer(u);
  const today = _today();
  const vis = await scope.visibleProjects(u);
  let rows = await q(
    "SELECT wp.id, wp.worker_code, wp.project_code, wp.supervisor_code, wp.status, " +
    "(SELECT name FROM personnel WHERE personnel_code" + C + "=wp.worker_code" + C + " LIMIT 1) AS wname, " +
    "(SELECT name FROM projects WHERE project_code" + C + "=wp.project_code" + C + " LIMIT 1) AS pname, " +
    "(SELECT name FROM personnel WHERE personnel_code" + C + "=wp.supervisor_code" + C + " LIMIT 1) AS sname " +
    "FROM worker_plan wp WHERE wp.plan_date = ? AND wp.status IN ('planned','clocked') ORDER BY pname, wname", [today]);
  rows = rows.filter(r => _allowed(vis, r.project_code));
  let entered = new Set();
  if (rows.length) {
    const codes = [...new Set(rows.map(r => String(r.worker_code)))];
    const ph = codes.map(() => '?').join(',');
    const er = await q("SELECT DISTINCT personnel_code pc FROM attendance WHERE date_iso = ? AND in_time IS NOT NULL AND in_time <> '' AND personnel_code IN (" + ph + ")", [today, ...codes]);
    entered = new Set(er.map(x => String(x.pc).trim()));
  }
  const items = rows.filter(r => r.status === 'planned' && !entered.has(String(r.worker_code).trim())).map(r => ({
    planId: r.id, code: String(r.worker_code), name: r.wname || String(r.worker_code),
    projectCode: String(r.project_code), project: r.pname || String(r.project_code),
    supervisorCode: String(r.supervisor_code), supervisorName: r.sname || ''
  }));
  return { date: today, total: rows.length, entered: rows.length - items.length, items };
}

async function planEnter(p){
  const u = await auth.reqUser(p.t);
  const role = await _assertViewer(u);
  const me = String(u.personnelCode ?? u.personnel_code);
  const today = _today();
  const id = parseInt(p.planId, 10);
  if (!id) throw new Error('شناسه برنامه نامعتبر');
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(p.time || '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error('ساعت نامعتبر (مثال 07:30)');
  const hm = String(m[1]).padStart(2, '0') + ':' + m[2];
  if (hm > _nowHm()) throw new Error('ساعت ورود در آینده است');

  const plan = await one("SELECT id, worker_code, project_code, status, DATE_FORMAT(plan_date,'%Y-%m-%d') d FROM worker_plan WHERE id = ? LIMIT 1", [id]);
  if (!plan) throw new Error('برنامه پیدا نشد');
  if (plan.d !== today) throw new Error('این برنامه برای امروز نیست');
  if (plan.status !== 'planned') throw new Error('این برنامه قبلاً استفاده یا لغو شده');
  const vis = await scope.visibleProjects(u);
  if (!_allowed(vis, plan.project_code)) throw new Error('این پروژه برای شما مجاز نیست');

  const code = String(plan.worker_code).trim();
  const w = await one("SELECT personnel_code FROM personnel WHERE personnel_code = ? AND TRIM(status)='فعال' LIMIT 1", [code]);
  if (!w) throw new Error('کارگر فعال پیدا نشد');
  const ex = await one("SELECT id FROM attendance WHERE personnel_code = ? AND date_iso = ? AND in_time IS NOT NULL AND in_time <> '' LIMIT 1", [code, today]);
  if (ex) throw new Error('برای این کارگر امروز ورود ثبت شده است');

  const pr = await one("SELECT lat, lng FROM projects WHERE project_code = ? LIMIT 1", [plan.project_code]);
  const attId = 'ATT' + Date.now() + String(Math.floor(Math.random() * 900) + 100);
  await q(
    "INSERT INTO attendance (attendance_id, personnel_code, project_code, date_iso, in_time, in_lat, in_lng, status, needs_review, location_source, record_status, approved_by, approved_at, notes, entered_by) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NOW(),?,?)",
    [attId, code, plan.project_code, today, hm, pr ? pr.lat : null, pr ? pr.lng : null, OKST, 'خیر', 'by_supervisor', 'approved', me,
     'ثبت ورود توسط ' + role + ' ' + me + ' (بدون GPS، طبق برنامه امروز)', me]);
  await q("UPDATE worker_plan SET status='clocked', attendance_id=?, updated_by=?, updated_at=NOW() WHERE id=?", [attId, me, id]);
  return { ok: true, attendanceId: attId, time: hm };
}

module.exports = { planToday, planEnter };
