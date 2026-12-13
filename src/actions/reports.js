const auth = require('../auth');
const { q, one } = require('../db');
const scope = require('../scope');

async function approve(p) {
  const _u = await auth.userByToken(p.t);
  if (!_u || !(auth.MGR.includes(_u.role) || _u.role === auth.WATCHER)) throw new Error('فقط مدیریت/ناظر');
  await scope.assertCanReviewReport(_u, p.row);
  const dec = String(p.dec || '').trim();
  if (!['تایید‌شده', 'رد‌شده'].includes(dec)) throw new Error('تصمیم نامعتبر');
const key = String(p.row == null ? "" : p.row).trim(); const r = /^[0-9]+$/.test(key) ? await q("UPDATE work_reports SET status = ? WHERE id = ?", [dec, parseInt(key, 10)]) : await q("UPDATE work_reports SET status = ? WHERE report_id = ?", [dec, key]);
  if (!r.affectedRows) throw new Error('گزارش پیدا نشد');
  return true;
}

async function deleteReport(p) {
  await auth.reqAdm(p.t);
  const id = p.reportId || p.id;
  if (!id) throw new Error('شناسه گزارش الزامی');
  const r = await q('DELETE FROM work_reports WHERE report_id = ?', [id]);
  if (!r.affectedRows) throw new Error('گزارش پیدا نشد');
  return true;
}

async function _chkCode(u, code) {
  const v = await scope.visibleCodes(u);
  if (v === null) return;
  if (!v.map(String).includes(String(code || '').trim())) throw new Error('این پرسنل در محدوده شما نیست');
}

async function approveAtt(p) {
  const u = await auth.reqMgr(p.t);
  const dec = String(p.dec || '').trim();
  if (!['تایید‌شده', 'رد‌شده'].includes(dec)) throw new Error('تصمیم نامعتبر');
  const _ar = await one('SELECT personnel_code FROM attendance WHERE attendance_id = ?', [p.attId]);
  if (_ar) await _chkCode(u, _ar.personnel_code);
  const r = await q('UPDATE attendance SET status = ? WHERE attendance_id = ?', [dec, p.attId]);
  if (!r.affectedRows) throw new Error('تردد پیدا نشد');
  return true;
}

async function approveLeave(p) {
  const u = await auth.reqMgr(p.t);
  const dec = String(p.decision || '').trim();
  if (!['تایید‌شده', 'رد‌شده'].includes(dec)) throw new Error('تصمیم نامعتبر');
  const _lr = await one('SELECT personnel_code FROM leave_requests WHERE leave_id = ?', [p.leaveId]);
  if (_lr) await _chkCode(u, _lr.personnel_code);
  const r = await q(
    "UPDATE leave_requests SET status = ?, approver = ?, approved_at = NOW() WHERE leave_id = ? AND status = 'در انتظار'",
    [dec, u.name, p.leaveId]
  );
  if (!r.affectedRows) throw new Error('مرخصی پیدا نشد یا قبلاً بررسی شده');
  return { ok: true, decision: dec };
}

async function approveChangedClockOut(p) {
  const u = await auth.reqMgr(p.t);
  const attId = p.attId;
  if (!attId) throw new Error('شناسه تردد الزامی');
  const row = await one('SELECT out_time, personnel_code FROM attendance WHERE attendance_id = ?', [attId]);
  if (row) await _chkCode(u, row.personnel_code);
  if (!row) throw new Error('تردد پیدا نشد');
  let finalVal = row.out_time || '';
  if (p.newOutTime && /^\d{1,2}:\d{2}$/.test(String(p.newOutTime).trim())) {
    const tp = String(p.newOutTime).trim().split(':');
    finalVal = String(parseInt(tp[0],10)).padStart(2,'0') + ':' + String(parseInt(tp[1],10)).padStart(2,'0');
  }
  await q("UPDATE attendance SET out_time = ?, needs_review = 'خیر' WHERE attendance_id = ?", [finalVal, attId]);
  return { ok: true, outTime: finalVal };
}

async function updateAttendanceTime(p){
  const u = await auth.reqMgr(p.t);
  const attId = String(p.attId || '').trim();
  const field = String(p.field || '').trim();
  const newTime = String(p.newTime || '').trim();
  if (!attId) throw new Error('شناسه تردد الزامی');
  if (!['in','out'].includes(field)) throw new Error('فیلد نامعتبر');
  if (!/^\d{1,2}:\d{2}$/.test(newTime)) throw new Error('ساعت نامعتبر');
  const parts = newTime.split(':');
  const hh = String(parseInt(parts[0],10)).padStart(2,'0');
  const mm = String(parseInt(parts[1],10)).padStart(2,'0');
  const finalVal = hh + ':' + mm;
  const col = field === 'in' ? 'in_time' : 'out_time';
  const row = await one('SELECT id, personnel_code FROM attendance WHERE attendance_id = ?', [attId]);
  if (!row) throw new Error('تردد پیدا نشد');
  await _chkCode(u, row.personnel_code);
  await q('UPDATE attendance SET ' + col + ' = ? WHERE id = ?', [finalVal, row.id]);
  return { ok: true, field, newTime: finalVal };
}

module.exports = { approve, deleteReport, approveAtt, approveLeave, approveChangedClockOut,
  updateClockOutRequest, updateAttendanceTime
};

// ─── updateClockOutRequest: مدیر ساعت خروج را اصلاح می‌کند ───
async function updateClockOutRequest(p){
  const u = await reqMgr(p.t);
  const attId = String(p.requestId || p.attId || '').trim();
  if (attId) { const _cr = await one('SELECT personnel_code FROM attendance WHERE attendance_id = ?', [attId]); if (_cr) await _chkCode(u, _cr.personnel_code); }
  const newTime = String(p.newOutTime || '').trim();
  const newDateJ = String(p.newOutDateJalali || '').trim();

  if (!attId) throw new Error('شناسه تردد الزامی');
  if (!/^\d{1,2}:\d{2}$/.test(newTime)) throw new Error('ساعت نامعتبر');

  const tp = newTime.split(':');
  const hh = String(parseInt(tp[0],10)).padStart(2,'0');
  const mm = String(parseInt(tp[1],10)).padStart(2,'0');
  let finalVal = hh + ':' + mm;
  if (newDateJ) finalVal = newDateJ + ' ' + finalVal;

  const row = await one('SELECT id FROM attendance WHERE attendance_id = ?', [attId]);
  if (!row) throw new Error('تردد پیدا نشد');

  await exec('UPDATE attendance SET out_time = ? WHERE id = ?', [finalVal, row.id]);

  return { ok: true, attId, outTime: finalVal };
}
