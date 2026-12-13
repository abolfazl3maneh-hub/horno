const auth = require('../auth');
const { q, one } = require('../db');

async function listProjects(p) {
  await auth.reqViewer(p.t);
  const rows = await q('SELECT project_code, name, lat, lng, radius_m, status FROM projects ORDER BY id');
  return rows.map(r => ({
    'کد_پروژه': r.project_code,
    'نام_پروژه': r.name,
    'عرض_جغرافیایی': r.lat,
    'طول_جغرافیایی': r.lng,
    'شعاع_مجاز_متر': r.radius_m,
    'وضعیت': r.status
  }));
}

async function addProject(p) {
  await auth.reqAdm(p.t);
  const name = String(p.name||'').trim();
  if (!name) throw new Error('نام پروژه الزامی');
  const mx = await one("SELECT MAX(CAST(SUBSTRING(project_code, 2) AS UNSIGNED)) AS m FROM projects WHERE project_code LIKE 'P%'");
  const nc = 'P' + String(((mx && mx.m ? mx.m : 0) + 1)).padStart(3, '0');
  await q('INSERT INTO projects (project_code, name, lat, lng, radius_m, status) VALUES (?,?,?,?,?,?)',
    [nc, name, parseFloat(p.lat)||0, parseFloat(p.lng)||0, parseInt(p.radius,10)||100, 'فعال']);
  return { code: nc };
}

async function updateProject(p) {
  await auth.reqAdm(p.t);
  const r = await q('UPDATE projects SET lat = ?, lng = ?, radius_m = ? WHERE project_code = ?',
    [parseFloat(p.lat)||0, parseFloat(p.lng)||0, parseInt(p.radius,10)||100, p.code]);
  if (!r.affectedRows) throw new Error('پروژه پیدا نشد');
  return true;
}

module.exports = { listProjects, addProject, updateProject };
