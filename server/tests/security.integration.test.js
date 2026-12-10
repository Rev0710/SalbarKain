const { test } = require('node:test');
const assert = require('node:assert/strict');

const testUri = process.env.TEST_MONGODB_URI;

if (!testUri) {
  test('security integration scenarios require TEST_MONGODB_URI', { skip: 'Set TEST_MONGODB_URI to a dedicated MongoDB database whose name includes test.' }, () => {});
} else {
  // Atlas "standard" strings list several hosts (host1,host2,host3), which the
  // WHATWG URL parser rejects, so read the database name after the host list.
  const hostsAndPath = testUri.slice(testUri.lastIndexOf('@') + 1);
  const pathStart = hostsAndPath.indexOf('/');
  const databaseName = pathStart === -1 ? '' : decodeURIComponent(hostsAndPath.slice(pathStart + 1).split('?')[0]);
  if (!/(?:^|[_-])test(?:[_-]|$)/i.test(databaseName)) {
    throw new Error(`Refusing to run destructive integration scenarios: TEST_MONGODB_URI must name a database that includes "test" (found "${databaseName || 'none'}"). Add one before the "?", e.g. .../salbar_kain_test?ssl=true...`);
  }

  process.env.MONGODB_URI = testUri;
  process.env.TRUST_PROXY = '1';
  process.env.AUTH_RATE_LIMIT = '5';
  process.env.CLAIM_RATE_LIMIT = '5';
  // Most scenarios reserve as guests; the account rule itself is tested below.
  process.env.ALLOW_GUEST_RESERVATIONS = 'true';
  process.env.JWT_SECRET ||= require('node:crypto').randomBytes(48).toString('hex');
  process.env.AUTH_LOG_HMAC_SECRET ||= require('node:crypto').randomBytes(48).toString('hex');
  // Sign in with Google: the test stands in for Google by treating the credential as the token's JSON payload.
  process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  require('google-auth-library').OAuth2Client.prototype.verifyIdToken = async function ({ idToken, audience }) {
    if (audience !== process.env.GOOGLE_CLIENT_ID) throw new Error('wrong audience');
    const payload = JSON.parse(idToken);
    if (payload.bad) throw new Error('bad signature');
    return { getPayload: () => payload };
  };

  const mongoose = require('mongoose');
  const bcrypt = require('bcryptjs');
  const jwt = require('jsonwebtoken');
  const app = require('../server');
  const User = require('../models/User');
  const Batch = require('../models/Batch');
  const Claim = require('../models/Claim');
  const AuthLog = require('../models/AuthLog');
  const ImpactEntry = require('../models/ImpactEntry');
  const AdminAuditLog = require('../models/AdminAuditLog');
  const Conversation = require('../models/Conversation');
  const Message = require('../models/Message');
  const Notification = require('../models/Notification');
  const Report = require('../models/Report');
  const crypto = require('node:crypto');
  const { signAccessToken } = require('../utils/jwt');
  const { hashIdentifier } = require('../utils/authAudit');

  test('atomic claims, QR ownership and expiry, abuse logging, rate limits, and upload caps', async (t) => {
    await mongoose.connect(testUri);
    await Promise.all([User.createIndexes(), Batch.createIndexes(), Claim.createIndexes(), AuthLog.createIndexes(), ImpactEntry.createIndexes(), Conversation.createIndexes(), Message.createIndexes(), Notification.createIndexes()]);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const createdUserIds = [];
    const createdBatchIds = [];
    const ipHeader = (ip) => ({ 'x-forwarded-for': ip });
    const testPassword = 'Integration-Test-Password-123!';
    const testPasswordHash = await bcrypt.hash(testPassword, 4);
    const requestJson = async (path, { ip, ...options } = {}) => {
      const headers = { ...(options.headers || {}), ...(ip ? ipHeader(ip) : {}) };
      const response = await fetch(`${base}${path}`, { ...options, headers });
      let body = {};
      try { body = await response.json(); } catch {}
      return { status: response.status, body };
    };
    const createMerchant = async (tag) => {
      const user = await User.create({ role: 'merchant', name: `Integration ${tag}`, email: `integration-${tag}-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, storeName: `Integration shop ${tag}`, category: 'bakery', address: 'Integration test location, Iloilo City', location: { type: 'Point', coordinates: [122.56, 10.72] }, verified: true, verificationStatus: 'verified' });
      createdUserIds.push(user._id);
      return { user, token: signAccessToken(user) };
    };
    const createBatch = async (merchant, tag, quantity) => {
    const batch = await Batch.create({ merchantId: merchant._id, photoUrl: 'https://res.cloudinary.com/salbar-kain-test/image/upload/test.jpg', itemName: `Integration ${tag}`, quantity, remainingQty: quantity, price: 10, isDonationOnly: false, storageType: 'room_temp_baked', consumeWithin: 'tonight', allergens: ['None / Allergen-Free'], expiresAt: new Date(Date.now() + 60 * 60 * 1000), safeUntil: new Date(Date.now() + 2 * 60 * 60 * 1000), freshnessAttested: true, status: 'active' });
      createdBatchIds.push(batch._id);
      return batch;
    };
    const guestClaim = (batchId, index, ip) => requestJson('/api/claims', {
      ip, method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ batchId: batchId.toString(), qty: 1, buyerName: `Test Buyer ${index}`, phone: `0917${String(1000000 + index).padStart(7, '0')}`, deviceToken: `test-device-${Date.now()}-${index}`, safetyAcknowledged: true }),
    });

    try {
      await t.test('last portions cannot be overbooked by simultaneous guests', async () => {
        const merchant = await createMerchant('race');
        const batch = await createBatch(merchant.user, 'race batch', 1);
        const responses = await Promise.all(Array.from({ length: 5 }, (_, index) => guestClaim(batch._id, index, '198.51.100.1')));
        assert.equal(responses.filter((r) => r.status === 201).length, 1, 'exactly one claim should reserve the only portion');
        assert.equal(responses.filter((r) => r.status === 409 && r.body.code === 'BATCH_UNAVAILABLE').length, 4);
        const persisted = await Batch.findById(batch._id).lean();
        assert.equal(persisted.remainingQty, 0);
        assert.equal(persisted.status, 'sold_out');
      });

      await t.test('only the owning merchant can redeem a QR and an expired pickup pass is rejected', async () => {
        const owner = await createMerchant('owner'); const other = await createMerchant('other');
        const wrongMerchantBatch = await createBatch(owner.user, 'wrong merchant', 2);
        const wrongMerchantClaim = await guestClaim(wrongMerchantBatch._id, 20, '198.51.100.2');
        assert.equal(wrongMerchantClaim.status, 201);
        const wrongScan = await requestJson(`/api/claims/${wrongMerchantClaim.body.data.claim.qrToken}/verify`, { method: 'PATCH', headers: { authorization: `Bearer ${other.token}` }, ip: '198.51.100.2' });
        assert.equal(wrongScan.status, 404);
        const correctScan = await requestJson(`/api/claims/${wrongMerchantClaim.body.data.claim.qrToken}/verify`, { method: 'PATCH', headers: { authorization: `Bearer ${owner.token}` }, ip: '198.51.100.2' });
        assert.equal(correctScan.status, 200);
        assert.equal(correctScan.body.data.claim.status, 'completed');
        const ledgerEntry = await ImpactEntry.findOne({ claimId: wrongMerchantClaim.body.data.claim.id }).lean();
        assert.equal(ledgerEntry.quantity, 1);
        assert.equal(ledgerEntry.foodKg, 0.5);
        assert.equal(ledgerEntry.co2eKg, 1.25);

        const expiredBatch = await createBatch(owner.user, 'expired pass', 1);
        const expiredClaim = await guestClaim(expiredBatch._id, 21, '198.51.100.3');
        assert.equal(expiredClaim.status, 201);
        await Claim.updateOne({ _id: expiredClaim.body.data.claim.id }, { $set: { pickupDeadline: new Date(Date.now() - 1000) } });
        const expiredScan = await requestJson(`/api/claims/${expiredClaim.body.data.claim.qrToken}/verify`, { method: 'PATCH', headers: { authorization: `Bearer ${owner.token}` }, ip: '198.51.100.3' });
        assert.equal(expiredScan.status, 410);
        assert.equal(expiredScan.body.code, 'PICKUP_PASS_EXPIRED');
        assert.equal((await Claim.findById(expiredClaim.body.data.claim.id)).status, 'expired');
        assert.equal((await Batch.findById(expiredBatch._id)).remainingQty, 1, 'expired claims must release their reservation');

        const expiredJwt = jwt.sign({ role: 'merchant' }, process.env.JWT_SECRET, { subject: owner.user._id.toString(), issuer: 'salbar-kain', audience: 'salbar-kain-client', expiresIn: -1 });
        const expiredAuth = await requestJson('/api/batches/mine', { headers: { authorization: `Bearer ${expiredJwt}` }, ip: '198.51.100.3' });
        assert.equal(expiredAuth.status, 401);
        assert.equal(expiredAuth.body.code, 'INVALID_TOKEN');
      });

      await t.test('unverified merchants cannot post and donation batches are visible but NGO-only', async () => {
        const applicant = await User.create({ role: 'merchant', name: 'Pending applicant', email: `pending-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, storeName: 'Pending shop', category: 'bakery', address: 'Pending test address, Iloilo City', location: { type: 'Point', coordinates: [122.56, 10.72] }, verificationStatus: 'pending' });
        createdUserIds.push(applicant._id);
        const denied = await requestJson('/api/batches', { method: 'POST', headers: { authorization: `Bearer ${signAccessToken(applicant)}` }, ip: '198.51.100.11' });
        assert.equal(denied.status, 403);
        assert.equal(denied.body.code, 'VERIFICATION_REQUIRED');

        const merchant = await createMerchant('donation');
        const donation = await Batch.create({ merchantId: merchant.user._id, photoUrl: 'https://res.cloudinary.com/salbar-kain-test/image/upload/test.jpg', itemName: 'Integration free meal', quantity: 3, remainingQty: 3, price: 0, isDonationOnly: true, storageType: 'refrigerated_cooked', consumeWithin: 'tonight', allergens: ['None / Allergen-Free'], expiresAt: new Date(Date.now() + 60 * 60 * 1000), safeUntil: new Date(Date.now() + 2 * 60 * 60 * 1000), freshnessAttested: true, status: 'active' });
        createdBatchIds.push(donation._id);
        const listed = await requestJson('/api/batches?lat=10.72&lng=122.56&radius=50000&limit=50', { ip: '198.51.100.12' });
        assert.ok(!listed.body.data.batches.some((batch) => batch._id === donation._id.toString()), 'residents must not see NGO-only donations they cannot reserve');
        const listingNgo = await User.create({ role: 'ngo', name: 'Listing NGO', email: `listing-ngo-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, organizationName: 'Listing Pantry', address: 'Integration NGO location, Iloilo City', location: { type: 'Point', coordinates: [122.56, 10.72] }, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(listingNgo._id);
        const ngoListed = await requestJson('/api/batches?lat=10.72&lng=122.56&radius=50000&limit=50', { ip: '198.51.100.12', headers: { authorization: `Bearer ${signAccessToken(listingNgo)}` } });
        assert.ok(ngoListed.body.data.batches.some((batch) => batch._id === donation._id.toString()), 'verified NGOs must see free donation listings');
        const blocked = await guestClaim(donation._id, 88, '198.51.100.13');
        assert.equal(blocked.status, 403);
        assert.equal(blocked.body.code, 'NGO_VERIFICATION_REQUIRED');

        for (let index = 0; index < 3; index += 1) {
          const response = await requestJson(`/api/batches/${donation._id}/report`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: `integration-device-${Date.now()}-${index}`, reason: 'spoilage' }), ip: `198.51.100.${20 + index}` });
          assert.equal(response.status, 200);
          assert.equal(response.body.data.verifiedClaimer, false);
          assert.equal(response.body.data.hidden, false, 'reports from people who never collected the food must not hide it');
        }
        assert.equal((await Batch.findById(donation._id)).status, 'active');
      });

      await t.test('NGO priority batches open to verified NGOs first, then to other buyers', async () => {
        const merchant = await createMerchant('priority');
        const batch = await Batch.create({ merchantId: merchant.user._id, photoUrl: 'https://res.cloudinary.com/salbar-kain-test/image/upload/test.jpg', itemName: 'Integration priority meal', quantity: 3, remainingQty: 3, price: 20, isDonationOnly: false, storageType: 'refrigerated_cooked', consumeWithin: '2_hours', allergens: ['Dairy'], ngoPriorityUntil: new Date(Date.now() + 15 * 60 * 1000), expiresAt: new Date(Date.now() + 60 * 60 * 1000), safeUntil: new Date(Date.now() + 2 * 60 * 60 * 1000), freshnessAttested: true, status: 'active' });
        createdBatchIds.push(batch._id);
        const hiddenDuringWindow = await requestJson('/api/batches?limit=100', { ip: '198.51.100.30' });
        assert.ok(!hiddenDuringWindow.body.data.batches.some((listed) => listed._id === batch._id.toString()), 'priority batches stay off the public list during the NGO window');
        const guestDuringWindow = await guestClaim(batch._id, 97, '198.51.100.30');
        assert.equal(guestDuringWindow.status, 403);
        assert.equal(guestDuringWindow.body.code, 'NGO_PRIORITY_ACTIVE');

        const ngo = await User.create({ role: 'ngo', name: 'Integration NGO', email: `ngo-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, organizationName: 'Integration Pantry', address: 'Integration NGO location, Iloilo City', location: { type: 'Point', coordinates: [122.56, 10.72] }, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(ngo._id);
        const ngoClaim = await requestJson('/api/claims', { method: 'POST', ip: '198.51.100.31', headers: { authorization: `Bearer ${signAccessToken(ngo)}`, 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty: 1, buyerName: 'Integration NGO contact', phone: '09179991111', deviceToken: `priority-ngo-${Date.now()}`, safetyAcknowledged: true }) });
        assert.equal(ngoClaim.status, 201);

        await Batch.updateOne({ _id: batch._id }, { $set: { ngoPriorityUntil: new Date(Date.now() - 1000) } });
        const shownAfterWindow = await requestJson('/api/batches?limit=100', { ip: '198.51.100.32' });
        assert.ok(shownAfterWindow.body.data.batches.some((listed) => listed._id === batch._id.toString()), 'priority batches appear for everyone after the window');
        const guestAfterWindow = await guestClaim(batch._id, 98, '198.51.100.32');
        assert.equal(guestAfterWindow.status, 201);
      });

      await t.test('NoSQL and SQL-like probes are detected without logging credential values', async () => {
        const noSql = await requestJson('/api/auth/login', { method: 'POST', ip: '198.51.100.5', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: { $ne: null }, password: 'never-store-this' }) });
        assert.equal(noSql.status, 400);
        const sql = await requestJson('/api/auth/login', { method: 'POST', ip: '198.51.100.6', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: "x' UNION SELECT password FROM users--", password: 'never-store-this-either' }) });
        assert.equal(sql.status, 401);
        const xss = await requestJson('/api/auth/register', { method: 'POST', ip: '198.51.100.10', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'buyer', name: '<script>alert(1)</script>', email: 'xss@test.invalid', password: 'never-store-this-password', address: 'Test address', location: { type: 'Point', coordinates: [122.56, 10.72] } }) });
        assert.equal(xss.status, 400);
        const noSqlLog = await AuthLog.findOne({ ipHash: hashIdentifier('198.51.100.5'), event: 'suspicious_input' }).lean();
        const sqlLog = await AuthLog.findOne({ ipHash: hashIdentifier('198.51.100.6'), event: 'suspicious_input' }).lean();
        const xssLog = await AuthLog.findOne({ ipHash: hashIdentifier('198.51.100.10'), event: 'suspicious_input' }).lean();
        assert.ok(noSqlLog?.signals.includes('nosql_operator_or_path_key'));
        assert.ok(sqlLog?.signals.includes('sql_injection_pattern'));
        assert.ok(xssLog?.signals.includes('xss_markup_pattern'));
        const logs = await AuthLog.find({ ipHash: { $in: [hashIdentifier('198.51.100.5'), hashIdentifier('198.51.100.6'), hashIdentifier('198.51.100.10')] } }).lean();
        assert.ok(logs.every((log) => !JSON.stringify(log).includes('never-store-this')));
      });

      await t.test('successful sign-ins are recorded with a user reference', async () => {
        const account = await createMerchant('login-log');
        const response = await requestJson('/api/auth/login', { method: 'POST', ip: '198.51.100.9', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: account.user.email, password: testPassword }) });
        assert.equal(response.status, 200);
        assert.ok(await AuthLog.findOne({ event: 'login_success', userId: account.user._id, ipHash: hashIdentifier('198.51.100.9') }));
      });

      await t.test('failed sign-ins persist logs and the auth limiter returns 429', async () => {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const response = await requestJson('/api/auth/login', { method: 'POST', ip: '198.51.100.4', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'missing-user@test.invalid', password: 'wrong-password-value' }) });
          assert.equal(response.status, 401);
        }
        const limited = await requestJson('/api/auth/login', { method: 'POST', ip: '198.51.100.4', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'missing-user@test.invalid', password: 'wrong-password-value' }) });
        assert.equal(limited.status, 429);
        assert.equal(limited.body.code, 'AUTH_RATE_LIMITED');
        assert.ok(await AuthLog.countDocuments({ ipHash: hashIdentifier('198.51.100.4'), event: 'login_failure' }) >= 5);
        assert.ok(await AuthLog.findOne({ ipHash: hashIdentifier('198.51.100.4'), event: 'rate_limited' }));
      });

      await t.test('shared Wi-Fi: one person mistyping a password does not lock out others, and successes are not counted', async () => {
        const wifi = '198.51.100.60';
        for (let attempt = 0; attempt < 10; attempt += 1) {
          await requestJson('/api/auth/login', { method: 'POST', ip: wifi, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'typo-person@test.invalid', password: 'wrong-password-value' }) });
        }
        const neighbor = await createMerchant('same-wifi');
        for (let attempt = 0; attempt < 12; attempt += 1) {
          const ok = await requestJson('/api/auth/login', { method: 'POST', ip: wifi, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: neighbor.user.email, password: testPassword }) });
          assert.equal(ok.status, 200, 'a different person on the same network signs in normally, every time');
        }
      });

      await t.test('admins sign in only on the admin page, with the admin code', async () => {
        const admin = await User.create({ role: 'admin', name: 'Integration Code Admin', email: `code-admin-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, address: 'Admin office, Iloilo', location: { type: 'Point', coordinates: [122.56, 10.72] }, assignedMunicipality: 'ALL', verified: true, verificationStatus: 'verified' });
        createdUserIds.push(admin._id);
        const post = (path, body, ip) => requestJson(path, { method: 'POST', ip, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const regular = await post('/api/auth/login', { email: admin.email, password: testPassword }, '198.51.100.61');
        assert.equal(regular.status, 403);
        assert.equal(regular.body.code, 'ADMIN_SIGN_IN_REQUIRED');
        const wrongCode = await post('/api/auth/admin-login', { email: admin.email, password: testPassword, adminCode: 'WRONG' }, '198.51.100.62');
        assert.equal(wrongCode.status, 401);
        assert.ok(await AuthLog.findOne({ userId: admin._id, event: 'admin_login_failure' }));
        const ok = await post('/api/auth/admin-login', { email: admin.email, password: testPassword, adminCode: process.env.ADMIN_ACCESS_CODE || 'SALBARKAIN_2026' }, '198.51.100.62');
        assert.equal(ok.status, 200);
        assert.equal(ok.body.data.user.role, 'admin');
        assert.ok(await AuthLog.findOne({ userId: admin._id, event: 'admin_login_success' }));
        const merchant = await createMerchant('not-admin');
        const notAdmin = await post('/api/auth/admin-login', { email: merchant.user.email, password: testPassword, adminCode: 'SALBARKAIN_2026' }, '198.51.100.63');
        assert.equal(notAdmin.status, 401);
      });

      await t.test('each store sets how many packs one buyer may reserve', async () => {
        const merchant = await createMerchant('per-buyer');
        const batch = await createBatch(merchant.user, 'per buyer', 40);
        await Batch.updateOne({ _id: batch._id }, { $set: { maxPerBuyer: 15 } });
        const reserve = (qty, index) => requestJson('/api/claims', { method: 'POST', ip: `203.0.113.${60 + index}`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty, buyerName: `Bulk Buyer ${index}`, phone: `0919${String(3000000 + index).padStart(7, '0')}`, deviceToken: `bulk-device-${Date.now()}-${index}`, safetyAcknowledged: true }) });
        const over = await reserve(16, 1);
        assert.equal(over.status, 400);
        assert.equal(over.body.code, 'QUANTITY_LIMIT_EXCEEDED');
        const ok = await reserve(15, 2);
        assert.equal(ok.status, 201);
        assert.equal((await Batch.findById(batch._id).lean()).remainingQty, 25);
      });

      await t.test('signed-in residents on one network are not blocked by the guest network cap', async () => {
        const merchant = await createMerchant('resident-wifi');
        const batch = await createBatch(merchant.user, 'resident wifi', 20);
        const wifi = '203.0.113.70';
        for (let index = 0; index < 4; index += 1) {
          const resident = await User.create({ role: 'user', name: `Wifi Resident ${index}`, email: `wifi-res-${index}-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
          createdUserIds.push(resident._id);
          const created = await requestJson('/api/claims', { method: 'POST', ip: wifi, headers: { authorization: `Bearer ${signAccessToken(resident)}`, 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty: 1, buyerName: `Wifi Resident ${index}`, phone: `0920${String(4000000 + index).padStart(7, '0')}`, deviceToken: `wifi-device-${Date.now()}-${index}`, safetyAcknowledged: true }) });
          assert.equal(created.status, 201, `resident ${index + 1} on the shared network can reserve`);
        }
      });

      await t.test('one account works on several devices: both stay signed in and see the same pickup pass', async () => {
        const merchant = await createMerchant('multi-device');
        const batch = await createBatch(merchant.user, 'multi device', 10);
        const email = `multi-device-${Date.now()}@test.invalid`;
        const resident = await User.create({ role: 'user', name: 'Two Phones', email, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(resident._id);
        const signIn = (ip) => requestJson('/api/auth/login', { method: 'POST', ip, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: testPassword }) });
        const phone = await signIn('203.0.113.90');
        const laptop = await signIn('198.51.100.91');
        assert.equal(phone.status, 200); assert.equal(laptop.status, 200);
        const auth = (login) => ({ authorization: `Bearer ${login.body.data.token}` });
        const created = await requestJson('/api/claims', { method: 'POST', ip: '203.0.113.90', headers: { ...auth(phone), 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty: 1, buyerName: 'Two Phones', phone: '09201234567', deviceToken: `phone-device-${Date.now()}`, safetyAcknowledged: true }) });
        assert.equal(created.status, 201);
        const onLaptop = await requestJson('/api/claims/mine', { headers: auth(laptop) });
        assert.equal(onLaptop.status, 200);
        assert.equal(onLaptop.body.data.passes.length, 1, 'the pass made on the phone shows on the laptop');
        assert.equal(onLaptop.body.data.passes[0].qrToken, created.body.data.claim.qrToken);
        assert.equal(onLaptop.body.data.passes[0].batch.merchantId.paymentSettings, undefined, 'store payment settings are not sent');
        const stillOnPhone = await requestJson('/api/claims/mine', { headers: auth(phone) });
        assert.equal(stillOnPhone.status, 200, 'signing in on the laptop does not sign the phone out');
        const cancel = await requestJson(`/api/claims/${encodeURIComponent(created.body.data.claim.qrToken)}/cancel`, { method: 'PATCH', ip: '198.51.100.91', headers: { ...auth(laptop), 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: `laptop-device-${Date.now()}` }) });
        assert.equal(cancel.status, 200, 'the laptop can manage the pass made on the phone');
        const stranger = await requestJson(`/api/claims/${encodeURIComponent(created.body.data.claim.qrToken)}/cancel`, { method: 'PATCH', ip: '198.51.100.92', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: `stranger-device-${Date.now()}` }) });
        assert.notEqual(stranger.status, 200, 'someone else cannot manage it');
        const merchantMine = await requestJson('/api/claims/mine', { headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(merchantMine.status, 403);
      });

      await t.test('claim limiter blocks repeated requests and oversized images get a structured 413', async () => {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const response = await requestJson('/api/claims', { method: 'POST', ip: '198.51.100.7', headers: { 'content-type': 'application/json' }, body: '{}' });
          assert.equal(response.status, 400);
        }
        const limited = await requestJson('/api/claims', { method: 'POST', ip: '198.51.100.7', headers: { 'content-type': 'application/json' }, body: '{}' });
        assert.equal(limited.status, 429);
        assert.equal(limited.body.code, 'CLAIM_RATE_LIMITED');

        const merchant = await createMerchant('upload');
        const form = new FormData();
        form.append('photo', new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)], { type: 'image/png' }), 'too-large.png');
        const upload = await fetch(`${base}/api/batches`, { method: 'POST', headers: { authorization: `Bearer ${merchant.token}`, ...ipHeader('198.51.100.8') }, body: form });
        const result = await upload.json();
        assert.equal(upload.status, 413);
        assert.equal(result.code, 'FILE_TOO_LARGE');
      });

      await t.test('stores never receive full pickup codes and cannot reserve or review their own food', async () => {
        const merchant = await createMerchant('codes');
        const batch = await createBatch(merchant.user, 'codes batch', 3);
        const selfClaim = await requestJson('/api/claims', { method: 'POST', ip: '203.0.113.40', headers: { authorization: `Bearer ${merchant.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty: 1, buyerName: 'Store Owner', phone: '09170000001', deviceToken: `store-device-${Date.now()}`, safetyAcknowledged: true }) });
        assert.equal(selfClaim.status, 403);
        assert.equal(selfClaim.body.code, 'PARTNER_CANNOT_RESERVE');

        const buyerDevice = `buyer-device-${Date.now()}`;
        const claim = await requestJson('/api/claims', { method: 'POST', ip: '203.0.113.41', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty: 1, buyerName: 'Real Buyer', phone: '09170000002', deviceToken: buyerDevice, safetyAcknowledged: true }) });
        assert.equal(claim.status, 201);
        const code = claim.body.data.claim.qrToken;

        const queue = await requestJson('/api/claims/merchant-active', { headers: { authorization: `Bearer ${merchant.token}` }, ip: '203.0.113.42' });
        assert.equal(queue.status, 200);
        assert.equal(queue.body.data.claims.length, 1);
        assert.equal(queue.body.data.claims[0].qrToken, undefined, 'the store queue must not reveal the pickup code');
        assert.ok(queue.body.data.claims[0].pickupCodeHint.endsWith(code.slice(-2)));

        const verified = await requestJson(`/api/claims/${code}/verify`, { method: 'PATCH', headers: { authorization: `Bearer ${merchant.token}` }, ip: '203.0.113.42' });
        assert.equal(verified.status, 200);
        assert.deepEqual((await Claim.findById(claim.body.data.claim.id).lean()).riskFlags, [], 'a handoff on a different network is not flagged');

        const history = await requestJson('/api/claims/merchant-history', { headers: { authorization: `Bearer ${merchant.token}` }, ip: '203.0.113.42' });
        assert.ok(history.body.data.claims.every((row) => row.qrToken === undefined));

        const storeReview = await requestJson(`/api/claims/${code}/review`, { method: 'POST', ip: '203.0.113.42', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rating: 5 }) });
        assert.equal(storeReview.status, 400);
        const otherDeviceReview = await requestJson(`/api/claims/${code}/review`, { method: 'POST', ip: '203.0.113.42', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rating: 5, deviceToken: `another-device-${Date.now()}` }) });
        assert.equal(otherDeviceReview.status, 404);
        const buyerReview = await requestJson(`/api/claims/${code}/review`, { method: 'POST', ip: '203.0.113.41', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rating: 4, deviceToken: buyerDevice }) });
        assert.equal(buyerReview.status, 201);
      });

      await t.test('handoffs verified from the reserving network are flagged and excluded from recognition', async () => {
        const merchant = await createMerchant('same-network');
        const batch = await createBatch(merchant.user, 'same network batch', 2);
        const claim = await guestClaim(batch._id, 300, '203.0.113.43');
        assert.equal(claim.status, 201);
        const verified = await requestJson(`/api/claims/${claim.body.data.claim.qrToken}/verify`, { method: 'PATCH', headers: { authorization: `Bearer ${merchant.token}` }, ip: '203.0.113.43' });
        assert.equal(verified.status, 200);
        const entry = await ImpactEntry.findOne({ claimId: claim.body.data.claim.id }).lean();
        assert.deepEqual(entry.riskFlags, ['same_network_as_store']);
        const impact = await requestJson('/api/claims/merchant-impact', { headers: { authorization: `Bearer ${merchant.token}` }, ip: '203.0.113.43' });
        assert.equal(impact.body.data.completedRescues, 0);
        assert.equal(impact.body.data.pendingReviewRescues, 1);
      });

      await t.test('pickup passes end at the batch cutoff and very late reservations are refused', async () => {
        const merchant = await createMerchant('cutoff');
        const closingSoon = await createBatch(merchant.user, 'closing soon', 2);
        const cutoff = new Date(Date.now() + 20 * 60 * 1000);
        await Batch.updateOne({ _id: closingSoon._id }, { $set: { expiresAt: cutoff } });
        const claim = await guestClaim(closingSoon._id, 310, '203.0.113.44');
        assert.equal(claim.status, 201);
        assert.ok(new Date(claim.body.data.claim.pickupDeadline).getTime() <= cutoff.getTime(), 'the pass must not outlive the batch cutoff');

        const almostClosed = await createBatch(merchant.user, 'almost closed', 2);
        await Batch.updateOne({ _id: almostClosed._id }, { $set: { expiresAt: new Date(Date.now() + 3 * 60 * 1000) } });
        const late = await guestClaim(almostClosed._id, 311, '203.0.113.45');
        assert.equal(late.status, 410);
        assert.equal(late.body.code, 'PICKUP_WINDOW_TOO_SHORT');
      });

      await t.test('guest holds are capped per network and per batch', async () => {
        const merchant = await createMerchant('holds');
        const batch = await createBatch(merchant.user, 'network cap', 20);
        assert.equal((await guestClaim(batch._id, 320, '203.0.113.46')).status, 201);
        assert.equal((await guestClaim(batch._id, 321, '203.0.113.46')).status, 201);
        const third = await guestClaim(batch._id, 322, '203.0.113.46');
        assert.equal(third.status, 429);
        assert.equal(third.body.code, 'NETWORK_HOLD_LIMIT');

        const small = await createBatch(merchant.user, 'batch cap', 10);
        const claimQty = (index, qty, ip) => requestJson('/api/claims', { method: 'POST', ip, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batchId: small._id.toString(), qty, buyerName: `Hold Buyer ${index}`, phone: `0918${String(2000000 + index).padStart(7, '0')}`, deviceToken: `hold-device-${Date.now()}-${index}`, safetyAcknowledged: true }) });
        assert.equal((await claimQty(330, 5, '203.0.113.47')).status, 201);
        const overCap = await claimQty(331, 2, '203.0.113.48');
        assert.equal(overCap.status, 409, 'guests may hold at most 60% of a 10-pack batch (6 packs)');
        assert.equal(overCap.body.code, 'GUEST_HOLD_LIMIT');
        assert.equal((await claimQty(332, 1, '203.0.113.49')).status, 201);
      });

      await t.test('only buyers who collected the food raise verified strikes, and hiding recalls waiting passes', async () => {
        const merchant = await createMerchant('strikes');
        const batch = await createBatch(merchant.user, 'strike batch', 5);
        const devices = [`strike-a-${Date.now()}`, `strike-b-${Date.now()}`, `strike-c-${Date.now()}`];
        const claims = [];
        for (const [index, deviceToken] of devices.entries()) {
          const response = await requestJson('/api/claims', { method: 'POST', ip: `203.0.113.${60 + index}`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty: 1, buyerName: `Strike Buyer ${index}`, phone: `0919${String(3000000 + index).padStart(7, '0')}`, deviceToken, safetyAcknowledged: true }) });
          assert.equal(response.status, 201);
          claims.push(response.body.data.claim);
        }
        for (const claim of claims.slice(0, 2)) {
          const verified = await requestJson(`/api/claims/${claim.qrToken}/verify`, { method: 'PATCH', headers: { authorization: `Bearer ${merchant.token}` }, ip: '203.0.113.70' });
          assert.equal(verified.status, 200);
        }
        const pendingReporter = await requestJson(`/api/batches/${batch._id}/report`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: devices[2], reason: 'spoilage' }), ip: '203.0.113.71' });
        assert.equal(pendingReporter.body.data.verifiedClaimer, false, 'a reservation that was never collected does not count');
        const first = await requestJson(`/api/batches/${batch._id}/report`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: devices[0], reason: 'spoilage' }), ip: '203.0.113.72' });
        assert.equal(first.body.data.verifiedClaimer, true);
        assert.equal(first.body.data.hidden, false);
        const second = await requestJson(`/api/batches/${batch._id}/report`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: devices[1], reason: 'spoilage' }), ip: '203.0.113.73' });
        assert.equal(second.body.data.hidden, true);
        assert.equal((await Claim.findById(claims[2].id)).status, 'recalled', 'hidden food must not be handed over');
        const lateScan = await requestJson(`/api/claims/${claims[2].qrToken}/verify`, { method: 'PATCH', headers: { authorization: `Bearer ${merchant.token}` }, ip: '203.0.113.70' });
        assert.equal(lateScan.status, 409);
      });

      await t.test('verified store name is locked but pickup details stay editable', async () => {
        const merchant = await createMerchant('identity');
        const rename = await requestJson('/api/merchants/profile', { method: 'PATCH', ip: '203.0.113.80', headers: { authorization: `Bearer ${merchant.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ storeName: 'A Completely Different Store' }) });
        assert.equal(rename.status, 409);
        assert.equal(rename.body.code, 'IDENTITY_LOCKED');
        const details = await requestJson('/api/merchants/profile', { method: 'PATCH', ip: '203.0.113.80', headers: { authorization: `Bearer ${merchant.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ pickupInstructions: 'Use the side counter' }) });
        assert.equal(details.status, 200);
      });

      await t.test('admin decisions are audited and NGO recognition counts only the NGO account', async () => {
        const admin = await User.create({ role: 'admin', name: 'Integration Provincial Admin', email: `admin-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, address: 'Integration admin office, Iloilo', location: { type: 'Point', coordinates: [122.56, 10.72] }, assignedMunicipality: 'ALL', verified: true, verificationStatus: 'verified' });
        createdUserIds.push(admin._id);
        const ngo = await User.create({ role: 'ngo', name: 'No Phone NGO', email: `ngo-nophone-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, organizationName: 'No Phone Pantry', address: 'Integration NGO location, Iloilo City', location: { type: 'Point', coordinates: [122.56, 10.72] }, verificationStatus: 'pending', verified: false, verificationDocDataUrl: 'data:image/png;base64,AA==' });
        createdUserIds.push(ngo._id);
        const adminAuth = { authorization: `Bearer ${signAccessToken(admin)}`, 'content-type': 'application/json' };
        const approve = await requestJson(`/api/admin/verifications/${ngo._id}`, { method: 'PATCH', ip: '203.0.113.90', headers: adminAuth, body: JSON.stringify({ decision: 'approve' }) });
        assert.equal(approve.status, 200);
        assert.ok(await AdminAuditLog.findOne({ actorId: admin._id, action: 'partner_approved', targetId: ngo._id }), 'approvals must be in the admin audit trail');
        const certify = await requestJson(`/api/admin/leaderboard/${ngo._id}/certification`, { method: 'PATCH', ip: '203.0.113.90', headers: adminAuth, body: JSON.stringify({ certified: true }) });
        assert.equal(certify.status, 409, 'an NGO with no pickups of its own must not be certified');
        const auditLog = await requestJson('/api/admin/audit-log', { headers: adminAuth, ip: '203.0.113.90' });
        assert.equal(auditLog.status, 200);
        assert.ok(auditLog.body.data.entries.some((entry) => entry.action === 'partner_approved'));
      });

      await t.test('admins add teammates with their own accounts, who set their own password with the admin code', async () => {
        const lead = await User.create({ role: 'admin', name: 'Integration Team Lead', email: `lead-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, address: 'Admin office, Iloilo', location: { type: 'Point', coordinates: [122.56, 10.72] }, assignedMunicipality: 'ALL', verified: true, verificationStatus: 'verified' });
        createdUserIds.push(lead._id);
        const leadAuth = { authorization: `Bearer ${signAccessToken(lead)}`, 'content-type': 'application/json' };
        const email = `teammate-${Date.now()}@test.invalid`;
        const invite = await requestJson('/api/admin/team', { method: 'POST', ip: '203.0.113.91', headers: leadAuth, body: JSON.stringify({ name: 'Integration Teammate', email }) });
        assert.equal(invite.status, 201);
        const teammate = await User.findOne({ email });
        createdUserIds.push(teammate._id);
        assert.equal(teammate.verificationStatus, 'pending');
        assert.equal(String(teammate.invitedBy), String(lead._id));
        assert.ok(await AdminAuditLog.findOne({ actorId: lead._id, action: 'admin_invited', targetId: teammate._id }), 'adding an admin is audited');
        const token = new URL(invite.body.data.inviteUrl).searchParams.get('token');
        const preview = await requestJson(`/api/auth/admin-invite/${token}`, { ip: '203.0.113.92' });
        assert.equal(preview.status, 200);
        assert.equal(preview.body.data.email, email);
        const noCode = await requestJson('/api/auth/admin-activate', { method: 'POST', ip: '203.0.113.92', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, password: 'Teammate-Password-1', adminCode: 'wrong' }) });
        assert.equal(noCode.status, 401, 'a forwarded link alone is not enough');
        const activation = await requestJson('/api/auth/admin-activate', { method: 'POST', ip: '203.0.113.92', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, password: 'Teammate-Password-1', adminCode: process.env.ADMIN_ACCESS_CODE || 'SALBARKAIN_2026' }) });
        assert.equal(activation.status, 200);
        assert.ok(await AuthLog.findOne({ event: 'admin_activated', userId: teammate._id }), 'activations must not be silently dropped from the log');
        const reuse = await requestJson('/api/auth/admin-activate', { method: 'POST', ip: '203.0.113.93', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, password: 'Another-Password-1', adminCode: 'SALBARKAIN_2026' }) });
        assert.equal(reuse.status, 410, 'the link works once');
        const signIn = await requestJson('/api/auth/admin-login', { method: 'POST', ip: '203.0.113.94', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Teammate-Password-1', adminCode: process.env.ADMIN_ACCESS_CODE || 'SALBARKAIN_2026' }) });
        assert.equal(signIn.status, 200);
        const self = await requestJson(`/api/admin/team/${lead._id}`, { method: 'PATCH', ip: '203.0.113.91', headers: leadAuth, body: JSON.stringify({ status: 'suspended' }) });
        assert.equal(self.status, 409, 'no one removes their own access');
        const remove = await requestJson(`/api/admin/team/${teammate._id}`, { method: 'PATCH', ip: '203.0.113.91', headers: leadAuth, body: JSON.stringify({ status: 'suspended', reason: 'Integration test' }) });
        assert.equal(remove.status, 200);
        const afterRemoval = await requestJson('/api/admin/overview', { ip: '203.0.113.94', headers: { authorization: `Bearer ${signIn.body.data.token}` } });
        assert.ok([401, 403].includes(afterRemoval.status), 'a removed admin loses access straight away');
        const log = await requestJson(`/api/admin/audit-log?actor=${lead._id}`, { ip: '203.0.113.91', headers: leadAuth });
        assert.ok(log.body.data.entries.some((entry) => entry.action === 'admin_access_changed'));
        const tooShort = await requestJson('/api/admin/team/me', { method: 'PATCH', ip: '203.0.113.91', headers: leadAuth, body: JSON.stringify({ name: 'A' }) });
        assert.equal(tooShort.status, 400);
        const rename = await requestJson('/api/admin/team/me', { method: 'PATCH', ip: '203.0.113.91', headers: leadAuth, body: JSON.stringify({ name: '  Integration   Admin ' }) });
        assert.equal(rename.status, 200);
        assert.equal(rename.body.data.name, 'Integration Admin');
        const renamedLog = await requestJson(`/api/admin/audit-log?actor=${lead._id}`, { ip: '203.0.113.91', headers: leadAuth });
        assert.ok(renamedLog.body.data.entries.every((entry) => entry.actorName === 'Integration Admin'), 'older entries show the admin under their current name');
      });

      await t.test('stores edit a live listing without dropping packs already reserved', async () => {
        const merchant = await createMerchant('edit-live');
        const batch = await createBatch(merchant.user, 'edit live', 10);
        assert.equal((await guestClaim(batch._id, 40, '203.0.113.95')).status, 201);
        const auth = { authorization: `Bearer ${merchant.token}`, 'content-type': 'application/json' };
        const tooFew = await requestJson(`/api/batches/${batch._id}`, { method: 'PATCH', ip: '203.0.113.95', headers: auth, body: JSON.stringify({ quantity: 0 }) });
        assert.equal(tooFew.status, 400);
        const edit = await requestJson(`/api/batches/${batch._id}`, { method: 'PATCH', ip: '203.0.113.95', headers: auth, body: JSON.stringify({ quantity: 25, maxPerBuyer: 15, price: 8 }) });
        assert.equal(edit.status, 200);
        const saved = await Batch.findById(batch._id).lean();
        assert.equal(saved.remainingQty, 24, 'the 1 reserved pack stays reserved');
        assert.equal(saved.maxPerBuyer, 15);
        const other = await createMerchant('edit-other');
        const notMine = await requestJson(`/api/batches/${batch._id}`, { method: 'PATCH', ip: '203.0.113.95', headers: { authorization: `Bearer ${other.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ price: 1 }) });
        assert.equal(notMine.status, 404, 'stores cannot edit each other\'s listings');
        const analytics = await requestJson('/api/merchants/analytics?weeks=4', { ip: '203.0.113.95', headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(analytics.status, 200);
        assert.equal(analytics.body.data.weeks.length, 4);
        assert.equal(analytics.body.data.weeks.at(-1).posted, 25, 'posted counts the listing at its current size');
        assert.equal(analytics.body.data.weeks.at(-1).reserved, 1);
      });

      await t.test('a new post alerts buyers once per store, and alert settings are per account', async () => {
        const buyer = await User.create({ role: 'user', name: 'Alert Buyer', email: `alert-buyer-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
        const quiet = await User.create({ role: 'user', name: 'Quiet Buyer', email: `quiet-buyer-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified', newListingAlerts: false });
        createdUserIds.push(buyer._id, quiet._id);
        const { announceNewListing } = require('../utils/listingAlerts');
        const merchant = await createMerchant('alerts');
        const first = await createBatch(merchant.user, 'alert one', 5);
        const second = await createBatch(merchant.user, 'alert two', 5);
        await announceNewListing(first.toObject(), merchant.user);
        await announceNewListing(second.toObject(), merchant.user);
        const rows = await Notification.find({ userId: buyer._id, type: 'new_listing', merchantId: merchant.user._id }).lean();
        assert.equal(rows.length, 1, 'two posts collapse into one notification');
        assert.equal(rows[0].count, 2);
        assert.equal(String(rows[0].batchId), String(second._id));
        assert.equal(await Notification.countDocuments({ userId: quiet._id, type: 'new_listing' }), 0, 'people who turned alerts off are not notified');
        const buyerAuth = { authorization: `Bearer ${signAccessToken(buyer)}`, 'content-type': 'application/json' };
        const settings = await requestJson('/api/push/settings', { ip: '203.0.113.96', headers: buyerAuth });
        assert.equal(settings.status, 200);
        assert.equal(settings.body.data.newListingAlerts, true);
        assert.ok(settings.body.data.publicKey, 'phone alerts work without keys in the environment (the server keeps its own pair)');
        assert.equal(JSON.stringify(settings.body).includes('privateKey'), false);
        const off = await requestJson('/api/push/preferences', { method: 'PATCH', ip: '203.0.113.96', headers: buyerAuth, body: JSON.stringify({ newListingAlerts: false }) });
        assert.equal(off.status, 200);
        assert.equal((await User.findById(buyer._id).lean()).newListingAlerts, false);
        const badSubscription = await requestJson('/api/push/subscribe', { method: 'POST', ip: '203.0.113.96', headers: buyerAuth, body: JSON.stringify({ subscription: { endpoint: 'http://not-secure.example' } }) });
        assert.ok([400, 503].includes(badSubscription.status));
      });

      await t.test('stores can donate remaining packs directly to one verified NGO', async () => {
        const merchant = await createMerchant('direct-donation');
        const makeNgo = async (tag) => {
          const ngo = await User.create({ role: 'ngo', name: `Donation NGO ${tag}`, email: `donation-ngo-${tag}-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, organizationName: `Donation Pantry ${tag}`, address: 'Integration NGO location, Iloilo City', location: { type: 'Point', coordinates: [122.56, 10.72] }, verified: true, verificationStatus: 'verified' });
          createdUserIds.push(ngo._id);
          return { user: ngo, token: signAccessToken(ngo) };
        };
        const chosen = await makeNgo('chosen'); const other = await makeNgo('other');
        const directory = await requestJson('/api/merchants/ngos', { headers: { authorization: `Bearer ${merchant.token}` }, ip: '203.0.113.100' });
        assert.equal(directory.status, 200);
        assert.ok(directory.body.data.ngos.some((ngo) => ngo.id === String(chosen.user._id)));

        const batch = await createBatch(merchant.user, 'donate remaining', 6);
        const donate = await requestJson(`/api/batches/${batch._id}/donate`, { method: 'POST', ip: '203.0.113.100', headers: { authorization: `Bearer ${merchant.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ngoId: String(chosen.user._id) }) });
        assert.equal(donate.status, 200);
        const donated = await Batch.findById(batch._id).lean();
        assert.equal(donated.isDonationOnly, true);
        assert.equal(donated.price, 0);
        assert.equal(String(donated.reservedForNgoId), String(chosen.user._id));

        const ngoClaim = (ngo, ip) => requestJson('/api/claims', { method: 'POST', ip, headers: { authorization: `Bearer ${ngo.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty: 2, buyerName: 'Pantry volunteer', phone: '09175550000', deviceToken: `ngo-device-${Date.now()}-${ip}`, safetyAcknowledged: true }) });
        const otherNgo = await ngoClaim(other, '203.0.113.101');
        assert.equal(otherNgo.status, 403);
        assert.equal(otherNgo.body.code, 'RESERVED_FOR_NGO');
        const guest = await guestClaim(batch._id, 400, '203.0.113.102');
        assert.equal(guest.status, 403);
        const publicList = await requestJson('/api/batches?limit=100', { ip: '203.0.113.105' });
        assert.ok(!publicList.body.data.batches.some((listed) => listed._id === batch._id.toString()), 'a donated batch leaves the public marketplace');
        const chosenNgo = await ngoClaim(chosen, '203.0.113.103');
        assert.equal(chosenNgo.status, 201);
        assert.equal(chosenNgo.body.data.claim.totalPrice, 0);

        const second = await createBatch(merchant.user, 'declined donation', 4);
        await requestJson(`/api/batches/${second._id}/donate`, { method: 'POST', ip: '203.0.113.100', headers: { authorization: `Bearer ${merchant.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ ngoId: String(chosen.user._id) }) });
        const decline = await requestJson(`/api/batches/${second._id}/decline-donation`, { method: 'POST', ip: '203.0.113.103', headers: { authorization: `Bearer ${chosen.token}` } });
        assert.equal(decline.status, 200);
        const afterDecline = await requestJson('/api/claims', { method: 'POST', ip: '203.0.113.104', headers: { authorization: `Bearer ${other.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ batchId: second._id.toString(), qty: 1, buyerName: 'Other pantry', phone: '09175550001', deviceToken: `ngo-device-other-${Date.now()}`, safetyAcknowledged: true }) });
        assert.equal(afterDecline.status, 201, 'a declined donation opens to every verified NGO');
      });

      await t.test('a store can remove its own live batch, which cancels waiting pickup passes', async () => {
        const merchant = await createMerchant('remove-owner');
        const stranger = await createMerchant('remove-stranger');
        const batch = await createBatch(merchant.user, 'remove me', 5);
        const reserved = await guestClaim(batch._id, 501, '203.0.113.190');
        assert.equal(reserved.status, 201);

        const removeAs = (who, id = batch._id) => requestJson(`/api/batches/${id}`, { method: 'DELETE', ip: '203.0.113.191', headers: { authorization: `Bearer ${who.token}` } });
        const notMine = await removeAs(stranger);
        assert.equal(notMine.status, 404, 'another store cannot remove this batch');
        assert.equal((await Batch.findById(batch._id).lean()).status, 'active');
        const guestDelete = await requestJson(`/api/batches/${batch._id}`, { method: 'DELETE', ip: '203.0.113.192' });
        assert.equal(guestDelete.status, 401);

        const removed = await removeAs(merchant);
        assert.equal(removed.status, 200);
        assert.equal(removed.body.data.cancelledPasses, 1);
        const stored = await Batch.findById(batch._id).lean();
        assert.equal(stored.status, 'withdrawn');
        assert.ok(stored.withdrawnAt);
        assert.equal((await Claim.findOne({ batchId: batch._id }).lean()).status, 'recalled', 'the waiting pickup pass is cancelled');

        const publicList = await requestJson('/api/batches?limit=100', { ip: '203.0.113.193' });
        assert.ok(!publicList.body.data.batches.some((listed) => listed._id === batch._id.toString()), 'a removed batch leaves the marketplace');
        const lateClaim = await guestClaim(batch._id, 502, '203.0.113.194');
        assert.equal(lateClaim.status, 409);
        const again = await removeAs(merchant);
        assert.equal(again.status, 409);
        assert.equal(again.body.code, 'BATCH_NOT_REMOVABLE');
      });

      await t.test('stores choose pay-at-store or online payment; the QR only reaches a buyer who reserved', async () => {
        const merchant = await createMerchant('payment');
        const qrUrl = 'https://res.cloudinary.com/demo/image/upload/v1/salbarkain/payment-qr/test.png';
        await User.updateOne({ _id: merchant.user._id }, { $set: { paymentSettings: { payAtStore: false, payOnline: true, provider: 'GCash', accountName: 'Test Store', accountNumber: '0917 000 0000', qrUrl } } });
        const batch = await createBatch(merchant.user, 'payment test', 6);
        const claimWith = (paymentMethod, index, ip) => requestJson('/api/claims', { ip, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty: 1, buyerName: `Pay Buyer ${index}`, phone: `0917${String(2000000 + index).padStart(7, '0')}`, deviceToken: `pay-device-${Date.now()}-${index}`, safetyAcknowledged: true, ...(paymentMethod ? { paymentMethod } : {}), ...(paymentMethod === 'online' && index !== 600 ? { refundPolicyAccepted: true } : {}) }) });

        const listing = await requestJson('/api/batches?limit=100', { ip: '203.0.113.200' });
        const listed = listing.body.data.batches.find((row) => row._id === batch._id.toString());
        assert.deepEqual(listed.merchantId.paymentOptions, { payAtStore: false, payOnline: true, provider: 'GCash' });
        assert.ok(!JSON.stringify(listing.body).includes(qrUrl), 'the marketplace never shows the payment QR');

        const atStore = await claimWith('store', 601, '203.0.113.201');
        assert.equal(atStore.status, 400);
        assert.equal(atStore.body.code, 'PAYMENT_METHOD_UNAVAILABLE');
        const bogus = await claimWith('crypto', 602, '203.0.113.202');
        assert.equal(bogus.status, 400);
        assert.equal(bogus.body.code, 'INVALID_PAYMENT_METHOD');
        const noPolicy = await claimWith('online', 600, '203.0.113.212');
        assert.equal(noPolicy.status, 400);
        assert.equal(noPolicy.body.code, 'REFUND_POLICY_REQUIRED', 'paying online needs the no-refund acknowledgement');
        const online = await claimWith('online', 603, '203.0.113.203');
        assert.equal(online.status, 201);
        assert.equal(online.body.data.claim.paymentMethod, 'online');
        assert.equal(online.body.data.claim.payment.qrUrl, qrUrl);
        assert.equal(online.body.data.claim.payment.accountName, 'Test Store');
        assert.equal((await Claim.findById(online.body.data.claim.id).lean()).paymentMethod, 'online');
        const preview = await requestJson(`/api/claims/${online.body.data.claim.qrToken}/preview`, { ip: '203.0.113.204', headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(preview.body.data.claim.paymentMethod, 'online', 'the store sees the buyer chose to pay online');
        assert.equal(online.body.data.claim.paymentStatus, 'awaiting_proof');
        assert.ok(new Date(online.body.data.claim.pickupDeadline).getTime() - Date.now() <= 15 * 60 * 1000 + 5000, 'an unpaid online hold lasts only the payment window');
        const tooEarly = await requestJson(`/api/claims/${online.body.data.claim.qrToken}/verify`, { method: 'PATCH', ip: '203.0.113.206', headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(tooEarly.status, 409);
        assert.equal(tooEarly.body.code, 'PAYMENT_PROOF_REQUIRED', 'the pickup code alone cannot complete an unpaid online reservation');
        const proofForm = (deviceToken) => { const form = new FormData(); form.append('deviceToken', deviceToken); form.append('reference', '1029 384 756'); form.append('proof', new Blob([Buffer.from('/9j/4AAQSkZJRgABAQ', 'base64')], { type: 'image/jpeg' }), 'receipt.jpg'); return form; };
        const postProof = (deviceToken) => fetch(`${base}/api/claims/${online.body.data.claim.qrToken}/payment-proof`, { method: 'POST', headers: ipHeader('203.0.113.207'), body: proofForm(deviceToken) }).then(async (response) => ({ status: response.status, body: await response.json() }));
        const stranger = await postProof('someone-else-device-0000001');
        assert.equal(stranger.status, 404, 'only the device that reserved can upload the proof');
        const onlineDevice = JSON.parse(JSON.stringify((await Claim.findById(online.body.data.claim.id).select('+deviceToken').lean()).deviceToken));
        const proof = await postProof(onlineDevice);
        assert.equal(proof.status, 200);
        assert.equal(proof.body.data.paymentStatus, 'proof_submitted');
        const withProof = await requestJson(`/api/claims/${online.body.data.claim.qrToken}/preview`, { ip: '203.0.113.208', headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(withProof.body.data.claim.paymentReference, '1029 384 756');
        assert.ok(withProof.body.data.claim.paymentProofUrl, 'the store can open the receipt');
        const storeAuth = { authorization: `Bearer ${merchant.token}`, 'content-type': 'application/json' };
        const payments = await requestJson('/api/claims/merchant-payments', { ip: '203.0.113.213', headers: storeAuth });
        const record = payments.body.data.payments.find((row) => row.id === online.body.data.claim.id);
        assert.ok(record?.paymentProofUrl, 'the store sees the receipt in Payments');
        const rejected = await requestJson(`/api/claims/merchant-payments/${record.id}/review`, { method: 'PATCH', ip: '203.0.113.214', headers: storeAuth, body: JSON.stringify({ decision: 'reject', note: 'No GCash payment from this name' }) });
        assert.equal(rejected.body.data.payment.paymentStatus, 'proof_rejected');
        const blocked = await requestJson(`/api/claims/${online.body.data.claim.qrToken}/verify`, { method: 'PATCH', ip: '203.0.113.215', headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(blocked.body.code, 'PAYMENT_NOT_RECEIVED');
        const buyerView = await requestJson(`/api/claims/${online.body.data.claim.qrToken}/status`, { ip: '203.0.113.216' });
        assert.equal(buyerView.body.data.paymentReviewNote, 'No GCash payment from this name', 'the buyer sees why');
        const confirmed = await requestJson(`/api/claims/merchant-payments/${record.id}/review`, { method: 'PATCH', ip: '203.0.113.217', headers: storeAuth, body: JSON.stringify({ decision: 'confirm' }) });
        assert.equal(confirmed.body.data.payment.paymentStatus, 'payment_confirmed');
        const cancelPaid = await requestJson(`/api/claims/${online.body.data.claim.qrToken}/cancel`, { method: 'PATCH', ip: '203.0.113.218', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: onlineDevice }) });
        assert.equal(cancelPaid.status, 409);
        assert.equal(cancelPaid.body.code, 'NO_REFUND_ACKNOWLEDGEMENT_REQUIRED', 'cancelling after paying needs the no-refund confirmation');
        const handover = await requestJson(`/api/claims/${online.body.data.claim.qrToken}/verify`, { method: 'PATCH', ip: '203.0.113.209', headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(handover.status, 200, 'with the payment confirmed the store can complete the pickup');

        await User.updateOne({ _id: merchant.user._id }, { $set: { 'paymentSettings.payAtStore': true, 'paymentSettings.payOnline': false } });
        const second = await createBatch(merchant.user, 'store only', 4);
        const storeDefault = await requestJson('/api/claims', { ip: '203.0.113.205', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ batchId: second._id.toString(), qty: 1, buyerName: 'Counter Buyer', phone: '09172000604', deviceToken: `pay-device-${Date.now()}-604`, safetyAcknowledged: true }) });
        assert.equal(storeDefault.status, 201);
        assert.equal(storeDefault.body.data.claim.paymentMethod, 'store');
        assert.equal(storeDefault.body.data.claim.payment, undefined, 'no QR for a pay-at-store reservation');
      });

      await t.test('NGOs edit their profile and map pin; name and municipality lock after verification', async () => {
        const ngo = await User.create({ role: 'ngo', name: 'Profile Contact', email: `ngo-profile-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, organizationName: 'Profile Pantry', address: 'Integration NGO location, Iloilo City', municipality: 'Iloilo City', barangay: 'Jaro', location: { type: 'Point', coordinates: [122.56, 10.72] }, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(ngo._id);
        const token = signAccessToken(ngo);
        const patch = (fields) => requestJson('/api/ngos/profile', { method: 'PATCH', ip: '203.0.113.210', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(fields) });
        const rename = await patch({ organizationName: 'Another Pantry' });
        assert.equal(rename.status, 409);
        assert.equal(rename.body.code, 'IDENTITY_LOCKED');
        const outside = await patch({ latitude: 14.6, longitude: 121.0 });
        assert.equal(outside.status, 400);
        const saved = await patch({ contactPerson: 'Maria Santos', barangay: 'Molo', address: 'Beside Molo Church', contactNumber: '09171234567', about: 'Nightly meals for 40 children.', latitude: 10.695, longitude: 122.545 });
        assert.equal(saved.status, 200);
        assert.equal(saved.body.data.profile.about, 'Nightly meals for 40 children.');
        const stored = await User.findById(ngo._id).lean();
        assert.deepEqual(stored.location.coordinates, [122.545, 10.695]);
        assert.equal(stored.name, 'Maria Santos');
        const merchant = await createMerchant('ngo-profile-viewer');
        const asMerchant = await requestJson('/api/ngos/profile', { ip: '203.0.113.211', headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(asMerchant.status, 403, 'only NGOs can open the NGO profile');
      });

      await t.test('pickup cutoffs cannot run past the store closing time', async () => {
        const merchant = await createMerchant('closing');
        const manila = (offsetMinutes) => { const d = new Date(Date.now() + offsetMinutes * 60000 + 8 * 3600000); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };
        await User.updateOne({ _id: merchant.user._id }, { $set: { defaultClosingTime: manila(60), defaultOpeningTime: manila(-120) } });
        const post = (expiresInMinutes) => {
          const form = new FormData();
          const fields = { itemName: 'Closing test bread', quantity: '3', price: '10', expiresAt: new Date(Date.now() + expiresInMinutes * 60000).toISOString(), safeUntil: new Date(Date.now() + (expiresInMinutes + 60) * 60000).toISOString(), storageType: 'room_temp_baked', consumeWithin: 'tonight', allergens: JSON.stringify(['None / Allergen-Free']), freshnessAttested: 'true' };
          for (const [key, value] of Object.entries(fields)) form.append(key, value);
          return fetch(`${base}/api/batches`, { method: 'POST', headers: { authorization: `Bearer ${merchant.token}`, ...ipHeader('203.0.113.110') }, body: form }).then(async (response) => ({ status: response.status, body: await response.json() }));
        };
        const tooLate = await post(180);
        assert.equal(tooLate.status, 400);
        assert.equal(tooLate.body.code, 'CUTOFF_AFTER_CLOSING');
        const inTime = await post(40);
        assert.equal(inTime.status, 201);
        createdBatchIds.push(inTime.body.data.batch.id);
        const partners = await requestJson('/api/batches/partners', { ip: '203.0.113.111' });
        const store = partners.body.data.partners.find((partner) => String(partner._id) === String(merchant.user._id));
        assert.equal(store.openNow, true);
        assert.equal(store.closingTime, manila(60));
      });

      await t.test('sign-up requires a real Iloilo municipality and admins can correct a partner location', async () => {
        const badTown = await requestJson('/api/auth/register', { method: 'POST', ip: '203.0.113.120', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'merchant', name: 'Town Test', email: `town-${Date.now()}@test.invalid`, password: 'Integration-Password-1', address: 'Somewhere in Iloilo', barangay: 'Igtuble', municipality: 'Atlantis', location: { type: 'Point', coordinates: [122.43, 10.78] }, storeName: 'Town Test Store', category: 'bakery' }) });
        assert.equal(badTown.status, 400);
        assert.equal(badTown.body.code, 'INVALID_MUNICIPALITY');

        const admin = await User.create({ role: 'admin', name: 'Integration Location Admin', email: `loc-admin-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, address: 'Admin office, Iloilo', location: { type: 'Point', coordinates: [122.56, 10.72] }, assignedMunicipality: 'ALL', verified: true, verificationStatus: 'verified' });
        createdUserIds.push(admin._id);
        const merchant = await createMerchant('wrong-town');
        await User.updateOne({ _id: merchant.user._id }, { $set: { barangay: 'Igtuble Tubungan', municipality: 'Iloilo City' } });
        const fix = await requestJson(`/api/admin/partners/${merchant.user._id}/location`, { method: 'PATCH', ip: '203.0.113.121', headers: { authorization: `Bearer ${signAccessToken(admin)}`, 'content-type': 'application/json' }, body: JSON.stringify({ municipality: 'Tubungan', barangay: 'Igtuble', address: 'Igtuble, Tubungan, Iloilo' }) });
        assert.equal(fix.status, 200);
        const fixed = await User.findById(merchant.user._id).lean();
        assert.equal(fixed.municipality, 'Tubungan');
        assert.equal(fixed.barangay, 'Igtuble');
        assert.ok(await AdminAuditLog.findOne({ actorId: admin._id, action: 'partner_location_corrected', targetId: merchant.user._id }));
      });

      await t.test('residents can register, reserve under their account, and reset a forgotten password by email code', async () => {
        const email = `resident-${Date.now()}@test.invalid`;
        const registered = await requestJson('/api/auth/register-user', { method: 'POST', ip: '203.0.113.130', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Rina Resident', email, password: 'Resident-Password-1', phone: '09171234599' }) });
        assert.equal(registered.status, 201);
        assert.equal(registered.body.data.user.role, 'user');
        const resident = await User.findOne({ email }).lean();
        createdUserIds.push(resident._id);
        const duplicate = await requestJson('/api/auth/register-user', { method: 'POST', ip: '203.0.113.130', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Copy', email, password: 'Resident-Password-1' }) });
        assert.equal(duplicate.status, 409);
        const token = registered.body.data.token;

        const merchant = await createMerchant('resident-claim');
        const batch = await createBatch(merchant.user, 'resident batch', 4);
        const claim = await requestJson('/api/claims', { method: 'POST', ip: '203.0.113.131', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ batchId: batch._id.toString(), qty: 1, buyerName: 'Rina Resident', phone: '09171234599', deviceToken: `resident-device-${Date.now()}`, safetyAcknowledged: true }) });
        assert.equal(claim.status, 201);
        assert.equal(String((await Claim.findById(claim.body.data.claim.id).lean()).claimantUserId), String(resident._id));
        const partnerOnly = await requestJson('/api/merchants/ngos', { headers: { authorization: `Bearer ${token}` }, ip: '203.0.113.131' });
        assert.equal(partnerOnly.status, 403, 'residents cannot use partner tools');

        const unknown = await requestJson('/api/auth/forgot-password', { method: 'POST', ip: '203.0.113.132', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `nobody-${Date.now()}@test.invalid` }) });
        const known = await requestJson('/api/auth/forgot-password', { method: 'POST', ip: '203.0.113.132', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
        assert.equal(unknown.status, 200);
        assert.equal(known.status, 200);
        assert.equal(unknown.body.message, known.body.message, 'the reply must not reveal whether an account exists');

        // The emailed code is random; set a known one to finish the flow in the test.
        await User.updateOne({ _id: resident._id }, { $set: { passwordResetCodeHash: await bcrypt.hash('246810', 4), passwordResetExpires: new Date(Date.now() + 5 * 60000), passwordResetAttempts: 0 } });
        const wrong = await requestJson('/api/auth/reset-password', { method: 'POST', ip: '203.0.113.133', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code: '111111', newPassword: 'Brand-New-Password-2' }) });
        assert.equal(wrong.status, 400);
        await new Promise((resolve) => setTimeout(resolve, 1100));
        const reset = await requestJson('/api/auth/reset-password', { method: 'POST', ip: '203.0.113.133', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code: '246810', newPassword: 'Brand-New-Password-2' }) });
        assert.equal(reset.status, 200);
        const mine = await requestJson('/api/impact/mine', { method: 'POST', ip: '203.0.113.134', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{}' });
        assert.equal(mine.status, 401, 'sessions from before the reset are signed out');
        const reused = await requestJson('/api/auth/reset-password', { method: 'POST', ip: '203.0.113.133', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code: '246810', newPassword: 'Another-Password-3' }) });
        assert.equal(reused.status, 400, 'a reset code works only once');
        const login = await requestJson('/api/auth/login', { method: 'POST', ip: '203.0.113.135', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Brand-New-Password-2' }) });
        assert.equal(login.status, 200);
        assert.ok(await AuthLog.findOne({ event: 'password_reset_success', userId: resident._id }));
      });

      await t.test('reserving needs an account unless guest reservations are switched on', async () => {
        const merchant = await createMerchant('account-required');
        const batch = await createBatch(merchant.user, 'account required', 3);
        process.env.ALLOW_GUEST_RESERVATIONS = 'false';
        try {
          const guest = await guestClaim(batch._id, 500, '203.0.113.140');
          assert.equal(guest.status, 401);
          assert.equal(guest.body.code, 'ACCOUNT_REQUIRED');
        } finally {
          process.env.ALLOW_GUEST_RESERVATIONS = 'true';
        }
        const allowed = await guestClaim(batch._id, 501, '203.0.113.141');
        assert.equal(allowed.status, 201);
      });

      await t.test('residents never see NGO-priority food, and every response carries the server time', async () => {
        const merchant = await createMerchant('priority-hidden');
        const open = await createBatch(merchant.user, 'open to all', 3);
        const priority = await createBatch(merchant.user, 'ngo priority', 3);
        await Batch.updateOne({ _id: priority._id }, { $set: { ngoPriorityUntil: new Date(Date.now() + 10 * 60000) } });
        const resident = await User.create({ role: 'user', name: 'Priority Resident', email: `prio-res-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(resident._id);
        const ngo = await User.create({ role: 'ngo', name: 'Priority NGO', email: `prio-ngo-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, organizationName: 'Priority Pantry', address: 'Jaro, Iloilo City', location: { type: 'Point', coordinates: [122.56, 10.72] }, municipality: 'Iloilo City', barangay: 'Jaro', verified: true, verificationStatus: 'verified' });
        createdUserIds.push(ngo._id);
        const ids = (response) => response.body.data.batches.map((batch) => String(batch._id));
        const asResident = await requestJson('/api/batches?limit=100', { ip: '203.0.113.150', headers: { authorization: `Bearer ${signAccessToken(resident)}` } });
        assert.equal(asResident.status, 200);
        assert.ok(ids(asResident).includes(String(open._id)));
        assert.ok(!ids(asResident).includes(String(priority._id)), 'residents must not receive NGO-priority batches');
        const asNgo = await requestJson('/api/batches?limit=100', { ip: '203.0.113.151', headers: { authorization: `Bearer ${signAccessToken(ngo)}` } });
        assert.ok(ids(asNgo).includes(String(priority._id)), 'verified NGOs see priority batches');
        const health = await fetch(`${base}/api/health`);
        assert.ok(Math.abs(Number(health.headers.get('x-server-time')) - Date.now()) < 60000, 'X-Server-Time header lets clients correct a wrong device clock');
      });

      await t.test('residents can edit their profile, and email or password changes need the current password', async () => {
        const email = `profile-${Date.now()}@test.invalid`;
        const resident = await User.create({ role: 'user', name: 'Profile Resident', email, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(resident._id);
        const token = signAccessToken(resident);
        const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
        const form = new FormData();
        form.append('name', 'Profile Resident Updated');
        form.append('municipality', 'Tubungan');
        form.append('barangay', 'Igtuble');
        form.append('phone', '09171234567');
        const saved = await requestJson('/api/auth/me', { method: 'PATCH', ip: '203.0.113.160', headers: { authorization: `Bearer ${token}` }, body: form });
        assert.equal(saved.status, 200);
        assert.equal(saved.body.data.user.municipality, 'Tubungan');
        assert.equal(saved.body.data.user.barangay, 'Igtuble');
        const badTown = new FormData();
        badTown.append('municipality', 'Cebu City');
        const rejected = await requestJson('/api/auth/me', { method: 'PATCH', ip: '203.0.113.160', headers: { authorization: `Bearer ${token}` }, body: badTown });
        assert.equal(rejected.status, 400);
        const merchant = await createMerchant('profile-forbidden');
        const forbidden = await requestJson('/api/auth/me', { ip: '203.0.113.160', headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(forbidden.status, 403, 'the resident profile endpoint is for residents only');

        const wrongPassword = await requestJson('/api/auth/me/email', { method: 'PATCH', ip: '203.0.113.161', headers: auth, body: JSON.stringify({ email: `new-${email}`, currentPassword: 'not-the-password' }) });
        assert.equal(wrongPassword.status, 400);
        assert.equal(wrongPassword.body.code, 'INVALID_CURRENT_PASSWORD');
        const changed = await requestJson('/api/auth/me/email', { method: 'PATCH', ip: '203.0.113.161', headers: auth, body: JSON.stringify({ email: `new-${email}`, currentPassword: testPassword }) });
        assert.equal(changed.status, 200);
        assert.equal(changed.body.data.user.email, `new-${email}`);

        await new Promise((resolve) => setTimeout(resolve, 1100));
        const password = await requestJson('/api/auth/me/password', { method: 'PATCH', ip: '203.0.113.162', headers: auth, body: JSON.stringify({ currentPassword: testPassword, newPassword: 'Profile-Password-22' }) });
        assert.equal(password.status, 200);
        const oldSession = await requestJson('/api/auth/me', { ip: '203.0.113.162', headers: { authorization: `Bearer ${token}` } });
        assert.equal(oldSession.status, 401, 'other sessions are signed out after a password change');
        const newSession = await requestJson('/api/auth/me', { ip: '203.0.113.162', headers: { authorization: `Bearer ${password.body.data.token}` } });
        assert.equal(newSession.status, 200);
      });

      await t.test('Sign in with Google creates or links residents only, and needs a verified Google email', async () => {
        const google = (payload, ip) => requestJson('/api/auth/google', { method: 'POST', ip, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credential: JSON.stringify(payload) }) });
        const stamp = Date.now();
        const fresh = await google({ sub: `g-new-${stamp}`, email: `google-new-${stamp}@test.invalid`, email_verified: true, name: 'Google Resident' }, '203.0.113.180');
        assert.equal(fresh.status, 201);
        assert.equal(fresh.body.data.user.role, 'user');
        assert.ok(fresh.body.data.token);
        const created = await User.findOne({ email: `google-new-${stamp}@test.invalid` }).lean();
        createdUserIds.push(created._id);
        assert.equal(created.googleId, `g-new-${stamp}`);
        const again = await google({ sub: `g-new-${stamp}`, email: `google-new-${stamp}@test.invalid`, email_verified: true }, '203.0.113.180');
        assert.equal(again.status, 200, 'the same Google account signs back in');

        const resident = await User.create({ role: 'user', name: 'Existing Resident', email: `google-link-${stamp}@test.invalid`, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(resident._id);
        const linked = await google({ sub: `g-link-${stamp}`, email: `google-link-${stamp}@test.invalid`, email_verified: true }, '203.0.113.181');
        assert.equal(linked.status, 200);
        assert.equal((await User.findById(resident._id).lean()).googleId, `g-link-${stamp}`);

        const merchant = await createMerchant('google-partner');
        const partner = await google({ sub: `g-partner-${stamp}`, email: merchant.user.email, email_verified: true }, '203.0.113.182');
        assert.equal(partner.status, 409, 'partner and admin accounts cannot be taken over through Google');
        const unverified = await google({ sub: `g-unverified-${stamp}`, email: `google-unverified-${stamp}@test.invalid`, email_verified: false }, '203.0.113.183');
        assert.equal(unverified.status, 401);
        const forged = await google({ bad: true }, '203.0.113.184');
        assert.equal(forged.status, 401);
      });

      await t.test('suspending needs a reason, and only suspended or rejected partners can be deleted', async () => {
        const admin = await User.create({ role: 'admin', name: 'Deletion Admin', email: `admin-del-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, address: 'Admin office, Iloilo', location: { type: 'Point', coordinates: [122.56, 10.72] }, assignedMunicipality: 'ALL', verified: true, verificationStatus: 'verified' });
        createdUserIds.push(admin._id);
        const adminAuth = { authorization: `Bearer ${signAccessToken(admin)}`, 'content-type': 'application/json' };
        const merchant = await createMerchant('to-delete');
        const noReason = await requestJson(`/api/admin/verifications/${merchant.user._id}`, { method: 'PATCH', ip: '203.0.113.170', headers: adminAuth, body: JSON.stringify({ decision: 'suspend' }) });
        assert.equal(noReason.status, 400);
        assert.equal(noReason.body.code, 'SUSPENSION_REASON_REQUIRED');
        const tooEarly = await requestJson(`/api/admin/partners/${merchant.user._id}`, { method: 'DELETE', ip: '203.0.113.170', headers: adminAuth, body: JSON.stringify({ reason: 'Closed for good' }) });
        assert.equal(tooEarly.status, 409, 'verified partners must be suspended first');
        const suspended = await requestJson(`/api/admin/verifications/${merchant.user._id}`, { method: 'PATCH', ip: '203.0.113.170', headers: adminAuth, body: JSON.stringify({ decision: 'suspend', rejectionReason: 'Repeated spoiled food reports' }) });
        assert.equal(suspended.status, 200);
        assert.equal(suspended.body.data.applicant.rejectionReason, 'Repeated spoiled food reports');
        const deleted = await requestJson(`/api/admin/partners/${merchant.user._id}`, { method: 'DELETE', ip: '203.0.113.170', headers: adminAuth, body: JSON.stringify({ reason: 'Store closed permanently' }) });
        assert.equal(deleted.status, 200);
        const after = await User.findById(merchant.user._id).lean();
        assert.equal(after.verificationStatus, 'deleted');
        assert.equal(after.storeName, 'Deleted store');
        assert.match(after.email, /^deleted-/);
        const oldToken = await requestJson('/api/merchants/profile', { ip: '203.0.113.171', headers: { authorization: `Bearer ${merchant.token}` } });
        assert.equal(oldToken.status, 401, 'a deleted account cannot keep using an old sign-in');
        const login = await requestJson('/api/auth/login', { method: 'POST', ip: '203.0.113.171', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: merchant.user.email, password: testPassword }) });
        assert.equal(login.status, 401);
        const list = await requestJson('/api/admin/verifications?status=all', { ip: '203.0.113.170', headers: adminAuth });
        assert.ok(!list.body.data.applicants.some((item) => item.id === String(merchant.user._id)), 'deleted accounts leave the admin list');
        assert.ok(await AdminAuditLog.findOne({ actorId: admin._id, action: 'partner_deleted', targetId: merchant.user._id }));
      });

      await t.test('order chat: only the store and the buyer can talk, it stays open after a paid order expires, and both get notified', async () => {
        const store = await createMerchant('chat'); const otherStore = await createMerchant('chat-other');
        const resident = await User.create({ role: 'user', name: 'Chat Resident', email: `chat-res-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
        const stranger = await User.create({ role: 'user', name: 'Chat Stranger', email: `chat-str-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(resident._id, stranger._id);
        const auth = (token) => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });
        const residentAuth = auth(signAccessToken(resident)); const storeAuth = auth(store.token);
        const batch = await createBatch(store.user, 'chat batch', 3);
        const created = await requestJson('/api/claims', { method: 'POST', ip: '203.0.113.240', headers: residentAuth, body: JSON.stringify({ batchId: batch._id.toString(), qty: 1, buyerName: 'Chat Resident', phone: '09171234588', deviceToken: `chat-device-${Date.now()}`, safetyAcknowledged: true }) });
        assert.equal(created.status, 201);
        const orderId = created.body.data.claim.id;
        assert.ok(await Notification.findOne({ userId: store.user._id, type: 'order_new', claimId: orderId }), 'the store is notified of a new reservation');

        const inbox = await requestJson('/api/messages/threads', { ip: '203.0.113.240', headers: residentAuth });
        assert.ok(inbox.body.data.threads.some((row) => row.orderId === orderId), 'the order shows in the resident inbox before anyone writes');
        const sent = await requestJson(`/api/messages/orders/${orderId}`, { method: 'POST', ip: '203.0.113.240', headers: residentAuth, body: JSON.stringify({ body: 'Running 10 minutes late, please hold it.' }) });
        assert.equal(sent.status, 201);
        const summary = await requestJson('/api/notifications/summary', { ip: '203.0.113.241', headers: storeAuth });
        assert.equal(summary.body.data.unreadMessages, 1);
        for (const [who, headers] of [['other store', auth(otherStore.token)], ['stranger', auth(signAccessToken(stranger))]]) {
          const peek = await requestJson(`/api/messages/orders/${orderId}`, { ip: '203.0.113.242', headers });
          assert.equal(peek.status, 404, `${who} cannot read the chat`);
          const post = await requestJson(`/api/messages/orders/${orderId}`, { method: 'POST', ip: '203.0.113.242', headers, body: JSON.stringify({ body: 'hi' }) });
          assert.equal(post.status, 404, `${who} cannot write in the chat`);
        }
        const anonymous = await requestJson(`/api/messages/orders/${orderId}`, { ip: '203.0.113.242' });
        assert.equal(anonymous.status, 401);

        const opened = await requestJson(`/api/messages/orders/${orderId}`, { ip: '203.0.113.241', headers: storeAuth });
        assert.equal(opened.body.data.messages[0].from, 'them');
        assert.equal(opened.body.data.order.counterpart.name, 'Chat Resident');
        assert.equal((await requestJson('/api/notifications/summary', { ip: '203.0.113.241', headers: storeAuth })).body.data.unreadMessages, 0, 'opening the chat marks it read');

        // The pickup time runs out: the portion goes back on sale but the chat stays open.
        await Claim.updateOne({ _id: orderId }, { $set: { pickupDeadline: new Date(Date.now() - 1000) } });
        await require('../utils/claimExpiry').expireClaimAndRestore(orderId);
        assert.ok(await Notification.findOne({ userId: resident._id, type: 'order_expired', claimId: orderId }), 'the buyer is told the pickup time ended');
        const late = await requestJson(`/api/messages/orders/${orderId}`, { method: 'POST', ip: '203.0.113.241', headers: storeAuth, body: JSON.stringify({ body: 'We still have one, come by before 6.' }) });
        assert.equal(late.status, 201, 'the store can still reply after the pickup expired');
        assert.ok(await Notification.findOne({ userId: resident._id, type: 'message', claimId: orderId, readAt: null }));
        await Claim.updateOne({ _id: orderId }, { $set: { pickupDeadline: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } });
        const closed = await requestJson(`/api/messages/orders/${orderId}`, { method: 'POST', ip: '203.0.113.240', headers: residentAuth, body: JSON.stringify({ body: 'hello?' }) });
        assert.equal(closed.body.code, 'CHAT_CLOSED', 'the chat closes 7 days after the order ended');

        const marked = await requestJson('/api/notifications/read', { method: 'PATCH', ip: '203.0.113.240', headers: residentAuth, body: JSON.stringify({ all: true }) });
        assert.equal(marked.status, 200);
        assert.equal(await Notification.countDocuments({ userId: resident._id, readAt: null }), 0);
      });

      await t.test('reports reach the admin team, stores agree to the guidelines, and confirmed reports pause a store at 3 and close it at 9', async () => {
        const noGuidelines = await requestJson('/api/auth/register', { method: 'POST', ip: '203.0.113.150', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'merchant', name: 'Rules Test', email: `rules-${Date.now()}@test.invalid`, password: 'Integration-Password-1', address: 'Somewhere in Iloilo', barangay: 'Igtuble', municipality: 'Tubungan', location: { type: 'Point', coordinates: [122.43, 10.78] }, storeName: 'Rules Test Store', category: 'bakery' }) });
        assert.equal(noGuidelines.status, 400);
        assert.equal(noGuidelines.body.code, 'GUIDELINES_REQUIRED');

        const admin = await User.create({ role: 'admin', name: 'Integration Reports Admin', email: `reports-admin-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, address: 'Admin office, Iloilo', location: { type: 'Point', coordinates: [122.56, 10.72] }, assignedMunicipality: 'ALL', verified: true, verificationStatus: 'verified' });
        createdUserIds.push(admin._id);
        const adminAuth = { authorization: `Bearer ${signAccessToken(admin)}`, 'content-type': 'application/json' };
        const merchant = await createMerchant('strikes');
        const merchantAuth = { authorization: `Bearer ${merchant.token}`, 'content-type': 'application/json' };
        const batch = await createBatch(merchant.user, 'strike listing', 5);

        // A buyer's report reaches the admin queue and the buyer is told it will be reviewed.
        const sent = await requestJson(`/api/batches/${batch._id}/report`, { method: 'PATCH', ip: '203.0.113.151', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: `reports-device-${Date.now()}`, reason: 'general', note: 'Store was closed at 7pm' }) });
        assert.equal(sent.status, 200);
        assert.equal(sent.body.message, 'Thank you for reporting. We will review your report as soon as possible. Sorry for the inconvenience.');
        const queue = await requestJson('/api/admin/reports?status=open', { ip: '203.0.113.152', headers: adminAuth });
        const listed = queue.body.data.reports.find((report) => report.batchId === String(batch._id));
        assert.ok(listed, 'the report is in the admin queue');
        assert.equal(listed.storeName, merchant.user.storeName);

        // A store reports an app problem and reads the team's answer.
        const problem = await requestJson('/api/reports/system', { method: 'POST', ip: '203.0.113.153', headers: merchantAuth, body: JSON.stringify({ reason: 'scanner', note: 'The QR scanner shows a black screen on my phone.' }) });
        assert.equal(problem.status, 201);
        const resolved = await requestJson(`/api/admin/reports/${problem.body.data.report.id}/decision`, { method: 'POST', ip: '203.0.113.152', headers: adminAuth, body: JSON.stringify({ decision: 'resolve', reply: 'Allow camera access in your browser settings, then reload.' }) });
        assert.equal(resolved.status, 200);
        const mine = await requestJson('/api/reports/mine', { ip: '203.0.113.153', headers: merchantAuth });
        assert.equal(mine.body.data.reports[0].reply, 'Allow camera access in your browser settings, then reload.');
        assert.equal(mine.body.data.standing.confirmedReports, 0);
        assert.equal(mine.body.data.reports[0].status, 'resolved');
        assert.equal(mine.body.data.counts.unseen, 1, 'the answer shows as new');
        assert.ok(await Notification.findOne({ userId: merchant.user._id, type: 'report_update', link: '/workspace?tab=reports' }), 'the store got a bell notice that opens My reports');
        const seen = await requestJson('/api/reports/mine/seen', { method: 'POST', ip: '203.0.113.153', headers: merchantAuth });
        assert.equal(seen.status, 200);
        const again = await requestJson('/api/reports/mine', { ip: '203.0.113.153', headers: merchantAuth });
        assert.equal(again.body.data.counts.unseen, 0, 'after opening My reports the answer is no longer new');

        // A signed-in buyer follows the listing they reported.
        const buyer = await User.create({ role: 'user', name: 'Report Follower', email: `report-follower-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(buyer._id);
        const buyerAuth = { authorization: `Bearer ${signAccessToken(buyer)}`, 'content-type': 'application/json' };
        const buyerSent = await requestJson(`/api/batches/${batch._id}/report`, { method: 'PATCH', ip: '203.0.113.154', headers: buyerAuth, body: JSON.stringify({ deviceToken: `reports-buyer-${Date.now()}`, reason: 'spoilage', note: 'Smelled sour' }) });
        assert.equal(buyerSent.status, 200);
        const buyerMine = await requestJson('/api/reports/mine', { ip: '203.0.113.154', headers: buyerAuth });
        assert.equal(buyerMine.status, 200);
        assert.equal(buyerMine.body.data.reports.length, 1);
        assert.equal(buyerMine.body.data.reports[0].status, 'open');
        assert.equal(buyerMine.body.data.reports[0].itemName, batch.itemName);
        assert.ok(await Notification.findOne({ userId: buyer._id, type: 'report_update', link: '/my-reports' }), 'the buyer got a receipt that opens My reports');
        const buyerReportId = buyerMine.body.data.reports[0].id;
        const buyerDismissed = await requestJson(`/api/admin/reports/${buyerReportId}/decision`, { method: 'POST', ip: '203.0.113.152', headers: adminAuth, body: JSON.stringify({ decision: 'dismiss', note: 'Private note for the team' }) });
        assert.equal(buyerDismissed.status, 200);
        const buyerAfter = await requestJson('/api/reports/mine', { ip: '203.0.113.154', headers: buyerAuth });
        assert.equal(buyerAfter.body.data.reports[0].status, 'dismissed');
        assert.equal(JSON.stringify(buyerAfter.body).includes('Private note for the team'), false, 'the team’s note stays private');
        // A report sent from a phone before signing in shows in My reports once the person signs in there.
        const guestDevice = `reports-guest-${Date.now()}`;
        const guestSent = await requestJson(`/api/batches/${batch._id}/report`, { method: 'PATCH', ip: '203.0.113.155', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceToken: guestDevice, reason: 'general', note: 'Closed early' }) });
        assert.equal(guestSent.status, 200);
        const laterBuyer = await User.create({ role: 'user', name: 'Signed In Later', email: `signed-in-later-${Date.now()}@test.invalid`, passwordHash: testPasswordHash, verified: true, verificationStatus: 'verified' });
        createdUserIds.push(laterBuyer._id);
        const laterAuth = { authorization: `Bearer ${signAccessToken(laterBuyer)}`, 'content-type': 'application/json' };
        const beforeLink = await requestJson('/api/reports/mine', { ip: '203.0.113.155', headers: laterAuth });
        assert.equal(beforeLink.body.data.reports.length, 0);
        const afterLink = await requestJson(`/api/reports/mine?deviceToken=${guestDevice}`, { ip: '203.0.113.155', headers: laterAuth });
        assert.equal(afterLink.body.data.reports.length, 1, 'the report from this phone now shows in My reports');
        const repeat = await requestJson(`/api/batches/${batch._id}/report`, { method: 'PATCH', ip: '203.0.113.155', headers: laterAuth, body: JSON.stringify({ deviceToken: guestDevice, reason: 'general' }) });
        assert.equal(repeat.status, 409);
        assert.equal(await Report.countDocuments({ batchId: batch._id, reporterId: laterBuyer._id }), 1, 'reporting again does not make a second report');

        const adminMine = await requestJson('/api/reports/mine', { ip: '203.0.113.152', headers: adminAuth });
        assert.equal(adminMine.status, 403);

        // "Not valid" never counts.
        const dismissed = await requestJson(`/api/admin/reports/${listed.id}/decision`, { method: 'POST', ip: '203.0.113.152', headers: adminAuth, body: JSON.stringify({ decision: 'dismiss' }) });
        assert.equal(dismissed.status, 200);
        const twice = await requestJson(`/api/admin/reports/${listed.id}/decision`, { method: 'POST', ip: '203.0.113.152', headers: adminAuth, body: JSON.stringify({ decision: 'confirm' }) });
        assert.equal(twice.status, 409, 'a report is decided once');

        const confirm = async (n) => {
          const report = await Report.create({ kind: 'listing', reason: 'spoilage', merchantId: merchant.user._id, storeName: merchant.user.storeName, batchId: batch._id, itemName: batch.itemName, reporterRole: 'guest' });
          const response = await requestJson(`/api/admin/reports/${report._id}/decision`, { method: 'POST', ip: '203.0.113.152', headers: adminAuth, body: JSON.stringify({ decision: 'confirm' }) });
          assert.equal(response.status, 200, `confirm #${n}`);
          return response.body.data.standing;
        };
        assert.equal((await confirm(1)).outcome, 'warning');
        assert.equal((await confirm(2)).outcome, 'warning');
        const third = await confirm(3);
        assert.equal(third.outcome, 'suspended');
        const paused = await User.findById(merchant.user._id).lean();
        assert.equal(paused.verificationStatus, 'suspended');
        assert.ok(Math.abs(new Date(paused.suspendedUntil).getTime() - Date.now() - 7 * 86400000) < 60000, 'paused for 7 days');
        assert.equal((await Batch.findById(batch._id).lean()).status, 'withdrawn', 'the store’s food leaves the marketplace');
        const fourth = await confirm(4);
        assert.ok(new Date(fourth.suspendedUntil).getTime() - new Date(paused.suspendedUntil).getTime() >= 7 * 86400000 - 1000, 'another 7 days after the current pause');
        for (let n = 5; n <= 8; n += 1) await confirm(n);
        assert.equal((await confirm(9)).outcome, 'closed');
        const closed = await User.findById(merchant.user._id).lean();
        assert.equal(closed.verificationStatus, 'deleted');
        assert.equal(closed.storeName, 'Deleted store');
        assert.ok(await AdminAuditLog.findOne({ actorId: admin._id, action: 'partner_auto_closed', targetId: merchant.user._id }));
        assert.ok(await AdminAuditLog.findOne({ actorId: admin._id, action: 'partner_auto_suspended', targetId: merchant.user._id }));
      });
    } finally {
      await AdminAuditLog.deleteMany({ actorId: { $in: createdUserIds } });
      const chatIds = (await Conversation.find({ merchantId: { $in: createdUserIds } }).select('_id').lean()).map((row) => row._id);
      await Message.deleteMany({ conversationId: { $in: chatIds } });
      await Conversation.deleteMany({ _id: { $in: chatIds } });
      await Notification.deleteMany({ userId: { $in: createdUserIds } });
      await Notification.deleteMany({ merchantId: { $in: createdUserIds } });
      await Report.deleteMany({ merchantId: { $in: createdUserIds } });
      await Claim.deleteMany({ merchantId: { $in: createdUserIds } });
      await ImpactEntry.deleteMany({ merchantId: { $in: createdUserIds } });
      await Batch.deleteMany({ _id: { $in: createdBatchIds } });
      await User.deleteMany({ _id: { $in: createdUserIds } });
      await new Promise((resolve) => server.close(resolve));
      await mongoose.disconnect();
    }
  });
}
