const { q, one, exec } = require('../db');
const { reqUser } = require('../auth');
const att = require('./attendance');

// ─── helpers ───
async function _reqSup(t){
  const u = await reqUser(t);
  const role = String(u.role||'').trim();
  if (role !== 'سرپرست' && role !== 'مدیر' && role !== 'مدیرعامل') {
    throw new Error('فقط سرپرست یا مدیریت');
  }
  return u;
}

function _normName(s){ return String(s||'').replace(/\s+/g,' ').trim(); }

async function _getMyTeam(u){
  const myCode = String(u.personnelCode||u.personnel_code||'').trim();
  const myName = _normName(u.name);
  if (!myCode && !myName) return [];

  const rows = await q(
    "SELECT personnel_code, name, position, supervisor, status FROM personnel WHERE TRIM(status)='فعال'"
  );
  const team = [];
  for (const r of rows) {
    const sup = _normName(r.supervisor);
    if (!sup || sup === '-') continue;
    let match = false;
    if (myCode && sup === myCode) match = true;
    if (!match && myName) {
      if (sup === myName) match = true;
      else if (sup.length >= 2 && myName.indexOf(sup) >= 0) match = true;
      else if (myName.length >= 2 && sup.indexOf(myName) >= 0) match = true;
    }
    if (match) team.push({
      code: String(r.personnel_code),
      name: r.name || '',
      position: r.position || '',
      status: r.status || ''
    });
  }
  return team;
}

async function _teamReports(u, filter, opt){
  const team = await _getMyTeam(u);
  const codes = team.map(t => t.code);
  const _op = opt || {};
  const _n = new Date();
  const _td = _n.getFullYear() + '-' + String(_n.getMonth() + 1).padStart(2, '0') + '-' + String(_n.getDate()).padStart(2, '0');
  const _rc = { sql: " AND (supervisor_status = 'pending' OR date_iso BETWEEN ? AND ?)", params: [_op.from || _td, _op.to || _td] };
  const counts = { pending: 0, approved: 0, rejected: 0 };
  if (!codes.length) return { reports: [], counts, teamCodes: codes };

  const ph = codes.map(()=>'?').join(',');
  const rows = await q(
    `SELECT id, report_id, personnel_code, date_iso, activity, duration, materials, issues,
            status, supervisor_status, submit_time
     FROM work_reports
     WHERE personnel_code IN (${ph}) AND supervisor_status != '-'${_rc.sql}
     ORDER BY id DESC LIMIT 2000`,
    [...codes, ..._rc.params]
  );

  const nameBy = {};
  team.forEach(t => { nameBy[t.code] = t.name; });

  const all = [];
  for (const r of rows) {
    const st = String(r.supervisor_status||'').trim();
    if (st === 'pending') counts.pending++;
    else if (st === 'approved') counts.approved++;
    else if (st === 'rejected') counts.rejected++;
    all.push({
      id: String(r.report_id||''),
      row: r.id,
      code: String(r.personnel_code||''),
      name: nameBy[String(r.personnel_code)] || String(r.personnel_code),
      date: String(r.date_iso||''),
      activity: String(r.activity||''),
      duration: String(r.duration||''),
      materials: String(r.materials||''),
      issues: String(r.issues||''),
      managerStatus: String(r.status||''),
      supervisorStatus: st,
      submitTime: String(r.submit_time||'')
    });
  }

  const f = String(filter||'pending').trim();
  const filtered = (f === 'all') ? all : all.filter(x => x.supervisorStatus === f);
  return { reports: filtered, counts, teamCodes: codes };
}

async function _teamLeaves(u, filter){
  const team = await _getMyTeam(u);
  const codes = team.map(t => t.code);
  const counts = { pending: 0, approved: 0, rejected: 0 };
  if (!codes.length) return { leaves: [], counts, teamCodes: codes };

  const ph = codes.map(()=>'?').join(',');
  const rows = await q(
    `SELECT id, leave_id, personnel_code, submit_date_jalali, leave_date_jalali,
            type, from_hour, to_hour, hours, days, reason, status, supervisor_status
     FROM leave_requests
     WHERE personnel_code IN (${ph}) AND supervisor_status != '-'
     ORDER BY id DESC LIMIT 500`,
    codes
  );

  const nameBy = {};
  team.forEach(t => { nameBy[t.code] = t.name; });

  const all = [];
  for (const r of rows) {
    const st = String(r.supervisor_status||'').trim();
    if (st === 'pending') counts.pending++;
    else if (st === 'approved') counts.approved++;
    else if (st === 'rejected') counts.rejected++;
    all.push({
      id: String(r.leave_id||''),
      row: r.id,
      code: String(r.personnel_code||''),
      name: nameBy[String(r.personnel_code)] || String(r.personnel_code),
      submitDate: String(r.submit_date_jalali||''),
      date: String(r.leave_date_jalali||''),
      type: String(r.type||''),
      fromHour: String(r.from_hour||''),
      toHour: String(r.to_hour||''),
      hours: Number(r.hours)||0,
      days: Number(r.days)||0,
      reason: String(r.reason||''),
      managerStatus: String(r.status||''),
      supervisorStatus: st
    });
  }

  const f = String(filter||'pending').trim();
  const filtered = (f === 'all') ? all : all.filter(x => x.supervisorStatus === f);
  return { leaves: filtered, counts, teamCodes: codes };
}

// ─── تردد دستی: پیاده‌سازی در attendance.js ───
// ─── PUBLIC: 6 functions ───
async function getSupervisorTeam(p){
  const u = await _reqSup(p.t);
  return await _getMyTeam(u);
}

async function getSupervisorTeamReports(p){
  await _reqSup(p.t);
  const _u = await _reqSup(p.t);
  const _okd = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
  let _opt = null;
  if (_okd(p.from) && _okd(p.to) && p.from <= p.to) {
    if ((new Date(p.to) - new Date(p.from)) / 86400000 > 92) throw new Error('حداکثر بازه ۹۲ روز است');
    _opt = { from: p.from, to: p.to };
  }
  return await _teamReports(_u, p.filter || 'pending', _opt);
}

async function getSupervisorHome(p){
  const u = await _reqSup(p.t);
  const team = await _getMyTeam(u);
  const codes = team.map(t => String(t.code || t.personnel_code || ''));

  let presentToday = 0;
  const n = new Date();
  const dateS = n.getFullYear()+'/'+String(n.getMonth()+1).padStart(2,'0')+'/'+String(n.getDate()).padStart(2,'0');
  const dateD = n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+'-'+String(n.getDate()).padStart(2,'0');
  const _pn = {};
  try { (await q('SELECT project_code, name FROM projects')).forEach(z => { _pn[String(z.project_code)] = z.name; }); } catch (e) {}
  const todayRecords = [];
  if (codes.length) {
    const ph = codes.map(()=>'?').join(',');
    try {
      const rows = await q(
        `SELECT attendance_id, personnel_code, project_code, date_iso, in_time, out_time, status
         FROM attendance WHERE (date_iso = ? OR date_iso = ? OR ((out_time IS NULL OR out_time = '') AND date_iso >= DATE_SUB(?, INTERVAL 1 DAY))) AND personnel_code IN (${ph})
         ORDER BY id DESC`,
        [dateS, dateD, dateD, ...codes]
      );
      const seen = new Set();
      for (const r of rows) {
        if (seen.has(r.personnel_code)) continue;
        seen.add(r.personnel_code);
        const tm = team.find(x => String(x.code || x.personnel_code) === String(r.personnel_code));
        todayRecords.push({
          code: String(r.personnel_code),
          name: tm ? tm.name : String(r.personnel_code),
          project: _pn[String(r.project_code)] || r.project_code || '',
          inTime: r.in_time ? String(r.in_time).substring(0,5) : '',
          outTime: r.out_time ? String(r.out_time).substring(0,5) : '',
          status: r.status || ''
        });
      }
      presentToday = seen.size;
    } catch(e) { console.error('svHome query ERROR:', e.message); }
  }

  const pr = await _teamReports(u, 'pending');
  const pl = await _teamLeaves(u, 'pending');

  return {
    supervisor: { code: u.personnelCode || '', name: u.name || '', role: u.role || '' },
    teamSize: team.length,
    presentToday,
    absentToday: Math.max(0, team.length - presentToday),
    pendingReportsCount: pr.counts.pending,
    pendingLeavesCount: pl.counts.pending,
    todayRecords,
    team
  };
}

async function getSupervisorTeamLeaves(p){
  await _reqSup(p.t);
  return await _teamLeaves(await _reqSup(p.t), p.filter || 'pending');
}

async function supervisorDecision(p){
  const u = await _reqSup(p.t);
  const dec = String(p.decision||'').trim();
  if (dec !== 'approved' && dec !== 'rejected') throw new Error('تصمیم نامعتبر');

  const rowId = parseInt(p.row, 10);
  if (!rowId) throw new Error('شناسه ردیف الزامی');

  const row = await one('SELECT id, personnel_code, supervisor_status FROM work_reports WHERE id=?', [rowId]);
  if (!row) throw new Error('گزارش پیدا نشد');
  if (String(row.supervisor_status||'-') !== 'pending') throw new Error('این گزارش قبلاً بررسی شده');

  const team = await _getMyTeam(u);
  const codes = team.map(t => String(t.code));
  if (!codes.includes(String(row.personnel_code))) throw new Error('این گزارش مال تیم شما نیست');

  await exec('UPDATE work_reports SET supervisor_status=? WHERE id=?', [dec, row.id]);
  return { ok: true, decision: dec, row: rowId };
}

async function supervisorLeaveDecision(p){
  const u = await _reqSup(p.t);
  const dec = String(p.decision||'').trim();
  if (dec !== 'approved' && dec !== 'rejected') throw new Error('تصمیم نامعتبر');

  const id = String(p.leaveId||p.id||'').trim();
  if (!id) throw new Error('شناسه مرخصی الزامی');

  const row = await one('SELECT id, personnel_code, supervisor_status FROM leave_requests WHERE leave_id=?', [id]);
  if (!row) throw new Error('مرخصی پیدا نشد');
  if (String(row.supervisor_status||'-') !== 'pending') throw new Error('این مرخصی قبلاً بررسی شده');

  const team = await _getMyTeam(u);
  const codes = team.map(t => String(t.code));
  if (!codes.includes(String(row.personnel_code))) throw new Error('این مرخصی مال تیم شما نیست');

  await exec('UPDATE leave_requests SET supervisor_status=? WHERE id=?', [dec, row.id]);
  return { ok: true, decision: dec, leaveId: id };
}

module.exports = {
  supervisorManualAttendance: att.supervisorManualAttendance,
  listPendingManualAttendance: att.listPendingManualAttendance,
  reviewManualAttendance: att.reviewManualAttendance,
  getSupervisorTeam,
  getSupervisorTeamReports,
  getSupervisorHome,
  getSupervisorTeamLeaves,
  supervisorDecision,
  supervisorLeaveDecision
};
