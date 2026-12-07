const mongoose = require('mongoose');
const Claim = require('../models/Claim');
const httpError = require('../utils/httpError');
const normalizePhone = require('../utils/phone');

function locationFilters(query = {}) {
  const filters = {};
  for (const field of ['municipality', 'barangay']) {
    if (query[field] === undefined || query[field] === '') continue;
    if (typeof query[field] !== 'string' || query[field].trim().length > 100) throw httpError(400, 'INVALID_LOCATION_FILTER', `Provide a valid ${field} filter.`);
    filters[field] = query[field].trim();
  }
  return filters;
}

async function myImpact(req, res) {
  let match;
  if (req.method === 'GET') {
    const phone = req.query?.phone ? normalizePhone(req.query.phone) : null;
    const deviceToken = req.query?.deviceToken;
    if (typeof deviceToken !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(deviceToken) || !phone) throw httpError(400, 'IMPACT_ID_REQUIRED', 'A valid phone number and this device are required to view personal rescue stats.');
    match = { status: 'completed', phone, deviceToken };
  } else if (req.user?.role === 'merchant') {
    // Handoffs flagged for LGU review do not count toward the store certificate.
    match = { merchantId: new mongoose.Types.ObjectId(req.user.id), status: 'completed', 'riskFlags.0': { $exists: false } };
  } else {
    const rawPhone = req.method === 'GET' ? req.query?.phone : req.body?.phone;
    const deviceToken = req.method === 'GET' ? req.query?.deviceToken : req.body?.deviceToken;
    if (req.user?.role === 'user') {
      // Resident accounts: every completed pickup made while signed in.
      match = { status: 'completed', claimantUserId: new mongoose.Types.ObjectId(req.user.id) };
    } else if (req.user?.role === 'ngo') {
      // Counted from the NGO's own claims, the same way as its dashboard and the
      // LGU leaderboard, instead of matching a phone number.
      match = { status: 'completed', claimantUserId: new mongoose.Types.ObjectId(req.user.id), 'riskFlags.0': { $exists: false } };
    } else {
      const phone = rawPhone ? normalizePhone(rawPhone) : null;
      if (typeof deviceToken !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(deviceToken) || !phone) throw httpError(400, 'IMPACT_ID_REQUIRED', 'A valid phone number and this device are required to view personal rescue stats.');
      match = { status: 'completed', phone, deviceToken };
    }
  }
  const [rows] = await Claim.aggregate([{ $match: match }, { $group: { _id: null, rescues: { $sum: 1 }, mealPacks: { $sum: '$qty' }, moneySaved: { $sum: '$estimatedSavings' } } }]);
  const rescues = rows?.rescues || 0;
  const mealPacks = rows?.mealPacks || 0;
  const tier = rescues >= 50 ? 'Master Salbar Champion' : rescues >= 10 ? 'Eco-Warrior' : rescues >= 1 ? 'Rookie Food Saver' : 'New Food Saver';
  const roleBadge = req.user?.role === 'merchant' ? (rescues >= 50 ? 'Certified Zero-Waste Storefront' : null) : req.user?.role === 'ngo' ? (mealPacks >= 100 ? 'Community Hunger Hero' : null) : null;
  res.set('Cache-Control', 'no-store').json({ success: true, data: { rescues, mealPacks, moneySaved: Number((rows?.moneySaved || 0).toFixed(2)), foodKg: Number((mealPacks * 0.5).toFixed(2)), co2eKg: Number((mealPacks * 1.25).toFixed(2)), tier, roleBadge, certificateUnlocked: req.user?.role === 'merchant' && rescues >= 50 } });
}

module.exports = { myImpact, locationFilters };
