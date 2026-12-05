const cloudinary = require('../config/cloudinary');
const User = require('../models/User');
const httpError = require('../utils/httpError');
const { uploadImageBuffer } = require('../utils/uploadImage');
const { invalidateBatchCache } = require('../utils/cache');
const { isWithinIloiloBounds } = require('../utils/iloiloPlaces');
const { profileFields, ILOILO_MUNICIPALITIES } = require('./merchantController');

const PROFILE_DOC_FIELDS = '+verificationDocPublicId +verificationDocFormat +verificationDocDataUrl';

function accountStatus(user) {
  if (['suspended', 'rejected'].includes(user.verificationStatus)) return user.verificationStatus;
  return user.verified ? 'verified' : (user.verificationStatus || 'pending');
}

async function loadProfile(userId) {
  const user = await User.findOne({ _id: userId, role: 'ngo' }).select(PROFILE_DOC_FIELDS).populate('verifiedBy', 'name assignedMunicipality').lean();
  if (!user) throw httpError(404, 'NGO_NOT_FOUND', 'Organization account was not found.');
  try { return profileFields(user); } catch { throw httpError(503, 'DOCUMENT_UNAVAILABLE', 'The permit link could not be created right now.'); }
}

async function getNgoProfile(req, res) {
  res.set('Cache-Control', 'no-store').json({ success: true, data: { profile: await loadProfile(req.user.id) } });
}

function textField(body, field, { min = 0, max, label }) {
  if (body[field] === undefined) return undefined;
  const value = typeof body[field] === 'string' ? body[field].trim() : null;
  if (value === null || value.length < min || value.length > max || (min > 0 && /^unspecified$/i.test(value))) {
    throw httpError(400, `INVALID_${field.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`, min > 0 ? `${label} must be ${min} to ${max} characters.` : `${label} must be ${max} characters or fewer.`);
  }
  return value;
}

// NGOs keep their own details current: contact, address, map pin, photo and a
// short line about who they serve. The organization name and municipality are
// what the admin checked against the accreditation papers, so they lock once
// the account is verified, like a store's name.
async function updateNgoProfile(req, res) {
  const user = await User.findOne({ _id: req.user.id, role: 'ngo' }).select('+storefrontPhotoPublicId');
  if (!user) throw httpError(404, 'NGO_NOT_FOUND', 'Organization account was not found.');
  const body = req.body || {};
  const identityLocked = ['verified', 'suspended'].includes(accountStatus(user));
  const update = {};

  const organizationName = textField(body, 'organizationName', { min: 2, max: 160, label: 'Organization name' });
  if (organizationName !== undefined && organizationName !== String(user.organizationName || '').trim()) {
    if (identityLocked) throw httpError(409, 'IDENTITY_LOCKED', 'Your organization name and municipality are locked after verification. Contact the SalbarKain admin team to change them.');
    update.organizationName = organizationName;
  }
  if (body.municipality !== undefined) {
    const municipality = typeof body.municipality === 'string' ? body.municipality.trim() : '';
    if (!ILOILO_MUNICIPALITIES.includes(municipality)) throw httpError(400, 'INVALID_MUNICIPALITY', 'Choose a valid Iloilo municipality or city.');
    const current = String(user.municipality || '').trim();
    if (municipality !== current) {
      if (identityLocked && ILOILO_MUNICIPALITIES.includes(current)) throw httpError(409, 'IDENTITY_LOCKED', 'Your organization name and municipality are locked after verification. Contact the SalbarKain admin team to change them.');
      update.municipality = municipality;
    }
  }

  const contactPerson = textField(body, 'contactPerson', { min: 2, max: 100, label: 'Contact person' });
  if (contactPerson !== undefined) update.name = contactPerson;
  const barangay = textField(body, 'barangay', { max: 100, label: 'Barangay' });
  if (barangay !== undefined) {
    if (/^unspecified$/i.test(barangay)) throw httpError(400, 'INVALID_BARANGAY', 'Enter a barangay name, or leave it blank.');
    update.barangay = barangay;
  }
  const address = textField(body, 'address', { min: 3, max: 300, label: 'Street or landmark address' });
  if (address !== undefined) update.address = address;
  const contactNumber = textField(body, 'contactNumber', { max: 24, label: 'Contact number' });
  if (contactNumber !== undefined) update.contactNumber = contactNumber;
  const about = textField(body, 'about', { max: 300, label: 'About your organization' });
  if (about !== undefined) update.about = about;

  // The pickup point stores use for donation drop-offs and distances.
  if (body.latitude !== undefined || body.longitude !== undefined) {
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    if (!isWithinIloiloBounds(latitude, longitude)) throw httpError(400, 'INVALID_LOCATION', 'Place the map pin inside Iloilo.');
    update.location = { type: 'Point', coordinates: [longitude, latitude] };
  }

  const oldPhotoId = user.storefrontPhotoPublicId;
  if (req.file) {
    update.storefrontPhotoUrl = await uploadImageBuffer(req.file, { folder: 'salbarkain/ngo-photos' });
    update.storefrontPhotoPublicId = undefined;
  }

  Object.assign(user, update);
  await user.save();
  if (req.file && oldPhotoId) await cloudinary.uploader.destroy(oldPhotoId, { resource_type: 'image' }).catch(() => {});
  invalidateBatchCache();

  const profile = await loadProfile(user._id);
  const sessionUser = {
    id: profile.id, role: profile.role, name: profile.name, email: profile.email,
    organizationName: profile.organizationName, storefrontPhotoUrl: profile.storefrontPhotoUrl,
    address: profile.address, barangay: profile.barangay, municipality: profile.municipality,
    verificationStatus: profile.verificationStatus,
  };
  res.set('Cache-Control', 'no-store').json({ success: true, data: { profile, user: sessionUser } });
}

module.exports = { getNgoProfile, updateNgoProfile };
