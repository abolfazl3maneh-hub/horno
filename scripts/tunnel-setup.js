const T = require('../src/actions/ai-tunnel');
(async () => {
  let sub = process.env.SUB;
  if (sub) await T.saveSub(sub); else sub = await T.getSub();
  if (!sub) { console.log('NO-SUB'); process.exit(1); }
  const r = await T.setup(sub, s => console.log(s));
  console.log('SETUP', JSON.stringify(r));
  if (r.ok) console.log('CHAT', JSON.stringify(await T.chatTest()));
  process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
