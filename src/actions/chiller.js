const auth = require('../auth');
const scope = require('../scope');
const { q, one } = require('../db');
const { toJalali, jalaliToGregorian } = require('../jalali');

const isoOf = d => { const n = d instanceof Date ? d : new Date(d); return n.getFullYear()+'-'+String(n.getMonth()+1).padStart(2,'0')+'-'+String(n.getDate()).padStart(2,'0'); };
const timeOf = d => { const n = d instanceof Date ? d : new Date(d); return String(n.getHours()).padStart(2,'0')+':'+String(n.getMinutes()).padStart(2,'0'); };

async function getChillers(p) {
  await auth.reqUser(p.t);
  const rows = await q('SELECT chiller_code, name, project, building, type, compressors FROM chillers ORDER BY id');
  return rows.map(r => ({ code: r.chiller_code, name: r.name, project: r.project, building: r.building, type: r.type, compressors: r.compressors }));
}

async function submitChillerLog(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  if (!p.chillerCode) throw new Error('چیلر انتخاب نشده');
  if (!p.hour) throw new Error('ساعت بازدید انتخاب نشده');

  const id = p.clientId ? ('CH_' + p.clientId) : ('CH' + Date.now());
  const useDate = p.originalTs ? new Date(parseInt(p.originalTs,10)) : new Date();
  const d = isNaN(useDate.getTime()) ? new Date() : useDate;
  const todayIso = isoOf(d);
  const todayJ = toJalali(d);

  const fields = p.type === 'جذبی' ? (p.abs || {}) : { ...(p.comp || {}) };
  await q('INSERT INTO chiller_logs (log_id, personnel_code, chiller_code, date_iso, date_jalali, visit_hour, log_type, fields_json, notes, submit_time) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [id, u.personnelCode, p.chillerCode, todayIso, todayJ, p.hour, p.type || '', JSON.stringify(fields), p.notes||'', timeOf(d)]);
  return { id };
}

async function submitMissedChillerLog(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  await scope.assertMissed(u);
  if (!p.dateJalali) throw new Error('تاریخ الزامی');
  if (!p.chillerCode) throw new Error('چیلر انتخاب نشده');
  if (!p.hour) throw new Error('ساعت بازدید انتخاب نشده');

  const parts = String(p.dateJalali).split('/');
  if (parts.length !== 3) throw new Error('فرمت تاریخ نامعتبر');
  const g = jalaliToGregorian(parseInt(parts[0],10), parseInt(parts[1],10), parseInt(parts[2],10));
  const gregIso = g.gy + '-' + String(g.gm).padStart(2,'0') + '-' + String(g.gd).padStart(2,'0');

  const has = await one('SELECT 1 AS x FROM chiller_logs WHERE personnel_code = ? AND chiller_code = ? AND date_iso = ? AND visit_hour = ? LIMIT 1',
    [u.personnelCode, p.chillerCode, gregIso, p.hour]);
  if (has) throw new Error('قبلاً برای این ساعت ثبت شده');

  const id = p.clientId ? ('CH_' + p.clientId) : ('CH' + Date.now());
  const fields = p.type === 'جذبی' ? (p.abs || {}) : { ...(p.comp || {}) };
  const now = new Date();
  await q('INSERT INTO chiller_logs (log_id, personnel_code, chiller_code, date_iso, date_jalali, visit_hour, log_type, fields_json, notes, submit_time) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [id, u.personnelCode, p.chillerCode, gregIso, p.dateJalali, p.hour, p.type || '', JSON.stringify(fields), p.notes||'', timeOf(now)]);
  return { id };
}

async function getFilledHours(p) {
  await auth.reqUser(p.t);
  if (!p.chillerCode) return [];
  const dateIso = p.dateJalali ? (() => {
    const parts = String(p.dateJalali).split('/');
    if (parts.length !== 3) return '';
    const g = jalaliToGregorian(parseInt(parts[0],10), parseInt(parts[1],10), parseInt(parts[2],10));
    return g.gy + '-' + String(g.gm).padStart(2,'0') + '-' + String(g.gd).padStart(2,'0');
  })() : isoOf(new Date());

  const rows = await q('SELECT visit_hour FROM chiller_logs WHERE chiller_code = ? AND date_iso = ?', [p.chillerCode, dateIso]);
  return rows.map(r => String(r.visit_hour).trim());
}

async function getChillerLogsForOperator(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  const dateIso = p.dateJalali ? (() => {
    const parts = String(p.dateJalali).split('/');
    if (parts.length !== 3) return isoOf(new Date());
    const g = jalaliToGregorian(parseInt(parts[0],10), parseInt(parts[1],10), parseInt(parts[2],10));
    return g.gy + '-' + String(g.gm).padStart(2,'0') + '-' + String(g.gd).padStart(2,'0');
  })() : isoOf(new Date());

  const rows = await q('SELECT visit_hour, notes FROM chiller_logs WHERE chiller_code = ? AND personnel_code = ? AND date_iso = ? ORDER BY visit_hour',
    [p.chillerCode, u.personnelCode, dateIso]);
  return rows.map(r => ({ hour: r.visit_hour, operator: u.name, notes: r.notes||'' }));
}

async function getMyChillerPastLogs(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  const todayIso = isoOf(new Date());
  const rows = await q('SELECT date_jalali, visit_hour, log_type, notes FROM chiller_logs WHERE chiller_code = ? AND personnel_code = ? AND date_iso < ? ORDER BY date_iso DESC, visit_hour',
    [p.chillerCode, u.personnelCode, todayIso]);
  const grouped = {}, order = [];
  for (const r of rows) {
    const dj = r.date_jalali || '';
    if (!grouped[dj]) { grouped[dj] = { dateJalali: dj, items: [] }; order.push(dj); }
    grouped[dj].items.push({ type: r.log_type, hour: r.visit_hour, operator: u.name, notes: r.notes||'' });
  }
  return order.map(k => grouped[k]);
}

async function getChillerLogs(p) {
  await auth.reqViewer(p.t);
  const _u = await auth.userByToken(p.t);
  const _ch = await scope.visibleChillers(_u);
  const dateIso = p.dateJalali ? (() => {
    const parts = String(p.dateJalali).split('/');
    if (parts.length !== 3) return '';
    const g = jalaliToGregorian(parseInt(parts[0],10), parseInt(parts[1],10), parseInt(parts[2],10));
    return g.gy + '-' + String(g.gm).padStart(2,'0') + '-' + String(g.gd).padStart(2,'0');
  })() : isoOf(new Date());

  let sql = 'SELECT cl.*, c.name AS cn, c.building AS cb, p.name AS pn FROM chiller_logs cl LEFT JOIN chillers c ON c.chiller_code = cl.chiller_code LEFT JOIN personnel p ON p.personnel_code = cl.personnel_code WHERE cl.date_iso = ?';
  const params = [dateIso];
  if (p.building) { sql += ' AND c.building = ?'; params.push(p.building); }
  sql += ' ORDER BY cl.visit_hour';
  const rows = (await q(sql, params)).filter(r => !_ch || _ch.includes(r.chiller_code));

  return rows.map(r => {
    let raw = {};
    try { raw = JSON.parse(r.fields_json || '{}'); } catch (e) {}
    const fields = Object.entries(raw).map(([k, v]) => ({ key: k, label: k, value: v }));
    return { logId: r.log_id, chillerCode: r.chiller_code, chillerName: r.cn || r.chiller_code, building: r.cb || '', type: r.log_type, hour: r.visit_hour, operator: r.pn || '', notes: r.notes||'', dateJalali: r.date_jalali, fields, rawFields: raw };
  });
}

async function getChillerLogsForExcel(p) {
  await auth.reqViewer(p.t);
  const _u = await auth.userByToken(p.t);
  const _ch = await scope.visibleChillers(_u);
  const abs = [], comp = [];
  const dateIso = p.dateJalali ? (() => {
    const parts = String(p.dateJalali).split('/');
    if (parts.length !== 3) return '';
    const g = jalaliToGregorian(parseInt(parts[0],10), parseInt(parts[1],10), parseInt(parts[2],10));
    return g.gy + '-' + String(g.gm).padStart(2,'0') + '-' + String(g.gd).padStart(2,'0');
  })() : isoOf(new Date());

  const rows = await q('SELECT cl.*, c.name AS cn, c.building AS cb, p.name AS pn FROM chiller_logs cl LEFT JOIN chillers c ON c.chiller_code = cl.chiller_code LEFT JOIN personnel p ON p.personnel_code = cl.personnel_code WHERE cl.date_iso = ?',
    [dateIso]);
  for (const r of rows) {
    let raw = {};
    try { raw = JSON.parse(r.fields_json || '{}'); } catch (e) {}
    if (_ch && !_ch.includes(r.chiller_code)) continue;
    const item = { chillerCode: r.chiller_code, chillerName: r.cn || r.chiller_code, building: r.cb || '', type: r.log_type, hour: r.visit_hour, operator: r.pn || '', notes: r.notes||'', fields: raw };
    if (r.log_type === 'جذبی') abs.push(item);
    else comp.push(item);
  }
  return { abs, comp };
}

module.exports = { getChillers, submitChillerLog, submitMissedChillerLog, getFilledHours, getChillerLogsForOperator, getMyChillerPastLogs, getChillerLogs, getChillerLogsForExcel };
