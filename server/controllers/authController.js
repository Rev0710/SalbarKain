const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { createHash } = crypto;
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const httpError = require('../utils/httpError');
const { signAccessToken, assertJwtConfigured } = require('../utils/jwt');
const { recordAuthEvent } = require('../utils/authAudit');
const cloudinary = require('../config/cloudinary');
const { uploadImageBuffer } = require('../utils/uploadImage');
const { isIloiloLocality } = require('../utils/iloiloPlaces');
const { sendMail, emailConfigured } = require('../utils/mailer');
const { CODE_TTL_MS, RESEND_COOLDOWN_MS, MAX_ATTEMPTS, newCode, hashCode, codeMatches } = require('../utils/oneTimeCode');
const normalizePhone = require('../utils/phone');

const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 72;

function publicUser(user) {
  return {
    id: user._id.toString(),
    role: user.role,
    name: user.name,
    email: user.email,
    storeName: user.storeName,
    organizationName: user.organizationName,
    phone: user.role === 'user' ? (user.phone || '') : undefined,
    verified: user.verified,
    verificationStatus: user.verified ? 'verified' : (user.verificationStatus || 'pending'),
    storefrontPhotoUrl: user.storefrontPhotoUrl,
    avatarUrl: user.role === 'user' ? (user.avatarUrl || '') : undefined,
    barangay: user.barangay || 'Unspecified',
    municipality: user.municipality || 'Unspecified',
    assignedMunicipality: user.role === 'admin' ? (user.assignedMunicipality || 'ALL') : undefined,
  };
}

function validateRegisterBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw httpError(400, 'INVALID_REQUEST', 'Provide registration details.');
  }
  const { role, name, email, password, address } = body;
  let location = body.location;
  if (typeof location === 'string') { try { location = JSON.parse(location); } catch { location = null; } }
  if (!['merchant', 'ngo'].includes(role)) {
    throw httpError(400, 'INVALID_ROLE', 'Role must be merchant or ngo.');
  }
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
    throw httpError(400, 'INVALID_NAME', 'Enter a name between 2 and 100 characters.');
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw httpError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  }
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH || Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_LENGTH) {
    throw httpError(400, 'INVALID_PASSWORD', `Password must be at least ${PASSWORD_MIN_LENGTH} characters and no more than ${PASSWORD_MAX_LENGTH} UTF-8 bytes.`);
  }
  if (typeof address !== 'string' || address.trim().length < 5 || address.trim().length > 300) {
    throw httpError(400, 'INVALID_ADDRESS', 'Enter a valid address.');
  }
  if (typeof body.barangay !== 'string' || body.barangay.trim().length < 2 || body.barangay.trim().length > 100) throw httpError(400, 'INVALID_BARANGAY', 'Enter a valid barangay.');
  if (!isIloiloLocality(body.municipality)) throw httpError(400, 'INVALID_MUNICIPALITY', 'Choose your municipality or city in Iloilo from the list.');
  if (!location || location.type !== 'Point' || !Array.isArray(location.coordinates)) {
    throw httpError(400, 'INVALID_LOCATION', 'Provide a GeoJSON Point with [longitude, latitude] coordinates.');
  }

  if (role === 'merchant') {
    if (typeof body.storeName !== 'string' || !body.storeName.trim() || body.storeName.trim().length > 120) {
      throw httpError(400, 'INVALID_STORE_NAME', 'Merchant registration requires a store name.');
    }
    if (!['bakery', 'eatery', 'grocery', 'other'].includes(body.category)) {
      throw httpError(400, 'INVALID_CATEGORY', 'Choose a valid merchant category.');
    }
    // Stores agree to the partner guidelines (food safety and the report limits) before applying.
    if (body.acceptedGuidelines !== true && body.acceptedGuidelines !== 'true') {
      throw httpError(400, 'GUIDELINES_REQUIRED', 'Read and agree to the SalbarKain partner guidelines to apply.');
    }
  } else if (typeof body.organizationName !== 'string' || !body.organizationName.trim() || body.organizationName.trim().length > 160) {
    throw httpError(400, 'INVALID_ORGANIZATION', 'NGO registration requires an organization name.');
  }

  return {
    role,
    name: name.trim(),
    email: email.trim().toLowerCase(),
    password,
    address: address.trim(),
    barangay: body.barangay.trim(),
    municipality: body.municipality.trim(),
    location,
    phone: typeof body.phone === 'string' ? body.phone.trim() : undefined,
    storeName: role === 'merchant' ? body.storeName.trim() : undefined,
    category: role === 'merchant' ? body.category : undefined,
    guidelinesAcceptedAt: role === 'merchant' ? new Date() : undefined,
    organizationName: role === 'ngo' ? body.organizationName.trim() : undefined,
  };
}

async function register(req, res) {
  let input;
  try {
    input = validateRegisterBody(req.body);
  } catch (error) {
    await recordAuthEvent(req, 'register_failure', { email: typeof req.body?.email === 'string' ? req.body.email : undefined });
    throw error;
  }
  const verificationDoc = req.files?.verificationDoc?.[0];
  if (!verificationDoc) throw httpError(400, 'VERIFICATION_DOC_REQUIRED', 'Upload a business permit or organization verification document.');
  assertJwtConfigured();
  const { password, ...userFields } = input;
  const passwordHash = await bcrypt.hash(password, 12);
  let user; let privateDoc; let storefrontUrl;
  try {
    privateDoc = await storeVerificationDocument(verificationDoc);
    if (req.files?.storefrontPhoto?.[0]) storefrontUrl = await uploadImageBuffer(req.files.storefrontPhoto[0], { folder: 'salbarkain/storefronts' });
    user = await User.create({ ...userFields, passwordHash, verificationStatus: 'pending', verified: false, ...privateDoc, storefrontPhotoUrl: storefrontUrl });
  } catch (error) {
    if (privateDoc?.verificationDocPublicId) await cloudinary.uploader.destroy(privateDoc.verificationDocPublicId, { resource_type: 'raw', type: 'private' }).catch(() => {});
    if (error.code === 11000) {
      await recordAuthEvent(req, 'register_failure', { email: input.email });
      throw httpError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists.');
    }
    throw error;
  }
  const token = signAccessToken(user);
  await recordAuthEvent(req, 'register_success', { email: user.email, userId: user._id });
  res.status(201).json({ success: true, data: { user: publicUser(user), token } });
}

async function submitVerificationUpdate(req, res) {
  const verificationDoc = req.files?.verificationDoc?.[0];
  if (!verificationDoc) throw httpError(400, 'VERIFICATION_DOC_REQUIRED', 'Upload a permit or organization verification document.');
  if (!['merchant', 'ngo'].includes(req.user.role)) throw httpError(403, 'ROLE_FORBIDDEN', 'Only merchant and NGO partners can submit verification documents.');
  let privateDoc; let storefrontUrl;
  try {
    privateDoc = await storeVerificationDocument(verificationDoc);
    if (req.files?.storefrontPhoto?.[0]) storefrontUrl = await uploadImageBuffer(req.files.storefrontPhoto[0], { folder: 'salbarkain/storefronts' });
    const user = await User.findById(req.user.id).select('+verificationDocPublicId +verificationDocDataUrl +verificationDocMimeType');
    if (!user) throw httpError(404, 'ACCOUNT_NOT_FOUND', 'Partner account was not found.');
    if (user.verificationStatus === 'verified' || user.verified) throw httpError(409, 'ALREADY_VERIFIED', 'Your partner account is already verified.');
    const oldDoc = user.verificationDocPublicId;
    user.verificationDocPublicId = privateDoc.verificationDocPublicId || undefined;
    user.verificationDocFormat = privateDoc.verificationDocFormat || undefined;
    user.verificationDocDataUrl = privateDoc.verificationDocDataUrl || '';
    user.verificationDocMimeType = privateDoc.verificationDocMimeType || '';
    if (storefrontUrl) user.storefrontPhotoUrl = storefrontUrl;
    user.verificationStatus = 'pending'; user.verified = false; user.verificationNote = undefined;
    await user.save();
    if (oldDoc) await cloudinary.uploader.destroy(oldDoc, { resource_type: 'raw', type: 'private' }).catch(() => {});
    return res.status(200).json({ success: true, data: { verificationStatus: user.verificationStatus } });
  } catch (error) {
    if (privateDoc?.verificationDocPublicId) await cloudinary.uploader.destroy(privateDoc.verificationDocPublicId, { resource_type: 'raw', type: 'private' }).catch(() => {});
    throw error;
  }
}

async function storeVerificationDocument(file) {
  const config = cloudinary.config();
  const configured = [config.cloud_name, config.api_key, config.api_secret].every((value) => typeof value === 'string' && value.trim());
  if (configured) {
    try {
      const uploaded = await uploadToCloudinary(file.buffer, { folder: 'salbar-kain/private-verification', resource_type: 'raw', type: 'private', format: file.mimetype === 'application/pdf' ? 'pdf' : file.mimetype.split('/')[1] });
      return { verificationDocPublicId: uploaded.public_id, verificationDocFormat: uploaded.format || (file.mimetype === 'application/pdf' ? 'pdf' : file.mimetype.split('/')[1]), verificationDocDataUrl: '', verificationDocMimeType: file.mimetype };
    } catch { console.warn('Private verification document is being stored in the database fallback.'); }
  }
  return { verificationDocPublicId: undefined, verificationDocFormat: undefined, verificationDocDataUrl: `data:${file.mimetype};base64,${file.buffer.toString('base64')}`, verificationDocMimeType: file.mimetype };
}

function uploadToCloudinary(buffer, options) {
  return new Promise((resolve, reject) => cloudinary.uploader.upload_stream(options, (error, result) => {
    if (error) {
      console.error('Cloudinary verification upload failed:', { httpCode: Number(error.http_code) || undefined });
      return reject(httpError(503, 'IMAGE_UPLOAD_FAILED', 'Verification document upload failed. Check the Cloudinary credentials, then try again.'));
    }
    resolve(result);
  }).end(buffer));
}

// After a failed sign-in, say how many tries are left before the 15-minute wait
// (5 failed tries per email). The count comes from the sign-in limiter.
function attemptsNote(req) {
  const left = req.rateLimit?.remaining;
  if (!Number.isFinite(left)) return '';
  if (left <= 0) return ' That was the last try. Wait 15 minutes before signing in again.';
  return ` ${left} ${left === 1 ? 'try' : 'tries'} left before a 15-minute wait.`;
}

async function login(req, res) {
  const body = req.body;
  if (!body || typeof body.email !== 'string' || typeof body.password !== 'string') {
    await recordAuthEvent(req, 'login_failure', { email: typeof body?.email === 'string' ? body.email : undefined });
    throw httpError(400, 'INVALID_CREDENTIALS', 'Enter your email and password.');
  }

  const user = await User.findOne({ email: body.email.trim().toLowerCase() }).select('+passwordHash');
  const valid = user && await bcrypt.compare(body.password, user.passwordHash);
  if (!valid) {
    await recordAuthEvent(req, 'login_failure', { email: body.email });
    throw httpError(401, 'INVALID_CREDENTIALS', `Email or password is incorrect.${attemptsNote(req)}`);
  }

  // Admins have their own sign-in page that also asks for the admin code.
  if (user.role === 'admin') {
    await recordAuthEvent(req, 'login_failure', { email: user.email, userId: user._id });
    throw httpError(403, 'ADMIN_SIGN_IN_REQUIRED', 'Admin accounts sign in on the admin page. Choose "Sign in as admin" at the bottom of the home page.');
  }

  const token = signAccessToken(user);
  await recordAuthEvent(req, 'login_success', { email: user.email, userId: user._id });
  res.status(200).json({ success: true, data: { user: publicUser(user), token } });
}

// The admin code is a second factor shared with the admin team. Set
// ADMIN_ACCESS_CODE on the server to change it without a code release.
const DEFAULT_ADMIN_ACCESS_CODE = 'SALBARKAIN_2026';
function adminCodeMatches(candidate) {
  const expected = (process.env.ADMIN_ACCESS_CODE || DEFAULT_ADMIN_ACCESS_CODE).trim();
  const given = typeof candidate === 'string' ? candidate.trim() : '';
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b) && given.length > 0;
}

// Compared against when no admin matches, so a miss takes as long as a hit.
let dummyHashPromise;
function dummyPasswordHash() {
  dummyHashPromise ||= bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);
  return dummyHashPromise;
}

async function adminLogin(req, res) {
  const body = req.body;
  if (!body || typeof body.email !== 'string' || typeof body.password !== 'string' || typeof body.adminCode !== 'string') {
    await recordAuthEvent(req, 'admin_login_failure', { email: typeof body?.email === 'string' ? body.email : undefined });
    throw httpError(400, 'INVALID_CREDENTIALS', 'Enter your email, password and admin code.');
  }
  const user = await User.findOne({ email: body.email.trim().toLowerCase(), role: 'admin' }).select('+passwordHash');
  // Check the password and code together so the reply never reveals which one was wrong.
  const passwordOk = user ? await bcrypt.compare(body.password, user.passwordHash) : await bcrypt.compare(body.password, await dummyPasswordHash());
  const codeOk = adminCodeMatches(body.adminCode);
  if (!user || !passwordOk || !codeOk) {
    await recordAuthEvent(req, 'admin_login_failure', { email: body.email, userId: user?._id });
    throw httpError(401, 'INVALID_ADMIN_CREDENTIALS', `Email, password or admin code is incorrect.${attemptsNote(req)}`);
  }
  if (user.verificationStatus !== 'verified') {
    await recordAuthEvent(req, 'admin_login_failure', { email: user.email, userId: user._id });
    throw httpError(403, 'ADMIN_ACCESS_REVOKED', 'This admin account is not currently active.');
  }
  const token = signAccessToken(user);
  await User.updateOne({ _id: user._id }, { $set: { lastSignInAt: new Date() } });
  await recordAuthEvent(req, 'admin_login_success', { email: user.email, userId: user._id });
  res.status(200).json({ success: true, data: { user: publicUser(user), token } });
}

function inviteDigest(token) {
  if (typeof token !== 'string' || !/^[a-f\d]{64}$/i.test(token.trim())) throw httpError(400, 'INVALID_INVITE', 'This admin link is not valid. Ask an admin on your team for a new one.');
  return createHash('sha256').update(token.trim()).digest('hex');
}
const INVITE_GONE = 'This admin link has expired or was already used. Ask an admin on your team for a new one.';

// GET /api/auth/admin-invite/:token — who the link is for, before they set a password.
async function verifyAdminInvite(req, res) {
  const digest = inviteDigest(req.params.token);
  const user = await User.findOne({ role: 'admin', inviteTokenHash: digest, inviteExpires: { $gt: new Date() }, verificationStatus: 'pending' }).select('name email +inviteExpires').populate('invitedBy', 'name').lean();
  if (!user) throw httpError(410, 'INVITE_INVALID_OR_EXPIRED', INVITE_GONE);
  res.set('Cache-Control', 'no-store').json({ success: true, data: { name: user.name, email: user.email, invitedBy: user.invitedBy?.name || null, expiresAt: user.inviteExpires } });
}

// POST /api/auth/admin-activate { token, password, adminCode } — the new admin
// sets their own password. The admin code is required too, so a forwarded link
// alone is not enough to get in.
async function activateAdmin(req, res) {
  const digest = inviteDigest(req.body?.token);
  const password = req.body?.password;
  if (!validNewPassword(password)) throw httpError(400, 'INVALID_PASSWORD', `Password must be at least ${PASSWORD_MIN_LENGTH} characters and no more than ${PASSWORD_MAX_LENGTH} UTF-8 bytes.`);
  if (!adminCodeMatches(req.body?.adminCode)) {
    await recordAuthEvent(req, 'admin_activation_failure', {});
    throw httpError(401, 'INVALID_ADMIN_CODE', 'The admin code is incorrect. Ask your team lead for it.');
  }
  assertJwtConfigured();
  const now = new Date();
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.findOneAndUpdate(
    { role: 'admin', inviteTokenHash: digest, inviteExpires: { $gt: now }, verificationStatus: 'pending' },
    { $set: { passwordHash, verificationStatus: 'verified', verified: true, passwordChangedAt: new Date(now.getTime() - 1000), lastSignInAt: now }, $unset: { inviteTokenHash: 1, inviteExpires: 1 } },
    { new: true, runValidators: true },
  );
  if (!user) throw httpError(410, 'INVITE_INVALID_OR_EXPIRED', INVITE_GONE);
  await recordAuthEvent(req, 'admin_activated', { email: user.email, userId: user._id });
  res.status(200).json({ success: true, data: { user: publicUser(user), token: signAccessToken(user) } });
}

// Merchants, NGOs and admins change their password with a code sent to their
// email (residents use their current password on the profile page instead).
const CODE_PASSWORD_ROLES = ['merchant', 'ngo', 'admin'];

async function requestPasswordCode(req, res) {
  const user = await User.findOne({ _id: req.user.id, role: { $in: CODE_PASSWORD_ROLES } });
  if (!user) throw httpError(404, 'ACCOUNT_NOT_FOUND', 'Partner account was not found.');

  const code = newCode();
  user.passwordResetCodeHash = hashCode(user._id, code);
  user.passwordResetExpires = new Date(Date.now() + CODE_TTL_MS);
  user.passwordResetAttempts = 0;
  user.markModified('passwordResetAttempts');
  await user.save();
  try {
    await sendMail({
      to: user.email,
      subject: 'SalbarKain password change verification code',
      text: `Your SalbarKain password change code is ${code}. It expires in 5 minutes. If you did not request this, ignore this message.`,
      devPreview: `code ${code}`,
    });
  } catch (error) {
    user.passwordResetCodeHash = null;
    user.passwordResetExpires = null;
    await user.save();
    throw error;
  }
  res.status(200).json({ success: true, message: 'A 6-digit verification code was sent to your registered email.' });
}

async function confirmPasswordChange(req, res) {
  const { code, newPassword } = req.body || {};
  if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) throw httpError(400, 'INVALID_VERIFICATION_CODE', 'Enter the 6-digit code from your email.');
  if (!validNewPassword(newPassword)) {
    throw httpError(400, 'INVALID_PASSWORD', `New password must be at least ${PASSWORD_MIN_LENGTH} characters and no more than ${PASSWORD_MAX_LENGTH} UTF-8 bytes.`);
  }

  const user = await User.findOne({ _id: req.user.id, role: { $in: CODE_PASSWORD_ROLES } })
    .select('+passwordHash +passwordResetCodeHash +passwordResetExpires +passwordResetAttempts');
  if (!user) throw httpError(404, 'ACCOUNT_NOT_FOUND', 'Partner account was not found.');
  if (!user.passwordResetCodeHash || !user.passwordResetExpires || user.passwordResetExpires <= new Date()) {
    throw httpError(410, 'VERIFICATION_CODE_EXPIRED', 'The verification code has expired. Request a new code.');
  }
  if (!(await countCodeGuess(user))) {
    throw httpError(429, 'VERIFICATION_CODE_LOCKED', 'Too many wrong codes. Request a new code.');
  }
  if (!(await codeMatches(user._id, code.trim(), user.passwordResetCodeHash))) {
    await recordAuthEvent(req, 'password_change_failure', { email: user.email, userId: user._id });
    throw httpError(400, 'INVALID_VERIFICATION_CODE', 'That verification code is incorrect.');
  }

  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.passwordResetCodeHash = null;
  user.passwordResetExpires = null;
  user.passwordResetAttempts = 0;
  user.markModified('passwordResetAttempts');
  user.passwordChangedAt = new Date();
  await user.save();
  await recordAuthEvent(req, 'password_change_success', { email: user.email, userId: user._id });
  // Older sign-ins stop working after a password change, so return a fresh one.
  res.status(200).json({ success: true, message: 'Password updated securely.', data: { token: signAccessToken(user) } });
}

// ---------------------------------------------------------------------------
// Resident (buyer) accounts and password recovery for every account type.
// ---------------------------------------------------------------------------
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validNewPassword(value) {
  return typeof value === 'string' && value.length >= PASSWORD_MIN_LENGTH && Buffer.byteLength(value, 'utf8') <= PASSWORD_MAX_LENGTH;
}

// Count a code guess in the database before checking it. Reading the counter
// and adding to it later would let many guesses sent at once all pass the
// limit; this way each guess takes one of the MAX_ATTEMPTS slots, or is refused.
async function countCodeGuess(user) {
  const counted = await User.updateOne(
    { _id: user._id, passwordResetCodeHash: user.passwordResetCodeHash, passwordResetAttempts: { $not: { $gte: MAX_ATTEMPTS } } },
    { $inc: { passwordResetAttempts: 1 } },
  );
  return counted.modifiedCount === 1;
}

async function registerUser(req, res) {
  const { name, email, password, phone } = req.body || {};
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) throw httpError(400, 'INVALID_NAME', 'Enter your name (2 to 100 characters).');
  if (typeof email !== 'string' || !EMAIL_PATTERN.test(email.trim()) || email.trim().length > 254) throw httpError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  if (!validNewPassword(password)) throw httpError(400, 'INVALID_PASSWORD', `Password must be at least ${PASSWORD_MIN_LENGTH} characters and no more than ${PASSWORD_MAX_LENGTH} UTF-8 bytes.`);
  let normalizedPhone = '';
  if (phone !== undefined && phone !== '') {
    try { normalizedPhone = normalizePhone(phone); } catch { throw httpError(400, 'INVALID_PHONE', 'Enter a valid Philippine mobile number, or leave it blank.'); }
  }
  assertJwtConfigured();
  const emailValue = email.trim().toLowerCase();
  let user;
  try {
    user = await User.create({
      role: 'user', name: name.trim(), email: emailValue, passwordHash: await bcrypt.hash(password, 12),
      ...(normalizedPhone ? { phone: normalizedPhone } : {}), verified: true, verificationStatus: 'verified',
    });
  } catch (error) {
    if (error.code === 11000) {
      await recordAuthEvent(req, 'register_failure', { email: emailValue });
      throw httpError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists. Sign in or reset your password.');
    }
    throw error;
  }
  await recordAuthEvent(req, 'register_success', { email: user.email, userId: user._id });
  res.status(201).json({ success: true, data: { user: publicUser(user), token: signAccessToken(user) } });
}

// Always answers the same way whether or not the email has an account, so the
// form cannot be used to discover who is registered.
async function forgotPassword(req, res) {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!EMAIL_PATTERN.test(email)) throw httpError(400, 'INVALID_EMAIL', 'Enter the email address you signed up with.');
  // Checked before looking the account up, so this answer reveals nothing about who has an account.
  if (!emailConfigured() && process.env.NODE_ENV === 'production') {
    throw httpError(503, 'EMAIL_NOT_CONFIGURED', 'Email is not set up on this server yet. Contact the SalbarKain team.');
  }
  // The same reply for every address: whether or not an account exists, and whether or not the email sends.
  const genericReply = {
    success: true,
    message: `If an account uses this email, a 6-digit code is on its way. It expires in ${CODE_TTL_MS / 60000} minutes.`,
    data: { expiresInSeconds: CODE_TTL_MS / 1000, resendAfterSeconds: RESEND_COOLDOWN_MS / 1000 },
  };
  const user = await User.findOne({ email }).select('+passwordResetRequestedAt');
  if (!user) {
    await recordAuthEvent(req, 'password_reset_requested', { email });
    return res.json(genericReply);
  }
  if (user.passwordResetRequestedAt && Date.now() - user.passwordResetRequestedAt.getTime() < RESEND_COOLDOWN_MS) {
    return res.json(genericReply);
  }
  const code = newCode();
  const requestedAt = new Date();
  user.passwordResetCodeHash = hashCode(user._id, code);
  user.passwordResetExpires = new Date(requestedAt.getTime() + CODE_TTL_MS);
  user.passwordResetAttempts = 0;
  user.passwordResetRequestedAt = requestedAt;
  await user.save();
  await recordAuthEvent(req, 'password_reset_requested', { email: user.email, userId: user._id });
  // Answer now and send the email in the background: nobody waits on the
  // mail server, and the response time no longer hints whether the account exists.
  res.json(genericReply);
  sendMail({
    to: user.email,
    subject: 'Your SalbarKain password reset code',
    text: `Hello ${user.name},\n\nYour SalbarKain password reset code is ${code}. It expires in ${CODE_TTL_MS / 60000} minutes.\n\nIf you did not ask to reset your password, you can ignore this email; your password stays the same.`,
    devPreview: `code ${code}`,
  }).catch(async () => {
    // sendMail already logged why. Lift the resend wait so the person can try again straight away.
    await User.updateOne({ _id: user._id, passwordResetRequestedAt: requestedAt }, { $set: { passwordResetRequestedAt: null } }).catch(() => {});
  });
}

async function resetPassword(req, res) {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const { newPassword } = req.body || {};
  if (!EMAIL_PATTERN.test(email) || !/^\d{6}$/.test(code)) throw httpError(400, 'INVALID_RESET_CODE', 'Enter your email and the 6-digit code from your email.');
  if (!validNewPassword(newPassword)) throw httpError(400, 'INVALID_PASSWORD', `New password must be at least ${PASSWORD_MIN_LENGTH} characters and no more than ${PASSWORD_MAX_LENGTH} UTF-8 bytes.`);
  const invalid = () => httpError(400, 'INVALID_RESET_CODE', 'That code is wrong or has expired. Request a new code.');
  const user = await User.findOne({ email }).select('+passwordHash +passwordResetCodeHash +passwordResetExpires +passwordResetAttempts');
  if (!user || !user.passwordResetCodeHash || !user.passwordResetExpires || user.passwordResetExpires <= new Date() || user.passwordResetAttempts >= MAX_ATTEMPTS) {
    await recordAuthEvent(req, 'password_reset_failure', { email, userId: user?._id });
    throw invalid();
  }
  // Five guesses use up the code; a new one must be requested.
  if (!(await countCodeGuess(user)) || !(await codeMatches(user._id, code, user.passwordResetCodeHash))) {
    await recordAuthEvent(req, 'password_reset_failure', { email, userId: user._id });
    throw invalid();
  }
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.passwordResetCodeHash = null;
  user.passwordResetExpires = null;
  user.passwordResetAttempts = 0;
  user.markModified('passwordResetAttempts');
  user.passwordChangedAt = new Date();
  await user.save();
  await recordAuthEvent(req, 'password_reset_success', { email: user.email, userId: user._id });
  res.json({ success: true, message: 'Your password was reset. Sign in with your new password.' });
}

// ---------------------------------------------------------------------------
// Resident profile: details, photo, email and password.
// ---------------------------------------------------------------------------
async function findResident(req, extraFields = '') {
  const user = await User.findOne({ _id: req.user.id, role: 'user' }).select(extraFields);
  if (!user) throw httpError(404, 'ACCOUNT_NOT_FOUND', 'Buyer account was not found.');
  return user;
}

async function getMyProfile(req, res) {
  const user = await findResident(req);
  res.status(200).json({ success: true, data: { user: publicUser(user) } });
}

async function updateMyProfile(req, res) {
  const user = await findResident(req);
  const { name, phone, municipality, barangay, removeAvatar } = req.body || {};

  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) throw httpError(400, 'INVALID_NAME', 'Enter your name (2 to 100 characters).');
    user.name = name.trim();
  }
  if (phone !== undefined) {
    if (phone === '') user.phone = undefined;
    else {
      try { user.phone = normalizePhone(phone); } catch { throw httpError(400, 'INVALID_PHONE', 'Enter a valid Philippine mobile number, or leave it blank.'); }
    }
  }
  if (municipality !== undefined) {
    if (municipality === '') user.municipality = 'Unspecified';
    else if (typeof municipality !== 'string' || !isIloiloLocality(municipality)) throw httpError(400, 'INVALID_MUNICIPALITY', 'Choose a city or town in Iloilo.');
    else user.municipality = municipality.trim();
  }
  if (barangay !== undefined) {
    if (typeof barangay !== 'string' || barangay.trim().length > 100) throw httpError(400, 'INVALID_BARANGAY', 'Barangay must be 100 characters or fewer.');
    user.barangay = barangay.trim() || 'Unspecified';
  }
  if (req.file) {
    try { user.avatarUrl = await uploadImageBuffer(req.file, { folder: 'salbarkain/avatars' }); } catch (error) {
      if (error instanceof TypeError) throw httpError(415, 'UNSUPPORTED_IMAGE', error.message);
      throw error;
    }
  } else if (removeAvatar === 'true' || removeAvatar === true) {
    user.avatarUrl = '';
  }

  await user.save();
  await recordAuthEvent(req, 'profile_update', { email: user.email, userId: user._id });
  res.status(200).json({ success: true, message: 'Profile saved.', data: { user: publicUser(user) } });
}

async function changeMyEmail(req, res) {
  const { email, currentPassword } = req.body || {};
  if (typeof email !== 'string' || !EMAIL_PATTERN.test(email.trim()) || email.trim().length > 254) throw httpError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  if (typeof currentPassword !== 'string' || !currentPassword) throw httpError(400, 'CURRENT_PASSWORD_REQUIRED', 'Enter your current password.');
  const user = await findResident(req, '+passwordHash');
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    await recordAuthEvent(req, 'email_change_failure', { email: user.email, userId: user._id });
    throw httpError(400, 'INVALID_CURRENT_PASSWORD', 'Your current password is incorrect.');
  }
  const nextEmail = email.trim().toLowerCase();
  if (nextEmail === user.email) throw httpError(400, 'EMAIL_UNCHANGED', 'That is already your email address.');
  const previousEmail = user.email;
  user.email = nextEmail;
  try { await user.save(); } catch (error) {
    if (error.code === 11000) throw httpError(409, 'EMAIL_ALREADY_REGISTERED', 'Another account already uses this email.');
    throw error;
  }
  await recordAuthEvent(req, 'email_change_success', { email: nextEmail, userId: user._id });
  // Tell the old address, so an unexpected change is noticed. Best effort only.
  try {
    await sendMail({
      to: previousEmail,
      subject: 'Your SalbarKain email was changed',
      text: `The email on your SalbarKain account was changed to ${nextEmail}. If you did not do this, reset your password and contact the SalbarKain team.`,
    });
  } catch { /* the change itself already succeeded */ }
  res.status(200).json({ success: true, message: 'Email updated.', data: { user: publicUser(user) } });
}

async function changeMyPassword(req, res) {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || !currentPassword) throw httpError(400, 'CURRENT_PASSWORD_REQUIRED', 'Enter your current password.');
  if (!validNewPassword(newPassword)) throw httpError(400, 'INVALID_PASSWORD', `New password must be at least ${PASSWORD_MIN_LENGTH} characters and no more than ${PASSWORD_MAX_LENGTH} UTF-8 bytes.`);
  const user = await findResident(req, '+passwordHash');
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    await recordAuthEvent(req, 'password_change_failure', { email: user.email, userId: user._id });
    throw httpError(400, 'INVALID_CURRENT_PASSWORD', 'Your current password is incorrect.');
  }
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.passwordChangedAt = new Date();
  await user.save();
  await recordAuthEvent(req, 'password_change_success', { email: user.email, userId: user._id });
  // Other signed-in devices stop working; this one gets a fresh sign-in.
  res.status(200).json({ success: true, message: 'Password updated.', data: { token: signAccessToken(user) } });
}

// ---------------------------------------------------------------------------
// Sign in with Google (residents). The browser gets a signed ID token from
// Google; we check its signature, audience and expiry with Google's library.
// ---------------------------------------------------------------------------
let googleClient = null;
function googleIdClient() {
  if (!googleClient) googleClient = new OAuth2Client();
  return googleClient;
}

async function googleSignIn(req, res) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) throw httpError(503, 'GOOGLE_SIGN_IN_DISABLED', 'Sign in with Google is not set up on this server yet.');
  const credential = typeof req.body?.credential === 'string' ? req.body.credential.trim() : '';
  if (!credential || credential.length > 4096) throw httpError(400, 'INVALID_GOOGLE_CREDENTIAL', 'Google sign-in did not complete. Try again.');

  let payload;
  try {
    const ticket = await googleIdClient().verifyIdToken({ idToken: credential, audience: clientId });
    payload = ticket.getPayload();
  } catch {
    await recordAuthEvent(req, 'google_login_failure', {});
    throw httpError(401, 'INVALID_GOOGLE_CREDENTIAL', 'Google sign-in could not be verified. Try again.');
  }
  const email = typeof payload?.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!payload?.sub || !email || payload.email_verified !== true) {
    await recordAuthEvent(req, 'google_login_failure', { email });
    throw httpError(401, 'GOOGLE_EMAIL_NOT_VERIFIED', 'Your Google account email is not verified. Verify it with Google, or sign up with email and password.');
  }

  let user = await User.findOne({ googleId: payload.sub });
  let created = false;
  if (!user) {
    const existing = await User.findOne({ email });
    if (existing && existing.role !== 'user') {
      // Partner and admin accounts keep email-and-password sign-in only.
      await recordAuthEvent(req, 'google_login_failure', { email, userId: existing._id });
      throw httpError(409, 'GOOGLE_PARTNER_ACCOUNT', 'This email belongs to a partner or admin account. Sign in with your email and password.');
    }
    if (existing) {
      // Google has verified this person owns the email, so link it to their resident account.
      existing.googleId = payload.sub;
      if (!existing.avatarUrl && typeof payload.picture === 'string' && payload.picture.startsWith('https://')) existing.avatarUrl = payload.picture;
      await existing.save();
      user = existing;
    } else {
      const name = (typeof payload.name === 'string' && payload.name.trim().length >= 2 ? payload.name.trim() : email.split('@')[0]).slice(0, 100);
      // No password yet: a random one nobody knows. "Forgot password" can set a real one later.
      user = await User.create({
        role: 'user', name, email, googleId: payload.sub,
        passwordHash: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10),
        avatarUrl: typeof payload.picture === 'string' && payload.picture.startsWith('https://') ? payload.picture : '',
        verified: true, verificationStatus: 'verified',
      });
      created = true;
    }
  }
  if (user.role !== 'user' || user.verificationStatus === 'deleted') {
    await recordAuthEvent(req, 'google_login_failure', { email, userId: user._id });
    throw httpError(403, 'ACCOUNT_UNAVAILABLE', 'This account cannot sign in with Google.');
  }
  await recordAuthEvent(req, 'google_login_success', { email: user.email, userId: user._id });
  res.status(created ? 201 : 200).json({ success: true, data: { user: publicUser(user), token: signAccessToken(user), created } });
}

module.exports = { googleSignIn, getMyProfile, updateMyProfile, changeMyEmail, changeMyPassword, registerUser, forgotPassword, resetPassword, register, login, adminLogin, submitVerificationUpdate, requestPasswordCode, confirmPasswordChange, verifyAdminInvite, activateAdmin };
