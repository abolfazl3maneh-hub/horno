const auth = require('../auth');

async function login(p) {
  return await auth.loginWithPin(p.code, p.pin);
}

async function verifyPin(p) {
  return await auth.verifyPinAndIssueDevice(p.t, p.pin);
}

module.exports = { login, verifyPin };
