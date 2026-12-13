// نقطه ورود برنامه: راه‌اندازی سرور Express و سرو کردن API و فایل‌های استاتیک
// اجرا: node server.js (یا npm start) — متغیرهای محیطی از .env خوانده می‌شوند.
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { dispatch } = require('./src/actions');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', true);
app.use(cors());
app.use(express.json({ type: '*/*', limit: '15mb' }));
// ─── static assets (libs & fonts) ───
app.use('/libs', require('express').static(require('path').join(__dirname, 'public', 'libs'), { maxAge: '1y', immutable: true }));
app.use('/fonts', require('express').static(require('path').join(__dirname, 'public', 'fonts'), { maxAge: '1y', immutable: true }));

app.use(express.urlencoded({ extended: true, limit: '15mb' }));

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(path.join(__dirname, 'views')));
app.use('/static', express.static(path.join(__dirname, 'public')));
app.use('/downloads', express.static(path.join(__dirname, 'public', 'downloads'), { maxAge: '1d' }));
app.get('/download', (req, res) => res.sendFile(require('path').join(__dirname, 'views', 'download.html')));
app.use('/editor', require('./src/editor'));
require('./src/pages')(app);

app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'horno', time: new Date().toISOString() });
});

app.post('/api', async (req, res) => {
  try {
    const p = req.body || {};
    const data = await dispatch(p);

    if (p.action === 'login' && data && data.token) {
      res.cookie('horno_t', data.token, {
        httpOnly: false,
        maxAge: 30 * 24 * 60 * 60 * 1000,
        sameSite: 'lax',
        path: '/'
      });
    }

    res.json({ ok: true, data });
  } catch (err) {
    console.error('[API]', (req.body && req.body.action) || '?', '->', err.message);
    res.json({ ok: false, error: String(err.message || err) });
  }
});

app.use((req, res) => {
  res.status(404).json({ ok: false, error: 'مسیر پیدا نشد' });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log('Horno server running on 127.0.0.1:' + PORT);
  require('./src/oncall-autoclose').scheduleOnCallAutoClose();
});
