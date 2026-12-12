// Run with: npm test (from the project folder) or npm test --workspace server
process.env.JWT_SECRET ||= 'test-secret-'.padEnd(40, 'x');
process.env.AUTH_LOG_HMAC_SECRET ||= 'test-hmac-'.padEnd(40, 'y');
const assert = require('node:assert/strict');
const S = require('path').resolve(__dirname, '..', '..');
const User = require(S + '/models/User');
const up = require(S + '/utils/uploadImage'); up.uploadImageBuffer = async () => 'https://res.cloudinary.com/x/image/upload/v1/salbarkain/payment-qr/qr.png';
const cloud = require(S + '/config/cloudinary'); cloud.uploader.destroy = async () => ({});
const mongoose = require('mongoose');
const { updatePaymentSettings } = require(S + '/controllers/merchantController');
const { updateNgoProfile } = require(S + '/controllers/ngoController');
const { paymentOptions, onlinePaymentDetails } = require(S + '/utils/payment');

let doc;
const make = (fields) => { doc = new User({ role: 'merchant', name: 'S', email: 's@test.invalid', passwordHash: 'x', storeName: 'S', category: 'bakery', address: 'Addr', location: { type: 'Point', coordinates: [122.56, 10.72] }, ...fields }); doc.save = async function () { await this.validate(); return this; }; return doc; };
User.findOne = (f) => { const q = Promise.resolve(f.role === doc.role ? doc : null); q.select = () => q; q.populate = () => q; q.lean = () => q; return q; };
const call = async (fn, body, file) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set() { return this; } }; try { await fn({ user: { id: String(doc._id) }, body, file }, res); return res; } catch (e) { return { code: e.statusCode || 500, body: { code: e.code, msg: e.message } }; } };
const qr = { buffer: Buffer.from('x'), mimetype: 'image/png' };

(async () => {
  make({});
  assert.deepEqual(paymentOptions(doc), { payAtStore: true, payOnline: false, provider: null }); console.log('ok  stores that never set this up: pay at store only');
  let r = await call(updatePaymentSettings, { payAtStore: 'false', payOnline: 'false' }); assert.equal(r.body.code, 'PAYMENT_METHOD_REQUIRED'); console.log('ok  at least one method required');
  r = await call(updatePaymentSettings, { payAtStore: 'true', payOnline: 'true', accountName: 'Juan D.' }); assert.equal(r.body.code, 'PAYMENT_QR_REQUIRED'); console.log('ok  online needs a QR');
  r = await call(updatePaymentSettings, { payAtStore: 'true', payOnline: 'true', accountName: '' }, qr); assert.equal(r.body.code, 'INVALID_ACCOUNT_NAME'); console.log('ok  online needs an account name');
  r = await call(updatePaymentSettings, { payAtStore: 'true', payOnline: 'true', provider: 'PayPal', accountName: 'Juan' }, qr); assert.equal(r.body.code, 'INVALID_PAYMENT_PROVIDER'); console.log('ok  provider must be from the list');
  r = await call(updatePaymentSettings, { payAtStore: 'true', payOnline: 'true', provider: 'GCash', accountName: 'Juan D.', accountNumber: 'abc' }, qr); assert.equal(r.body.code, 'INVALID_ACCOUNT_NUMBER'); console.log('ok  account number: digits only');
  r = await call(updatePaymentSettings, { payAtStore: 'false', payOnline: 'true', provider: 'GCash', accountName: 'Juan D.', accountNumber: '0917 123 4567' }, qr);
  assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(r.body.data.paymentSettings.qrUrl.includes('payment-qr'), true);
  assert.deepEqual(paymentOptions(doc), { payAtStore: false, payOnline: true, provider: 'GCash' });
  assert.equal(onlinePaymentDetails(doc).accountNumber, '0917 123 4567'); console.log('ok  online-only store saved');
  r = await call(updatePaymentSettings, { payAtStore: 'true', payOnline: 'true', removeQr: 'true' }); assert.equal(r.body.code, 'PAYMENT_QR_REQUIRED'); console.log('ok  cannot remove the QR while online is on');
  r = await call(updatePaymentSettings, { payAtStore: 'true', payOnline: 'false' }); assert.equal(r.code, 200); assert.equal(paymentOptions(doc).payOnline, false); assert.equal(paymentOptions(doc).payAtStore, true); console.log('ok  switch online off, QR kept for later');

  // NGO profile
  doc = new User({ role: 'ngo', name: 'Contact', email: 'n@test.invalid', passwordHash: 'x', organizationName: 'Pantry', address: 'Addr', municipality: 'Iloilo City', barangay: 'Jaro', location: { type: 'Point', coordinates: [122.56, 10.72] }, verified: true, verificationStatus: 'verified' });
  doc.save = async function () { await this.validate(); return this; };
  r = await call(updateNgoProfile, { organizationName: 'New Name' }); assert.equal(r.body.code, 'IDENTITY_LOCKED'); console.log('ok  verified NGO cannot rename');
  r = await call(updateNgoProfile, { municipality: 'Pavia' }); assert.equal(r.body.code, 'IDENTITY_LOCKED'); console.log('ok  verified NGO cannot change municipality');
  r = await call(updateNgoProfile, { latitude: '14.6', longitude: '121.0' }); assert.equal(r.body.code, 'INVALID_LOCATION'); console.log('ok  pin outside Iloilo refused');
  r = await call(updateNgoProfile, { organizationName: 'Pantry', municipality: 'Iloilo City', contactPerson: 'Maria Santos', barangay: 'Molo', address: 'Near the plaza', contactNumber: '09171234567', about: 'We feed 40 kids nightly.', latitude: '10.695', longitude: '122.545' }, qr);
  assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(doc.name, 'Maria Santos'); assert.deepEqual([...doc.location.coordinates], [122.545, 10.695]); assert.equal(doc.about, 'We feed 40 kids nightly.'); assert.ok(doc.storefrontPhotoUrl);
  assert.equal(r.body.data.profile.about, 'We feed 40 kids nightly.'); assert.equal(r.body.data.profile.contactPerson, 'Maria Santos'); console.log('ok  NGO updates contact, address, pin, about and photo');
  r = await call(updateNgoProfile, { about: 'x'.repeat(301) }); assert.equal(r.code, 400); console.log('ok  about limited to 300 characters');
})().catch(e => { console.error('FAIL', e); process.exit(1); });
