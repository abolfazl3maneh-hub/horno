(function () {
  // توکن را از localStorage یا query می‌خواند
  function getToken() {
    try {
      var u = new URL(window.location.href);
      var q = u.searchParams.get('t');
      if (q) { localStorage.setItem('horno_t', q); return q; }
    } catch (e) {}
    return localStorage.getItem('horno_t') || '';
  }

  // توکن را در URL همه لینک‌ها اضافه می‌کند (یک بار در start)
  function bindLinks() {
    var t = getToken();
    if (!t) return;
    document.querySelectorAll('a[href]').forEach(function (a) {
      var h = a.getAttribute('href');
      if (!h || h.startsWith('#') || h.startsWith('javascript:') || h.indexOf('t=') >= 0) return;
      a.setAttribute('href', h + (h.indexOf('?') >= 0 ? '&' : '?') + 't=' + encodeURIComponent(t));
    });
  }

  function makeProxy(onOk, onFail) {
    return new Proxy({}, {
      get: function (_, name) {
        if (name === 'withSuccessHandler') return function (f) { return makeProxy(f, onFail); };
        if (name === 'withFailureHandler') return function (f) { return makeProxy(onOk, f); };
        return function () {
          var args = Array.prototype.slice.call(arguments);
          var body = { action: name, t: getToken() };

          if (name === 'login' || name === 'verifyPin') {
            // login(code, pin) یا verifyPin(pin)
            if (name === 'login') { body.code = args[0]; body.pin = args[1]; }
            else { body.pin = args[0]; }
          } else {
            // بقیه action ها: آرگومان‌ها در body می‌ریزند
            args.forEach(function (v, i) { body['a' + i] = v; });
            if (args[0] !== undefined) body.p = args[0];
            if (args[1] !== undefined) body.code = args[1];
            if (args[2] !== undefined) body.row = args[2];
          }

          fetch('/api', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          })
            .then(function (r) { return r.json(); })
            .then(function (res) {
              if (res.ok && onOk) onOk(res.data);
              else if (!res.ok && onFail) onFail(new Error(res.error));
              else if (!res.ok) console.error('[shim]', res.error);
            })
            .catch(function (e) { if (onFail) onFail(e); });
        };
      }
    });
  }

  window.google = {
    script: {
      run: makeProxy(),
      host: { close: function () { window.close(); } }
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindLinks);
  } else {
    bindLinks();
  }
})();
