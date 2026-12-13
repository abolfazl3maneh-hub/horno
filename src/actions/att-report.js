// att-report.js — گزارش ساعت حضور ماهانه (هر نفر، به تفکیک روز)
const auth = require('../auth');
const { q } = require('../db');

const ALLOWED = ['مدیر', 'مدیرعامل', 'حسابدار'];
async function _guard(t) {
  const u = await auth.reqUser(t);
  if (!ALLOWED.includes(String(u.role || '').trim())) throw new Error('این گزارش فقط برای مدیر، مدیرعامل و حسابدار است');
  return u;
}
function _t5(v) { const x = String(v || '').trim(); const y = x.includes(' ') ? x.split(' ').pop() : x; return y.substring(0, 5); }
function _min(t) {
  const m = _t5(t).match(/^(\d{1,2}):(\d{2})/);
  return m ? (+m[1]) * 60 + (+m[2]) : null;
}

async function attPeople(p) {
  await _guard(p.t);
  const rows = await q("SELECT personnel_code AS code, name FROM personnel WHERE TRIM(status) = 'فعال' ORDER BY name");
  return { items: rows.map(r => ({ code: String(r.code), name: r.name || '' })) };
}

async function attMonthReport(p) {
  await _guard(p.t);
  const code = String(p.code || '').trim();
  const from = String(p.from || ''), to = String(p.to || '');
  if (!code) throw new Error('نفر انتخاب نشده');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('بازه نامعتبر');
  const per = await q('SELECT name FROM personnel WHERE personnel_code = ? LIMIT 1', [code]);
  const rows = await q(
    "SELECT DATE_FORMAT(a.date_iso, '%Y-%m-%d') AS d, a.in_time, a.out_time, a.project_code, pr.name AS pname, a.needs_review " +
    "FROM attendance a LEFT JOIN projects pr ON pr.project_code = a.project_code " +
    "WHERE a.personnel_code = ? AND a.date_iso BETWEEN ? AND ? AND a.in_time IS NOT NULL " +
    "ORDER BY a.date_iso, a.id", [code, from, to]);
  const days = {};
  let total = 0, open = 0;
  for (const r of rows) {
    const i = _min(r.in_time), o = _min(r.out_time);
    if (i == null) continue;
    let mins = 0, isOpen = false;
    if (o == null) { isOpen = true; open++; }
    else { mins = o - i; if (mins < 0) mins += 1440; }
    total += mins;
    if (!days[r.d]) days[r.d] = { date: r.d, rows: [], minutes: 0 };
    days[r.d].rows.push({
      tin: _t5(r.in_time),
      tout: r.out_time ? _t5(r.out_time) : '',
      project: r.pname || r.project_code || '',
      minutes: mins, open: isOpen,
      review: String(r.needs_review || '') === 'بله'
    });
    days[r.d].minutes += mins;
  }
  return { code, name: per[0] ? per[0].name : code, from, to, days: Object.values(days), totalMinutes: total, openCount: open };
}

module.exports = { attPeople, attMonthReport };
