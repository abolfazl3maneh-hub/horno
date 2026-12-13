const pad = (n) => String(n).padStart(2, '0');
const GDM = [0,31,59,90,120,151,181,212,243,273,304,334];

function fmtDate(d) {
  return d.getFullYear() + '/' + pad(d.getMonth()+1) + '/' + pad(d.getDate());
}
function fmtTime(d) {
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function toJalali(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (isNaN(d.getTime())) return '';
  let gy = d.getFullYear(); const gm = d.getMonth()+1, gd = d.getDate();
  let jy = gy <= 1600 ? 0 : 979;
  gy -= gy <= 1600 ? 621 : 1600;
  const gy2 = gm > 2 ? gy+1 : gy;
  let days = 365*gy + Math.floor((gy2+3)/4) - Math.floor((gy2+99)/100) + Math.floor((gy2+399)/400) - 80 + gd + GDM[gm-1];
  jy += 33*Math.floor(days/12053); days %= 12053;
  jy += 4*Math.floor(days/1461); days %= 1461;
  if (days > 365) { jy += Math.floor((days-1)/365); days = (days-1) % 365; }
  const jm = days < 186 ? 1+Math.floor(days/31) : 7+Math.floor((days-186)/30);
  const jd = 1 + (days < 186 ? days%31 : (days-186)%30);
  return jy + '/' + pad(jm) + '/' + pad(jd);
}

function jalaliToGregorian(jy, jm, jd) {
  const jy2 = jy + 1595;
  let days = -355668 + 365*jy2 + Math.floor(jy2/33)*8 + Math.floor(((jy2%33)+3)/4) + jd + (jm < 7 ? (jm-1)*31 : (jm-7)*30+186);
  let gy = 400*Math.floor(days/146097); days %= 146097;
  if (days > 36524) { gy += 100*Math.floor(--days/36524); days %= 36524; if (days >= 365) days++; }
  gy += 4*Math.floor(days/1461); days %= 1461;
  if (days > 365) { gy += Math.floor((days-1)/365); days = (days-1) % 365; }
  const gd = days + 1;
  let gm;
  for (gm = 0; gm < 12; gm++) { if (gd <= GDM[gm]) break; }
  return { gy, gm, gd: gd - GDM[gm-1] };
}

function isLeapJalali(jy) {
  const r = jy % 33;
  return [1,5,9,13,17,22,26,30].includes(r);
}

module.exports = { pad, fmtDate, fmtTime, toJalali, jalaliToGregorian, isLeapJalali };
