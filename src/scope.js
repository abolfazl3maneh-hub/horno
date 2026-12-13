const { q, one } = require('./db');
const ADM = ['مدیر', 'مدیرعامل'];
const HIDE_ACC = ['مدیرعامل', 'مدیر', 'ناظر', 'حسابدار'];
const C = 'COLLATE utf8mb4_unicode_ci';
const ph = a => a.map(() => '?').join(',');

async function projectsOf(code) {
  const r = await q('SELECT project_code FROM user_projects WHERE personnel_code = ?', [String(code)]);
  return r.map(x => x.project_code);
}

// null = همه را ببیند، وگرنه آرایه‌ی کد پرسنلی قابل‌دیدن
async function visibleCodes(u) {
  if (ADM.includes(u.role)) return null;
  const me = String(u.personnelCode ?? u.personnel_code);
  if (u.role === 'حسابدار') {
    const r = await q(
      `SELECT p.personnel_code c FROM personnel p
         LEFT JOIN users x ON x.personnel_code ${C} = p.personnel_code ${C}
        WHERE x.role IS NULL OR x.role NOT IN (${ph(HIDE_ACC)})`, HIDE_ACC);
    return r.map(x => String(x.c));
  }
  if (u.role !== 'سرپرست' && u.role !== 'ناظر') return [me];
  const mine = await projectsOf(me);
  const out = new Set([me]);
  if (mine.length) {
    const r = await q(
      `SELECT DISTINCT up.personnel_code c FROM user_projects up
         LEFT JOIN users x ON x.personnel_code ${C} = up.personnel_code ${C}
        WHERE up.project_code IN (${ph(mine)})
          AND (x.role IS NULL OR x.role NOT IN (${ph(HIDE_ACC)}))`, [...mine, ...HIDE_ACC]);
    r.forEach(x => out.add(String(x.c)));
  }
  return [...out];
}

// null = همه‌ی پروژه‌ها
async function visibleProjects(u) {
  if (ADM.includes(u.role) || u.role === 'حسابدار') return null;
  return projectsOf(u.personnelCode ?? u.personnel_code);
}

// null = همه‌ی چیلرها
async function visibleChillers(u) {
  const pr = await visibleProjects(u);
  if (pr === null) return null;
  if (!(await canSeeChillers(u))) return [];
  if (!pr.length) return [];
  const r = await q(`SELECT chiller_code c FROM chillers WHERE project_code IN (${ph(pr)})`, pr);
  return r.map(x => x.c);
}

async function assertMissed(u) {
  if (ADM.includes(u.role)) return;
  const r = await q('SELECT can_missed_report AS c FROM personnel WHERE personnel_code = ?', [String(u.personnelCode ?? u.personnel_code)]);
  if (!r.length || !Number(r[0].c)) throw new Error('ثبت گزارش جامانده برای شما فعال نیست؛ از مدیر بخواهید');
}

async function canSeeChillers(u) {
  if (u.role !== 'ناظر') return true;
  const r = await q('SELECT can_chillers AS c FROM personnel WHERE personnel_code = ?', [String(u.personnelCode ?? u.personnel_code)]);
  return !!(r.length && Number(r[0].c));
}

async function assertCanReviewReport(u, key) {
  if (ADM.includes(u.role)) return;
  const k = String(key == null ? '' : key).trim();
  const r = await one('SELECT personnel_code AS c FROM work_reports WHERE report_id = ? OR id = ?', [k, /^[0-9]+$/.test(k) ? parseInt(k, 10) : -1]);
  if (!r) throw new Error('گزارش پیدا نشد');
  const vis = await visibleCodes(u);
  if (vis && !vis.includes(String(r.c))) throw new Error('این گزارش مربوط به پرسنل شما نیست');
}

async function permFlag(u, col) {
  var allowedRoles = ['ناظر', 'سرپرست'];
  if (!['can_petty', 'can_manualatt', 'can_chillers', 'can_workerplan'].includes(col)) return false;
  // هر نقشی که تیک دارد مجاز است (محدودیت نقش برداشته شد)
  const r = await q('SELECT ' + col + ' AS c FROM personnel WHERE personnel_code = ?', [String(u.personnelCode ?? u.personnel_code)]);
  return !!(r.length && Number(r[0].c));
}

module.exports = { permFlag, canSeeChillers, assertCanReviewReport, assertMissed, projectsOf, visibleCodes, visibleProjects, visibleChillers };


// ---- چک دسترسی با توکن (برای اکشن‌هایی که کد پرسنل می‌گیرند) ----
async function visibleByToken(t) {
  const au = require('./auth');
  const u = await au.userByToken(t);
  if (!u) throw new Error('لینک نامعتبر');
  return visibleCodes(u);
}
async function assertCodeByToken(t, code) {
  const v = await visibleByToken(t);
  if (v === null) return;
  if (!v.map(String).includes(String(code || '').trim())) throw new Error('این پرسنل در محدوده شما نیست');
}
module.exports.visibleByToken = visibleByToken;
module.exports.assertCodeByToken = assertCodeByToken;
