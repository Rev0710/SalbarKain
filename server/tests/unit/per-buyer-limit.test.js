// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');

const User = require(S + '/models/User'); const Batch = require(S + '/models/Batch');
const ctl = require(S + '/controllers/batchController');
const chain = (v) => { const c = { select: () => c, lean: async () => v }; return c; };
User.findById = () => chain({ defaultClosingTime: '' });
User.find = () => ({ select: () => ({ limit: () => ({ lean: async () => [] }) }) });
let created; Batch.create = async (d) => { created = new Batch({ ...d }); await created.validate(); return created; };
const call = async (fn, req) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; try { await fn(req, res); return res; } catch (e) { return { code: e.statusCode || 500, body: { code: e.code, msg: e.message } }; } };
const body = (o) => ({ itemName: 'Pandesal', quantity: '20', price: '10', expiresAt: new Date(Date.now() + 3600e3).toISOString(), safeUntil: new Date(Date.now() + 7200e3).toISOString(), storageType: 'room_temp_baked', consumeWithin: 'tonight', allergens: '["Gluten / Wheat"]', freshnessAttested: 'true', ...o });
const req = (o) => ({ user: { id: '64b000000000000000000001', municipality: 'Iloilo City' }, body: body(o) });
(async () => {
  let r = await call(ctl.createBatch, req({ maxPerBuyer: '15' })); assert.equal(r.code, 201, JSON.stringify(r.body)); assert.equal(r.body.data.batch.maxPerBuyer, 15); console.log('ok  store sets 15 per buyer');
  r = await call(ctl.createBatch, req({})); assert.equal(r.body.data.batch.maxPerBuyer, 5); console.log('ok  default is 5');
  r = await call(ctl.createBatch, req({ quantity: '3' })); assert.equal(r.body.data.batch.maxPerBuyer, 3); console.log('ok  default never exceeds the batch size');
  for (const v of ['0', '21', '2.5', 'abc', '-1']) { r = await call(ctl.createBatch, req({ maxPerBuyer: v })); assert.equal(r.code, 400, v); assert.equal(r.body.code, 'INVALID_MAX_PER_BUYER'); }
  console.log('ok  0, above batch size, decimals and text are refused');
  console.log('ALL BATCH QTY CHECKS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
