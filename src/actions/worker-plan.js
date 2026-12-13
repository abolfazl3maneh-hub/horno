// worker-plan.js — برنامه شبانه کارگران (ناظر/مدیر می‌سازد، سرپرست می‌بیند)
const auth = require('../auth');
const scope = require('../scope');
const { q, one } = require('../db');

const ADM = ['مدیر', 'مدیرعامل'];
const PLAN_TABLE = 'worker_plan';

// تبدیل 'YYYY-MM-DD' یا 'YYYY/MM/DD' به همان فرمت استاندارد YYYY-MM-DD
function _iso(d) {
  const s = String(d || '').trim().replace(/\//g, '-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('تاریخ نامعتبر');
  return s;
}

// اجرای کوئری (سازگار با q که آرایه برمی‌گرداند)
async function _rows(sql, params) {
  return await q(sql, params || []);
}

// آیا کاربر مجاز به برنامه‌ریزی است
async function _assertPlanner(u) {
  const role = String(u.role || '').trim();
  if (ADM.includes(role)) return;
  if (role === 'ناظر' || role === 'سرپرست') {
    if (!(await scope.permFlag(u, 'can_workerplan'))) throw new Error('دسترسی برنامه‌ریزی برای شما فعال نیست؛ از مدیر بخواهید');
    return;
  }
  throw new Error('فقط ناظر، سرپرست، مدیر و مدیرعامل');
}

// آیا این پروژه برای کاربر مجاز است (ناظر: فقط پروژه‌هایش)
async function _assertProjectAllowed(u, code) {
  if (ADM.includes(String(u.role || '').trim())) return;
  if (String(u.role || '').trim() !== 'ناظر') return;
  const vis = await scope.visibleProjects(u);
  if (Array.isArray(vis) && !vis.map(String).includes(String(code))) {
    throw new Error('این پروژه برای شما مجاز نیست');
  }
}

// آیا این سرپرست برای ناظر قابل‌انتخاب است؟ (سرپرست روی یکی از پروژه‌های ناظر باشد)
async function _assertSupervisorAllowed(u, supCode) {
  if (ADM.includes(String(u.role || '').trim())) return;
  if (String(u.role || '').trim() !== 'ناظر') return;
  const vis = await scope.visibleProjects(u);
  if (!Array.isArray(vis) || !vis.length) throw new Error('شما پروژه‌ای ندارید');
  const ph = vis.map(() => '?').join(',');
  const r = await one(
    "SELECT 1 AS x FROM user_projects WHERE personnel_code = ? AND project_code IN (" + ph + ") LIMIT 1",
    [String(supCode), ...vis]
  );
  if (!r) throw new Error('این سرپرست در پروژه‌های شما نیست');
}

// لیست پرسنل برای صفحه برنامه (فقط کارگران فعال)
async function _activeWorkers() {
  return await _rows(
    "SELECT p.personnel_code AS code, p.name AS name, p.position AS position " +
    "FROM personnel p " +
    "LEFT JOIN users u ON u.personnel_code COLLATE utf8mb4_unicode_ci = p.personnel_code COLLATE utf8mb4_unicode_ci " +
    "WHERE TRIM(p.status) = 'فعال' " +
    "  AND (u.role IS NULL OR TRIM(u.role) = 'کارگر' OR TRIM(u.role) = '') " +
    "ORDER BY p.name"
  );
}

// لیست پروژه‌ها با فیلتر دسترسی
async function _projectsForUser(u) {
  const vis = await scope.visibleProjects(u);
  if (vis === null) {
    return await _rows("SELECT project_code AS code, name FROM projects WHERE TRIM(status)='فعال' ORDER BY name");
  }
  if (!vis.length) return [];
  const ph = vis.map(() => '?').join(',');
  return await _rows("SELECT project_code AS code, name FROM projects WHERE TRIM(status)='فعال' AND project_code IN (" + ph + ") ORDER BY name", vis);
}

// لیست سرپرست‌ها (نقش سرپرست، فعال)
async function _supervisorsForUser(u) {
  if (ADM.includes(String(u.role || '').trim())) {
    return await _rows(
      "SELECT p.personnel_code AS code, p.name AS name FROM personnel p " +
      "LEFT JOIN users us ON us.personnel_code COLLATE utf8mb4_unicode_ci = p.personnel_code COLLATE utf8mb4_unicode_ci " +
      "WHERE TRIM(p.status)='فعال' AND TRIM(us.role)='سرپرست' ORDER BY p.name"
    );
  }
  // ناظر: فقط سرپرست‌هایی که در یکی از پروژه‌هایش هستند
  const vis = await scope.visibleProjects(u);
  if (!Array.isArray(vis) || !vis.length) return [];
  const ph = vis.map(() => '?').join(',');
  return await _rows(
    "SELECT DISTINCT p.personnel_code AS code, p.name AS name FROM personnel p " +
    "LEFT JOIN users us ON us.personnel_code COLLATE utf8mb4_unicode_ci = p.personnel_code COLLATE utf8mb4_unicode_ci " +
    "WHERE TRIM(p.status)='فعال' AND TRIM(us.role)='سرپرست' " +
    "AND p.personnel_code IN (SELECT personnel_code FROM user_projects WHERE project_code IN (" + ph + ")) " +
    "ORDER BY p.name", vis
  );
}

// اکشن ۱: داده‌های صفحه برنامه (تاریخ + لیست کارگران + پروژه‌ها + سرپرست‌ها + برنامه موجود)
async function planList(p) {
  const u = await auth.reqUser(p.t);
  await _assertPlanner(u);
  const date = _iso(p.date);

  const [workers, projects, supervisors, plans] = await Promise.all([
    _activeWorkers(),
    _projectsForUser(u),
    _supervisorsForUser(u),
    _rows("SELECT wp.id, wp.worker_code, wp.project_code, wp.supervisor_code, wp.status, wp.attendance_id, wp.created_by, wp.updated_by, " +
          "(SELECT name FROM personnel WHERE personnel_code COLLATE utf8mb4_unicode_ci = wp.created_by COLLATE utf8mb4_unicode_ci LIMIT 1) AS cname, " +
          "(SELECT name FROM personnel WHERE personnel_code COLLATE utf8mb4_unicode_ci = wp.updated_by COLLATE utf8mb4_unicode_ci LIMIT 1) AS uname " +
          "FROM " + PLAN_TABLE + " wp WHERE wp.plan_date = ? AND wp.status <> 'cancelled'", [date])
  ]);

  const planMap = {};
  plans.forEach(r => { planMap[String(r.worker_code)] = {
    id: r.id, project: r.project_code, supervisor: r.supervisor_code,
    status: r.status, attendanceId: r.attendance_id,
    createdBy: r.created_by, createdByName: r.cname || r.created_by || '',
    updatedBy: r.updated_by || '', updatedByName: r.uname || r.updated_by || '',
    changed: !!r.updated_by && String(r.updated_by) !== String(r.created_by)
  }; });

  return {
    date,
    workers: workers.map(w => ({
      code: String(w.code), name: w.name || '', position: w.position || '',
      plan: planMap[String(w.code)] || null
    })),
    projects: projects.map(x => ({ code: String(x.code), name: x.name || '' })),
    supervisors: supervisors.map(x => ({ code: String(x.code), name: x.name || '' }))
  };
}

// اکشن ۲: ذخیره گروهی برنامه (چند کارگر + یک پروژه + یک سرپرست + تاریخ)
async function planSave(p) {
  const u = await auth.reqUser(p.t);
  await _assertPlanner(u);
  const date = _iso(p.date);
  const project = String(p.project || '').trim();
  const supervisor = String(p.supervisor || '').trim();
  const codes = [...new Set((Array.isArray(p.codes) ? p.codes : []).map(c => String(c).trim()).filter(Boolean))];
  if (!project) throw new Error('پروژه انتخاب نشده');
  if (!supervisor) throw new Error('سرپرست انتخاب نشده');
  if (!codes.length) throw new Error('هیچ کارگری انتخاب نشده');
  if (codes.length > 300) throw new Error('حداکثر ۳۰۰ نفر در هر بار');

  await _assertProjectAllowed(u, project);
  await _assertSupervisorAllowed(u, supervisor);

  const me = String(u.personnelCode ?? u.personnel_code);
  let saved = 0, skipped = 0;
  const failed = [];

  for (const code of codes) {
    try {
      // بررسی وجود کارگر
      const w = await one(
        "SELECT personnel_code FROM personnel WHERE personnel_code = ? AND TRIM(status)='فعال' LIMIT 1", [code]);
      if (!w) { failed.push({ code, error: 'کارگر فعال پیدا نشد' }); continue; }

      // upsert: اگر ردیف planned وجود داشت به‌روزرسانی، وگرنه درج
      const existing = await one(
        "SELECT id, status FROM " + PLAN_TABLE + " WHERE plan_date = ? AND worker_code = ? LIMIT 1",
        [date, code]);

      if (existing && existing.status === 'clocked') {
        skipped++; // تردد خورده، دست نزن
        continue;
      }

      if (existing) {
        await q(
          "UPDATE " + PLAN_TABLE + " SET project_code=?, supervisor_code=?, created_by=IF(status='cancelled',?,created_by), updated_by=IF(status='cancelled',NULL,?), attendance_id=NULL, status='planned', updated_at=NOW() WHERE id=?",
          [project, supervisor, me, me, existing.id]
        );
      } else {
        await q(
          "INSERT INTO " + PLAN_TABLE + " (plan_date, worker_code, project_code, supervisor_code, status, created_by) VALUES (?,?,?,?,'planned',?)",
          [date, code, project, supervisor, me]
        );
      }
      saved++;
    } catch (e) {
      failed.push({ code, error: e.message });
    }
  }

  return { saved, skipped, failed, date, project, supervisor };
}

// اکشن ۳: حذف یک ردیف برنامه (فقط اگر clocked نشده باشد)
async function planDelete(p) {
  const u = await auth.reqUser(p.t);
  await _assertPlanner(u);
  const id = parseInt(p.id, 10);
  if (!id) throw new Error('شناسه نامعتبر');
  const row = await one("SELECT status FROM " + PLAN_TABLE + " WHERE id = ? LIMIT 1", [id]);
  if (!row) throw new Error('ردیف پیدا نشد');
  if (row.status === 'clocked') throw new Error('این ردیف تردد خورده و قابل حذف نیست');
  await q("UPDATE " + PLAN_TABLE + " SET status='cancelled', updated_by=?, updated_at=NOW() WHERE id = ?", [String(u.personnelCode ?? u.personnel_code), id]);
  return { ok: true, id };
}

// اکشن ۴: برنامه امروز برای سرپرست (فقط ردیف‌های خودش)
async function supTodayPlan(p) {
  const u = await auth.reqMgr(p.t);
  const me = String(u.personnelCode ?? u.personnel_code);
  const role = String(u.role || '').trim();
  if (role !== 'سرپرست') throw new Error('فقط سرپرست');

  // امروز به وقت تهران (ساعت سرور تهران است)
  const now = new Date();
  const today = now.getFullYear() + '-' + String(now.getMonth()+1).padStart(2,'0') + '-' + String(now.getDate()).padStart(2,'0');

  const rows = await _rows(
    "SELECT wp.id, wp.worker_code, wp.project_code, wp.supervisor_code, wp.status, wp.attendance_id, " +
    "       p.name AS worker_name, pr.name AS project_name, a.in_time AS in_time, a.out_time AS out_time, a.attendance_id AS cur_att " +
    "FROM " + PLAN_TABLE + " wp " +
    "LEFT JOIN personnel p ON p.personnel_code COLLATE utf8mb4_unicode_ci = wp.worker_code COLLATE utf8mb4_unicode_ci " +
    "LEFT JOIN projects pr ON pr.project_code COLLATE utf8mb4_unicode_ci = wp.project_code COLLATE utf8mb4_unicode_ci " +
    "LEFT JOIN attendance a ON a.id = (SELECT MAX(a2.id) FROM attendance a2 WHERE a2.personnel_code COLLATE utf8mb4_unicode_ci = wp.worker_code COLLATE utf8mb4_unicode_ci AND a2.date_iso = ? AND a2.in_time IS NOT NULL) " +
    "WHERE wp.plan_date = ? AND wp.supervisor_code = ? AND wp.status IN ('planned','clocked') " +
    "ORDER BY (wp.status='clocked') ASC, p.name",
    [today, today, me]
  );

  return {
    date: today,
    items: rows.map(r => ({
      id: r.id,
      code: String(r.worker_code),
      name: r.worker_name || r.worker_code,
      projectCode: r.project_code,
      project: r.project_name || r.project_code,
      supervisorCode: r.supervisor_code,
      status: r.status,
      clocked: r.status === 'clocked',
      attendanceId: r.cur_att || r.attendance_id || null,
      inTime: String(r.in_time || '').substring(0, 5),
      outTime: String(r.out_time || '').substring(0, 5),
      open: r.status === 'clocked' && !r.out_time
    }))
  };
}

module.exports = { planList, planSave, planDelete, supTodayPlan };
