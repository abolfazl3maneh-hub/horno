const fs = require('fs');
const path = require('path');
const { userByToken } = require('./auth');

const PAGES = {
  supervisor: 'Supervisor',
  pingate: 'PinGate',
  personnel: 'Personnel',
  worker: 'Worker',
  management: 'Management',
  aidashboard: 'AIDashboard',
  watcher: 'Watcher',
};

const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function parseCookie(header) {
  if (!header) return {};
  return header.split(';').reduce((acc, c) => {
    const [k, ...v] = c.trim().split('=');
    if (k) acc[k] = decodeURIComponent(v.join('='));
    return acc;
  }, {});
}

function getToken(req) {
  return String(req.query.t || parseCookie(req.get('cookie')).horno_t || '');
}

module.exports = function pages(app) {
  app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'views', 'login.html'));
  });

  app.get('/logout', (req, res) => {
    res.clearCookie('horno_t', { path: '/' });
    res.redirect('/login');
  });

   app.get('/', async (req, res) => {
    try {
      const token = getToken(req);
      if (token) {
        const user = await userByToken(token);
        if (user) return res.redirect('/app');
      }
      const ua = String(req.get('user-agent') || '');
      if (/Flutter|Dart|WebView|wv\)/.test(ua) || req.query.m === '1') {
        return res.redirect('/login');
      }
      res.sendFile(path.join(__dirname, '..', 'views', 'landing.html'));
    } catch (e) {
      res.status(500).send('خطا: ' + e.message);
    }
  });

  app.get('/api', (req, res) => {
    const t = String(req.query.t || '');
    if (t) res.cookie('horno_t', t, { httpOnly: false, maxAge: 3*60*60*1000, sameSite: 'lax' });
    res.redirect('/app');
  });

  app.get('/app', async (req, res) => {
    try {
      const token = getToken(req);
      const user = token ? await userByToken(token) : null;
      if (!user) return res.redirect('/login');
      let page = 'personnel';
      if (['مدیر', 'مدیرعامل'].includes(user.role)) page = 'management';
      else if (user.role === 'سرپرست') page = 'supervisor';
      else if (user.role === 'ناظر') page = 'management';
      else if (user.role === 'حسابدار') page = 'management';
      else if (user.role === 'کارگر') page = 'worker';
      return res.redirect('/app/' + page);
    } catch (e) {
      res.status(500).send('خطا: ' + e.message);
    }
  });

  app.get('/app/:page', async (req, res) => {
    try {
      const name = PAGES[String(req.params.page).toLowerCase()];
      if (!name) return res.status(404).send('not found');

      const token = getToken(req);
      const user = token ? await userByToken(token) : null;
      if (!user) return res.redirect('/login');

      const userInfo = {
        name: user.name,
        email: user.email,
        personnelCode: user.personnelCode || user.personnel_code || user.code,
        position: user.position,
        role: user.role,
      };
      const isChiller = userInfo.role === 'اپراتور چیلر';
      const proto = req.get('x-forwarded-proto') || req.protocol;
      const webAppUrl = proto + '://' + req.get('host');

      let html = fs.readFileSync(
        path.join(__dirname, '..', 'views', 'pages', name + '.html'), 'utf8');

      html = html.replace(/<\?=\s*([\s\S]+?)\s*\?>/g, (_, expr) => {
        const val = new Function('token', 'userInfo', 'isChiller', 'webAppUrl',
          'return (' + expr + ');')(token, userInfo, isChiller, webAppUrl);
        return expr.startsWith('JSON.stringify')
          ? String(val).replace(/</g, '\\u003c')
          : esc(val);
      });

      html = html.replace(
        /(?:var|const|let)\s+BASE_URL\s*=\s*['"][^'"]*['"]/g,
        "var BASE_URL = '/api'"
      );

      html = html.replace(/parseInt\(t\.dataset\.row,\s*10\)/g, 't.dataset.row');

      html = html.replace(/<head>/i,
        '<head><script src="/static/gas-shim.js"></script>');

      /* guide-button v2 */
      const GUIDE = { 'نیرو': 'personnel', 'اپراتور چیلر': 'chiller', 'کارگر': 'worker', 'سرپرست': 'supervisor',
        'مدیر': 'manager', 'مدیرعامل': 'manager', 'حسابدار': 'accountant', 'ناظر': 'watcher' };
      const gp = GUIDE[String(user.role || '').trim()] || 'personnel';
      const ghidden = parseCookie(req.get('cookie')).horno_guide_hide === '1';
      const gjs = '(function(){var U="/guide/' + gp + '.html",H=' + (ghidden ? 'true' : 'false') + ';'
        + 'function mk(css,txt){var a=document.createElement("a");a.href=U;a.id="hornoGuideBtn";a.textContent=txt;a.style.cssText=css;return a;}'
        + 'function run(){try{if(document.getElementById("hornoGuideBtn"))return;'
        + 'if(H){var els=document.querySelectorAll("a,button"),t=null;'
        + 'for(var i=0;i<els.length;i++){if((els[i].textContent||"").indexOf("خروج از حساب")>-1){t=els[i];break;}}'
        + 'if(t&&t.parentNode){t.parentNode.insertBefore(mk("display:block;width:100%;box-sizing:border-box;text-align:center;text-decoration:none;background:#2563eb;color:#fff;font:600 14px Tahoma,sans-serif;padding:10px;border-radius:8px;margin-bottom:8px","📖 راهنما"),t);return;}'
        + 'document.body.appendChild(mk("position:fixed;left:10px;bottom:10px;z-index:99999;width:34px;height:34px;line-height:34px;text-align:center;text-decoration:none;background:#2563eb;color:#fff;font-size:16px;border-radius:50%;opacity:.75;box-shadow:0 2px 8px rgba(0,0,0,.3)","📖"));return;}'
        + 'document.body.appendChild(mk("position:fixed;left:12px;bottom:76px;z-index:99999;background:#2563eb;color:#fff;text-decoration:none;font:600 13px Tahoma,sans-serif;padding:8px 14px;border-radius:20px;box-shadow:0 2px 10px rgba(0,0,0,.3)","📖 راهنما"));'
        + '}catch(e){}}'
        + 'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",run);else run();'
        + 'setTimeout(run,1500);})();';
      html = html.replace(/<head>/i, () => '<head><script>' + gjs + '</script>');

      res.set('Cache-Control', 'no-store').type('html').send(html);
    } catch (e) {
      res.status(500).send('خطا: ' + e.message);
    }
  });
};
