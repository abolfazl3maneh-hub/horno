const { q, one, exec } = require('../db');
const { reqAdm, reqMgr, reqViewer, reqAcc, reqAdmAcc } = require('../auth');

// ─── Jalali helpers ───
function _jToG(jy, jm, jd) {
  const g_d_m = [0,31,59,90,120,151,181,212,243,273,304,334];
  const jy2 = jy + 1595;
  let days = -355668 + (365*jy2) + Math.floor(jy2/33)*8 + Math.floor(((jy2%33)+3)/4) + jd + ((jm<7)?(jm-1)*31:((jm-7)*30)+186);
  let gy = 400 * Math.floor(days/146097); days %= 146097;
  if(days>36524){gy += 100*Math.floor(--days/36524); days%=36524; if(days>=365)days++;}
  gy += 4*Math.floor(days/1461); days%=1461;
  if(days>365){gy += Math.floor((days-1)/365); days=(days-1)%365;}
  const gd = days+1;
  let gm; for(gm=0;gm<12;gm++){if(gd<=g_d_m[gm])break;}
  return { gy, gm, gd: gd-g_d_m[gm-1] };
}
function _gToJ(gy, gm, gd) {
  const g_d_m = [0,31,59,90,120,151,181,212,243,273,304,334];
  let jy = (gy<=1600)?0:979; gy -= (gy<=1600)?621:1600;
  const gy2 = (gm>2)?(gy+1):gy;
  let days = (365*gy)+Math.floor((gy2+3)/4)-Math.floor((gy2+99)/100)+Math.floor((gy2+399)/400)-80+gd+g_d_m[gm-1];
  jy += 33*Math.floor(days/12053); days%=12053;
  jy += 4*Math.floor(days/1461); days%=1461;
  if(days>365){jy += Math.floor((days-1)/365); days=(days-1)%365;}
  const jm = (days<186)?1+Math.floor(days/31):7+Math.floor((days-186)/30);
  const jd = 1+((days<186)?(days%31):((days-186)%30));
  return { jy, jm, jd };
}
function _isLeapJ(jy) { const r = jy % 33; return [1,5,9,13,17,22,26,30].includes(r); }
function _jMonthDays(jy, jm) { if (jm<=6) return 31; if (jm<=11) return 30; return _isLeapJ(jy)?30:29; }
function _isFridayJ(jy, jm, jd) { const g = _jToG(jy, jm, jd); const d = new Date(g.gy, g.gm-1, g.gd); return d.getDay()===5; }
function _hmToMin(hm) {
  if (hm === null || hm === undefined) return -1;
  if (typeof hm === 'number') { const m = Math.round(hm*24*60); return m % (24*60); }
  const s = String(hm).trim();
  const m1 = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (m1) return parseInt(m1[1],10)*60 + parseInt(m1[2],10);
  return -1;
}
function _minToHm(m) { m = Math.max(0, Math.min(1439, Math.round(m))); return ('0'+Math.floor(m/60)).slice(-2)+':'+('0'+(m%60)).slice(-2); }
function _isJDate(s) { const p = String(s).split(/[\/\-]/); if (p.length!==3) return false; const y = parseInt(p[0],10); return y>=1300 && y<=1500; }

// ─── Settings helpers ───
const GLOBAL_KEYS = [
  'daily_wage','housing_allowance','food_allowance','marriage_allowance','child_allowance','seniority_pay',
  'overtime_rate','night_rate','friday_rate','holiday_rate','absence_penalty_rate','hourly_base',
  'absence_penalty_hours','insurance_pct','shift_start_normal','shift_end_normal','shift_end_overtime',
  'night_start','night_end','morning_start','morning_end'
];

// Persian ↔ English translation for settings keys
const KEY_MAP = {
  'حقوق_روزانه_پیش_فرض': 'daily_wage',
  'حق_مسکن': 'housing_allowance',
  'بن_خواربار': 'food_allowance',
  'حق_تاهل': 'marriage_allowance',
  'حق_فرزند': 'child_allowance',
  'پایه_سنوات': 'seniority_pay',
  'ضریب_اضافه_کاری': 'overtime_rate',
  'ضریب_شب_کاری': 'night_rate',
  'ضریب_جمعه_کاری': 'friday_rate',
  'ضریب_تعطیل': 'holiday_rate',
  'ضریب_جریمه_غیبت': 'absence_penalty_rate',
  'درصد_بیمه': 'insurance_pct',
  'مبنای_ساعتی': 'hourly_base',
  'ساعت_جریمه_غیبت': 'absence_penalty_hours',
  'ساعت_شروع_عادی': 'shift_start_normal',
  'ساعت_پایان_عادی': 'shift_end_normal',
  'ساعت_پایان_اضافه': 'shift_end_overtime',
  'ساعت_شروع_شب': 'night_start',
  'ساعت_پایان_شب': 'night_end',
  'ساعت_شروع_بامداد': 'morning_start',
  'ساعت_پایان_بامداد': 'morning_end'
};
const KEY_MAP_REVERSE = {};
Object.entries(KEY_MAP).forEach(([fa, en]) => { KEY_MAP_REVERSE[en] = fa; });

const PERSON_KEY_MAP = {
  'حقوق_روزانه': 'daily_wage',
  'حق_مسکن': 'housing_allowance',
  'بن_خواربار': 'food_allowance',
  'پایه_سنوات': 'seniority_pay',
  'متاهل': 'is_married',
  'تعداد_فرزند': 'children_count',
  'مشمول_بیمه': 'insured',
  'تاریخ_پایان': 'end_date',
  'مزایای_غیرمستمر': 'extra_benefits'
};
const PERSON_KEY_MAP_REVERSE = {};
Object.entries(PERSON_KEY_MAP).forEach(([fa, en]) => { PERSON_KEY_MAP_REVERSE[en] = fa; });

const DEFAULTS = {
  daily_wage: 5569331, housing_allowance: 30000000, food_allowance: 22000000,
  marriage_allowance: 5000000, child_allowance: 16625550, seniority_pay: 0,
  overtime_rate: 1.4, night_rate: 1.75, friday_rate: 1.8, holiday_rate: 1.4,
  absence_penalty_rate: 1.4, hourly_base: 7.33, absence_penalty_hours: 7.5, insurance_pct: 7,
  shift_start_normal: '07:30', shift_end_normal: '15:00', shift_end_overtime: '20:00',
  night_start: '20:00', night_end: '03:00', morning_start: '03:00', morning_end: '07:30'
};

async function _readPayrollSettings() {
  const rows = await q('SELECT setting_key, setting_value FROM payroll_settings');
  const out = { ...DEFAULTS };
  rows.forEach(r => { out[r.setting_key] = r.setting_value; });
  return out;
}

async function getPayrollSettings(p) {
  await reqAcc(p.t);
  const rows = await q('SELECT setting_key, setting_value FROM payroll_settings');
  const out = { ...DEFAULTS };
  rows.forEach(r => { const v = r.setting_value; out[r.setting_key] = v; });
  // aliases فارسی برای فرانت
  try { Object.entries(KEY_MAP_REVERSE).forEach(([en, fa]) => { if (out[en] !== undefined) out[fa] = out[en]; }); } catch(e) {}
  return out;
}

async function savePayrollSettings(p) {
  await reqAdmAcc(p.t);
  const settings = p.settings || {};
  const saved = [], errors = [];
  for (const [k, v] of Object.entries(settings)) {
    if (!GLOBAL_KEYS.includes(k)) { errors.push(k + ': نامعتبر'); continue; }
    try {
      const ex = await one('SELECT id FROM payroll_settings WHERE setting_key = ?', [k]);
      if (ex) await exec('UPDATE payroll_settings SET setting_value = ? WHERE setting_key = ?', [String(v), k]);
      else await exec('INSERT INTO payroll_settings (setting_key, setting_value) VALUES (?, ?)', [k, String(v)]);
      saved.push(k);
    } catch (e) { errors.push(k + ': ' + e.message); }
  }
  return { saved, errors };
}

async function getPersonPayrollSettings(p) {
  await reqAcc(p.t);
  const code = String(p.code || '').trim();
  if (!code) throw new Error('کد پرسنلی الزامی');
  const person = await one('SELECT * FROM personnel WHERE personnel_code = ?', [code]);
  if (!person) throw new Error('پرسنل پیدا نشد');
  const global = await getPayrollSettings({ t: p.t });
  const override = {
    daily_wage: person.daily_wage !== null ? Number(person.daily_wage) : null,
    housing_allowance: person.housing_allowance !== null ? Number(person.housing_allowance) : null,
    food_allowance: person.food_allowance !== null ? Number(person.food_allowance) : null,
    seniority_pay: person.seniority_pay !== null ? Number(person.seniority_pay) : null,
    is_married: person.is_married === 1 ? true : (person.is_married === 0 ? false : null),
    children_count: person.children_count !== null ? Number(person.children_count) : null,
    insured: person.insured === 1 ? true : (person.insured === 0 ? false : null),
    end_date: person.end_date || '',
    extra_benefits: person.extra_benefits !== null ? Number(person.extra_benefits) : null
  };
  const effective = {
    daily_wage: override.daily_wage !== null ? override.daily_wage : Number(global.daily_wage || 0),
    housing_allowance: override.housing_allowance !== null ? override.housing_allowance : Number(global.housing_allowance || 0),
    food_allowance: override.food_allowance !== null ? override.food_allowance : Number(global.food_allowance || 0),
    seniority_pay: override.seniority_pay !== null ? override.seniority_pay : Number(global.seniority_pay || 0),
    marriage_allowance: Number(global.marriage_allowance || 0),
    child_allowance: Number(global.child_allowance || 0),
    is_married: override.is_married === true,
    children_count: override.children_count || 0,
    insured: override.insured !== false,
    extra_benefits: override.extra_benefits || 0,
    end_date: override.end_date
  };
  return { code, override, global, effective };
}

async function updatePersonPayrollSettings(p) {
  await reqAdmAcc(p.t);
  const code = String(p.code || '').trim();
  const s = p.settings || {};
  if (!code) throw new Error('کد پرسنلی الزامی');
  const person = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [code]);
  if (!person) throw new Error('پرسنل پیدا نشد');
  const saved = [], errors = [];
  const colMap = {
    daily_wage: 'daily_wage', housing_allowance: 'housing_allowance',
    food_allowance: 'food_allowance', seniority_pay: 'seniority_pay',
    children_count: 'children_count', extra_benefits: 'extra_benefits',
    is_married: 'is_married', insured: 'insured', end_date: 'end_date'
  };
  for (const [kRaw, v] of Object.entries(s)) {
    const k = PERSON_KEY_MAP[kRaw] || kRaw;
    const col = colMap[k];
    if (!col) { errors.push(kRaw + ': نامعتبر'); continue; }
    try {
      let val = v;
      if (['daily_wage','housing_allowance','food_allowance','seniority_pay','children_count','extra_benefits'].includes(k)) {
        val = (v === '' || v === null || v === undefined) ? null : Number(v);
        if (val !== null && (isNaN(val) || val < 0)) { errors.push(k + ': عدد نامعتبر'); continue; }
      } else if (['is_married','insured'].includes(k)) {
        val = (v === true || v === 'true' || v === 1) ? 1 : ((v === false || v === 'false' || v === 0) ? 0 : null);
      }
      await exec('UPDATE personnel SET ' + col + ' = ? WHERE personnel_code = ?', [val, code]);
      saved.push(k);
    } catch (e) { errors.push(k + ': ' + e.message); }
  }
  return { saved, errors };
}

async function clearPersonPayrollOverrides(p) {
  await reqAdmAcc(p.t);
  const code = String(p.code || '').trim();
  if (!code) throw new Error('کد پرسنلی الزامی');
  const cleared = ['daily_wage','housing_allowance','food_allowance','seniority_pay'];
  await exec('UPDATE personnel SET daily_wage = NULL, housing_allowance = NULL, food_allowance = NULL, seniority_pay = NULL WHERE personnel_code = ?', [code]);
  return { cleared, errors: [] };
}

// ─── Calculate ───
async function _collectInputs(code, jy, jm) {
  const monthDays = _jMonthDays(jy, jm);
  const fg = _jToG(jy, jm, 1);
  const tg = _jToG(jy, jm, monthDays);
  const fromIso = fg.gy + '-' + ('0'+fg.gm).slice(-2) + '-' + ('0'+fg.gd).slice(-2);
  const toIso = tg.gy + '-' + ('0'+tg.gm).slice(-2) + '-' + ('0'+tg.gd).slice(-2);

  const fridays = {};
  for (let d = 1; d <= monthDays; d++) {
    if (_isFridayJ(jy, jm, d)) fridays[jy + '/' + ('0'+jm).slice(-2) + '/' + ('0'+d).slice(-2)] = true;
  }
  const holidays = {};
  try {
    const hRows = await q("SELECT date FROM holidays WHERE date LIKE ?", [jy + '/' + ('0'+jm).slice(-2) + '/%']);
    hRows.forEach(r => { const k = String(r.date).trim(); if (fridays[k]) return; holidays[k] = true; });
  } catch (e) {}
  const fridayCount = Object.keys(fridays).length;
  const holidayCount = Object.keys(holidays).length;
  const workingDays = monthDays - fridayCount - holidayCount;

  // === خواندن از payroll_attendance (شیت 31) ===
  const byDate = {};
  const paLeaveDays = {};
  let hasPAData = false;
  try {
    const paRows = await q('SELECT * FROM payroll_attendance WHERE personnel_code = ? AND date_iso >= ? AND date_iso <= ?', [code, fromIso, toIso]);
    for (const r of paRows) {
      const dayStatus = String(r.day_status || '').trim();
      const rawIso = String(r.date_iso || '').trim();
      let jDay;
      if (_isJDate(rawIso)) jDay = rawIso;
      else {
        const gp = rawIso.split(/[\/\-]/);
        if (gp.length !== 3) continue;
        const jj = _gToJ(parseInt(gp[0],10), parseInt(gp[1],10), parseInt(gp[2],10));
        jDay = jj.jy + '/' + ('0'+jj.jm).slice(-2) + '/' + ('0'+jj.jd).slice(-2);
      }
      if (dayStatus === 'مرخصی') { paLeaveDays[jDay] = true; hasPAData = true; continue; }
      if (dayStatus === 'حضور') {
        const inT = _hmToMin(r.in_time);
        const outT = _hmToMin(r.out_time);
        if (inT >= 0 && outT >= 0) {
          if (!byDate[jDay]) byDate[jDay] = { inTimes: [], outTimes: [] };
          byDate[jDay].inTimes.push(_minToHm(inT));
          byDate[jDay].outTimes.push(_minToHm(outT));
          hasPAData = true;
        }
      }
    }
  } catch (e) { /* fallback */ }

  // === اگر خالی بود، از attendance ===
  if (!hasPAData) {
    const rows = await q('SELECT * FROM attendance WHERE personnel_code = ? AND date_iso >= ? AND date_iso <= ? ORDER BY date_iso', [code, fromIso, toIso]);
    for (const r of rows) {
      let jDay;
      if (_isJDate(r.date_iso)) jDay = r.date_iso;
      else {
        const gp = String(r.date_iso).split(/[\/\-]/);
        if (gp.length !== 3) continue;
        const jj = _gToJ(parseInt(gp[0],10), parseInt(gp[1],10), parseInt(gp[2],10));
        jDay = jj.jy + '/' + ('0'+jj.jm).slice(-2) + '/' + ('0'+jj.jd).slice(-2);
      }
      if (!byDate[jDay]) byDate[jDay] = { inTimes: [], outTimes: [] };
      const inT = _hmToMin(r.in_time);
      const outT = _hmToMin(r.out_time);
      if (inT >= 0) byDate[jDay].inTimes.push(_minToHm(inT));
      if (outT >= 0) byDate[jDay].outTimes.push(_minToHm(outT));
    }
  }

  const leaveDays = {};
  try {
    const lRows = await q("SELECT leave_date_jalali AS date, days FROM leave_requests WHERE personnel_code = ? AND status = 'تایید‌شده' AND leave_date_jalali LIKE ?", [code, jy + '/' + ('0'+jm).slice(-2) + '/%']);
    lRows.forEach(r => { leaveDays[String(r.date).trim()] = true; });
  } catch (e) {}

  Object.assign(leaveDays, paLeaveDays);
  return { monthDays, workingDays, fridayCount, holidayCount, fridays, holidays, attendanceByDate: byDate, leaveDays, leaveDaysCount: Object.keys(leaveDays).length };
}

async function _calcWindows(code, jy, jm) {
  const inputs = await _collectInputs(code, jy, jm);
  const settings = await _readPayrollSettings();
  const windows = {
    morningStart: _hmToMin(settings.morning_start || '03:00'),
    morningEnd: _hmToMin(settings.morning_end || '07:30'),
    normalStart: _hmToMin(settings.shift_start_normal || '07:30'),
    normalEnd: _hmToMin(settings.shift_end_normal || '15:00'),
    overtimeStart: _hmToMin(settings.shift_end_normal || '15:00'),
    overtimeEnd: _hmToMin(settings.shift_end_overtime || '20:00'),
    nightStart: _hmToMin(settings.night_start || '20:00'),
    nightEnd: _hmToMin(settings.night_end || '03:00')
  };
  const minDailyWorkMin = 450;
  const now = new Date();
  const nj = _gToJ(now.getFullYear(), now.getMonth()+1, now.getDate());
  const summary = {
    monthDays: inputs.monthDays, workingDayCount: inputs.workingDays,
    fridayCount: inputs.fridayCount, holidayCount: inputs.holidayCount,
    presentCount: 0, absentCount: 0, shortDayCount: 0, leaveDaysCount: inputs.leaveDaysCount,
    normalMin: 0, overtimeMin: 0, nightMin: 0, fridayMin: 0, holidayMin: 0,
    totalWorkMin: 0, shortTotalMin: 0
  };
  const days = [];
  for (let d = 1; d <= inputs.monthDays; d++) {
    const jDate = jy + '/' + ('0'+jm).slice(-2) + '/' + ('0'+d).slice(-2);
    const isFriday = !!inputs.fridays[jDate];
    const isHoliday = !!inputs.holidays[jDate];
    const isWorkingDay = !isFriday && !isHoliday;
    let isPast;
    if (jy < nj.jy) isPast = true;
    else if (jy > nj.jy) isPast = false;
    else if (jm < nj.jm) isPast = true;
    else if (jm > nj.jm) isPast = false;
    else isPast = d < nj.jd;
    const hasLeaveDay = !!inputs.leaveDays[jDate];
    const dayEntries = inputs.attendanceByDate[jDate] || { inTimes: [], outTimes: [] };
    const pairCount = Math.min(dayEntries.inTimes.length, dayEntries.outTimes.length);
    const entries = [];
    let dayN = 0, dayO = 0, dayNi = 0, dayW = 0;
    for (let k = 0; k < pairCount; k++) {
      const inMin = _hmToMin(dayEntries.inTimes[k]);
      const outMin = _hmToMin(dayEntries.outTimes[k]);
      if (inMin < 0 || outMin < 0) continue;
      const effOut = (outMin <= inMin) ? outMin + 1440 : outMin;
      const total = effOut - inMin;
      if (total <= 0 || total > 16 * 60) continue;
      let n = 0, o = 0, ni = 0;
      if (isFriday || isHoliday) { /* all special */ }
      else {
        const segs = [
          [windows.morningStart, windows.morningEnd, 'n'],
          [windows.normalStart, windows.normalEnd, 'n'],
          [windows.overtimeStart, windows.overtimeEnd, 'o']
        ];
        if (windows.nightStart < windows.nightEnd) segs.push([windows.nightStart, windows.nightEnd, 'ni']);
        else { segs.push([windows.nightStart, 1440, 'ni']); segs.push([0, windows.nightEnd, 'ni']); }
        for (const [s, e, kind] of segs) {
          if (s < 0 || e < 0) continue;
          const ov = Math.min(effOut, e) - Math.max(inMin, s);
          if (ov > 0) { if (kind==='n') n += ov; else if (kind==='o') o += ov; else ni += ov; }
        }
      }
      entries.push({
        inTime: _minToHm(inMin), outTime: _minToHm(outMin % 1440),
        totalMin: total, normalMin: n, overtimeMin: o, nightMin: ni,
        fridayMin: isFriday ? total : 0, holidayMin: isHoliday ? total : 0
      });
      dayN += n; dayO += o; dayNi += ni; dayW += total;
    }
    let status, shortMin = 0;
    if (entries.length > 0) {
      if (isWorkingDay && dayW < minDailyWorkMin) {
        status = 'short'; shortMin = minDailyWorkMin - dayW;
        summary.shortDayCount++; summary.shortTotalMin += shortMin;
      } else status = 'present';
      summary.presentCount++;
    } else if (hasLeaveDay) status = 'leave';
    else if (isFriday) status = 'friday';
    else if (isHoliday) status = 'holiday';
    else if (isPast && isWorkingDay) { status = 'absent'; summary.absentCount++; }
    else status = 'future';
    summary.normalMin += dayN; summary.overtimeMin += dayO; summary.nightMin += dayNi;
    summary.totalWorkMin += dayW;
    days.push({
      day: d, jDate, isFriday, isHoliday, isWorkingDay, isPast,
      entries, leaveDay: hasLeaveDay, status,
      totalWorkMin: dayW, normalMin: dayN, overtimeMin: dayO, nightMin: dayNi, shortMin,
      fridayMin: isFriday ? dayW : 0, holidayMin: isHoliday ? dayW : 0
    });
  }
  summary.fridayMin = days.reduce((s,d) => s + d.fridayMin, 0);
  summary.holidayMin = days.reduce((s,d) => s + d.holidayMin, 0);
  return { code, jy, jm, monthDays: inputs.monthDays, workingDays: inputs.workingDays, days, summary };
}

// جمع ساعت کارگر در هر روز: بازه‌های هم‌پوشان یک بار، ردیف نامعتبر نادیده، سقف روزانه
function _workerDaySummary(items, maxDayMin) {
  const byDate = {};
  for (const it of items) {
    if (!(it.outMin > it.inMin)) continue;
    (byDate[it.date] = byDate[it.date] || []).push(it);
  }
  const out = { baseDays: 0, overtimeMin: 0, byProject: {}, capped: [], daily: [] };
  for (const date of Object.keys(byDate)) {
    const list = byDate[date].slice().sort((a, b) => a.inMin - b.inMin || a.outMin - b.outMin);
    let covered = -1, rawMin = 0, remaining = maxDayMin, usedMin = 0;
    const projMin = {};
    for (const it of list) {
      const start = Math.max(it.inMin, covered);
      if (it.outMin > start) {
        const seg = it.outMin - start;
        rawMin += seg;
        covered = it.outMin;
        const take = Math.min(seg, remaining);
        if (take > 0) { projMin[it.proj] = (projMin[it.proj] || 0) + take; remaining -= take; usedMin += take; }
      }
    }
    if (usedMin <= 0) continue;
    if (rawMin > maxDayMin) out.capped.push(date);
    out.daily.push({ date, rawMin, usedMin, day: usedMin >= 480 ? 1 : 0, extraMin: usedMin >= 480 ? usedMin - 480 : usedMin, pending: list.some(it => it.st === 'pending'), capped: rawMin > maxDayMin, rows: list.map(it => ({ proj: it.proj, inMin: it.inMin, outMin: it.outMin, st: it.st || '' })) });
    if (usedMin >= 480) { out.baseDays += 1; out.overtimeMin += usedMin - 480; }
    else { out.overtimeMin += usedMin; }
    for (const p of Object.keys(projMin)) {
      const pm = projMin[p];
      if (!out.byProject[p]) out.byProject[p] = { days: 0, overtimeMin: 0 };
      if (pm >= 480) { out.byProject[p].days += 1; out.byProject[p].overtimeMin += pm - 480; }
      else { out.byProject[p].overtimeMin += pm; }
    }
  }
  return out;
}

const scope = require('../scope');
async function calculatePayroll(p) {
  await reqAcc(p.t);
  const code = String(p.code || '').trim();
  await scope.assertCodeByToken(p.t, code);
  const jy = parseInt(p.jYear, 10), jm = parseInt(p.jMonth, 10);
  if (!code) throw new Error('کد پرسنلی الزامی');
  if (isNaN(jy) || jy < 1300 || jy > 1500) throw new Error('سال نامعتبر');
  if (isNaN(jm) || jm < 1 || jm > 12) throw new Error('ماه نامعتبر');
  const person = await one('SELECT personnel_code, name, daily_wage FROM personnel WHERE personnel_code = ?', [code]);
  if (!person) throw new Error('پرسنل پیدا نشد');
  const userRow = await one('SELECT role FROM users WHERE personnel_code = ?', [code]);
  const isWorker = userRow && String(userRow.role || '').trim() === 'کارگر';
  if (isWorker) {
    const dailyWage = Number(person.daily_wage) || 0;
    if (!dailyWage) throw new Error('دستمزد روزانه کارگر تعیین نشده — از پنل مدیریت وارد کنید');
    const fg = _jToG(jy, jm, 1);
    const tg = _jToG(jy, jm, _jMonthDays(jy, jm));
    const fromIso = fg.gy + '-' + ('0'+fg.gm).slice(-2) + '-' + ('0'+fg.gd).slice(-2);
    const toIso = tg.gy + '-' + ('0'+tg.gm).slice(-2) + '-' + ('0'+tg.gd).slice(-2);
    const rows = await q('SELECT project_code, date_iso, in_time, out_time, record_status FROM attendance WHERE personnel_code = ? AND date_iso >= ? AND date_iso <= ? AND out_time IS NOT NULL AND out_time != "" ORDER BY date_iso', [code, fromIso, toIso]);
    const items = [];
    for (const r of rows) {
      const inMin = _hmToMin(r.in_time);
      const outMin = _hmToMin(r.out_time);
      if (inMin < 0 || outMin < 0) continue;
      items.push({
        date: String(r.date_iso || '').replace(/\//g, '-').slice(0, 10),
        inMin, outMin,
        proj: String(r.project_code || '').trim() || '(بدون پروژه)',
        st: String(r.record_status || '').trim()
      });
    }
    const wsum = _workerDaySummary(items, 16 * 60);
    if (wsum.capped.length) console.log('[payroll] worker day capped', code, wsum.capped.join(','));
    const byProject = wsum.byProject;
    let totalDays = wsum.baseDays, totalOvertimeMin = wsum.overtimeMin;
    const totalOvertimeH = totalOvertimeMin / 60;
    const baseSalary = totalDays * dailyWage;
    const overtimeAmount = (dailyWage / 8) * totalOvertimeH;
    const gross = baseSalary + overtimeAmount;
    const insAmt = gross * 0.07;
    const net = gross - insAmt;
    const rM = x => Math.round(x);
    const r2 = x => Math.round(x*100)/100;
    const _pn = {};
    try { (await q('SELECT project_code, name FROM projects')).forEach(x => { _pn[String(x.project_code)] = String(x.name || '').trim(); }); } catch (e) {}
    const pname = c => _pn[c] || c;
    const byProjectArr = Object.keys(byProject).map(pc => ({
      projectCode: pc,
      projectName: pname(pc),
      days: byProject[pc].days,
      overtimeHours: r2(byProject[pc].overtimeMin / 60),
      amount: rM(byProject[pc].days * dailyWage + (byProject[pc].overtimeMin / 60) * (dailyWage / 8))
    }));
    return {
      ok: true, code, name: person.name, jYear: jy, jMonth: jm, monthLabel: jm + '/' + jy,
      isWorker: true,
      days: { totalDays, present: r2(totalDays), monthDays: _jMonthDays(jy, jm), byProject: byProjectArr },
      hours: { normal: r2(totalDays * 8), overtime: r2(totalOvertimeH) },
      daily: wsum.daily.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map(dd => ({
        date: dd.date, totalHours: r2(dd.usedMin / 60), day: dd.day, extraHours: r2(dd.extraMin / 60),
        amount: rM(dd.day * dailyWage + (dd.extraMin / 60) * (dailyWage / 8)),
        pending: dd.pending, capped: dd.capped,
        rows: dd.rows.map(x => ({ projectCode: x.proj, projectName: pname(x.proj), inTime: _minToHm(x.inMin), outTime: _minToHm(x.outMin), hours: r2((x.outMin - x.inMin) / 60), status: x.st }))
      })),
      minutes: { overtime: totalOvertimeMin },
      rates: { dailyWage, hourlyRate: r2(dailyWage / 8), insurancePct: 7 },
      earnings: {
        baseSalary: rM(baseSalary), benefits: 0, benefitsBreakdown: {},
        overtime: rM(overtimeAmount), night: 0, friday: 0, holiday: 0, eid: 0, bonus: 0, mission: 0,
        grossTotal: rM(gross)
      },
      deductions: { insurance: rM(insAmt), absencePenalty: 0, tax: 0, advance: 0, totalDeductions: rM(insAmt) },
      netPay: rM(net),
      meta: { insured: true, calculatedAt: new Date().toISOString().slice(0,16).replace('T',' '), note: 'محاسبه کارگر — ساده' }
    };
  }
  const pps = await getPersonPayrollSettings({ t: p.t, code });
  const dw = await _calcWindows(code, jy, jm);
  const settings = await getPayrollSettings({ t: p.t });
  const eff = pps.effective;
  const dailyWage = Number(eff.daily_wage) || 0;
  const housing = Number(eff.housing_allowance) || 0;
  const food = Number(eff.food_allowance) || 0;
  const seniority = Number(eff.seniority_pay) || 0;
  const marriage = eff.is_married ? Number(eff.marriage_allowance) || 0 : 0;
  const childPer = Number(eff.child_allowance) || 0;
  const childTotal = childPer * (eff.children_count || 0);
  const extra = Number(eff.extra_benefits) || 0;
  const insured = eff.insured !== false;
  const hourlyBase = Number(settings.hourly_base) || 7.33;
  const hourlyRate = dailyWage / hourlyBase;
  const otRate = Number(settings.overtime_rate) || 1.4;
  const nightRate = Number(settings.night_rate) || 1.75;
  const fridayRate = Number(settings.friday_rate) || 1.8;
  const holidayRate = Number(settings.holiday_rate) || 1.4;
  const penRate = Number(settings.absence_penalty_rate) || 1.4;
  const penHours = Number(settings.absence_penalty_hours) || 7.5;
  const insPct = Number(settings.insurance_pct) || 7;
  const s = dw.summary;
  const threshold = s.monthDays - s.fridayCount - s.holidayCount;
  const paidDays = s.presentCount + s.leaveDaysCount;
  const thresholdReached = paidDays >= threshold;
  let baseSalary, benefitsAmount;
  const fullBenefits = housing + food + seniority + marriage + childTotal + extra;
  if (thresholdReached) { baseSalary = s.monthDays * dailyWage; benefitsAmount = fullBenefits; }
  else { baseSalary = paidDays * dailyWage; benefitsAmount = s.monthDays > 0 ? (paidDays/s.monthDays)*fullBenefits : 0; }
  const otH = s.overtimeMin/60, niH = s.nightMin/60, frH = s.fridayMin/60, hoH = s.holidayMin/60;
  const otAmt = hourlyRate * otRate * otH;
  const niAmt = hourlyRate * nightRate * niH;
  const frAmt = hourlyRate * fridayRate * frH;
  const hoAmt = hourlyRate * holidayRate * hoH;
  const gross = baseSalary + benefitsAmount + otAmt + niAmt + frAmt + hoAmt;
  const insAmt = insured ? (gross * insPct / 100) : 0;
  const penAmt = hourlyRate * penRate * penHours * s.absentCount;
  const totalDed = insAmt + penAmt;
  const net = gross - totalDed;
  const r2 = x => Math.round(x*100)/100;
  const rM = x => Math.round(x);
  return {
    ok: true, code, name: person.name, jYear: jy, jMonth: jm,
    monthLabel: jm + '/' + jy,
    days: { monthDays: s.monthDays, workingDays: s.workingDayCount, present: s.presentCount,
      friday: s.fridayCount, holiday: s.holidayCount, leave: s.leaveDaysCount,
      absent: s.absentCount, shortDay: s.shortDayCount, paidDays, threshold, thresholdReached },
    hours: { normal: r2(s.normalMin/60), overtime: r2(otH), night: r2(niH), friday: r2(frH), holiday: r2(hoH) },
    minutes: { normal: s.normalMin, overtime: s.overtimeMin, night: s.nightMin, friday: s.fridayMin, holiday: s.holidayMin, totalWork: s.totalWorkMin },
    rates: { dailyWage, hourlyRate: r2(hourlyRate), hourlyBase, otRate, nightRate, fridayRate, holidayRate, penaltyRate: penRate, penaltyHours: penHours, insurancePct: insPct },
    earnings: {
      baseSalary: rM(baseSalary), benefits: rM(benefitsAmount),
      benefitsBreakdown: { housing: rM(housing), food: rM(food), seniority: rM(seniority), marriage: rM(marriage), childPer, childCount: eff.children_count, childTotal: rM(childTotal), extraBenefits: rM(extra) },
      overtime: rM(otAmt), night: rM(niAmt), friday: rM(frAmt), holiday: rM(hoAmt),
      eid: 0, bonus: 0, mission: 0, grossTotal: rM(gross)
    },
    deductions: { insurance: rM(insAmt), absencePenalty: rM(penAmt), tax: 0, advance: 0, totalDeductions: rM(totalDed) },
    netPay: rM(net),
    meta: { insured, calculatedAt: new Date().toISOString().slice(0,16).replace('T',' '), note: 'محاسبه واقعی بر اساس attendance' },
    dailyDetails: dw.days
  };
}

async function savePayrollToSheet(p) {
  await reqAdmAcc(p.t);
  const calc = await calculatePayroll({ t: p.t, code: p.code, jYear: p.jYear, jMonth: p.jMonth });
  const jy = calc.jYear, jm = calc.jMonth, code = calc.code;
  const existing = await one('SELECT slip_id FROM salary_slips WHERE personnel_code = ? AND j_year = ? AND j_month = ?', [code, jy, jm]);
  if (existing) {
    const fullJson = await one('SELECT full_json FROM salary_slips WHERE slip_id = ?', [existing.slip_id]);
    let slipData = null;
    try { slipData = JSON.parse(fullJson.full_json); } catch(e) {}
    return { ok: true, existing: true, id: existing.slip_id, slip: slipData };
  }
  const slipId = 'SLIP_' + Date.now();
  const now = new Date().toISOString().slice(0,16).replace('T',' ');
  const admin = await reqAdmAcc(p.t);
  await exec(
    'INSERT INTO salary_slips (slip_id, personnel_code, name, j_year, j_month, month_days, present_days, friday_days, holiday_days, leave_days, absent_days, normal_hours, overtime_hours, night_hours, friday_hours, holiday_hours, daily_wage, hourly_rate, base_salary, benefits_amount, overtime_amount, night_amount, friday_amount, holiday_amount, eid_amount, bonus_amount, mission_amount, gross_total, insurance_amount, absence_penalty, tax_amount, advance_amount, total_deductions, net_pay, status, issued_at, issuer, full_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [slipId, code, calc.name, jy, jm, calc.days.monthDays, calc.days.present, calc.days.friday, calc.days.holiday, calc.days.leave, calc.days.absent,
     calc.hours.normal, calc.hours.overtime, calc.hours.night, calc.hours.friday, calc.hours.holiday,
     calc.rates.dailyWage, calc.rates.hourlyRate, calc.earnings.baseSalary, calc.earnings.benefits,
     calc.earnings.overtime, calc.earnings.night, calc.earnings.friday, calc.earnings.holiday,
     0, 0, 0, calc.earnings.grossTotal, calc.deductions.insurance, calc.deductions.absencePenalty,
     0, 0, calc.deductions.totalDeductions, calc.netPay, 'نهایی', now, admin.name, JSON.stringify(calc)]
  );
  return { ok: true, existing: false, id: slipId, slip: calc };
}

async function getSalarySlips(p) {
  await reqAcc(p.t);
  const conds = [], params = [];
  if (p.code) { conds.push('personnel_code = ?'); params.push(String(p.code)); }
  if (p.jYear) { conds.push('j_year = ?'); params.push(parseInt(p.jYear,10)); }
  if (p.jMonth) { conds.push('j_month = ?'); params.push(parseInt(p.jMonth,10)); }
  const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
  const rows = await q('SELECT slip_id as id, personnel_code as code, name, j_year as jYear, j_month as jMonth, gross_total as grossTotal, net_pay as netPay, status, issued_at as issuedAt, issuer FROM salary_slips' + where + ' ORDER BY id DESC LIMIT 1000', params);
  const _vis = await scope.visibleByToken(p.t);
  const items = _vis ? rows.filter(r => _vis.map(String).includes(String(r.code || '').trim())) : rows;
  return { items: items, total: items.length };
}

async function deleteSalarySlip(p) {
  await reqAdm(p.t);
  const id = String(p.slipId || '').trim();
  if (!id) throw new Error('شناسه الزامی');
  const r = await exec('DELETE FROM salary_slips WHERE slip_id = ?', [id]);
  return { ok: r.affectedRows > 0, deleted: id };
}

async function getAbsencesForMonth(p) {
  await reqAcc(p.t);
  const code = String(p.code || '').trim();
  await scope.assertCodeByToken(p.t, code);
  const jy = parseInt(p.jYear, 10), jm = parseInt(p.jMonth, 10);
  const dw = await _calcWindows(code, jy, jm);
  const absences = [];
  for (const d of dw.days) {
    const g = _jToG(jy, jm, d.day);
    const iso = g.gy + '-' + ('0'+g.gm).slice(-2) + '-' + ('0'+g.gd).slice(-2);
    if (d.status === 'absent') {
      absences.push({ dateIso: iso, dateJalali: d.jDate, currentStatus: 'غیبت' });
    } else if (d.status === 'leave') {
      absences.push({ dateIso: iso, dateJalali: d.jDate, currentStatus: 'مرخصی' });
    }
  }
  return { code, jy, jm, totalAbsences: absences.length, absences };
}

async function convertAbsencesToLeave(p) {
  await reqAdm(p.t);
  const code = String(p.code || '').trim();
  const dates = p.dates || [];
  let converted = 0, errors = [];
  for (const isoRaw of dates) {
    const iso = String(isoRaw || '').trim().replace(/\//g, '-');
    try {
      const ex = await one('SELECT id FROM payroll_attendance WHERE personnel_code = ? AND date_iso = ?', [code, iso]);
      if (ex) await exec('UPDATE payroll_attendance SET day_status = ? WHERE id = ?', ['مرخصی', ex.id]);
      else await exec('INSERT INTO payroll_attendance (record_id, personnel_code, date_iso, day_status) VALUES (?,?,?,?)', [code + '|' + iso, code, iso, 'مرخصی']);
      converted++;
    } catch (e) { errors.push(iso + ': ' + e.message); }
  }
  return { ok: true, converted, errors };
}

async function convertLeaveToAbsence(p) {
  await reqAdm(p.t);
  const code = String(p.code || '').trim();
  const dates = p.dates || [];
  let reverted = 0;
  for (const iso of dates) {
    const r = await exec('DELETE FROM payroll_attendance WHERE personnel_code = ? AND date_iso = ?', [code, iso]);
    if (r.affectedRows > 0) reverted++;
  }
  return { ok: true, reverted };
}

async function savePayrollAttendance(p) {
  await reqAdmAcc(p.t);
  const pairs = p.pairs || [];
  if (!pairs.length) throw new Error('داده‌ای نیست');
  let written = 0, deleted = 0;
  for (const pair of pairs) {
    const code = String(pair.code || '').trim();
    const dateIso = String(pair.date || '').trim().replace(/-/g, '/');
    const inT = String(pair.in || '').trim();
    const outT = String(pair.out || '').trim();
    if (!code || !dateIso || !inT) continue;
    const rid = code + '|' + dateIso;
    const ex = await one('SELECT id FROM payroll_attendance WHERE record_id = ?', [rid]);
    if (ex) { await exec('DELETE FROM payroll_attendance WHERE id = ?', [ex.id]); deleted++; }
    await exec('INSERT INTO payroll_attendance (record_id, personnel_code, date_iso, in_time, out_time) VALUES (?,?,?,?,?)', [rid, code, dateIso, inT, outT || null]);
    written++;
  }
  return { ok: true, written, deleted };
}

module.exports = {
  getPayrollSettings, savePayrollSettings,
  getPersonPayrollSettings, updatePersonPayrollSettings, clearPersonPayrollOverrides,
  calculatePayroll, savePayrollToSheet,
  getSalarySlips, deleteSalarySlip,
  getAbsencesForMonth, convertAbsencesToLeave, convertLeaveToAbsence,
  savePayrollAttendance
};
