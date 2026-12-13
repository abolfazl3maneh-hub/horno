const auth = require('../auth');
const scope = require('../scope');
const { q, one, exec, slash } = require('../db');
const { toJalali, jalaliToGregorian } = require('../jalali');
const h = require('../helpers');

const nowIso = () => {
  const n = new Date();
  return n.getFullYear() + '/' + String(n.getMonth()+1).padStart(2,'0') + '/' + String(n.getDate()).padStart(2,'0');
};
function _toGregIso(s) {
  if (!s) return '';
  const p = s.split('/').map(Number);
  const y = p[0], m = p[1], d = p[2];
  if (y >= 1700) return s;
  const g = jalaliToGregorian(y, m, d);
  const want = y + '/' + _pad2(m) + '/' + _pad2(d);
  for (const off of [0, -1, 1]) {
    const t = new Date(g.gy, g.gm - 1, g.gd + off);
    if (toJalali(t) === want) return t.getFullYear() + '/' + _pad2(t.getMonth() + 1) + '/' + _pad2(t.getDate());
  }
  return '';
}
const nowTime = () => {
  const n = new Date();
  return String(n.getHours()).padStart(2,'0') + ':' + String(n.getMinutes()).padStart(2,'0');
};
const nowJalali = () => toJalali(new Date());

async function myStatus(p) {
  const u = await auth.userByToken(p.t);
  if (!u) return { debugError: 'لینک نامعتبر' };

  if (u.role === auth.WATCHER) {
    return {
      userInfo: u,
      open: null,
      hasHourlyLeave: false,
      countToday: 0,
      projects: await h.activeProjects()
    };
  }

  const todayJ = nowJalali();
  const todayIso = nowIso();
  const hasHourly = await h.hasHourlyLeaveForDay(u.personnelCode, todayJ);
  const countToday = await h.countAttendanceToday(u.personnelCode, todayIso);

  return {
    userInfo: u,
    open: await h.openAtt(u.personnelCode),
    hasHourlyLeave: hasHourly,
    countToday: countToday,
    projects: await h.activeProjects()
  };
}

async function clockIn(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');

  const todayIso = nowIso();

  if (await h.openAtt(u.personnelCode)) {
    throw new Error('ورود باز دارید');
  }

  const lat = parseFloat(p.lat), lng = parseFloat(p.lng);
  const gpsOk = isFinite(lat) && isFinite(lng) && (lat || lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const id = 'T' + Date.now();
  const ts = nowTime();

  if (!gpsOk) {
    if (!p.noGps) throw new Error('موقعیت مکانی (GPS) دریافت نشد؛ GPS را روشن کنید و دوباره تلاش کنید');
    const projCode = String(p.p || '').trim();
    const pr = projCode ? await h.projByCode(projCode) : null;
    if (!pr) throw new Error('پروژه را انتخاب کنید');
    const pe = await one('SELECT no_gps FROM personnel WHERE personnel_code = ?', [u.personnelCode]);
    const exempt = !!(pe && Number(pe.no_gps) === 1);
    const reason = String(p.reason || '').trim();
    if (!exempt && reason.length < 3) throw new Error('دلیل نداشتن GPS را بنویسید');
    await q(
      'INSERT INTO attendance (attendance_id, personnel_code, project_code, date_iso, in_time, status, location_source, needs_review, record_status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, u.personnelCode, projCode, todayIso, ts, 'بدون GPS', exempt ? 'no_gps_exempt' : 'no_gps', exempt ? 'خیر' : 'بله', exempt ? 'approved' : 'pending', ('بدون GPS' + (reason ? ': ' + reason : '')).slice(0, 250)]
    );
    return { id, status: 'بدون GPS', time: ts, project: projCode, projectName: pr.name || projCode, exempt: exempt, pending: !exempt };
  }

  const near = await h.nearestProject(lat, lng);
  if (!near) throw new Error('هیچ پروژه فعالی با مختصات و شعاع تعریف نشده است');
  const st = near.d <= near.radius ? 'تایید‌شده' : 'خارج از محدوده';
  p.p = near.code;

  await q(
    'INSERT INTO attendance (attendance_id, personnel_code, project_code, date_iso, in_time, in_lat, in_lng, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, u.personnelCode, p.p, todayIso, ts, lat, lng, st]
  );

  return { id, status: st, time: ts, project: near.code, projectName: near.name, distance: Math.round(near.d) };
}

async function clockOut(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');

  const open = await one(
    'SELECT id, attendance_id, in_time, date_iso FROM attendance WHERE personnel_code = ? AND (out_time IS NULL OR out_time = \'\') AND in_time IS NOT NULL ORDER BY id DESC LIMIT 1',
    [u.personnelCode]
  );
  if (!open) throw new Error('ورود باز پیدا نشد');

  const hasCustom = p.customOutTime && /^\d{1,2}:\d{2}$/.test(String(p.customOutTime).trim());
  let outTime;
  if (hasCustom) {
    const tp = String(p.customOutTime).trim().split(':');
    outTime = String(parseInt(tp[0],10)).padStart(2,'0') + ':' + String(parseInt(tp[1],10)).padStart(2,'0');
  } else {
    outTime = nowTime();
  }

  const openIso = slash(open.date_iso);
  const todayIso = nowIso();

  if (openIso === todayIso) {
    const inParts = String(open.in_time).split(':');
    const inMin = Number(inParts[0])*60 + Number(inParts[1]);
    const now = new Date();
    const nowMin = now.getHours()*60 + now.getMinutes();

    if (hasCustom) {
      const outParts = outTime.split(':');
      const customMin = Number(outParts[0])*60 + Number(outParts[1]);
      if (customMin <= inMin) throw new Error('ساعت خروج باید بعد از ساعت ورود باشه');
      if (customMin > nowMin) throw new Error('ساعت خروج نمی‌تونه از ساعت الان بیشتر باشه');
    }
    // چک ۷.۵ ساعت — فقط برای نیرو و سرپرست (نه کارگر)
    const role = String(u.role || '').trim();
    const _fh = await one('SELECT free_hours FROM personnel WHERE personnel_code = ?', [u.personnelCode]);
    const _free = !!(_fh && Number(_fh.free_hours) === 1);
    if (role !== 'کارگر' && !_free) {
      const _hl = await h.hasHourlyLeaveForDay(u.personnelCode, nowJalali());
      if (!_hl) {
        if (nowMin - inMin < 450) throw new Error('حداقل ۷.۵ ساعت از ورود باید بگذرد');
        const _o2 = outTime.split(':');
        let _od = Number(_o2[0]) * 60 + Number(_o2[1]) - inMin;
        if (_od < 0) _od += 1440;
        if (_od < 450) p.isChanged = true;
      }
    }
  }

  // ── شیفت شب: نصف‌کردن در نیمه‌شب (ورود دیروز، خروج امروز، حداکثر ۱۵ ساعت) ──
  if (!(p.customOutDateJalali && String(p.customOutDateJalali).trim())) {
    const _yd = new Date(); _yd.setDate(_yd.getDate() - 1);
    const _yIso = _yd.getFullYear() + '/' + String(_yd.getMonth() + 1).padStart(2, '0') + '/' + String(_yd.getDate()).padStart(2, '0');
    if (openIso === _yIso) {
      const _ip = String(open.in_time).split(':'), _op = outTime.split(':');
      const _inM = Number(_ip[0]) * 60 + Number(_ip[1]), _outM = Number(_op[0]) * 60 + Number(_op[1]);
      if ((1440 - _inM) + _outM <= 15 * 60) {
        const full = await one('SELECT project_code, status, location_source, record_status FROM attendance WHERE id = ?', [open.id]) || {};
        const cols = ['attendance_id', 'personnel_code', 'project_code', 'date_iso', 'in_time', 'out_time', 'out_lat', 'out_lng', 'status', 'needs_review', 'notes'];
        const vals = ['T' + Date.now() + 'n', u.personnelCode, full.project_code || '', todayIso, '00:00', outTime, parseFloat(p.lat) || 0, parseFloat(p.lng) || 0, full.status || 'تایید‌شده', (full.location_source === 'no_gps' || p.isChanged) ? 'بله' : 'خیر', 'ادامه شیفت شب'];
        if (full.location_source) { cols.push('location_source'); vals.push(full.location_source); }
        if (full.record_status) { cols.push('record_status'); vals.push(full.record_status); }
        await q('INSERT INTO attendance (' + cols.join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')', vals);
        await q('UPDATE attendance SET out_time = ? WHERE id = ?', ['23:59', open.id]);
        return { id: open.attendance_id, time: outTime, outDate: '', needsReview: !!p.isChanged, splitNight: true };
      }
    }
  }

  let finalValue = outTime;
  if (p.customOutDateJalali && String(p.customOutDateJalali).trim()) {
    const outDate = String(p.customOutDateJalali).trim();
    if (outDate !== openIso) {
      finalValue = outDate + ' ' + outTime;
    }
  }

  await q(
    'UPDATE attendance SET out_time = ?, out_lat = ?, out_lng = ?, needs_review = CASE WHEN location_source = \'no_gps\' THEN \'بله\' ELSE ? END WHERE id = ?',
    [finalValue, parseFloat(p.lat)||0, parseFloat(p.lng)||0, p.isChanged ? 'بله' : 'خیر', open.id]
  );

  return { id: open.attendance_id, time: outTime, outDate: p.customOutDateJalali || '', needsReview: !!p.isChanged };
}


// ═══════════════════════════════════════════════════════════════
// getOpenShifts — شیفت‌های باز کاربر (out_time = NULL)
// ═══════════════════════════════════════════════════════════════
async function getOpenShifts(p) {
  const u = await auth.reqUser(p.t);
  const code = String(u.personnelCode || u.personnel_code || '').trim();
  if (!code) return { shifts: [], count: 0 };

  const today = nowIso();
  const rows = await q(
    `SELECT attendance_id, date_iso, in_time, out_time, project_code, status
     FROM attendance
     WHERE personnel_code = ? AND (out_time IS NULL OR out_time = '') AND date_iso < ?
     ORDER BY date_iso DESC
     LIMIT 10`,
    [code, today]
  );

  const shifts = rows.map(r => ({
    id: String(r.attendance_id),
    dateIso: slash(r.date_iso),
    dateJalali: toJalali(r.date_iso),
    inTime: r.in_time ? String(r.in_time).substring(0, 5) : '',
    project: r.project_code || '',
    status: r.status || ''
  }));

  return { shifts, count: shifts.length };
}

// ═══════════════════════════════════════════════════════════════
// closeOpenShift — بستن شیفت باز با ساعت دستی
// ═══════════════════════════════════════════════════════════════
async function closeOpenShift(p) {
  const u = await auth.reqUser(p.t);
  const code = String(u.personnelCode || u.personnel_code || '').trim();
  if (!code) throw new Error('کاربر یافت نشد');

  const attId = String(p.attendanceId || '').trim();
  if (!attId) throw new Error('شناسه تردد الزامی');

  const raw = String(p.outTime || '').trim();
  const m = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) throw new Error('ساعت نامعتبر — قالب HH:MM');

  const hh = parseInt(m[1], 10), mm = parseInt(m[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) throw new Error('ساعت نامعتبر');
  const finalTime = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');

  const row = await one(
    'SELECT attendance_id, personnel_code, in_time, out_time, needs_review FROM attendance WHERE attendance_id = ?',
    [attId]
  );
  if (!row) throw new Error('تردد پیدا نشد');
  if (String(row.personnel_code).trim() !== code) throw new Error('این تردد متعلق به شما نیست');
  if (row.out_time && String(row.out_time).trim() !== '') throw new Error('این شیفت قبلاً بسته شده');

  const inT = row.in_time ? String(row.in_time).substring(0, 5) : '';
  if (inT) {
    const inM = inT.match(/^(\d{1,2}):(\d{2})/);
    if (inM) {
      const inMin = parseInt(inM[1], 10) * 60 + parseInt(inM[2], 10);
      const outMin = hh * 60 + mm;
      if (outMin < inMin) {
        // اگر خروج < ورود: احتمالاً شیفت شب است — مجاز (روز بعد)
        // ولی اگر اختلاف > 12 ساعت، خطا
        if ((1440 - inMin + outMin) > 18 * 60) {
          throw new Error('اختلاف ورود و خروج بیش از ۱۸ ساعت — لطفاً ساعت را چک کنید');
        }
      } else if ((outMin - inMin) < 30) {
        throw new Error('حداقل ۳۰ دقیقه فاصله بین ورود و خروج لازم است');
      }
    }
  }

  await exec(
    'UPDATE attendance SET out_time = ?, needs_review = ? WHERE attendance_id = ?',
    [finalTime, 'بله', attId]
  );

  return {
    ok: true,
    attendanceId: attId,
    outTime: finalTime,
    needsReview: true,
    message: 'خروج ثبت شد — منتظر تأیید مدیر'
  };
}


// ═══════════════════════════════════════════════════════════════
// آنکال — کار بعد از ساعت ۱۵ تا ۳ بامداد
// ═══════════════════════════════════════════════════════════════

function _isOnCallWindow() {
  const hh = new Date().getHours();
  return (hh >= 15) || (hh < 3);
}

async function getOnCallStatus(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');

  const projects = await q("SELECT project_code AS code, name FROM projects WHERE status = 'فعال' ORDER BY project_code");

  const open = await one(
    "SELECT attendance_id, in_time, date_iso, project_code FROM attendance WHERE personnel_code = ? AND (out_time IS NULL OR out_time = '') AND in_time IS NOT NULL AND location_source = 'oncall' ORDER BY id DESC LIMIT 1",
    [u.personnelCode]
  );

  return {
    active: _isOnCallWindow(),
    hasOpen: !!open,
    open: open ? {
      id: String(open.attendance_id),
      inTime: String(open.in_time).substring(0, 5),
      dateIso: slash(open.date_iso),
      dateJalali: toJalali(open.date_iso),
      project: open.project_code
    } : null,
    projects
  };
}

async function onCallClockIn(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');
  if (!_isOnCallWindow()) throw new Error('کارت آنکال فقط بین ۱۵:۰۰ تا ۰۳:۰۰ فعال است');
  if (await h.openAtt(u.personnelCode)) throw new Error('ورود باز دارید — ابتدا خروج بزنید');

  const proj = await h.projByCode(p.p);
  if (!proj) throw new Error('پروژه پیدا نشد');
  if (!proj.lat || !proj.lng || !proj.radius) throw new Error('پروژه مختصات ندارد');

  const lat = parseFloat(p.lat) || 0;
  const lng = parseFloat(p.lng) || 0;
  const d = h.dist(lat, lng, parseFloat(proj.lat), parseFloat(proj.lng));
  if (d > proj.radius) {
    throw new Error('شما خارج از محدوده پروژه هستید (' + Math.round(d) + ' متر از ' + Math.round(proj.radius) + ' متر مجاز)');
  }

  const id = 'OC' + Date.now();
  const ts = nowTime();
  const todayIso = nowIso();

  await q(
    'INSERT INTO attendance (attendance_id, personnel_code, project_code, date_iso, in_time, in_lat, in_lng, status, location_source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, u.personnelCode, p.p, todayIso, ts, lat, lng, 'تایید‌شده', 'oncall']
  );

  return { id, time: ts, type: 'oncall' };
}

async function onCallClockOut(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');

  const open = await one(
    "SELECT id, attendance_id, in_time, date_iso, project_code FROM attendance WHERE personnel_code = ? AND (out_time IS NULL OR out_time = '') AND in_time IS NOT NULL AND location_source = 'oncall' ORDER BY id DESC LIMIT 1",
    [u.personnelCode]
  );
  if (!open) throw new Error('شیفت آنکال باز پیدا نشد');

  const todaySlash = nowIso();
  const todayDash = todaySlash.replace(/\//g, '-');
  const rc = await one(
    "SELECT COUNT(*) AS c FROM work_reports WHERE personnel_code = ? AND (date_iso = ? OR date_iso = ?)",
    [u.personnelCode, todaySlash, todayDash]
  );
  if (!rc || !rc.c || Number(rc.c) < 1) {
    throw new Error('برای خروج، حداقل یک گزارش کار ثبت کنید');
  }

  const proj = await h.projByCode(open.project_code);
  if (!proj) throw new Error('پروژه پیدا نشد');
  if (!proj.lat || !proj.lng || !proj.radius) throw new Error('پروژه مختصات ندارد');

  const lat = parseFloat(p.lat) || 0;
  const lng = parseFloat(p.lng) || 0;
  const d = h.dist(lat, lng, parseFloat(proj.lat), parseFloat(proj.lng));
  if (d > proj.radius) {
    throw new Error('شما خارج از محدوده پروژه هستید (' + Math.round(d) + ' متر از ' + Math.round(proj.radius) + ' متر مجاز)');
  }

  const outTime = nowTime();
  await q(
    'UPDATE attendance SET out_time = ?, out_lat = ?, out_lng = ?, needs_review = ? WHERE id = ?',
    [outTime, lat, lng, 'بله', open.id]
  );

  return { id: open.attendance_id, time: outTime, type: 'oncall', needsReview: true };
}

// ═══════════════════════════════════════════════════════════════
// approveManualAttendance — تأیید/رد تردد دستی توسط مدیر
// ورودی: t, id, decision = approved | rejected
// ═══════════════════════════════════════════════════════════════
async function approveManualAttendance(p) {
  const u = await auth.userByToken(p.t);
  if (!u) throw new Error('لینک نامعتبر');

  const role = String(u.role || '').trim();
  if (role !== 'مدیر' && role !== 'مدیرعامل') throw new Error('دسترسی ندارید');

  const decision = String(p.decision || '').trim();
  if (decision !== 'approved' && decision !== 'rejected') throw new Error('تصمیم نامعتبر');

  const newStatus = decision === 'approved' ? 'تایید‌شده' : 'رد‌شده';

  const id = parseInt(p.id, 10);
  if (!id) throw new Error('شناسه رکورد الزامی است');

  const byCode = String(u.personnelCode || u.personnel_code || '').trim();

  const r = await exec(
    `UPDATE attendance
        SET needs_review = 'خیر', record_status = ?, status = ?,
            approved_by = ?, approved_at = NOW()
      WHERE id = ? AND location_source = 'manual_supervisor'`,
    [decision, newStatus, byCode, id]
  );
  if (!r.affectedRows) throw new Error('رکورد پیدا نشد یا قبلاً بررسی شده');

  return { ok: true };
}

// ═══════════════════════════════════════════════════════════════
// تردد دستی گذشته — ثبت: سرپرست/مدیر، تأیید: مدیر
// ═══════════════════════════════════════════════════════════════
const MANUAL_ROLES = ['سرپرست', 'مدیر', 'مدیرعامل'];
const ADMIN_ROLES = ['مدیر', 'مدیرعامل'];

const _pad2 = (v) => String(v).padStart(2, '0');

// امروز منهای ۳ ماه میلادی — خروجی YYYY/MM/DD
function _threeMonthsAgoIso() {
  const n = new Date();
  let y = n.getFullYear(), m = n.getMonth() - 3, d = n.getDate();
  while (m < 0) { m += 12; y -= 1; }
  const lastDay = new Date(y, m + 1, 0).getDate();
  if (d > lastDay) d = lastDay;
  return y + '/' + _pad2(m + 1) + '/' + _pad2(d);
}

// پذیرش YYYY/MM/DD و YYYY-MM-DD — خروجی YYYY/MM/DD
function _normIsoDate(s) {
  const m = String(s == null ? '' : s).trim().match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (!m) return '';
  const y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return y + '/' + _pad2(mo) + '/' + _pad2(d);
}

// پذیرش HH:MM و HH:MM:SS و "... HH:MM" — خروجی HH:MM
function _normHm(s) {
  const m = String(s == null ? '' : s).trim().match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*$/);
  if (!m) return '';
  const hh = parseInt(m[1], 10), mm = parseInt(m[2], 10);
  if (hh > 23 || mm > 59) return '';
  return _pad2(hh) + ':' + _pad2(mm);
}

const _toMinute = (v) => {
  const a = String(v || '').split(':');
  return (parseInt(a[0], 10) || 0) * 60 + (parseInt(a[1], 10) || 0);
};

async function _authed(t) {
  const u = await auth.userByToken(t);
  if (!u) throw new Error('لینک نامعتبر');
  return u;
}

const _uCode = (u) => String((u && (u.personnelCode || u.personnel_code)) || '').trim();

// ═══════════════════════════════════════════════════════════════
// ثبت تردد دستی گروهی روزهای گذشته
//   ورودی گروهی: t + records:[{personnelCode, dateIso, inTime, outTime, projectCode}, ...]
//   ورودی تک‌رکورد (سازگاری با قبل): t + personnelCode, dateIso, inTime, outTime, projectCode
//   خروجی: { ok, count, failedCount, created:[...], failed:[{index,error}] }
// قواعد:
//   • هر سطر فرم = یک رکورد تردد
//   • یک پرسنل می‌تواند در یک روز چند رکورد با پروژه‌های مختلف داشته باشد
//   • فقط تکرارِ دقیق (همان پرسنل + تاریخ + پروژه + ساعت ورود/خروج) مسدود می‌شود
//   • همهٔ رکوردها با record_status='pending' ثبت و منتظر تأیید مدیر می‌مانند
// ═══════════════════════════════════════════════════════════════
async function supervisorManualAttendance(p) {
  const u = await _authed(p.t);
  const role = String(u.role || '').trim();
  const _wFlag = role === 'ناظر' && await scope.permFlag(u, 'can_manualatt');
  if (!MANUAL_ROLES.includes(role) && !_wFlag) throw new Error('دسترسی ندارید');
  const myCode = _uCode(u);
  const _wVis = _wFlag ? await scope.visibleCodes(u) : null;
  const _wProjs = _wFlag ? await scope.visibleProjects(u) : null;

  const rawList = Array.isArray(p.rows) && p.rows.length ? p.rows : (Array.isArray(p.records) && p.records.length ? p.records : [p]);
  if (rawList.length > 200) throw new Error('حداکثر ۲۰۰ رکورد در هر درخواست مجاز است');

  const my = role === 'سرپرست'
    ? await one('SELECT name FROM personnel WHERE personnel_code = ?', [myCode])
    : null;
  const myName = my ? String(my.name || '').trim() : String(u.name || '').trim();

  const today = nowIso();
  const personCache = {};
  const projCache = {};
  const seen = {};
  const created = [];
  const failed = [];
  const stamp = Date.now();

  for (let i = 0; i < rawList.length; i++) {
    const raw = rawList[i] || {};
    try {
      const code = String(raw.personnelCode || raw.personnel_code || '').trim();
      if (!code) throw new Error('انتخاب پرسنل الزامی است');

      if (personCache[code] === undefined) {
        personCache[code] = await one(
          'SELECT personnel_code, name, supervisor, status FROM personnel WHERE personnel_code = ?',
          [code]
        );
      }
      const person = personCache[code];
      if (!person) throw new Error('پرسنل پیدا نشد');
      if (String(person.status || '').trim() !== 'فعال') throw new Error('پرسنل غیرفعال است');

      if (_wFlag && !(_wVis || []).map(String).includes(String(person.personnel_code).trim())) throw new Error('این پرسنل در محدوده شما نیست');
      // سرپرست فقط برای زیرمجموعه‌ی خودش؛ مدیر/مدیرعامل برای همه
      if (role === 'سرپرست') {
        const sup = String(person.supervisor || '').trim();
        const owned = sup && (sup === myCode || (!!myName && sup === myName));
        if (!owned) throw new Error('این پرسنل زیرمجموعه شما نیست');
      }

      // تاریخ گذشته — بدون محدودیت پایین
      const dateIso = _toGregIso(_normIsoDate(raw.dateIso));
      if (!dateIso) throw new Error('تاریخ نامعتبر — قالب YYYY/MM/DD');
      if (dateIso >= today) throw new Error('تاریخ باید مربوط به روزهای گذشته باشد');
      if ((role === 'سرپرست' || _wFlag) && dateIso < _threeMonthsAgoIso()) {
        throw new Error('سرپرست فقط تا ۳ ماه گذشته می‌تواند ثبت کند');
      }

      const inTime = _normHm(raw.inTime);
      if (!inTime) throw new Error('ساعت ورود نامعتبر — قالب HH:MM');
      const outTime = _normHm(raw.outTime);
      if (!outTime) throw new Error('ساعت خروج نامعتبر — قالب HH:MM');
      const inMin = _toMinute(inTime), outMin = _toMinute(outTime);
      if (outMin <= inMin) throw new Error('ساعت خروج باید بعد از ساعت ورود باشد');
      if (outMin - inMin > 18 * 60) throw new Error('اختلاف ورود و خروج بیش از ۱۸ ساعت است');

      // پروژه اجباری
      const projectCode = String(raw.projectCode || raw.project || '').trim();
      if (!projectCode) throw new Error('انتخاب پروژه الزامی است');
      if (projCache[projectCode] === undefined) {
        projCache[projectCode] = !!(await h.projByCode(projectCode));
      }
      if (!projCache[projectCode]) throw new Error('پروژه پیدا نشد');
      if (_wFlag && _wProjs && !_wProjs.includes(projectCode)) throw new Error('این پروژه برای شما مجاز نیست');

      // تکرار دقیق در همین درخواست
      const key = [code, dateIso, projectCode, inTime, outTime].join('|');
      if (seen[key]) throw new Error('این رکورد در همین فرم تکراری است');
      seen[key] = true;

      // تکرار دقیق در دیتابیس (همان پرسنل/تاریخ/پروژه/ساعت‌ها)
      const dup = await one(
        `SELECT id FROM attendance
          WHERE personnel_code = ? AND (date_iso = ? OR date_iso = ?)
            AND project_code = ? AND in_time = ? AND out_time = ?
          LIMIT 1`,
        [code, dateIso, dateIso.replace(/\//g, '-'), projectCode, inTime, outTime]
      );
      if (dup) throw new Error('این رکورد قبلاً ثبت شده است');

      const notes = raw.notes === undefined || raw.notes === null
        ? null
        : (String(raw.notes).trim() || null);

      const attendanceId = 'M' + stamp + String(i).padStart(3, '0');
      await q(
        `INSERT INTO attendance
           (attendance_id, personnel_code, project_code, date_iso, in_time, out_time,
            in_lat, in_lng, out_lat, out_lng, status, needs_review, notes, location_source, record_status)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, 'manual_supervisor', 'pending')`,
        [attendanceId, code, projectCode, dateIso, inTime, outTime, 'نیازمند بررسی', 'بله', notes]
      );

      created.push({
        index: i,
        attendance_id: attendanceId,
        personnelCode: code,
        name: person.name || '',
        dateIso,
        dateJalali: toJalali(dateIso),
        inTime,
        outTime,
        projectCode,
        notes
      });
    } catch (e) {
      failed.push({ index: i, error: e.message || 'خطای نامشخص' });
    }
  }

  if (!created.length) {
    const msg = failed.length
      ? failed.map(f => `سطر ${f.index + 1}: ${f.error}`).join(' | ')
      : 'هیچ رکوردی ثبت نشد';
    throw new Error(msg);
  }

  return {
    ok: true,
    count: created.length,
    failedCount: failed.length,
    created,
    failed,
    attendance_id: created.length === 1 ? created[0].attendance_id : undefined
  };
}

// لیست در انتظار تأیید — سرپرست فقط تیم خودش، مدیر/مدیرعامل همه
async function listPendingManualAttendance(p) {
  const u = await _authed(p.t);
  const role = String(u.role || '').trim();
  const _wFlag = role === 'ناظر' && await scope.permFlag(u, 'can_manualatt');
  if (!MANUAL_ROLES.includes(role) && !_wFlag) throw new Error('دسترسی ندارید');
  const myCode = _uCode(u);
  const _wVis = _wFlag ? await scope.visibleCodes(u) : null;
  const _wProjs = _wFlag ? await scope.visibleProjects(u) : null;

  let rows = await h.listPendingManual('', p.limit);

  const codes = [...new Set(rows.map(r => String(r.personnelCode || '').trim()).filter(Boolean))];
  const info = {};
  if (codes.length) {
    const ph = codes.map(() => '?').join(',');
    const ps = await q(
      `SELECT personnel_code, name, supervisor FROM personnel WHERE personnel_code IN (${ph})`,
      codes
    );
    ps.forEach(r => {
      info[String(r.personnel_code).trim()] = {
        name: r.name || '',
        supervisor: String(r.supervisor || '').trim()
      };
    });
  }

  if (role === 'سرپرست') {
    const my = await one('SELECT name FROM personnel WHERE personnel_code = ?', [myCode]);
    const myName = my ? String(my.name || '').trim() : String(u.name || '').trim();
    rows = rows.filter(r => {
      const it = info[String(r.personnelCode || '').trim()];
      if (!it || !it.supervisor || it.supervisor === '-') return false;
      return it.supervisor === myCode || (!!myName && it.supervisor === myName);
    });
  }

  if (_wFlag) {
    const _vs = new Set((_wVis || []).map(String));
    rows = rows.filter(r => _vs.has(String(r.personnelCode || '').trim()));
  }
  const list = rows.map(r => {
    const code = String(r.personnelCode || '').trim();
    return {
      id: r.id,
      attendanceId: r.attendanceId,
      personnelCode: code,
      name: (info[code] && info[code].name) || '',
      projectCode: r.projectCode,
      dateIso: r.dateIso,
      dateJalali: toJalali(r.dateIso),
      inTime: String(r.inTime || '').substring(0, 5),
      outTime: String(r.outTime || '').substring(0, 5),
      status: r.status,
      recordStatus: r.recordStatus,
      source: r.source
    };
  });

  return { list, count: list.length };
}

// تأیید/رد تردد دستی — فقط مدیر/مدیرعامل
// ورودی: t, id, decision=approved|rejected, [inTime, outTime, projectCode]
async function reviewManualAttendance(p) {
  const u = await _authed(p.t);
  const role = String(u.role || '').trim();
  if (!ADMIN_ROLES.includes(role)) throw new Error('تأیید تردد دستی فقط توسط مدیر امکان‌پذیر است');
  const byCode = _uCode(u);

  const decision = String(p.decision || '').trim();
  if (decision !== 'approved' && decision !== 'rejected') throw new Error('تصمیم نامعتبر');

  const id = parseInt(p.id, 10);
  if (!id) throw new Error('شناسه رکورد الزامی است');

  const row = await one(
    `SELECT id, attendance_id, project_code, date_iso, in_time, out_time, location_source, record_status
       FROM attendance WHERE id = ?`,
    [id]
  );
  if (!row) throw new Error('رکورد پیدا نشد');
  const src = String(row.location_source || '').trim();
  if (src !== 'manual' && src !== 'manual_supervisor' && src !== 'no_gps') throw new Error('این رکورد تردد دستی نیست');
  const rs = String(row.record_status || '').trim();
  if (rs === 'rejected') throw new Error('این رکورد قبلاً رد شده است');
  if (rs === 'approved') {
    await exec("UPDATE attendance SET needs_review = 'خیر' WHERE id = ?", [id]);
    return { ok: true, id, decision, attendance_id: row.attendance_id, already: true };
  }

  if (decision === 'rejected') {
    try {
      require('fs').appendFileSync('/root/backups/rejected-attendance.log',
        JSON.stringify({ at: new Date().toISOString(), by: byCode, row }) + '\n');
    } catch (e) { console.error('reject log failed', e.message); }
    await h.rejectManual(id, byCode);
    return { ok: true, id, decision, attendance_id: row.attendance_id };
  }

  const inTime = _normHm(p.inTime || row.in_time);
  if (!inTime) throw new Error('ساعت ورود نامعتبر — قالب HH:MM');
  const outTime = _normHm(p.outTime || row.out_time);
  if (!outTime) throw new Error('ساعت خروج نامعتبر — قالب HH:MM');
  if (_toMinute(outTime) <= _toMinute(inTime)) throw new Error('ساعت خروج باید بعد از ساعت ورود باشد');

  const projectCode = String(p.projectCode || row.project_code || '').trim();
  if (!projectCode) throw new Error('کد پروژه الزامی است');
  if (!(await h.projByCode(projectCode))) throw new Error('پروژه پیدا نشد');

  const r = await exec(
    `UPDATE attendance
        SET in_time = ?, out_time = ?, project_code = ?, status = ?,
            needs_review = 'خیر', record_status = 'approved',
            approved_by = ?, approved_at = NOW()
      WHERE id = ? AND location_source IN ('manual','manual_supervisor','no_gps')
        AND (needs_review = 'بله' OR needs_review = 1)`,
    [inTime, outTime, projectCode, 'تایید‌شده', byCode, id]
  );
  if (!r.affectedRows) throw new Error('رکورد در انتظار تأیید پیدا نشد');

  return { ok: true, id, decision, attendance_id: row.attendance_id, inTime, outTime, projectCode };
}

module.exports = {
  myStatus, clockIn, clockOut, getOpenShifts, closeOpenShift, getOnCallStatus, onCallClockIn, onCallClockOut,
  approveManualAttendance,
  supervisorManualAttendance, listPendingManualAttendance, reviewManualAttendance
};
