const { q, one, exec } = require('../db');
const { reqAdm, reqMgr, reqViewer, reqAcc } = require('../auth');

function _jToG(jy, jm, jd) {
  const g_d_m = [0,31,59,90,120,151,181,212,243,273,304,334];
  const jy2 = jy + 1595;
  let days = -355668 + (365*jy2) + Math.floor(jy2/33)*8 + Math.floor(((jy2%33)+3)/4) + jd + ((jm<7)?(jm-1)*31:((jm-7)*30)+186);
  let gy = 400 * Math.floor(days/146097);
  days %= 146097;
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

async function setPersonnelSupervisor(p) {
  await reqAdm(p.t);
  const personnelCode = String(p.personnelCode || '').trim();
  const supervisorCode = String(p.supervisorCode || '').trim();
  if (!personnelCode) throw new Error('کد پرسنلی الزامی');
  const person = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [personnelCode]);
  if (!person) throw new Error('پرسنل پیدا نشد');
  if (supervisorCode) {
    if (!/^\d+$/.test(supervisorCode)) throw new Error('کد سرپرست باید عدد باشد');
    if (supervisorCode === personnelCode) throw new Error('پرسنل نمی‌تواند سرپرست خودش باشد');
    const sup = await one('SELECT personnel_code, position, status FROM personnel WHERE personnel_code = ?', [supervisorCode]);
    if (!sup) throw new Error('کد سرپرست پیدا نشد');
    if (String(sup.status||'').trim() !== 'فعال') throw new Error('سرپرست فعال نیست');
    if (String(sup.position||'').trim() === 'نیرو') throw new Error('«نیرو» نمی‌تواند سرپرست باشد');
  }
  await exec('UPDATE personnel SET supervisor = ? WHERE personnel_code = ?', [supervisorCode || null, personnelCode]);
  return { ok: true };
}

async function updatePersonnelStartDate(p) {
  await reqAdm(p.t);
  const code = String(p.code || '').trim();
  if (!code) throw new Error('کد پرسنلی الزامی');
  const s = String(p.startDate || '').trim();
  const person = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [code]);
  if (!person) throw new Error('کد پرسنلی پیدا نشد');
  if (!s) {
    await exec('UPDATE personnel SET start_date = NULL WHERE personnel_code = ?', [code]);
    return { ok: true, startDate: '' };
  }
  const parts = s.split('/');
  if (parts.length !== 3) throw new Error('فرمت تاریخ نامعتبر');
  const jy = parseInt(parts[0],10), jm = parseInt(parts[1],10), jd = parseInt(parts[2],10);
  if (isNaN(jy)||isNaN(jm)||isNaN(jd)) throw new Error('تاریخ نامعتبر');
  if (jy < 1300 || jy > 1500) throw new Error('سال شمسی ۱۳۰۰ تا ۱۵۰۰');
  await exec('UPDATE personnel SET start_date = ? WHERE personnel_code = ?', [s, code]);
  return { ok: true, startDate: s };
}

async function importDeviceAttendance(p) {
  await reqAcc(p.t);
  const pairs = p.pairs || [];
  const orphans = p.orphans || [];
  if (!pairs.length && !orphans.length) throw new Error('داده‌ای برای ثبت نیست');
  const devices = await q("SELECT personnel_code, device_code, name FROM personnel WHERE device_code IS NOT NULL AND TRIM(device_code) != ''");
  const devMap = {};
  devices.forEach(d => { devMap[String(d.device_code)] = d; });
  let imported = 0, merged = 0, skippedDuplicate = 0;
  const unknownCodes = {};
  const orphansResult = [];
  for (const pair of pairs) {
    const code = String(pair.code);
    const dateIso = String(pair.date).replace(/-/g, '/');
    const inTime = String(pair.in), outTime = String(pair.out);
    const info = devMap[code];
    if (!info) { unknownCodes[code] = (unknownCodes[code]||0) + 1; continue; }
    const _put = async (dIso, inT, outT) => {
      const existing = await one('SELECT id, in_time, out_time FROM attendance WHERE personnel_code = ? AND date_iso = ? LIMIT 1', [info.personnel_code, dIso]);
      if (existing) {
        const newIn = (existing.in_time && existing.in_time < inT) ? existing.in_time : inT;
        const newOut = (existing.out_time && existing.out_time > outT) ? existing.out_time : outT;
        if (newIn === existing.in_time && newOut === existing.out_time) { skippedDuplicate++; }
        else { await exec('UPDATE attendance SET in_time = ?, out_time = ? WHERE id = ?', [newIn, newOut, existing.id]); merged++; }
      } else {
        await exec('INSERT INTO attendance (personnel_code, date_iso, in_time, out_time, status) VALUES (?, ?, ?, ?, ?)', [info.personnel_code, dIso, inT, outT, 'تایید‌شده']);
        imported++;
      }
    };
    if (outTime < inTime) {
      const nd = new Date(dateIso.replace(/\//g, '-') + 'T12:00:00');
      nd.setDate(nd.getDate() + 1);
      const nextIso = nd.getFullYear() + '/' + String(nd.getMonth() + 1).padStart(2, '0') + '/' + String(nd.getDate()).padStart(2, '0');
      await _put(dateIso, inTime, '23:59');
      await _put(nextIso, '00:00', outTime);
    } else {
      await _put(dateIso, inTime, outTime);
    }
  }
  for (const orphan of orphans) {
    const code = String(orphan.code);
    const info = devMap[code];
    if (!info) { unknownCodes[code] = (unknownCodes[code]||0) + 1; continue; }
    const dateIso = String(orphan.date).replace(/-/g, '/');
    const time = String(orphan.time);
    const existing = await one('SELECT id FROM attendance WHERE personnel_code = ? AND date_iso = ? LIMIT 1', [info.personnel_code, dateIso]);
    if (!existing) {
      await exec('INSERT INTO attendance (personnel_code, date_iso, in_time, status) VALUES (?, ?, ?, ?)', [info.personnel_code, dateIso, time, 'نیازمند بررسی']);
      orphansResult.push({ name: info.name, personnelCode: info.personnel_code, date: dateIso, time });
    }
  }
  return { imported, merged, skippedDuplicate, orphans: orphansResult, unknownCodes: Object.entries(unknownCodes).map(([c,n]) => ({deviceCode:c, count:n})) };
}

async function getAttendanceForPerson(p) {
  await reqAcc(p.t);
  const code = String(p.personnelCode || '').trim();
  const monthJalali = String(p.monthJalali || '').trim();
  if (!code) throw new Error('کد پرسنلی الزامی');
  let fromIso = '', toIso = '';
  if (monthJalali) {
    const mp = monthJalali.split('/');
    if (mp.length === 2) {
      const jy = parseInt(mp[0],10), jm = parseInt(mp[1],10);
      const dim = (jm <= 6) ? 31 : (jm <= 11 ? 30 : 29);
      const fg = _jToG(jy, jm, 1);
      fromIso = fg.gy + '/' + ('0'+fg.gm).slice(-2) + '/' + ('0'+fg.gd).slice(-2);
      const tg = _jToG(jy, jm, dim);
      toIso = tg.gy + '/' + ('0'+tg.gm).slice(-2) + '/' + ('0'+tg.gd).slice(-2);
    }
  }
  let sql = 'SELECT * FROM attendance WHERE personnel_code = ?';
  const params = [code];
  if (fromIso) { sql += ' AND date_iso >= ?'; params.push(fromIso); }
  if (toIso) { sql += ' AND date_iso <= ?'; params.push(toIso); }
  sql += ' ORDER BY date_iso ASC';
  const rows = await q(sql, params);
  const byDate = {};
  for (const r of rows) {
    let jIso = r.date_iso;
    try {
      const gd = r.date_iso instanceof Date ? r.date_iso : new Date(String(r.date_iso).replace(/\//g, '-').slice(0, 10) + 'T00:00:00');
      if (!isNaN(gd.getTime())) {
        const jj = _gToJ(gd.getFullYear(), gd.getMonth()+1, gd.getDate());
        jIso = jj.jy + '/' + ('0'+jj.jm).slice(-2) + '/' + ('0'+jj.jd).slice(-2);
      }
    } catch(e) {}
    if (!byDate[jIso]) byDate[jIso] = [];
    byDate[jIso].push({ id: r.id, inTime: r.in_time || '', outTime: r.out_time || '', status: r.status || '', project: r.project_code || '' });
  }
  return byDate;
}

async function setPersonnelInfo(p) {
  await reqAdm(p.t);
  const code = String(p.code || '').trim();
  const name = String(p.name || '').trim();
  const position = String(p.position || '').trim();
  if (!code) throw new Error('کد پرسنلی الزامی');
  if (!name) throw new Error('نام الزامی است');
  if (name.length > 100 || position.length > 80) throw new Error('نام یا سمت خیلی طولانی است');
  const e = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [code]);
  if (!e) throw new Error('کد پرسنلی پیدا نشد');
  await exec('UPDATE personnel SET name = ?, position = ? WHERE personnel_code = ?', [name, position || null, code]);
  return { ok: true };
}

async function setPersonnelNoGps(p) {
  await reqAdm(p.t);
  const code = String(p.code || '').trim();
  if (!code) throw new Error('کد پرسنلی الزامی');
  const v = (p.value === 1 || p.value === '1' || p.value === true) ? 1 : 0;
  const e = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [code]);
  if (!e) throw new Error('کد پرسنلی پیدا نشد');
  await exec('UPDATE personnel SET no_gps = ? WHERE personnel_code = ?', [v, code]);
  return { ok: true, value: v };
}

async function setPersonnelPerm(p) {
  await reqAdm(p.t);
  if (!['can_petty','can_manualatt','can_workerplan','free_hours'].includes(p.field)) throw new Error('فیلد نامعتبر');
  const code = String(p.code || '').trim();
  if (!code) throw new Error('کد پرسنلی الزامی');
  const v = (p.value === 1 || p.value === '1' || p.value === true) ? 1 : 0;
  const e = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [code]);
  if (!e) throw new Error('کد پرسنلی پیدا نشد');
  await exec('UPDATE personnel SET ' + p.field + ' = ? WHERE personnel_code = ?', [v, code]);
  return { ok: true, value: v };
}

async function setPersonnelChillers(p) {
  await reqAdm(p.t);
  const code = String(p.code || '').trim();
  if (!code) throw new Error('کد پرسنلی الزامی');
  const v = (p.value === 1 || p.value === '1' || p.value === true) ? 1 : 0;
  const e = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [code]);
  if (!e) throw new Error('کد پرسنلی پیدا نشد');
  await exec('UPDATE personnel SET can_chillers = ? WHERE personnel_code = ?', [v, code]);
  return { ok: true, value: v };
}

async function setPersonnelMissed(p) {
  await reqAdm(p.t);
  const code = String(p.code || '').trim();
  if (!code) throw new Error('کد پرسنلی الزامی');
  const v = (p.value === 1 || p.value === '1' || p.value === true) ? 1 : 0;
  const e = await one('SELECT personnel_code FROM personnel WHERE personnel_code = ?', [code]);
  if (!e) throw new Error('کد پرسنلی پیدا نشد');
  await exec('UPDATE personnel SET can_missed_report = ? WHERE personnel_code = ?', [v, code]);
  return { ok: true, value: v };
}

async function getMonthlyAttTimes(p) {
  await reqViewer(p.t);
  const code = String(p.code || '').trim();
  const jy = parseInt(p.jYear, 10), jm = parseInt(p.jMonth, 10);
  if (!code || !jy || !jm) throw new Error('پارامتر نامعتبر');
  const dim = (jm <= 6) ? 31 : (jm <= 11 ? 30 : 29);
  const f = _jToG(jy, jm, 1), t = _jToG(jy, jm, dim);
  const fmt = g => g.gy + '/' + ('0' + g.gm).slice(-2) + '/' + ('0' + g.gd).slice(-2);
  const rows = await q('SELECT date_iso, in_time, out_time FROM payroll_attendance WHERE personnel_code = ? AND REPLACE(date_iso, CHAR(45), CHAR(47)) >= ? AND REPLACE(date_iso, CHAR(45), CHAR(47)) <= ? ORDER BY date_iso', [code, fmt(f), fmt(t)]);
  const out = {};
  for (const r of rows) {
    const gp = String(r.date_iso).split(/[-\/]/);
    if (gp.length !== 3) continue;
    const j = _gToJ(parseInt(gp[0], 10), parseInt(gp[1], 10), parseInt(gp[2], 10));
    out[j.jy + '/' + ('0' + j.jm).slice(-2) + '/' + ('0' + j.jd).slice(-2)] = { in: String(r.in_time || '').slice(0, 5), out: String(r.out_time || '').slice(0, 5) };
  }
  return out;
}

module.exports = {
  setPersonnelPerm,
  setPersonnelChillers,
  setPersonnelMissed,
  getMonthlyAttTimes,
  setPersonnelSupervisor,
  updatePersonnelStartDate,
  setPersonnelNoGps,
  setPersonnelInfo,
  importDeviceAttendance,
  getAttendanceForPerson
};
