const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { reqUser } = require('../auth');

const BASE = path.join(__dirname, '..', '..', 'uploads', 'export-tmp');

function sweep() {
  try {
    const now = Date.now();
    for (const d of fs.readdirSync(BASE)) {
      const p = path.join(BASE, d);
      try { if (now - fs.statSync(p).mtimeMs > 15 * 60 * 1000) fs.rmSync(p, { recursive: true, force: true }); } catch (e) {}
    }
  } catch (e) {}
}

async function pettyExportSave(p) {
  const u = await reqUser(p.t);
  const role = String(u.role || '').trim();
  if (role !== 'مدیر' && role !== 'مدیرعامل' && role !== 'حسابدار') throw new Error('فقط مدیر یا حسابدار');
  const m = /^data:[^;,]*;base64,(.+)$/s.exec(String(p.dataUrl || ''));
  if (!m) throw new Error('فایل نامعتبر');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 100 || buf.length > 10 * 1024 * 1024) throw new Error('اندازه فایل نامعتبر');
  if (buf.slice(0, 4).toString('latin1') !== '%PDF') throw new Error('فایل PDF نیست');
  const name = String(p.name || 'tankhah').replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N}_\- ]/gu, '').trim().slice(0, 80) || 'tankhah';
  fs.mkdirSync(BASE, { recursive: true });
  sweep();
  const id = crypto.randomBytes(16).toString('hex');
  fs.mkdirSync(path.join(BASE, id));
  fs.writeFileSync(path.join(BASE, id, name + '.pdf'), buf);
  return { url: '/uploads/export-tmp/' + id + '/' + encodeURIComponent(name) + '.pdf' };
}

module.exports = { pettyExportSave };
