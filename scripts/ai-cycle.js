const R = require('../src/actions/ai-room');
R.runIfDue().then(r => { console.log(new Date().toISOString(), 'CYCLE', JSON.stringify(r)); process.exit(0); })
  .catch(e => { console.error('CYCLE-ERR', e.message); process.exit(1); });
