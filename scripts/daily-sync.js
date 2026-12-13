#!/usr/bin/env node
const { execSync } = require('child_process');
const fs = require('fs');
const XLSX = require('/var/www/horno/node_modules/xlsx');

const LOG = '/var/log/horno-sync.log';
const TMP_XLSX = '/root/hornu-new.xlsx';
const IMPORT = '/root/import-v2.js';
const FIX = '/root/import-v2-fix.js';

function loadEnv() {
  const envPath = '/var/www/horno/.env';
  if (!fs.existsSync(envPath)) return {};
  const env = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

function log(msg) {
  const line = '[' + new Date().toISOString() + '] ' + msg + '\n';
  fs.appendFileSync(LOG, line);
  process.stdout.write(line);
}

function fetchJson(url) {
  const raw = execSync("curl -sL -m 120 '" + url + "'", {
    encoding: 'utf8',
    maxBuffer: 100 * 1024 * 1024
  });
  if (!raw || raw.trim() === '') throw new Error('Empty response from Apps Script');
  if (raw.trim().startsWith('<')) throw new Error('HTML response (auth issue?) — first 200: ' + raw.slice(0, 200));
  return JSON.parse(raw);
}

function jsonToXlsx(data, outPath) {
  const wb = XLSX.utils.book_new();
  for (const [sheetName, sheetData] of Object.entries(data.sheets)) {
    const headers = sheetData.headers || [];
    const rows = (sheetData.rows || []).map(r => headers.map(h => {
      if (!h) return null;
      return r[h] !== undefined ? r[h] : null;
    }));
    const aoa = [headers, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, sheetName.substring(0, 31));
  }
  XLSX.writeFile(wb, outPath);
}

(async () => {
  try {
    log('=== شروع sync ===');
    const env = loadEnv();

    if (env.SYNC_URL && env.SYNC_SECRET) {
      log('fetch از Apps Script: ' + env.SYNC_URL.slice(0, 60) + '...');
      const url = env.SYNC_URL + '?action=sync.pull&secret=' + encodeURIComponent(env.SYNC_SECRET);
      const data = fetchJson(url);
      if (!data.ok) throw new Error('Apps Script error: ' + JSON.stringify(data).slice(0, 300));
      const totalRows = Object.values(data.sheets).reduce((s, sh) => s + (sh.count || 0), 0);
      log('دریافت شد: ' + Object.keys(data.sheets).length + ' شیت، ' + totalRows + ' ردیف');
      jsonToXlsx(data, TMP_XLSX);
      log('نوشته شد: ' + TMP_XLSX + ' (' + fs.statSync(TMP_XLSX).size + ' بایت)');
    } else {
      log('⚠️ SYNC_URL یا SYNC_SECRET در .env نیست — استفاده از فایل موجود');
    }

    log('اجرای import-v2.js...');
    const out1 = execSync('cd /var/www/horno && node ' + IMPORT, { encoding: 'utf8' });
    const adds1 = (out1.match(/ok=(\d+)/g) || []).map(s => parseInt(s.slice(3))).reduce((a,b) => a+b, 0);
    log('import-v2 OK — مجموع افزوده: ' + adds1);

    log('اجرای import-v2-fix.js...');
    const out2 = execSync('cd /var/www/horno && node ' + FIX, { encoding: 'utf8' });
    const adds2 = (out2.match(/ok=(\d+)/g) || []).map(s => parseInt(s.slice(3))).reduce((a,b) => a+b, 0);
    log('import-v2-fix OK — مجموع افزوده: ' + adds2);

    log('=== sync تمام شد — جمع افزوده: ' + (adds1 + adds2) + ' ===\n');
  } catch (e) {
    log('❌ خطا: ' + e.message);
    if (e.stdout) log('stdout: ' + String(e.stdout).slice(0, 2000));
    if (e.stderr) log('stderr: ' + String(e.stderr).slice(0, 2000));
    process.exit(1);
  }
})();
