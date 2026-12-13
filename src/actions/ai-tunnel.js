// ai-tunnel.js — تونل محلی Xray فقط برای درخواست‌های مدل (NVIDIA)
const { one, exec } = require('../db');
const fs = require('fs'), https = require('https'), http = require('http');
const { spawn, execFile } = require('child_process');
const _hp = require('https-proxy-agent');
const HPA = _hp.HttpsProxyAgent || _hp;
const XRAY = '/usr/local/bin/xray';
const CONF = '/usr/local/etc/xray/config.json';
const PORT = 10809;
const TEST_HOST = 'integrate.api.nvidia.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function _get(k, def){
  const r = await one('SELECT setting_value v FROM ai_settings WHERE setting_key=?', [k]);
  return (r && r.v != null && String(r.v) !== '') ? String(r.v) : (def === undefined ? '' : def);
}
async function _set(k, v){
  const r = await one('SELECT setting_key FROM ai_settings WHERE setting_key=?', [k]);
  if (r) await exec('UPDATE ai_settings SET setting_value=? WHERE setting_key=?', [String(v), k]);
  else await exec('INSERT INTO ai_settings (setting_key, setting_value) VALUES (?,?)', [k, String(v)]);
}
async function getSub(){ return _get('tunnel_sub', ''); }
async function saveSub(s){ await _set('tunnel_sub', String(s || '').trim()); }
async function enabled(){ return (await _get('tunnel_enabled', '0')) === '1'; }

function _fetchText(u){
  return new Promise((resolve, reject) => {
    (String(u).startsWith('https') ? https : http).get(u, { timeout: 20000 }, res => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ code: res.statusCode, text: d }));
    }).on('error', reject).on('timeout', function(){ this.destroy(new Error('timeout')); });
  });
}
async function fetchLinks(sub){
  sub = String(sub || '').trim();
  let t = sub;
  if (/^https?:\/\//i.test(sub)) {
    const r = await _fetchText(sub);
    if (r.code !== 200) throw new Error('آدرس اشتراک جواب نداد: HTTP ' + r.code);
    t = r.text.trim();
  }
  if (!/^[a-z]+:\/\//m.test(t)) { try { t = Buffer.from(t, 'base64').toString('utf8'); } catch (e) {} }
  return t.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

function parseLink(l){
  try {
    const sch = String(l).split('://')[0];
    if (sch !== 'vless' && sch !== 'trojan') return null;
    const u = new URL(l), P = u.searchParams;
    const net = P.get('type') || 'tcp', sec = P.get('security') || 'none';
    const ss = { network: net, security: sec };
    if (net === 'grpc') ss.grpcSettings = { serviceName: P.get('serviceName') || '', multiMode: P.get('mode') === 'multi' };
    if (net === 'xhttp') ss.xhttpSettings = { path: P.get('path') || '/', host: P.get('host') || '', mode: P.get('mode') || 'auto' };
    if (net === 'ws') ss.wsSettings = { path: P.get('path') || '/', headers: P.get('host') ? { Host: P.get('host') } : {} };
    if (sec === 'reality') ss.realitySettings = { serverName: P.get('sni') || '', fingerprint: P.get('fp') || 'chrome', publicKey: P.get('pbk') || '', shortId: P.get('sid') || '', spiderX: P.get('spx') || '' };
    else if (sec === 'tls') ss.tlsSettings = { serverName: P.get('sni') || u.hostname, fingerprint: P.get('fp') || '' };
    const port = parseInt(u.port, 10), host = u.hostname, secret = decodeURIComponent(u.username);
    const meta = { net, host, port };
    if (!host || !port) return null;
    if (sch === 'vless') return { meta, ob: { protocol: 'vless', settings: { vnext: [{ address: host, port, users: [{ id: secret, encryption: P.get('encryption') || 'none', flow: P.get('flow') || '' }] }] }, streamSettings: ss } };
    return { meta, ob: { protocol: 'trojan', settings: { servers: [{ address: host, port, password: secret }] }, streamSettings: ss } };
  } catch (e) { return null; }
}

function _cfg(ob, port){
  return { log: { loglevel: 'warning' },
    inbounds: [{ tag: 'in', listen: '127.0.0.1', port, protocol: 'http', settings: {} }],
    outbounds: [Object.assign({ tag: 'proxy' }, ob), { tag: 'direct', protocol: 'freedom' }] };
}

function _probe(port, ms){
  return new Promise(resolve => {
    const t0 = Date.now(); let done = false;
    const fin = r => { if (!done) { done = true; resolve(r); } };
    const agent = new HPA('http://127.0.0.1:' + port);
    const req = https.request({ host: TEST_HOST, path: '/v1/models', method: 'GET', agent, timeout: ms, headers: { 'User-Agent': 'horno' } }, res => {
      res.resume();
      res.on('end', () => fin({ ok: res.statusCode !== 403 && res.statusCode < 500, code: res.statusCode, ms: Date.now() - t0 }));
    });
    req.on('timeout', () => { req.destroy(); fin({ ok: false, code: 0, ms, err: 'timeout' }); });
    req.on('error', e => fin({ ok: false, code: 0, ms: Date.now() - t0, err: e.code || e.message }));
    req.end();
  });
}

async function _testOutbound(ob, port){
  const f = '/tmp/xt-' + port + '.json';
  fs.writeFileSync(f, JSON.stringify(_cfg(ob, port)));
  const px = spawn(XRAY, ['run', '-c', f], { stdio: 'ignore' });
  let dead = false; px.on('exit', () => { dead = true; });
  await sleep(900);
  let res = { ok: false, code: 0, ms: 0, err: 'xray-exit' };
  if (!dead) res = await _probe(port, 8000);
  try { px.kill('SIGKILL'); } catch (e) {}
  try { fs.unlinkSync(f); } catch (e) {}
  return res;
}

function _run(cmd, args){
  return new Promise(resolve => execFile(cmd, args, { timeout: 30000 }, (err, so, se) => resolve({ ok: !err, out: String(so || '') + String(se || '') })));
}

async function setup(sub, log){
  log = log || function(){};
  const links = await fetchLinks(sub);
  const cands = links.map(parseLink).filter(Boolean);
  log('کانفیگ قابل‌استفاده: ' + cands.length + ' از ' + links.length);
  if (!cands.length) return { ok: false, error: 'هیچ کانفیگ پشتیبانی‌شده‌ای نبود' };
  let best = null, tested = 0;
  for (let i = 0; i < cands.length && !best; i += 4) {
    const batch = cands.slice(i, i + 4);
    const res = await Promise.all(batch.map((c, j) => _testOutbound(c.ob, 21001 + j)));
    res.forEach((r, j) => {
      tested++;
      log((i + j + 1) + ' ' + batch[j].meta.net + ' ' + batch[j].meta.host.slice(0, 3) + '***:' + batch[j].meta.port + ' -> ' + (r.code || r.err) + ' ' + r.ms + 'ms' + (r.ok ? ' ✔' : ''));
      if (r.ok && (!best || r.ms < best.r.ms)) best = { c: batch[j], r, idx: i + j + 1 };
    });
  }
  if (!best) return { ok: false, error: 'هیچ کانفیگی به NVIDIA وصل نشد', tested };
  try { if (fs.existsSync(CONF) && !fs.existsSync(CONF + '.orig')) fs.copyFileSync(CONF, CONF + '.orig'); } catch (e) {}
  fs.writeFileSync(CONF, JSON.stringify(_cfg(best.c.ob, PORT), null, 1), { mode: 0o644 });
  await _run('systemctl', ['enable', 'xray']);
  const rs = await _run('systemctl', ['restart', 'xray']);
  await sleep(1200);
  const v = await _probe(PORT, 10000);
  if (!v.ok) return { ok: false, error: 'پس از راه‌اندازی سرویس، اتصال نهایی ناموفق بود', detail: v, restart: rs.ok };
  await _set('tunnel_enabled', '1');
  await _set('tunnel_info', JSON.stringify({ at: new Date().toISOString(), index: best.idx, net: best.c.meta.net, host: best.c.meta.host.slice(0, 3) + '***', ms: v.ms, tested }));
  return { ok: true, index: best.idx, net: best.c.meta.net, ms: v.ms, tested };
}

function proxyFetch(url, opts){
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const agent = new HPA('http://127.0.0.1:' + PORT);
    const req = https.request({ host: u.hostname, path: u.pathname + u.search, method: opts.method || 'GET', headers: opts.headers || {}, agent }, res => {
      let d = ''; res.setEncoding('utf8'); res.on('data', c => d += c);
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: async () => d, json: async () => JSON.parse(d) }));
    });
    req.on('error', reject);
    if (opts.signal) opts.signal.addEventListener('abort', () => req.destroy(new Error('timeout')));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function chatTest(){
  const base = (await _get('base_url', 'https://integrate.api.nvidia.com/v1')).replace(/\/+$/, '');
  const model = await _get('model', 'nvidia/nemotron-3.5-lightning-30b-a3b');
  const key = await _get('api_key', '');
  if (!key) return { error: 'کلید API تنظیم نشده' };
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 40000);
  try {
    const r = await proxyFetch(base + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify({ model, messages: [{ role: 'user', content: 'در یک جمله فارسی سلام کن.' }], max_tokens: 300, chat_template_kwargs: { enable_thinking: false } }), signal: ctrl.signal });
    const t = await r.text();
    return { status: r.status, snippet: t.slice(0, 220) };
  } catch (e) { return { error: e.message }; } finally { clearTimeout(tm); }
}

module.exports = { getSub, saveSub, enabled, setup, proxyFetch, chatTest, fetchLinks, parseLink };
