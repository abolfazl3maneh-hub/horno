const auth = require('../auth');
const { q, one, slash } = require('../db');
const { toJalali } = require('../jalali');

const isoOf = d => {
  const n = d instanceof Date ? d : new Date(d);
  return n.getFullYear() + '-' + String(n.getMonth()+1).padStart(2,'0') + '-' + String(n.getDate()).padStart(2,'0');
};
const timeOf = d => {
  const n = d instanceof Date ? d : new Date(d);
  return String(n.getHours()).padStart(2,'0') + ':' + String(n.getMinutes()).padStart(2,'0');
};

async function submitReport(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  if (!p.act) throw new Error('شرح الزامی');

  const id = p.clientId ? ('WR_' + p.clientId) : ('WR' + Date.now());

  if (p.clientId) {
    const exists = await one('SELECT 1 AS x FROM work_reports WHERE report_id = ?', [id]);
    if (exists) return { id, duplicate: true };
  }

  const useDate = p.originalTs ? new Date(parseInt(p.originalTs,10)) : new Date();
  const d = isNaN(useDate.getTime()) ? new Date() : useDate;

  await q(
    'INSERT INTO work_reports (report_id, attendance_id, personnel_code, date_iso, activity, duration, materials, issues, status, submit_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, p.aid || '', u.personnelCode, isoOf(d), p.act, p.dur || '', p.mat || '', p.iss || '', 'نیازمند بررسی', timeOf(d)]
  );

  try {
    const pr = await one('SELECT supervisor FROM personnel WHERE personnel_code = ?', [u.personnelCode]);
    const sv = pr ? String(pr.supervisor || '').trim() : '';
    if (sv && sv !== '-') {
      await q("UPDATE work_reports SET supervisor_status='pending' WHERE report_id = ? AND supervisor_status='-'", [id]);
    }
  } catch (e) { console.error('[submitReport] sup status:', e.message); }

  return { id };
}

async function myReports(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');

  const rows = await q(
    'SELECT report_id, date_iso, activity, duration, materials, issues, status FROM work_reports WHERE personnel_code = ? ORDER BY date_iso DESC, id DESC',
    [u.personnelCode]
  );

  const today = slash(isoOf(new Date()));
  const todayItems = [];
  const grouped = {};
  const order = [];

  for (const r of rows) {
    const rIso = slash(r.date_iso);
    const jdate = toJalali(new Date(r.date_iso));
    const item = {
      id: r.report_id,
      activity: r.activity,
      duration: r.duration,
      materials: r.materials,
      issues: r.issues,
      status: r.status
    };
    if (rIso === today) {
      todayItems.push(item);
    } else {
      if (!grouped[rIso]) {
        grouped[rIso] = { dateIso: rIso, dateJalali: jdate, items: [] };
        order.push(rIso);
      }
      grouped[rIso].items.push(item);
    }
  }
  order.sort().reverse();
  return { today: todayItems, past: order.map(k => grouped[k]) };
}

async function reportDetail(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  const r = await one(
    'SELECT report_id, personnel_code, activity, duration, materials, issues, status FROM work_reports WHERE report_id = ?',
    [p.reportId]
  );
  if (!r) throw new Error('گزارش پیدا نشد');
  if (String(r.personnel_code).trim() !== String(u.personnelCode).trim())
    throw new Error('این گزارش مال شما نیست');
  return {
    id: r.report_id,
    activity: r.activity,
    duration: r.duration,
    materials: r.materials,
    issues: r.issues,
    status: r.status
  };
}

async function updateReport(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  if (!p.act) throw new Error('شرح الزامی');
  const r = await one(
    'SELECT personnel_code FROM work_reports WHERE report_id = ?',
    [p.reportId]
  );
  if (!r) throw new Error('گزارش پیدا نشد');
  if (String(r.personnel_code).trim() !== String(u.personnelCode).trim())
    throw new Error('این گزارش مال شما نیست');
  await q(
    "UPDATE work_reports SET activity = ?, duration = ?, materials = ?, issues = ?, status = 'نیازمند بررسی' WHERE report_id = ?",
    [p.act, p.dur || '', p.mat || '', p.iss || '', p.reportId]
  );
  return { id: p.reportId };
}

async function dayReportsSelf(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  const today = isoOf(new Date());

  const reports = await q(
    'SELECT activity, duration, materials, issues, status FROM work_reports WHERE personnel_code = ? AND date_iso = ? ORDER BY id',
    [u.personnelCode, today]
  );

  const att = await one(
    'SELECT in_time, out_time, project_code FROM attendance WHERE personnel_code = ? AND date_iso = ? AND in_time IS NOT NULL ORDER BY id DESC LIMIT 1',
    [u.personnelCode, today]
  );

  let projectName = '';
  if (att && att.project_code) {
    const pr = await one('SELECT name FROM projects WHERE project_code = ?', [att.project_code]);
    if (pr) projectName = pr.name;
  }

  return {
    activities: reports.map(r => ({
      activity: r.activity,
      duration: r.duration,
      materials: r.materials,
      issues: r.issues,
      status: r.status
    })),
    dateJalali: toJalali(new Date()),
    inTime: att ? (att.in_time || '') : '',
    outTime: att ? (att.out_time || '') : '',
    projectName: projectName
  };
}

async function getMyLeaves(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  const rows = await q(
    'SELECT leave_id, submit_date_jalali, leave_date_jalali, type, from_hour, to_hour, hours, days, reason, status FROM leave_requests WHERE personnel_code = ? ORDER BY id DESC',
    [u.personnelCode]
  );
  const pending = [], approved = [], rejected = [];
  for (const r of rows) {
    const item = {
      id: r.leave_id,
      submitDate: r.submit_date_jalali || '',
      dateJalali: r.leave_date_jalali || '',
      type: r.type,
      fromHour: r.from_hour || '',
      toHour: r.to_hour || '',
      hours: r.hours,
      days: r.days,
      reason: r.reason || '',
      status: r.status
    };
    const st = String(r.status || '').trim();
    if (st === 'در انتظار') pending.push(item);
    else if (st === 'تایید‌شده') approved.push(item);
    else if (st === 'رد‌شده') rejected.push(item);
  }
  return { pending, approved, rejected };
}

async function submitLeave(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  if (!p.dateJalali) throw new Error('تاریخ الزامی');
  if (!p.type) throw new Error('نوع مرخصی الزامی');
  if (!p.reason) throw new Error('دلیل الزامی');

  const id = p.clientId ? ('LV_' + p.clientId) : ('LV' + Date.now());

  if (p.clientId) {
    const exists = await one('SELECT 1 AS x FROM leave_requests WHERE leave_id = ?', [id]);
    if (exists) return { id, duplicate: true };
  }

  let hours = 0, days = 0, fromH = '', toH = '';
  if (p.type === 'ساعتی') {
    fromH = String(p.fromHour || '').trim();
    toH = String(p.toHour || '').trim();
    if (!fromH || !toH) throw new Error('ساعت شروع و پایان الزامی');
    const [fh, fm] = fromH.split(':').map(Number);
    const [th, tm] = toH.split(':').map(Number);
    const fMin = fh*60 + fm, tMin = th*60 + tm;
    if (tMin <= fMin) throw new Error('ساعت پایان باید بعد از ساعت شروع باشد');
    hours = Math.round(((tMin - fMin) / 60) * 100) / 100;
    days = Math.round((hours / 7.33) * 100) / 100;
  } else if (p.type === 'روزانه') {
    const n = parseInt(p.numDays, 10) || 0;
    if (n < 1 || n > 3) throw new Error('تعداد روز باید بین ۱ تا ۳ باشد');
    hours = n * 7.33;
    days = n;
  } else {
    throw new Error('نوع مرخصی نامعتبر');
  }

  const now = new Date();
  const submitJ = toJalali(now) + ' ' + timeOf(now);

  await q(
    "INSERT INTO leave_requests (leave_id, personnel_code, submit_date_jalali, leave_date_jalali, type, from_hour, to_hour, hours, days, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'در انتظار')",
    [id, u.personnelCode, submitJ, p.dateJalali, p.type, fromH, toH, hours, days, p.reason]
  );

  try {
    const pr = await one('SELECT supervisor FROM personnel WHERE personnel_code = ?', [u.personnelCode]);
    const sv = pr ? String(pr.supervisor || '').trim() : '';
    if (sv && sv !== '-') {
      await q("UPDATE leave_requests SET supervisor_status='pending' WHERE leave_id = ? AND supervisor_status='-'", [id]);
    }
  } catch (e) { console.error('[submitLeave] sup status:', e.message); }

  return { id, hours, days };
}

async function getLeaveBalanceInfo(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  const now = new Date();
  const jNow = toJalali(now).split('/');
  const jy = parseInt(jNow[0], 10), jm = parseInt(jNow[1], 10);

  const row = await one(
    'SELECT * FROM leave_balance WHERE personnel_code = ? AND year_jalali = ? AND month_jalali = ?',
    [u.personnelCode, jy, jm]
  );

  if (!row) {
    return {
      year: jy, month: jm,
      workingDays: 0, workedDays: 0,
      monthBalance: 0, carryOver: 0, usedHours: 0, remaining: 0,
      maxPerMonth: 15.98
    };
  }
  return {
    year: jy, month: jm,
    workingDays: row.working_days || 0,
    workedDays: row.worked_days || 0,
    monthBalance: row.month_balance || 0,
    carryOver: row.carry_over || 0,
    usedHours: row.used_hours || 0,
    remaining: row.remaining || 0,
    maxPerMonth: 15.98
  };
}

module.exports = {
  submitReport, myReports, reportDetail, updateReport, dayReportsSelf,
  getMyLeaves, submitLeave, getLeaveBalanceInfo
};


async function dayTimesSelf(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  const d = String(p.dateIso || '').trim().replace(/\//g, '-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('تاریخ نامعتبر');
  const rows = await q(
    'SELECT in_time, out_time, project_code FROM attendance WHERE personnel_code = ? AND date_iso = ? AND in_time IS NOT NULL ORDER BY id',
    [u.personnelCode, d]
  );
  if (!rows.length) return { inTime: '', outTime: '', projectName: '' };
  const t5 = v => { const s = String(v || '').trim(); const x = s.includes(' ') ? s.split(' ').pop() : s; return x.substring(0, 5); };
  const first = rows.slice().sort((a, b) => String(a.in_time).localeCompare(String(b.in_time)))[0];
  const last = rows[rows.length - 1];
  const open = rows.some(r => !r.out_time);
  let projectName = '';
  if (first.project_code) {
    const pr = await one('SELECT name FROM projects WHERE project_code = ?', [first.project_code]);
    if (pr) projectName = pr.name;
  }
  return { inTime: t5(first.in_time), outTime: open ? '' : t5(last.out_time), projectName };
}
module.exports.dayTimesSelf = dayTimesSelf;
