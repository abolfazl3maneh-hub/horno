const { q } = require('../db');
const auth = require('../auth');
const scope = require('../scope');
const _h = require('../jalali');
const toJalali = _h.toJalali;

async function getReportsRange(p) {
  await auth.reqViewer(p.t);
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  const vis = await scope.visibleCodes(u);
  const visSet = vis ? new Set(vis.map(String)) : null;

  const base = "SELECT wr.report_id, wr.personnel_code, wr.date_iso, wr.activity, wr.status, wr.submit_time, p.name AS person_name FROM work_reports wr LEFT JOIN personnel p ON p.personnel_code = wr.personnel_code ";
  let rows;
  if (p.live) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date());
    rows = await q(base + "WHERE (wr.date_iso = ? OR TRIM(wr.status) = 'نیازمند بررسی') ORDER BY wr.id DESC LIMIT 1500", [today]);
  } else {
    const f = String(p.from || ''), t = String(p.to || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error('تاریخ نامعتبر');
    if (f > t) throw new Error('بازه نامعتبر');
    if ((new Date(t) - new Date(f)) / 86400000 > 92) throw new Error('حداکثر بازه ۹۲ روز است');
    rows = await q(base + "WHERE wr.date_iso BETWEEN ? AND ? ORDER BY wr.id DESC LIMIT 1500", [f, t]);
  }
  if (visSet) rows = rows.filter(r => visSet.has(String(r.personnel_code || '').trim()));

  const lp = await q(
    "SELECT a.personnel_code, a.project_code, pr.name AS project_name FROM attendance a " +
    "INNER JOIN (SELECT personnel_code, MAX(date_iso) AS mx FROM attendance WHERE in_time IS NOT NULL AND project_code IS NOT NULL GROUP BY personnel_code) latest " +
    "ON latest.personnel_code = a.personnel_code AND latest.mx = a.date_iso " +
    "LEFT JOIN projects pr ON pr.project_code = a.project_code " +
    "WHERE a.in_time IS NOT NULL AND a.project_code IS NOT NULL GROUP BY a.personnel_code, a.project_code, pr.name"
  );
  const pm = {};
  lp.forEach(x => { pm[String(x.personnel_code)] = { code: x.project_code || '', name: x.project_name || x.project_code || '' }; });

  return rows.map(r => {
    const pj = pm[String(r.personnel_code)] || { code: '', name: '' };
    return { row: r.report_id, id: r.report_id, name: r.person_name || r.personnel_code,
      date: toJalali(new Date(r.date_iso)), activity: r.activity, status: r.status,
      time: r.submit_time || '', project: pj.name, projectCode: pj.code };
  });
}

module.exports = { getReportsRange };
