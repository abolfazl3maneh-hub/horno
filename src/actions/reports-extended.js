const auth = require('../auth');
const scope = require('../scope');
const { q, one, slash } = require('../db');
const { toJalali, jalaliToGregorian } = require('../jalali');

const isoOf = d => { const n = d instanceof Date ? d : new Date(d); return n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+'-'+String(n.getDate()).padStart(2,'0'); };

async function dayReports(p) {
  await auth.reqViewer(p.t);
  if (!p.code) throw new Error('کد پرسنلی الزامی');
  await scope.assertCodeByToken(p.t, p.code);
  if (!p.dateIso) throw new Error('تاریخ الزامی');

  const activities = await q(
    'SELECT report_id, activity, duration, materials, issues, status FROM work_reports WHERE personnel_code = ? AND date_iso = ? ORDER BY id',
    [p.code, p.dateIso]
  );

  const att = await one(
    'SELECT in_time, out_time, project_code FROM attendance WHERE personnel_code = ? AND date_iso = ? AND in_time IS NOT NULL ORDER BY id DESC LIMIT 1',
    [p.code, p.dateIso]
  );

  let projectName = '';
  if (att && att.project_code) {
    const pr = await one('SELECT name FROM projects WHERE project_code = ?', [att.project_code]);
    if (pr) projectName = pr.name;
  }

  const [jy, jm, jd] = p.dateIso.split('-').length === 3 ? toJalali(new Date(p.dateIso)).split('/') : ['','',''];

  return {
    activities: activities.map((r, i) => ({ row: i+1, id: r.report_id, activity: r.activity, duration: r.duration, materials: r.materials, issues: r.issues, status: r.status })),
    dateJalali: jy + '/' + jm + '/' + jd,
    inTime: att ? (att.in_time||'') : '',
    outTime: att ? (att.out_time||'') : '',
    projectName
  };
}

async function monthlyReports(p) {
  await auth.reqViewer(p.t);
  if (!p.code) throw new Error('کد پرسنلی الزامی');
  await scope.assertCodeByToken(p.t, p.code);
  const jy = parseInt(p.jYear, 10), jm = parseInt(p.jMonth, 10);

  const all = await q(
    'SELECT report_id, date_iso, activity, duration, materials, issues, status FROM work_reports WHERE personnel_code = ? ORDER BY date_iso',
    [p.code]
  );

  const items = [];
  for (const r of all) {
    const j = toJalali(new Date(r.date_iso));
    const parts = j.split('/');
    if (parseInt(parts[0],10) !== jy || parseInt(parts[1],10) !== jm) continue;
    items.push({
      type: 'کار',
      id: r.report_id,
      dateJalali: j,
      activity: r.activity,
      duration: r.duration,
      materials: r.materials,
      issues: r.issues,
      status: r.status,
      inTime: '',
      outTime: ''
    });
  }
  items.sort((a, b) => String(a.dateJalali).localeCompare(String(b.dateJalali)));
  return items;
}

async function chillerOperatorMonth(p) {
  await auth.reqViewer(p.t);
  if (!p.code) throw new Error('کد پرسنلی الزامی');
  const jy = parseInt(p.jYear, 10), jm = parseInt(p.jMonth, 10);

  const rows = await q(
    `SELECT cl.log_id, cl.chiller_code, cl.date_jalali, cl.visit_hour, cl.log_type, cl.fields_json, cl.notes,
            c.name AS chiller_name, c.building AS chiller_building, p.name AS operator_name
       FROM chiller_logs cl
       LEFT JOIN chillers c ON c.chiller_code = cl.chiller_code
       LEFT JOIN personnel p ON p.personnel_code = cl.personnel_code
      WHERE cl.personnel_code = ? ORDER BY cl.date_jalali, cl.visit_hour`,
    [p.code]
  );
  const items = [];
  for (const r of rows) {
    const parts = String(r.date_jalali||'').split('/');
    if (parts.length !== 3) continue;
    if (parseInt(parts[0],10) !== jy || parseInt(parts[1],10) !== jm) continue;
    let raw = {};
    try { raw = JSON.parse(r.fields_json || '{}'); } catch (e) {}
    items.push({
      type: r.log_type,
      chillerCode: r.chiller_code,
      chillerName: r.chiller_name || r.chiller_code,
      building: r.chiller_building || '',
      hour: r.visit_hour,
      operator: r.operator_name || '',
      notes: r.notes || '',
      dateJalali: r.date_jalali,
      rawFields: raw
    });
  }
  return items;
}

async function submitMissed(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  await scope.assertMissed(u);
  if (!p.dateIso) throw new Error('تاریخ الزامی');
  if (!p.inTime) throw new Error('ساعت ورود الزامی');
  if (!p.projectCode) throw new Error('پروژه الزامی');
  if (!Array.isArray(p.tasks) || !p.tasks.length) throw new Error('حداقل یک تسک لازم است');

  const parts = String(p.dateIso).split('/');
  if (parts.length !== 3) throw new Error('فرمت تاریخ نامعتبر');
  const g = jalaliToGregorian(parseInt(parts[0],10), parseInt(parts[1],10), parseInt(parts[2],10));
  const gregIso = g.gy + '-' + String(g.gm).padStart(2,'0') + '-' + String(g.gd).padStart(2,'0');

  const has = await one('SELECT 1 AS x FROM work_reports WHERE personnel_code = ? AND date_iso = ? LIMIT 1', [u.personnelCode, gregIso]);
  if (has) throw new Error('برای این روز قبلاً گزارش ثبت شده');

  const attId = p.clientId ? ('T_' + p.clientId) : ('T' + Date.now());
  await q('INSERT INTO attendance (attendance_id, personnel_code, project_code, date_iso, in_time, out_time, status) VALUES (?,?,?,?,?,?,?)',
    [attId, u.personnelCode, p.projectCode, gregIso, p.inTime, p.outTime || '', 'تایید‌شده']);

  for (let i = 0; i < p.tasks.length; i++) {
    const t = p.tasks[i];
    if (!t.act) continue;
    const rid = p.clientId ? ('WR_' + p.clientId + '_' + i) : ('WR' + (Date.now() + i));
    await q('INSERT INTO work_reports (report_id, attendance_id, personnel_code, date_iso, activity, duration, materials, issues, status) VALUES (?,?,?,?,?,?,?,?,?)',
      [rid, attId, u.personnelCode, gregIso, t.act, t.dur||'', t.mat||'', t.iss||'', 'نیازمند بررسی']);
  }
  return { ok: true, count: p.tasks.length, attId };
}

async function missedAllowed(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  try { await scope.assertMissed(u); return { allowed: true }; } catch (e) { return { allowed: false }; }
}

module.exports = { dayReports, monthlyReports, chillerOperatorMonth, submitMissed, missedAllowed };
