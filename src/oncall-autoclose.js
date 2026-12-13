// oncall-autoclose.js
// هر شب ساعت 03:00 شیفت‌های آنکال بسته‌نشده رو می‌بنده
// out_time = in_time + 1 ساعت  |  needs_review = 'بله'

const { q } = require('./db');

async function runOnCallAutoClose() {
  const rows = await q(`
    SELECT id, in_time FROM attendance
    WHERE location_source = 'oncall'
      AND out_time IS NULL
      AND date_iso <= CURDATE()
  `);
  if (!rows || !rows.length) {
    console.log('[autoclose] no open oncall shifts');
    return { closed: 0 };
  }

  let closed = 0;
  for (const r of rows) {
    const parts = String(r.in_time || '00:00').split(':');
    const h = parseInt(parts[0], 10) || 0;
    const m = parseInt(parts[1], 10) || 0;
    const total = (h * 60 + m + 60) % (24 * 60);
    const outTime = String(Math.floor(total / 60)).padStart(2, '0')
                  + ':' + String(total % 60).padStart(2, '0');

    await q(
      `UPDATE attendance
       SET out_time = ?, needs_review = 'بله', status = 'تایید‌شده'
       WHERE id = ?`,
      [outTime, r.id]
    );
    closed++;
    console.log('[autoclose] closed id=' + r.id + ' in=' + r.in_time + ' out=' + outTime);
  }

  console.log('[autoclose] total closed: ' + closed);
  return { closed };
}

function scheduleOnCallAutoClose() {
  const now = new Date();
  const next = new Date();
  next.setHours(3, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  const delay = next - now;

  console.log('[autoclose] next run at ' + next.toString() + ' — in ' + Math.round(delay / 60000) + ' min');

  setTimeout(async () => {
    try {
      await runOnCallAutoClose();
    } catch (e) {
      console.error('[autoclose] error: ' + e.message);
    }
    scheduleOnCallAutoClose();
  }, delay);
}

module.exports = { runOnCallAutoClose, scheduleOnCallAutoClose };
