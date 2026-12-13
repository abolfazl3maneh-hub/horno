const auth = require('../auth');
const { q, one, slash } = require('../db');
const { toJalali } = require('../jalali');
const scope = require('../scope');

function isoOf(d) {
  const n = d instanceof Date ? d : new Date(d);
  return n.getFullYear() + '-' + String(n.getMonth()+1).padStart(2,'0') + '-' + String(n.getDate()).padStart(2,'0');
}

async function dashboard(p) {
  const u = await auth.userByToken(p.t);
  if (!u) return { debugError: 'لینک نامعتبر' };
  if (!auth.MGR.includes(u.role) && u.role !== auth.WATCHER && u.role !== 'حسابدار') {
    return { debugError: 'دسترسی مدیریت ندارد' };
  }
  const vis = await scope.visibleCodes(u);
  const projs = await scope.visibleProjects(u);
  const _okP = r => !vis || vis.includes(String(r.personnel_code));
  const _okAtt = r => _okP(r) && (!projs || projs.includes(String(r.project_code)));
  const _isAdm = ['مدیر', 'مدیرعامل'].includes(u.role);
  const _okToday = r => (u.role === auth.WATCHER && Array.isArray(projs)) ? projs.map(String).includes(String(r.project_code)) : _okAtt(r);

  const todayIso = isoOf(new Date());
  const todayJ = toJalali(new Date());

  const todayAtt = await q(
    `SELECT a.attendance_id, a.personnel_code, a.project_code, a.date_iso,
            a.in_time, a.out_time, a.status, a.in_lat, a.in_lng,
            p.name AS person_name,
            pr.name AS project_name,
            pr.lat AS proj_lat, pr.lng AS proj_lng, pr.radius_m AS proj_radius
       FROM attendance a
       LEFT JOIN personnel p ON p.personnel_code = a.personnel_code
       LEFT JOIN projects pr ON pr.project_code = a.project_code
      WHERE a.date_iso = ? AND a.in_time IS NOT NULL
      ORDER BY a.in_time DESC`,
    [todayIso]
  );

  const seen = new Set();
  let outOfRange = 0;
  const todayRecords = todayAtt.filter(_okToday).map(r => {
    seen.add(String(r.personnel_code));
    if (String(r.status || '').trim() === 'خارج از محدوده') outOfRange++;
    return {
      id: r.attendance_id,
      code: r.personnel_code,
      name: r.person_name || r.personnel_code,
      project: r.project_name || r.project_code,
      inTime: r.in_time,
      outTime: r.out_time || '',
      status: r.status,
      dateJalali: toJalali(new Date(r.date_iso)),
      dateIso: slash(r.date_iso),
      lat: r.in_lat,
      lng: r.in_lng,
      projLat: r.proj_lat,
      projLng: r.proj_lng,
      projRadius: r.proj_radius
    };
  });

  const activeRow = { c: (await q("SELECT personnel_code FROM personnel WHERE TRIM(status) = 'فعال'")).filter(_okP).length };

  const pending = await q(
    `SELECT wr.report_id, wr.personnel_code, wr.date_iso, wr.activity, wr.submit_time,
            p.name AS person_name
       FROM work_reports wr
       LEFT JOIN personnel p ON p.personnel_code = wr.personnel_code
      WHERE TRIM(wr.status) = 'نیازمند بررسی'
      ORDER BY wr.date_iso DESC, wr.id DESC`
  );
  const pendingReports = pending.filter(_okP).map((r, i) => ({
    row: r.report_id,
    id: r.report_id,
    name: r.person_name || r.personnel_code,
    date: toJalali(new Date(r.date_iso)),
    activity: r.activity,
    time: r.submit_time || ''
  }));

  const allRep = await q(
    `SELECT wr.report_id, wr.personnel_code, wr.date_iso, wr.activity, wr.status, wr.submit_time,
            p.name AS person_name
       FROM work_reports wr
       LEFT JOIN personnel p ON p.personnel_code = wr.personnel_code
      WHERE (wr.date_iso = ? OR TRIM(wr.status) = 'نیازمند بررسی')
      ORDER BY wr.id DESC
      LIMIT 500`,
    [new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date())]
  );

  // ساخت نقشه: پرسنل → آخرین پروژه (از attendance)
  const lastProjRows = await q(
    `SELECT a.personnel_code, a.project_code, pr.name AS project_name
       FROM attendance a
       INNER JOIN (
         SELECT personnel_code, MAX(date_iso) AS mx
           FROM attendance
          WHERE in_time IS NOT NULL AND project_code IS NOT NULL
          GROUP BY personnel_code
       ) latest ON latest.personnel_code = a.personnel_code AND latest.mx = a.date_iso
       LEFT JOIN projects pr ON pr.project_code = a.project_code
      WHERE a.in_time IS NOT NULL AND a.project_code IS NOT NULL
      GROUP BY a.personnel_code, a.project_code, pr.name`
  );
  const projByCode = {};
  lastProjRows.forEach(x => {
    projByCode[String(x.personnel_code)] = {
      code: x.project_code || '',
      name: x.project_name || x.project_code || ''
    };
  });

  const allReports = allRep.filter(_okP).map((r, i) => {
    const pj = projByCode[String(r.personnel_code)] || { code: '', name: '' };
    return {
      row: r.report_id,
      id: r.report_id,
      name: r.person_name || r.personnel_code,
      date: toJalali(new Date(r.date_iso)),
      activity: r.activity,
      status: r.status,
      time: r.submit_time || '',
      project: pj.name,
      projectCode: pj.code
    };
  });

  const persAll = await q(`SELECT * FROM personnel ORDER BY personnel_code`);
  persAll.forEach((r, i) => { r._i = i; });
  const pers = persAll.filter(_okP);
  const allPersonnel = pers.map((r, i) => ({
    'کد_پرسنلی': r.personnel_code,
    'نام': r.name,
    'سمت': r.position,
    'سرپرست': r.supervisor,
    'وضعیت': r.status,
    'تاریخ_شروع': r.start_date,
    'بدون_GPS': r.no_gps ? 1 : 0,
    'ساعت_آزاد': r.free_hours ? 1 : 0,
    'گزارش_جامانده': r.can_missed_report ? 1 : 0,
    'دسترسی_چیلر': r.can_chillers ? 1 : 0,
    'دسترسی_تنخواه': r.can_petty ? 1 : 0,
    'دسترسی_تردد': r.can_manualatt ? 1 : 0,
    '_rowNum': r._i + 2
  }));

  const users = await q(`SELECT user_id, personnel_code, role, email, status, token_link FROM users`);
  const allUsers = users.filter(_okP).map(r => ({
    userId: r.user_id,
    code: r.personnel_code,
    role: r.role,
    email: r.email,
    status: r.status,
    token: _isAdm ? (r.token_link || '') : ''
  }));

  let projects = await q(`SELECT project_code AS code, name FROM projects WHERE TRIM(status) = 'فعال'`);
  if (projs) projects = projects.filter(x => projs.includes(x.code));

  return {
    userInfo: u,
    canChillers: await scope.canSeeChillers(u),
    canPetty: await scope.permFlag(u, 'can_petty'),
    canManual: await scope.permFlag(u, 'can_manualatt'),
    canWorkerplan: await scope.permFlag(u, 'can_workerplan'),
    today: slash(todayIso),
    presentCount: seen.size,
    activePersonnelCount: activeRow ? activeRow.c : 0,
    outOfRangeCount: outOfRange,
    todayRecords: todayRecords,
    pendingReports: pendingReports,
    allReports: allReports,
    allPersonnel: allPersonnel,
    allUsers: allUsers,
    allProjects: projects,
    webAppUrl: ''
  };
}

async function getChangedClockOuts(p) {
  await auth.reqMgr(p.t);
  const rows = await q(
    `SELECT a.attendance_id, a.personnel_code, a.date_iso, a.project_code,
            a.in_time, a.out_time,
            p.name AS person_name,
            pr.name AS project_name
       FROM attendance a
       LEFT JOIN personnel p ON p.personnel_code = a.personnel_code
       LEFT JOIN projects pr ON pr.project_code = a.project_code
      WHERE TRIM(a.needs_review) = 'بله' AND a.out_time IS NOT NULL
        AND COALESCE(a.location_source, '') NOT IN ('manual', 'manual_supervisor')
      ORDER BY a.date_iso DESC, a.id DESC`
  );
  return rows.map(r => ({
    row: 0,
    id: r.attendance_id,
    code: r.personnel_code,
    name: r.person_name || r.personnel_code,
    project: r.project_name || r.project_code,
    dateJalali: toJalali(new Date(r.date_iso)),
    dateIso: slash(r.date_iso),
    inTime: r.in_time,
    outTime: r.out_time
  }));
}

async function getPendingLeaves(p) {
  await auth.reqMgr(p.t);
  const rows = await q(
    `SELECT lr.leave_id, lr.personnel_code, lr.submit_date_jalali, lr.leave_date_jalali,
            lr.type, lr.from_hour, lr.to_hour, lr.hours, lr.days, lr.reason,
            p.name AS person_name
       FROM leave_requests lr
       LEFT JOIN personnel p ON p.personnel_code = lr.personnel_code
      WHERE TRIM(lr.status) = 'در انتظار'
      ORDER BY lr.id DESC`
  );
  return rows.map(r => ({
    row: 0,
    id: r.leave_id,
    code: r.personnel_code,
    name: r.person_name || r.personnel_code,
    submitDate: r.submit_date_jalali || '',
    dateJalali: r.leave_date_jalali || '',
    type: r.type,
    fromHour: r.from_hour || '',
    toHour: r.to_hour || '',
    hours: r.hours,
    days: r.days,
    reason: r.reason || ''
  }));
}

module.exports = { dashboard, getChangedClockOuts, getPendingLeaves };
