const auth = require('../auth');
const scope = require('../scope');
const { q, one, slash } = require('../db');
const h = require('../helpers');

const NOT_WORKER = ['مدیرعامل', 'مدیر', 'ناظر', 'حسابدار', 'سرپرست'];
const OKST = 'تایید\u200cشده';

const nowIso = () => {
  const n = new Date();
  return n.getFullYear() + '/' + String(n.getMonth() + 1).padStart(2, '0') + '/' + String(n.getDate()).padStart(2, '0');
};
const nowTime = () => {
  const n = new Date();
  return String(n.getHours()).padStart(2, '0') + ':' + String(n.getMinutes()).padStart(2, '0');
};
const _me = (u) => String((u.personnelCode !== undefined ? u.personnelCode : u.personnel_code) || '').trim();

async function _person(code) {
  return one(
    'SELECT p.personnel_code AS code, p.name AS name, p.status AS status, us.role AS role ' +
    'FROM personnel p LEFT JOIN users us ON us.personnel_code COLLATE utf8mb4_unicode_ci = p.personnel_code COLLATE utf8mb4_unicode_ci ' +
    'WHERE p.personnel_code = ? LIMIT 1', [code]);
}
async function _open(code) {
  return one(
    "SELECT a.id, a.date_iso AS date, a.project_code AS pc, pr.name AS pname FROM attendance a LEFT JOIN projects pr ON pr.project_code = a.project_code " +
    "WHERE a.personnel_code = ? AND (a.out_time IS NULL OR a.out_time = '') AND a.in_time IS NOT NULL ORDER BY a.id DESC LIMIT 1", [code]);
}
function _checkWorker(per, me) {
  if (NOT_WORKER.includes(String(per.role || '').trim())) throw new Error('این فرد از نوع کارگر نیست');
  if (String(per.status || '').trim() === 'غیرفعال') throw new Error('پرسنل غیرفعال است');
  if (me && String(per.code).trim() === me) throw new Error('ورود خودتان را از کارت اصلی بزنید');
}
async function _projRadius(code) {
  const r = await one(
    "SELECT project_code AS code, name, lat, lng, radius_m AS radius FROM projects WHERE project_code = ? LIMIT 1",
    [String(code)]
  );
  return r || null;
}
function _gps(p) {
  const lat = parseFloat(p.lat), lng = parseFloat(p.lng);
  const ok = isFinite(lat) && isFinite(lng) && (lat || lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return { ok, lat: ok ? lat : null, lng: ok ? lng : null };
}

async function supWorkerLookup(p) {
  await auth.reqUser(p.t);
  const code = String(p.code || '').trim();
  if (!code) throw new Error('کد پرسنلی را وارد کنید');
  const per = await _person(code);
  if (!per) throw new Error('پرسنلی با این کد پیدا نشد');
  _checkWorker(per, '');
  const op = await _open(code);
  return { 
    code: String(per.code), 
    name: per.name, 
    open: !!op, 
    project: op ? (op.pname || op.pc || '') : '',
    attendanceId: op ? op.id : null,
    projectCode: op ? op.pc : null
  };
}

async function supWorkerClockIn(p) {
  const u = await auth.reqMgr(p.t);
  const me = _me(u);
  const codes = [...new Set((Array.isArray(p.codes) ? p.codes : []).map(c => String(c).trim()).filter(Boolean))];
  if (!codes.length) throw new Error('هیچ فردی انتخاب نشده');
  if (codes.length > 60) throw new Error('حداکثر ۶۰ نفر در هر بار');

  // سرپرست باید امروز ورود باز داشته باشد
  const myOpen = await _open(me);
  if (!myOpen || slash(myOpen.date) !== nowIso()) throw new Error('برای ثبت ورود کارگران، ابتدا ورود خودتان (امروز) باید فعال باشد');

  // موقعیت سرپرست
  const g = _gps(p);
  const skipGps = !!p.noGps && !g.ok;
  if (!g.ok && !skipGps) throw new Error('موقعیت مکانی (GPS) دریافت نشد؛ GPS را روشن کنید و دوباره تلاش کنید');

  // نزدیک‌ترین پروژه برای حالت بدون برنامه
  const near = skipGps ? null : await h.nearestProject(g.lat, g.lng);

  const todayIso = nowIso();
  const ts = nowTime();
  const st = OKST;
  const rs = 'approved', needs = 'خیر', src = 'by_supervisor', note = 'ثبت توسط سرپرست ' + me;
  const role = String(u.role || '').trim();

  // اگر سرپرست است: پروژه‌های مجاز
  let allowedProjects = null;
  if (role === 'سرپرست') {
    const projs = await scope.visibleProjects(u);
    if (Array.isArray(projs)) allowedProjects = projs.map(String);
  }

  const done = [], failed = [];
  let i = 0;
  for (const code of codes) {
    i++;
    try {
      const per = await _person(code);
      if (!per) throw new Error('پیدا نشد');
      _checkWorker(per, me);
      const op = await _open(code);
      if (op) throw new Error('ورود باز در پروژه ' + (op.pname || op.pc || '—') + ' دارد');

      // ۱) آیا برنامه امروز برای این کارگر و همین سرپرست هست؟
      let planRow = null;
      try {
        planRow = await one(
          "SELECT id, project_code FROM worker_plan WHERE plan_date = ? AND worker_code = ? AND supervisor_code = ? AND status = 'planned' LIMIT 1",
          [todayIso, code, me]
        );
      } catch (e) { planRow = null; }

      let projCode, projName;
      let inLat = g.lat, inLng = g.lng;
      if (planRow) {
        // طبق برنامه: پروژه از planRow، GPS باید داخل شعاع همان پروژه باشد
        const pr = await _projRadius(planRow.project_code);
        if (!pr) throw new Error('پروژه برنامه پیدا نشد: ' + planRow.project_code);
        // پروژه‌ی برنامه با مجوز برنامه‌ریز تعیین شده؛ چک user_projects لازم نیست
        const prLat = parseFloat(pr.lat), prLng = parseFloat(pr.lng), prRad = Number(pr.radius || 0);
        if (skipGps) { inLat = isFinite(prLat) ? prLat : null; inLng = isFinite(prLng) ? prLng : null; }
        if (!skipGps && (!isFinite(prLat) || !isFinite(prLng) || !prRad)) {
          throw new Error('مختصات/شعاع پروژه برنامه تعریف نشده');
        }
        const d = skipGps ? 0 : h.dist(g.lat, g.lng, prLat, prLng);
        if (d > prRad) {
          throw new Error('برای ثبت ورود طبق برنامه باید داخل محدوده پروژه «' + (pr.name || planRow.project_code) + '» باشید');
        }
        projCode = planRow.project_code;
        projName = pr.name || planRow.project_code;
      } else {
        // حالت قبلی: نزدیک‌ترین پروژه
        if (skipGps) throw new Error('موقعیت مکانی (GPS) دریافت نشد؛ GPS را روشن کنید و دوباره تلاش کنید');
        if (!near) throw new Error('هیچ پروژه فعالی با مختصات و شعاع تعریف نشده است');
        if (near.d > near.radius) throw new Error('برای ثبت ورود کارگر باید در محل پروژه (داخل محدوده) باشید');
        if (allowedProjects && !allowedProjects.includes(String(near.code))) {
          throw new Error('این پروژه برای شما مجاز نیست');
        }
        projCode = near.code;
        projName = near.name;
      }

      let inTs = ts, noteX = '';
      if (!planRow) {
        try {
          const prev = await one("SELECT out_time FROM attendance WHERE personnel_code = ? AND date_iso = ? AND out_time IS NOT NULL AND out_time <> '' ORDER BY id DESC LIMIT 1", [code, todayIso]);
          if (prev && String(prev.out_time).substring(0, 5) <= ts) {
            inTs = String(prev.out_time).substring(0, 5);
            noteX = ' (ساعت ورود = ساعت خروج قبلی)';
          }
        } catch (e) { inTs = ts; noteX = ''; }
      }
      const id = 'T' + Date.now() + '_' + i;
      await q(
        'INSERT INTO attendance (attendance_id, personnel_code, project_code, date_iso, in_time, in_lat, in_lng, status, location_source, needs_review, record_status, notes, entered_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, code, projCode, todayIso, inTs, inLat, inLng, st, skipGps ? 'no_gps' : src, skipGps ? 'بله' : needs, rs, (skipGps ? (note + ' (بدون موقعیت)') : note) + noteX, me]);

      // اگر طبق برنامه بود، ردیف را clocked کن
      if (planRow) {
        try {
          await q(
            "UPDATE worker_plan SET status='clocked', attendance_id=?, updated_at=NOW() WHERE id=? AND status='planned'",
            [id, planRow.id]
          );
        } catch (e) { /* نباید ثبت ورود را خراب کند */ }
      }

      if (role === 'سرپرست' && me) {
        await q("UPDATE personnel SET supervisor = ? WHERE personnel_code = ? AND TRIM(COALESCE(supervisor, '')) <> ?", [me, code, me]);
      }
      done.push({ code, name: per.name, id });
    } catch (e) {
      failed.push({ code, error: e.message });
    }
  }
  return { done, failed, time: ts, status: st, pending: rs === 'pending' };
}

function _norm(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
async function _myTeam(u) {
  const myCode = _me(u), myName = _norm(u.name);
  if (!myCode && !myName) return [];
  const rows = await q("SELECT personnel_code, name, position, supervisor, status FROM personnel WHERE TRIM(status) = 'فعال'");
  const team = [];
  for (const r of rows) {
    const sup = _norm(r.supervisor);
    if (!sup || sup === '-') continue;
    let match = false;
    if (myCode && sup === myCode) match = true;
    if (!match && myName) {
      if (sup === myName) match = true;
      else if (sup.length >= 2 && myName.indexOf(sup) >= 0) match = true;
      else if (myName.length >= 2 && sup.indexOf(myName) >= 0) match = true;
    }
    if (match) team.push({ code: String(r.personnel_code), name: r.name || '', position: r.position || '', status: r.status || '' });
  }
  return team;
}

async function supTeamStatus(p) {
  const u = await auth.reqMgr(p.t);
  const team = await _myTeam(u);
  const codes = team.map(t => t.code);
  const map = {};
  if (codes.length) {
    const ph = codes.map(() => '?').join(',');
    const t = nowIso();
    const rows = await q(
      "SELECT a.attendance_id, a.personnel_code, a.in_time, a.out_time, pr.name AS prname FROM attendance a LEFT JOIN projects pr ON pr.project_code = a.project_code " +
      "WHERE a.in_time IS NOT NULL AND a.personnel_code IN (" + ph + ") " +
      "AND (a.date_iso = ? OR ((a.out_time IS NULL OR a.out_time = '') AND a.date_iso >= DATE_SUB(?, INTERVAL 3 DAY))) ORDER BY a.id DESC",
      [...codes, t, t]);
    for (const r of rows) {
      const c = String(r.personnel_code);
      const open = !r.out_time;
      if (!map[c] || (open && !map[c].open)) {
        map[c] = { id: r.attendance_id, inTime: String(r.in_time || '').substring(0, 5), outTime: String(r.out_time || '').substring(0, 5), open, project: r.prname || '' };
      }
    }
  }
  return { items: team.map(t => Object.assign({}, t, { today: map[t.code] || null })) };
}

async function _teamRows(u) {
  const me = _me(u);
  const team = await _myTeam(u);
  const ts = new Set(team.map(x => x.code));
  const t = nowIso();
  const rows = await q(
    "SELECT a.id, a.attendance_id, a.personnel_code, a.date_iso, a.in_time, a.out_time, a.status, a.record_status, a.entered_by, p.name AS pname, pr.name AS prname " +
    "FROM attendance a LEFT JOIN personnel p ON p.personnel_code = a.personnel_code LEFT JOIN projects pr ON pr.project_code = a.project_code " +
    "WHERE a.in_time IS NOT NULL AND (a.date_iso = ? OR ((a.out_time IS NULL OR a.out_time = '') AND a.date_iso >= DATE_SUB(?, INTERVAL 3 DAY))) " +
    "ORDER BY a.id DESC LIMIT 800", [t, t]);
  return rows.filter(r => String(r.entered_by || '').trim() === me || ts.has(String(r.personnel_code).trim()));
}

async function supTodayTeam(p) {
  const u = await auth.reqMgr(p.t);
  const me = _me(u);
  const rows = await _teamRows(u);
  const list = rows.map(r => ({
    id: r.attendance_id, code: String(r.personnel_code), name: r.pname || r.personnel_code,
    project: r.prname || '', inTime: r.in_time || '', outTime: r.out_time || '',
    open: !r.out_time, byMe: String(r.entered_by).trim() === me,
    pending: String(r.record_status || '') === 'pending', date: slash(r.date_iso)
  }));
  return { items: list, openCount: list.filter(x => x.open).length };
}

async function supWorkerClockOut(p) {
  const u = await auth.reqMgr(p.t);
  const me = _me(u);
  let currentProj = null;
  try {
    const g0 = _gps(p);
    if (g0.ok) { const nr = await h.nearestProject(g0.lat, g0.lng); if (nr && nr.d <= nr.radius) currentProj = nr.code; }
  } catch (e) { currentProj = null; }
  // گسترش: همه‌ی کارگران با شیفت باز، نه فقط تیم من
  let rows;
  if (p.all) {
    // همه‌ی شیفت‌های باز
    const allRows = await q(
      "SELECT a.id, a.attendance_id, a.personnel_code, a.project_code, a.date_iso, a.in_time, a.out_time, a.entered_by " +
      "FROM attendance a WHERE a.in_time IS NOT NULL AND (a.out_time IS NULL OR a.out_time = '')"
    );
    // فیلتر: در تیم من OR در پروژه فعلی
    rows = allRows.filter(r => {
      if (String(r.entered_by || '').trim() === me) return true;
      if (currentProj && String(r.project_code) === String(currentProj)) return true;
      return false;
    });
  } else {
    const ids = new Set((Array.isArray(p.ids) ? p.ids : []).map(String));
    const allRows = await q(
      "SELECT a.id, a.attendance_id, a.personnel_code, a.project_code, a.date_iso, a.in_time, a.out_time, a.entered_by " +
      "FROM attendance a WHERE a.in_time IS NOT NULL AND (a.out_time IS NULL OR a.out_time = '') " +
      "AND a.attendance_id IN (" + [...ids].map(()=>'?').join(',') + ")", [...ids]
    );
    rows = allRows.filter(r => {
      if (String(r.entered_by || '').trim() === me) return true;
      if (currentProj && String(r.project_code) === String(currentProj)) return true;
      return false;
    });
  }
  let target;
  if (p.all) target = rows;
  else { const ids = new Set((Array.isArray(p.ids) ? p.ids : []).map(String)); target = rows.filter(r => ids.has(String(r.attendance_id))); }
  if (!target.length) throw new Error('ورود بازی برای پایان پیدا نشد');

  const g = _gps(p);
  const hasCustom = p.customOutTime && /^\d{1,2}:\d{2}$/.test(String(p.customOutTime).trim());
  let customOut = '';
  if (hasCustom) {
    const tp = String(p.customOutTime).trim().split(':');
    customOut = String(parseInt(tp[0], 10)).padStart(2, '0') + ':' + String(parseInt(tp[1], 10)).padStart(2, '0');
  }
  const todayIso = nowIso();
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  let closed = 0;
  const failed = [];
  for (const r of target) {
    try {
      const sameDay = slash(r.date_iso) === todayIso;
      let out = nowTime();
      let review = !sameDay;
      if (hasCustom) {
        if (sameDay) {
          const ip = String(r.in_time).split(':');
          const inMin = Number(ip[0]) * 60 + Number(ip[1]);
          const cp = customOut.split(':');
          const cMin = Number(cp[0]) * 60 + Number(cp[1]);
          if (cMin <= inMin) throw new Error('ساعت خروج باید بعد از ساعت ورود باشد');
          if (cMin > nowMin) throw new Error('ساعت خروج نمی‌تواند از ساعت الان بیشتر باشد');
        }
        out = customOut;
      }
      const res = await q(
        "UPDATE attendance SET out_time = ?, out_lat = ?, out_lng = ?, out_by = ?" + (review ? ", needs_review = 'بله'" : '') + " WHERE id = ? AND (out_time IS NULL OR out_time = '')",
        [out, g.lat, g.lng, me, r.id]);
      if (res && res.affectedRows) closed++;
    } catch (e) {
      failed.push({ code: String(r.personnel_code), error: e.message });
    }
  }
  return { closed, failed };
}


// ====== کاندیدهای افزودن کارگر (همه‌ی کارگران فعال با وضعیت) ======
async function supWorkerCandidates(p) {
  const u = await auth.reqUser(p.t);
  const me = _me(u);
  const g = _gps(p);
  let near = null;
  if (g.ok) {
    try { near = await h.nearestProject(g.lat, g.lng); } catch(e){ near = null; }
  }
  const currentProj = (near && near.d <= near.radius) ? near.code : null;

  // همه‌ی کارگران فعال
  const workers = await q(
    "SELECT p.personnel_code AS code, p.name, p.position, p.supervisor, " +
    "  TRIM(COALESCE(us.role,'')) AS role " +
    "FROM personnel p " +
    "LEFT JOIN users us ON us.personnel_code COLLATE utf8mb4_unicode_ci = p.personnel_code COLLATE utf8mb4_unicode_ci " +
    "WHERE TRIM(p.status) = 'فعال' " +
    "ORDER BY p.name"
  );

  // برای هر کارگر: تیم من؟ برنامه امروز؟ شیفت باز؟
  const todayIso = nowIso();
  const myTeam = await _myTeam(u);
  const myTeamSet = new Set(myTeam.map(x => String(x.code)));

  const plans = await q(
    "SELECT worker_code, project_code FROM worker_plan WHERE plan_date = ? AND supervisor_code = ? AND status IN ('planned','clocked')",
    [todayIso, me]
  );
  const planMap = {};
  plans.forEach(x => { planMap[String(x.worker_code)] = String(x.project_code); });

  const openRows = await q(
    "SELECT a.id, a.personnel_code, a.project_code, pr.name AS prname " +
    "FROM attendance a LEFT JOIN projects pr ON pr.project_code = a.project_code " +
    "WHERE a.in_time IS NOT NULL AND (a.out_time IS NULL OR a.out_time = '')"
  );
  const openMap = {};
  openRows.forEach(r => { openMap[String(r.personnel_code)] = { id: r.id, pc: r.project_code, pname: r.prname || r.project_code }; });

  const items = [];
  for (const w of workers) {
    const code = String(w.code);
    if (code === me) continue;
    // فقط کارگر
    const role = String(w.role || '').trim();
    if (role !== 'کارگر') continue;

    let state = 'free', openProj = null, openPc = null, attendanceId = null, planProj = null;
    if (openMap[code]) {
      openPc = openMap[code].pc;
      openProj = openMap[code].pname;
      attendanceId = openMap[code].id;
      state = (currentProj && String(openPc) === String(currentProj)) ? 'open_here' : 'open_elsewhere';
    } else if (planMap[code]) {
      state = 'planned_today';
      planProj = planMap[code];
    } else if (myTeamSet.has(code)) {
      state = 'in_team';
    }

    items.push({
      code, name: w.name, position: w.position || '',
      state, openProject: openProj, openProjectCode: openPc,
      attendanceId, planProject: planProj
    });
  }

  let currentProject = null;
  if (currentProj) {
    const pr = await one("SELECT name FROM projects WHERE project_code = ? LIMIT 1", [currentProj]);
    currentProject = { code: currentProj, name: pr ? pr.name : currentProj };
  }
  return { currentProject, items };
}

module.exports = { supWorkerLookup, supWorkerClockIn, supWorkerClockOut, supTodayTeam, supTeamStatus, supWorkerCandidates };
