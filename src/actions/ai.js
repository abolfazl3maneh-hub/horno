const { q, one, exec } = require('../db');
const { reqUser, reqMgr, reqAdm } = require('../auth');

const AI_DEFAULTS = {
  provider: 'openai',
  base_url: 'https://api.openai.com/v1',
  api_key: '',
  model: 'gpt-4o-mini'
};

const PROVIDERS = [
  { id: 'openai',     label: 'OpenAI',         endpoint: 'https://api.openai.com/v1',    defaultModel: 'gpt-4o-mini' },
  { id: 'openrouter', label: 'OpenRouter',     endpoint: 'https://openrouter.ai/api/v1', defaultModel: 'openai/gpt-4o-mini' },
  { id: 'deepseek',   label: 'DeepSeek',       endpoint: 'https://api.deepseek.com/v1',  defaultModel: 'deepseek-chat' },
  { id: 'nvidia',     label: 'NVIDIA Nemotron', endpoint: 'https://integrate.api.nvidia.com/v1', defaultModel: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
  { id: 'ollama',     label: 'Ollama (local)', endpoint: 'http://127.0.0.1:11434/v1',    defaultModel: 'llama3.1' },
  { id: 'custom',     label: 'سفارشی (OpenAI-compatible)', endpoint: '', defaultModel: '' }
];

function _toJalali(date){
  const gy = date.getFullYear(), gm = date.getMonth()+1, gd = date.getDate();
  const g_d_m = [0,31,59,90,120,151,181,212,243,273,304,334];
  let jy = (gy <= 1600) ? 0 : 979;
  const gy_adj = gy - ((gy <= 1600) ? 621 : 1600);
  const gy2 = (gm > 2) ? (gy_adj + 1) : gy_adj;
  let days = (365*gy_adj) + Math.floor((gy2+3)/4) - Math.floor((gy2+99)/100) + Math.floor((gy2+399)/400) - 80 + gd + g_d_m[gm-1];
  jy += 33 * Math.floor(days/12053); days %= 12053;
  jy += 4 * Math.floor(days/1461); days %= 1461;
  if (days > 365) { jy += Math.floor((days-1)/365); days = (days-1) % 365; }
  const jm = (days < 186) ? 1 + Math.floor(days/31) : 7 + Math.floor((days-186)/30);
  const jd = 1 + ((days < 186) ? (days % 31) : ((days-186) % 30));
  return jy + '/' + String(jm).padStart(2,'0') + '/' + String(jd).padStart(2,'0');
}

function _nowJalaliTime(){
  const n = new Date();
  return _toJalali(n) + ' ' + String(n.getHours()).padStart(2,'0') + ':' + String(n.getMinutes()).padStart(2,'0');
}

function _parseJSON(s){ try { return JSON.parse(s); } catch(e){ return null; } }

async function _readAISettings(){
  const out = { ...AI_DEFAULTS };
  try {
    const rows = await q('SELECT setting_key, setting_value FROM ai_settings');
    rows.forEach(r => { out[r.setting_key] = r.setting_value; });
  } catch(e){}
  return out;
}

async function _saveAISetting(key, val){
  if (!(key in AI_DEFAULTS)) throw new Error('کلید نامعتبر: ' + key);
  const ex = await one('SELECT id FROM ai_settings WHERE setting_key = ?', [key]);
  if (ex) await exec('UPDATE ai_settings SET setting_value = ? WHERE setting_key = ?', [String(val), key]);
  else await exec('INSERT INTO ai_settings (setting_key, setting_value) VALUES (?,?)', [key, String(val)]);
}

async function _llmFetch(url, opts){
  if (/nvidia\.com/.test(url)) { const T = require('./ai-tunnel'); if (await T.enabled()) return T.proxyFetch(url, opts); }
  return fetch(url, opts);
}

async function _callLLM(messages, opts){
  opts = opts || {};
  const cfg = await _readAISettings();
  if (!cfg.api_key) throw new Error('کلید API تنظیم نشده');
  const baseUrl = String(cfg.base_url || 'https://api.openai.com/v1').replace(/\/+$/,'');
  const body = {
    model: cfg.model || 'gpt-4o-mini',
    messages: messages,
    temperature: opts.temperature != null ? opts.temperature : 0.3,
    max_tokens: opts.maxTokens || 1024
  };
  if (/nvidia\.com/.test(baseUrl)) { body.chat_template_kwargs = { enable_thinking: false }; body.max_tokens = Math.max(body.max_tokens || 0, 1500); }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 25000);
  try {
    const resp = await _llmFetch(baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type':'application/json', 'Authorization':'Bearer ' + cfg.api_key },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    if (!resp.ok) {
      const t = await resp.text();
      throw new Error('HTTP ' + resp.status + ': ' + t.slice(0,200));
    }
    const data = await resp.json();
    return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
  } finally { clearTimeout(timer); }
}

async function aiSettingsGet(p){
  await reqMgr(p.t);
  const cfg = await _readAISettings();
  const providers = PROVIDERS.map(x => ({
    id: x.id, label: x.label,
    endpoint: x.id === 'custom' ? cfg.base_url : x.endpoint,
    defaultModel: x.defaultModel,
    hasKey: (cfg.provider === x.id) ? !!cfg.api_key : false,
    currentModel: (cfg.provider === x.id) ? (cfg.model || x.defaultModel) : ''
  }));
  return { providers, defaultProvider: cfg.provider || 'openai' };
}

async function aiSettingsSave(p){
  await reqAdm(p.t);
  const pid = String(p.provider || '').trim();
  if (!pid) throw new Error('ارائه‌دهنده انتخاب نشده');
  const prov = PROVIDERS.find(x => x.id === pid);
  if (!prov) throw new Error('ارائه‌دهنده نامعتبر');
  let keySaved = false, modelSaved = '';
  await _saveAISetting('provider', pid);
  if (prov.endpoint) await _saveAISetting('base_url', prov.endpoint);
  if (p.model)    { await _saveAISetting('model',   String(p.model).trim()); modelSaved = String(p.model).trim(); }
  if (p.apiKey)   { await _saveAISetting('api_key', String(p.apiKey).trim()); keySaved = true; }
  return { ok: true, keySaved, modelSaved };
}

async function aiTestConnection(p){
  await reqMgr(p.t);
  try {
    const cfg = await _readAISettings();
    if (p.apiKey) cfg.api_key = String(p.apiKey).trim();
    if (!cfg.api_key) return { ok: false, message: 'کلید API تنظیم نشده' };
    const selectedProvider = PROVIDERS.find(x => x.id === String(p.provider || cfg.provider || ''));
    const baseUrl = String(
      selectedProvider && selectedProvider.endpoint
        ? selectedProvider.endpoint
        : cfg.base_url || ''
    ).replace(/\/+$/,'');
    const model = p.model ? String(p.model).trim() : (cfg.model || 'gpt-4o-mini');
    if (!baseUrl) return { ok: false, message: 'Base URL خالی است' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await _llmFetch(baseUrl + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type':'application/json', 'Authorization':'Bearer ' + cfg.api_key },
        body: JSON.stringify({ model, messages: [{ role:'user', content:'ping' }], max_tokens: 5 }),
        signal: ctrl.signal
      });
      if (!r.ok) {
        const t = await r.text();
        return { ok: false, message: 'HTTP ' + r.status + ': ' + t.slice(0,150) };
      }
      return { ok: true, model };
    } finally { clearTimeout(timer); }
  } catch(e){
    return { ok: false, message: e.message };
  }
}

async function _collectDashboardData(days){
  const now = new Date();
  const todayIso = now.toISOString().slice(0,10);
  const todayJ = _toJalali(now);
  let total = 0, present = 0, absent = 0, pendingLeaves = 0, pendingReports = 0;
  let chillersTotal = 0, chillersActive = 0, chillersError = 0;
  let projectsTotal = 0, projectsActive = 0, slipsThisMonth = 0;

  try { const r = await one("SELECT COUNT(*) c FROM personnel WHERE TRIM(status)='فعال'"); total = r ? r.c : 0; } catch(e){}
  try { const r = await one("SELECT COUNT(DISTINCT personnel_code) c FROM attendance WHERE date_iso = ?", [todayJ]); present = r ? r.c : 0; } catch(e){}
  absent = Math.max(0, total - present);
  try { const r = await one("SELECT COUNT(*) c FROM leave_requests WHERE TRIM(status)='در انتظار'"); pendingLeaves = r ? r.c : 0; } catch(e){}
  try { const r = await one("SELECT COUNT(*) c FROM work_reports WHERE TRIM(status)='نیازمند بررسی'"); pendingReports = r ? r.c : 0; } catch(e){}
  try {
    const rows = await q("SELECT status, COUNT(*) c FROM chillers GROUP BY status");
    rows.forEach(r => {
      chillersTotal += r.c;
      const s = String(r.status || '');
      if (s.includes('فعال') || s.includes('کار') || s.includes('روشن') || s.includes('سالم')) chillersActive += r.c;
      else if (s.includes('خطا') || s.includes('خراب') || s.includes('خاموش')) chillersError += r.c;
    });
  } catch(e){}
  try {
    const rows = await q("SELECT status, COUNT(*) c FROM projects GROUP BY status");
    rows.forEach(r => {
      projectsTotal += r.c;
      if (String(r.status||'').includes('فعال')) projectsActive += r.c;
    });
  } catch(e){}
  try {
    const [jy, jm] = todayJ.split('/').map(x => parseInt(x,10));
    const r = await one("SELECT COUNT(*) c FROM salary_slips WHERE j_year=? AND j_month=?", [jy, jm]);
    slipsThisMonth = r ? r.c : 0;
  } catch(e){}

  return {
    period: { days, from: todayIso, to: todayIso },
    personnel: { total, present, absent },
    pendingLeaves, pendingReports,
    chillers: { total: chillersTotal, active: chillersActive, error: chillersError },
    projects: { total: projectsTotal, active: projectsActive },
    slipsThisMonth
  };
}

function _buildCards(data){
  const cards = [];
  if (data.personnel.total > 0) {
    const pct = Math.round((data.personnel.present / data.personnel.total) * 100);
    cards.push({ type:'insight', priority: pct < 50 ? 'high' : pct < 80 ? 'medium' : 'low',
      title:'حضور امروز',
      content: `از ${data.personnel.total} پرسنل فعال، ${data.personnel.present} حاضر (${pct}%) و ${data.personnel.absent} غایب.`,
      sources:['attendance','personnel'], confidence: 95 });
  }
  if (data.pendingLeaves > 0) {
    cards.push({ type:'alert', priority: data.pendingLeaves >= 5 ? 'high' : 'medium',
      title: `${data.pendingLeaves} مرخصی در انتظار`,
      content: `${data.pendingLeaves} درخواست مرخصی تأییدنشده.`,
      sources:['leave_requests'], confidence: 100 });
  }
  if (data.pendingReports > 0) {
    cards.push({ type:'alert', priority: data.pendingReports >= 10 ? 'high' : 'medium',
      title: `${data.pendingReports} گزارش در انتظار`,
      content: 'گزارش‌های کار منتظر تأیید.',
      sources:['work_reports'], confidence: 100 });
  }
  if (data.chillers.total > 0) {
    cards.push({
      type: data.chillers.error > 0 ? 'alert' : 'comparison',
      priority: data.chillers.error > 0 ? 'high' : 'low',
      title: data.chillers.error > 0 ? `${data.chillers.error} چیلر معیوب` : 'چیلرها سالم',
      content: data.chillers.error > 0 ? `${data.chillers.error}/${data.chillers.total} در خطا` : `همه ${data.chillers.total} سالم`,
      sources:['chillers'], confidence: 95
    });
  }
  if (data.projects.total > 0) {
    cards.push({ type:'comparison', priority:'low', title:'پروژه‌ها',
      content: `${data.projects.active}/${data.projects.total} فعال`,
      sources:['projects'], confidence: 100 });
  }
  if (data.slipsThisMonth > 0) {
    cards.push({ type:'insight', priority:'low', title:`${data.slipsThisMonth} فیش صادر شده`,
      content:'فیش حقوقی ماه جاری.', sources:['salary_slips'], confidence: 100 });
  }
  return cards;
}

function _computeHealth(data){
  let s = 100;
  if (data.personnel.total > 0) s -= Math.round((1 - data.personnel.present/data.personnel.total) * 30);
  s -= Math.min(20, data.pendingLeaves * 3);
  s -= Math.min(20, data.pendingReports * 2);
  if (data.chillers.error > 0) s -= Math.min(25, data.chillers.error * 10);
  return Math.max(0, Math.min(100, s));
}

async function aiDashboardDynamic(p){
  await reqMgr(p.t);
  const days = Math.max(1, Math.min(30, parseInt(p.days, 10) || 7));
  const data = await _collectDashboardData(days);
  const cards = _buildCards(data);
  const healthScore = _computeHealth(data);
  let executiveSummary = `وضعیت: ${data.personnel.present}/${data.personnel.total} حاضر — ${data.pendingLeaves} مرخصی — ${data.chillers.error} چیلر معیوب`;

  const cfg = await _readAISettings();
  if (cfg.api_key && (p.refresh === true || p.refresh === 'true')) {
    try {
      const txt = await _callLLM([
        { role:'system', content:'شما تحلیل‌گر منابع انسانی. در حداکثر ۳ جمله فارسی خلاصه کن.' },
        { role:'user', content: JSON.stringify({ data, cards: cards.map(c => ({ title:c.title, priority:c.priority })) }) }
      ], { maxTokens: 300, temperature: 0.2 });
      if (txt) executiveSummary = txt.trim();
    } catch(e){}
  }

  const generatedAt = _nowJalaliTime();
  const todayIso = new Date().toISOString().slice(0,10);
  const highCount = cards.filter(c => c.priority === 'high').length;

  try {
    const payload = { executiveSummary, generatedAt, healthScore, cards, period: data.period };
    const ex = await one('SELECT id FROM ai_daily_reports WHERE date_iso = ?', [todayIso]);
    if (ex) {
      await exec('UPDATE ai_daily_reports SET health_score=?, summary=?, card_count=?, high_count=?, full_json=?, days=? WHERE id=?',
        [healthScore, executiveSummary, cards.length, highCount, JSON.stringify(payload), days, ex.id]);
    } else {
      await exec('INSERT INTO ai_daily_reports (date_iso, date_jalali, time_str, days, health_score, summary, card_count, high_count, full_json) VALUES (?,?,?,?,?,?,?,?,?)',
        [todayIso, _toJalali(new Date()), generatedAt.split(' ')[1] || '', days, healthScore, executiveSummary, cards.length, highCount, JSON.stringify(payload)]);
    }
  } catch(e){}

  return { executiveSummary, generatedAt, healthScore, cards, period: data.period };
}

async function aiChatMessage(p){
  const user = await reqUser(p.t);
  const userCode = String(user.personnel_code || user.personnelCode || user.code || '').trim();
  const message = String(p.message || '').trim();
  if (!message) throw new Error('پیام خالی است');
  if (message.length > 4000) throw new Error('پیام طولانی است');

  const cfg = await _readAISettings();
  const now = new Date();
  const dateIso = now.toISOString().slice(0,10);
  const timeStr = String(now.getHours()).padStart(2,'0') + ':' + String(now.getMinutes()).padStart(2,'0');

  const userMsgId = 'M_' + Date.now() + '_' + Math.random().toString(36).slice(2,8);
  try {
    await exec('INSERT INTO ai_chat_history (message_id, user_code, date_iso, time_str, role, content) VALUES (?,?,?,?,?,?)',
      [userMsgId, userCode, dateIso, timeStr, 'user', message]);
  } catch(e){}

  let text = '', cards = [];
  if (!cfg.api_key) {
    text = '⚠️ هوش مصنوعی تنظیم نشده. از تنظیمات → هوش مصنوعی، کلید API وارد کنید.';
  } else {
    try {
      let knowledge = '';
      try {
        const kr = await q("SELECT category, title, content FROM ai_knowledge ORDER BY id LIMIT 30");
        if (kr.length) knowledge = 'دانش سازمانی:\n' + kr.map(k => '- [' + (k.category||'') + '] ' + (k.title||'') + ': ' + (k.content||'')).join('\n');
      } catch(e){}
      let recent = [];
      try {
        const hr = await q("SELECT role, content FROM ai_chat_history WHERE user_code = ? AND role IN ('user','assistant') ORDER BY id DESC LIMIT 10", [userCode]);
        recent = hr.reverse();
      } catch(e){}
      const messages = [{ role:'system', content:'دستیار منابع انسانی هورنو. پاسخ‌ها کوتاه، دقیق، فارسی.' }];
      if (knowledge) messages.push({ role:'system', content: knowledge });
      recent.forEach(r => { if (r.content) messages.push({ role: r.role, content: r.content }); });
      text = await _callLLM(messages, { maxTokens: 1500 });
    } catch(e) {
      text = 'خطا در ارتباط با AI: ' + e.message;
    }
  }

  const aiMsgId = 'M_' + Date.now() + '_' + Math.random().toString(36).slice(2,8);
  try {
    await exec('INSERT INTO ai_chat_history (message_id, user_code, date_iso, time_str, role, content, related_to) VALUES (?,?,?,?,?,?,?)',
      [aiMsgId, userCode, dateIso, timeStr, 'assistant', text, userMsgId]);
  } catch(e){}

  return { id: aiMsgId, role:'assistant', text, cards, date: _toJalali(now), time: timeStr };
}

async function aiChatHistory(p){
  const user = await reqUser(p.t);
  const userCode = String(user.personnel_code || user.personnelCode || user.code || '').trim();
  let rows = [];
  try {
    rows = await q("SELECT message_id AS id, role, content, cards_json, date_iso, time_str FROM ai_chat_history WHERE user_code = ? ORDER BY id ASC LIMIT 100", [userCode]);
  } catch(e){}
  const messages = rows.map(r => ({
    id: r.id, role: r.role, text: r.content || '',
    cards: _parseJSON(r.cards_json) || [],
    date: r.date_iso, time: r.time_str
  }));
  return { messages };
}

async function aiArchiveList(p){
  await reqMgr(p.t);
  let items = [];
  try {
    items = await q('SELECT id, date_iso, date_jalali, time_str, days, health_score, summary, card_count, high_count FROM ai_daily_reports ORDER BY date_iso DESC LIMIT 60');
  } catch(e){}
  return { items: items.map(r => ({
    id: r.id, dateIso: r.date_iso, dateJalali: r.date_jalali, time: r.time_str,
    days: r.days, healthScore: r.health_score, summary: r.summary,
    cardCount: r.card_count, highCount: r.high_count
  })) };
}

async function aiArchiveGet(p){
  await reqMgr(p.t);
  const dateIso = String(p.dateIso || '').trim();
  if (!dateIso) throw new Error('dateIso الزامی');
  const row = await one('SELECT * FROM ai_daily_reports WHERE date_iso = ?', [dateIso]);
  if (!row) throw new Error('آرشیو پیدا نشد');
  const full = _parseJSON(row.full_json) || {};
  return {
    period: full.period || { from: '', to: dateIso },
    healthScore: row.health_score, greeting: full.greeting || '',
    executiveSummary: row.summary || full.executiveSummary || '',
    generatedAt: full.generatedAt || row.time_str || '',
    cards: full.cards || []
  };
}

async function aiKnowledgeList(p){
  await reqUser(p.t);
  let items = [];
  try {
    items = await q('SELECT id, knowledge_id, category, title, content, priority, created_by FROM ai_knowledge ORDER BY id DESC LIMIT 100');
  } catch(e){}
  return { items };
}

async function aiKnowledgeSave(p){
  const user = await reqAdm(p.t);
  const id = p.id;
  const category = String(p.category || 'عمومی').trim().slice(0,30);
  const title = String(p.title || '').trim().slice(0,200);
  const content = String(p.content || '').trim();
  const priority = String(p.priority || 'متوسط').trim();
  if (!title) throw new Error('عنوان الزامی');
  if (!content) throw new Error('محتوا الزامی');

  if (id) {
    const ex = await one('SELECT id FROM ai_knowledge WHERE id = ?', [id]);
    if (!ex) throw new Error('دانش پیدا نشد');
    await exec('UPDATE ai_knowledge SET category=?, title=?, content=?, priority=? WHERE id=?',
      [category, title, content, priority, id]);
    return { ok: true, id };
  }

  const last = await one("SELECT knowledge_id FROM ai_knowledge ORDER BY id DESC LIMIT 1");
  let nextNum = 1;
  if (last && last.knowledge_id) {
    const m = String(last.knowledge_id).match(/KN(\d+)/);
    if (m) nextNum = parseInt(m[1],10) + 1;
  }
  const knowledgeId = 'KN' + String(nextNum).padStart(3,'0');
  const dateStr = _toJalali(new Date());
  const byName = user.name || user.personnel_code || 'admin';
  await exec('INSERT INTO ai_knowledge (knowledge_id, category, title, content, priority, created_date, created_by) VALUES (?,?,?,?,?,?,?)',
    [knowledgeId, category, title, content, priority, dateStr, byName]);
  return { ok: true, knowledge_id: knowledgeId };
}

async function aiKnowledgeDelete(p){
  await reqAdm(p.t);
  const id = p.id;
  if (id == null) throw new Error('id الزامی');
  let row = null;
  if (/^\d+$/.test(String(id))) row = await one('SELECT id FROM ai_knowledge WHERE id = ?', [id]);
  if (!row) row = await one('SELECT id FROM ai_knowledge WHERE knowledge_id = ?', [String(id)]);
  if (!row) throw new Error('دانش پیدا نشد');
  await exec('DELETE FROM ai_knowledge WHERE id = ?', [row.id]);
  return { ok: true };
}

module.exports = {
  _callLLM,
  aiSettingsGet, aiSettingsSave, aiTestConnection,
  aiDashboardDynamic, aiChatMessage, aiChatHistory,
  aiArchiveList, aiArchiveGet,
  aiKnowledgeList, aiKnowledgeSave, aiKnowledgeDelete
};
