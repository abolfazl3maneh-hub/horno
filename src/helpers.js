const { q, one, exec, slash } = require('./db');

function dist(lat1, lng1, lat2, lng2) {
  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return 0;
  if (!lat1 && !lng1) return 0;
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) * Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

async function activeProjects() {
  return await q("SELECT project_code AS code, name FROM projects WHERE TRIM(status)='فعال'");
}

async function projByCode(code) {
  return await one(
    "SELECT project_code AS code, lat, lng, radius_m AS radius FROM projects WHERE project_code = ?",
    [code]
  );
}

async function openAtt(personnelCode) {
  const row = await one(
    `SELECT a.attendance_id, a.project_code, a.in_time, a.date_iso, p.name AS project_name
      FROM attendance a
      LEFT JOIN projects p ON p.project_code = a.project_code
      WHERE a.personnel_code = ? AND (a.out_time IS NULL OR a.out_time='') AND a.in_time IS NOT NULL
      ORDER BY a.id DESC LIMIT 1`,
    [personnelCode]
  );
  if (!row) return null;
  return {
    id: row.attendance_id,
    project: row.project_name || row.project_code,
    projectCode: row.project_code,
    inTime: row.in_time,
    dateIso: slash(row.date_iso)
  };
}

async function hasAttendanceForDay(personnelCode, isoDate) {
  const r = await one(
    "SELECT 1 AS x FROM attendance WHERE personnel_code = ? AND date_iso = ? AND in_time IS NOT NULL LIMIT 1",
    [personnelCode, isoDate]
  );
  return !!r;
}

async function countAttendanceToday(personnelCode, isoDate) {
  const r = await one(
    "SELECT COUNT(*) AS c FROM attendance WHERE personnel_code = ? AND date_iso = ? AND in_time IS NOT NULL",
    [personnelCode, isoDate]
  );
  return r ? r.c : 0;
}

async function hasHourlyLeaveForDay(personnelCode, jalaliDate) {
  const r = await one(
    `SELECT 1 AS x FROM leave_requests
      WHERE personnel_code = ? AND leave_date_jalali = ?
        AND type = 'ساعتی' AND TRIM(status) = 'تایید‌شده' LIMIT 1`,
    [personnelCode, jalaliDate]
  );
  return !!r;
}

const trim = (v) => String(v == null ? '' : v).trim();

// تردد دستی: هم ثبت سرپرست (manual_supervisor) و هم رکوردهای قدیمی (manual)
const MANUAL_SRC = "location_source IN ('manual','manual_supervisor','no_gps')";
// سازگاری با هر دو مقدار رایج در جدول
const PENDING_REVIEW = "(needs_review = 'بله' OR needs_review = 1)";
const DONE_REVIEW = "needs_review = 'خیر'";

async function personnelWithRole(personnelCode) {
  return await one(
    `SELECT p.personnel_code, p.name, p.supervisor, TRIM(p.status) AS p_status,
            TRIM(u.role) AS role, TRIM(u.status) AS u_status
       FROM personnel p
       LEFT JOIN users u ON u.personnel_code = p.personnel_code
      WHERE p.personnel_code = ?`,
    [trim(personnelCode)]
  );
}

async function isSupervisorOf(supervisorCode, personnelCode) {
  const r = await one(
    'SELECT 1 AS x FROM personnel WHERE personnel_code = ? AND supervisor = ? LIMIT 1',
    [trim(personnelCode), trim(supervisorCode)]
  );
  return !!r;
}

async function pendingManualForDay(personnelCode, isoDate) {
  const r = await one(
    `SELECT id FROM attendance
      WHERE personnel_code = ? AND date_iso = ? AND ${MANUAL_SRC}
        AND ${PENDING_REVIEW} LIMIT 1`,
    [trim(personnelCode), isoDate]
  );
  return r ? r.id : null;
}

async function listPendingManual(supervisorCode, limit) {
  const lim = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
  const params = [];
  let where = `WHERE ${MANUAL_SRC} AND ${PENDING_REVIEW} AND (record_status IS NULL OR record_status NOT IN ('approved','rejected'))`;
  if (supervisorCode) {
    where += ` AND personnel_code IN (
      SELECT personnel_code FROM personnel WHERE supervisor = ?)`;
    params.push(trim(supervisorCode));
  }
  const rows = await q(
    `SELECT id, attendance_id, personnel_code, project_code, date_iso, in_time, out_time,
            status, record_status, location_source, approved_by, approved_at
       FROM attendance ${where}
      ORDER BY id DESC LIMIT ${lim}`,
    params
  );
  return rows.map((r) => ({
    id: r.id,
    attendanceId: r.attendance_id,
    personnelCode: r.personnel_code,
    projectCode: r.project_code,
    dateIso: slash(r.date_iso),
    inTime: r.in_time,
    outTime: r.out_time,
    status: r.status,
    recordStatus: r.record_status,
    source: r.location_source,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at
  }));
}

async function approveManual(id, byCode, status) {
  const sets = ["record_status = 'approved'", DONE_REVIEW, 'approved_by = ?', 'approved_at = NOW()'];
  const params = [trim(byCode)];
  if (status) { sets.push('status = ?'); params.push(trim(status)); }
  params.push(id);
  const r = await exec(
    `UPDATE attendance SET ${sets.join(', ')}
      WHERE id = ? AND ${MANUAL_SRC} AND ${PENDING_REVIEW}`,
    params
  );
  if (!r.affectedRows) throw new Error('رکورد در انتظار تأیید پیدا نشد');
  return true;
}

async function rejectManual(id, byCode) {
  const r = await exec(
    `DELETE FROM attendance
      WHERE id = ? AND ${MANUAL_SRC} AND ${PENDING_REVIEW}`,
    [id]
  );
  if (!r.affectedRows) throw new Error('رکورد در انتظار تأیید پیدا نشد');
  return true;
}

async function nearestProject(lat, lng) {
  const rows = await q("SELECT project_code AS code, name, lat, lng, radius_m AS radius FROM projects WHERE TRIM(status)='فعال' AND lat IS NOT NULL AND lng IS NOT NULL AND lat <> 0 AND lng <> 0 AND radius_m > 0");
  let best = null;
  for (const r of rows) {
    const d = dist(lat, lng, parseFloat(r.lat), parseFloat(r.lng));
    if (!best || d < best.d) best = { code: r.code, name: r.name, radius: Number(r.radius), d: d };
  }
  return best;
}

module.exports = {
  dist, activeProjects, projByCode, openAtt,
  hasAttendanceForDay, countAttendanceToday, hasHourlyLeaveForDay,
  personnelWithRole, isSupervisorOf, pendingManualForDay,
  listPendingManual, approveManual, rejectManual, nearestProject
};
