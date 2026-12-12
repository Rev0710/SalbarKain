// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');

const User = require(S + '/models/User');
const AuthLog = require(S + '/models/AuthLog');
const { hashCode } = require(S + '/utils/oneTimeCode');
const mongoose = require('mongoose');
AuthLog.create = async () => ({}); AuthLog.prototype.save = async function () { return this; };
const mailer = require(S + '/utils/mailer'); mailer.sendMail = async () => ({ sent: false });
const auth = require(S + '/controllers/authController');

const id = new mongoose.Types.ObjectId();
let row;
function fresh(role, code) { row = { _id: id, role, email: 'p@test.invalid', name: 'P', passwordHash: 'old', passwordResetCodeHash: hashCode(id, code), passwordResetExpires: new Date(Date.now() + 300000), passwordResetAttempts: 0 }; }
function doc() { const d = { ...row, markModified() {}, async save() { Object.assign(row, Object.fromEntries(Object.entries(this).filter(([k, v]) => typeof v !== 'function'))); return this; } }; return d; }
User.findOne = (f) => ({ select: async () => (f.role?.$in ? f.role.$in.includes(row.role) : true) && (!f.email || f.email === row.email) ? doc() : null });
User.updateOne = async (f, u) => {
  await new Promise(r => setImmediate(r)); // let parallel requests interleave
  const lim = f.passwordResetAttempts?.$not?.$gte;
  if (f.passwordResetCodeHash !== row.passwordResetCodeHash || (lim != null && row.passwordResetAttempts >= lim)) return { modifiedCount: 0 };
  row.passwordResetAttempts += u.$inc.passwordResetAttempts; return { modifiedCount: 1 };
};
const call = async (fn, req) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn({ ip: '1.2.3.4', get: () => '', headers: {}, ...req }, res); return res; } catch (e) { return { code: e.statusCode || e.status || 500, body: { code: e.code, msg: e.message } }; } };

(async () => {
  for (const role of ['merchant', 'ngo', 'admin']) {
    fresh(role, '123456');
    let r = await call(auth.confirmPasswordChange, { user: { id: String(id), role }, body: { code: '123456', newPassword: 'short1' } });
    assert.equal(r.code, 400); assert.equal(r.body.code, 'INVALID_PASSWORD');
    r = await call(auth.confirmPasswordChange, { user: { id: String(id), role }, body: { code: '123456', newPassword: 'Long-enough-pass1' } });
    assert.equal(r.code, 200, JSON.stringify(r.body)); assert.ok(r.body.data.token); assert.notEqual(row.passwordHash, 'old');
    console.log(`ok  ${role} changes password with the emailed code`);
  }
  fresh('user', '123456');
  let r = await call(auth.confirmPasswordChange, { user: { id: String(id), role: 'user' }, body: { code: '123456', newPassword: 'Long-enough-pass1' } });
  assert.equal(r.code, 404); console.log('ok  resident cannot use the partner code flow (uses profile page)');

  // 20 wrong guesses at once: only 5 may be checked, the rest refused.
  fresh('merchant', '123456');
  const wrong = await Promise.all(Array.from({ length: 20 }, (_, i) => call(auth.confirmPasswordChange, { user: { id: String(id), role: 'merchant' }, body: { code: String(100000 + i), newPassword: 'Long-enough-pass1' } })));
  assert.equal(wrong.filter(x => x.body.code === 'INVALID_VERIFICATION_CODE').length, 5);
  assert.equal(wrong.filter(x => x.body.code === 'VERIFICATION_CODE_LOCKED').length, 15);
  r = await call(auth.confirmPasswordChange, { user: { id: String(id), role: 'merchant' }, body: { code: '123456', newPassword: 'Long-enough-pass1' } });
  assert.equal(r.body.code, 'VERIFICATION_CODE_LOCKED'); console.log('ok  20 parallel wrong guesses: 5 checked, 15 refused, right code then locked too');

  for (const role of ['user', 'merchant', 'ngo', 'admin']) {
    fresh(role, '654321');
    const bad = await Promise.all(Array.from({ length: 12 }, (_, i) => call(auth.resetPassword, { body: { email: 'p@test.invalid', code: String(200000 + i), newPassword: 'Long-enough-pass1' } })));
    assert.ok(bad.every(x => x.code === 400)); assert.equal(row.passwordResetAttempts, 5);
    fresh(role, '654321');
    r = await call(auth.resetPassword, { body: { email: 'p@test.invalid', code: '654321', newPassword: 'Long-enough-pass1' } });
    assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(row.passwordResetCodeHash, null); assert.equal(row.passwordResetAttempts, 0);
    console.log(`ok  forgot password works for ${role}; parallel guesses capped at 5`);
  }
})().catch(e => { console.error('FAIL', e); process.exit(1); });
