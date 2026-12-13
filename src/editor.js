const express = require('express');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const router = express.Router();
const ROOT = '/var/www/horno';

function safePath(p) {
  const clean = String(p || '').replace(/\\/g, '/').replace(/\.\./g, '');
  const full = path.join(ROOT, clean);
  if (!full.startsWith(ROOT)) throw new Error('مسیر نامعتبر');
  return full;
}

router.get('/files', (req, res) => {
  const files = [];
  const skip = ['node_modules', '.git', 'logs', 'uploads'];
  function walk(dir, prefix) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (skip.includes(f)) continue;
        const full = path.join(dir, f);
        try {
          const st = fs.statSync(full);
          if (st.isDirectory()) {
            files.push({ t: 'd', p: prefix + f });
            walk(full, prefix + f + '/');
          } else {
            files.push({ t: 'f', p: prefix + f });
          }
        } catch (e) {}
      }
    } catch (e) {}
  }
  walk(ROOT, '');
  res.json({ ok: true, files });
});

router.get('/file', (req, res) => {
  try {
    const full = safePath(req.query.path);
    if (!fs.existsSync(full)) return res.json({ ok: false, error: 'فایل پیدا نشد' });
    const content = fs.readFileSync(full, 'utf8');
    res.json({ ok: true, content });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

router.post('/file', (req, res) => {
  try {
    const full = safePath(req.body.path);
    fs.writeFileSync(full, req.body.content || '', 'utf8');
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

router.post('/new', (req, res) => {
  try {
    const full = safePath(req.body.path);
    if (fs.existsSync(full)) return res.json({ ok: false, error: 'فایل از قبل وجود دارد' });
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, req.body.content || '', 'utf8');
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

router.post('/mkdir', (req, res) => {
  try {
    const full = safePath(req.body.path);
    fs.mkdirSync(full, { recursive: true });
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

router.post('/delete', (req, res) => {
  try {
    const full = safePath(req.body.path);
    if (!fs.existsSync(full)) return res.json({ ok: false, error: 'پیدا نشد' });
    const st = fs.statSync(full);
    if (st.isDirectory()) fs.rmSync(full, { recursive: true, force: true });
    else fs.unlinkSync(full);
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

router.post('/rename', (req, res) => {
  try {
    const from = safePath(req.body.from);
    const to = safePath(req.body.to);
    if (!fs.existsSync(from)) return res.json({ ok: false, error: 'فایل مبدأ پیدا نشد' });
    if (fs.existsSync(to)) return res.json({ ok: false, error: 'فایل مقصد از قبل وجود دارد' });
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    res.json({ ok: true });
  } catch (e) { res.json({ ok: false, error: e.message }); }
});

router.post('/restart', (req, res) => {
  res.json({ ok: true });
  setTimeout(() => {
    try {
      spawn('pm2', ['restart', 'horno'], { detached: true, stdio: 'ignore' }).unref();
    } catch (e) {}
  }, 500);
});

router.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'views', 'editor.html'));
});

module.exports = router;
