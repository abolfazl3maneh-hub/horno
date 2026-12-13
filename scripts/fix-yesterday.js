// fix-yesterday.js — یک‌باره: ورودهای باز «کارگر» در دیروز → ورود 07:30 و خروج 15:00
const fs = require('fs');
const { q } = require('../src/db');
const DRY = process.argv.includes('--dry');
const C = ' COLLATE utf8mb4_unicode_ci';
(async () => {
  const base = "FROM attendance a JOIN users u ON u.personnel_code" + C + "=a.personnel_code" + C + " WHERE TRIM(u.role)='کارگر' AND (a.out_time IS NULL OR a.out_time='') AND a.date_iso = CURDATE() - INTERVAL 1 DAY ";
  const rows = await q("SELECT a.id, a.attendance_id att, a.personnel_code pc, a.project_code prj, a.in_time, DATE_FORMAT(a.date_iso,'%Y-%m-%d') d " + base + "AND a.in_time REGEXP '^[0-9]{1,2}:[0-9]{2}' AND TIME_TO_SEC(a.in_time) <= 9*3600 ORDER BY a.in_time");
  const skipped = await q("SELECT a.personnel_code pc, a.project_code prj, a.in_time, DATE_FORMAT(a.date_iso,'%Y-%m-%d') d " + base + "AND (a.in_time IS NULL OR a.in_time NOT REGEXP '^[0-9]{1,2}:[0-9]{2}' OR TIME_TO_SEC(a.in_time) > 9*3600)");
  console.log((DRY ? 'DRY-RUN — ' : 'APPLY — ') + rows.length + ' ردیف:');
  rows.forEach(r => console.log('  ', r.d, r.pc, r.prj, 'ورود ' + r.in_time + ' ← خروج 15:00'));
  if (skipped.length) { console.log('رد شده (دستی تصمیم بگیرید):'); skipped.forEach(r => console.log('  ', r.d, r.pc, r.prj, 'ورود', r.in_time)); }
  if (!DRY) {
    let n = 0;
    for (const r of rows) {
      const res = await q("UPDATE attendance SET out_time='15:00', out_by='auto-1500', notes=CONCAT(COALESCE(notes,''),?) WHERE id=? AND (out_time IS NULL OR out_time='')", [' (خروج خودکار ۱۵:۰۰)', r.id]);
      if (res.affectedRows) {
        n++;
        try { fs.appendFileSync('/root/backups/fix-yesterday.log', JSON.stringify({ at: new Date().toISOString(), id: r.id, att: r.att, pc: r.pc, d: r.d, prevIn: r.in_time, prevOut: null }) + '\n'); } catch (e) {}
      }
    }
    console.log('اصلاح شد:', n);
  }
  process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
