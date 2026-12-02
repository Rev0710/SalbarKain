const jwt = require('jsonwebtoken');
const User = require('../models/User');
const httpError = require('../utils/httpError');
const { lguOfficersEnabled } = require('../utils/features');

function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32 || secret === 'replace-with-a-long-random-secret') {
    throw httpError(500, 'AUTH_NOT_CONFIGURED', 'Authentication is not configured on this server.');
  }
  return secret;
}

function authenticate(req, _res, next) {
  const header = req.get('authorization') || '';
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  if (!match) return next(httpError(401, 'AUTH_REQUIRED', 'Sign in to continue.'));

  let payload;
  try {
    payload = jwt.verify(match[1], getSecret(), {
      issuer: 'salbar-kain',
      audience: 'salbar-kain-client',
    });
  } catch (error) {
    if (error.statusCode) return next(error);
    return next(httpError(401, 'INVALID_TOKEN', 'Your session is invalid. Sign in again.'));
  }

  if (typeof payload.sub !== 'string' || !['user', 'merchant', 'ngo', 'admin'].includes(payload.role)) {
    return next(httpError(401, 'INVALID_TOKEN', 'Your session is invalid. Sign in again.'));
  }

  User.findById(payload.sub)
    .select('role name email phone storeName organizationName verified verificationStatus storefrontPhotoUrl avatarUrl barangay municipality address assignedMunicipality +passwordChangedAt')
    .lean()
    .then((user) => {
      if (!user || user.role !== payload.role) {
        return next(httpError(401, 'INVALID_TOKEN', 'Your session is invalid. Sign in again.'));
      }
      if (user.verificationStatus === 'deleted') {
        return next(httpError(401, 'ACCOUNT_DELETED', 'This account was removed by the SalbarKain team.'));
      }
      // A password change or reset signs out every session issued before it.
      if (user.passwordChangedAt && typeof payload.iat === 'number' && payload.iat * 1000 < user.passwordChangedAt.getTime() - 1000) {
        return next(httpError(401, 'SESSION_EXPIRED', 'Your password was changed. Sign in again.'));
      }
      const verificationStatus = ['suspended', 'rejected'].includes(user.verificationStatus)
        ? user.verificationStatus
        : user.verified ? 'verified' : (user.verificationStatus || 'pending');
      req.user = {
        id: user._id.toString(),
        role: user.role,
        name: user.name,
        email: user.email,
        storeName: user.storeName,
        organizationName: user.organizationName,
        phone: user.phone || '',
        verified: verificationStatus === 'verified',
        verificationStatus,
        storefrontPhotoUrl: user.storefrontPhotoUrl,
        barangay: user.barangay || 'Unspecified',
        municipality: user.municipality || 'Unspecified',
        address: user.address || '',
        assignedMunicipality: user.role === 'admin' ? (user.assignedMunicipality || 'ALL') : undefined,
      };
      return next();
    })
    .catch(next);
}

function requireVerified(req, _res, next) {
  if (!req.user || !(req.user.verificationStatus === 'verified' || req.user.verified)) {
    return next(httpError(403, 'VERIFICATION_REQUIRED', 'A verified partner account is required to perform this action.'));
  }
  next();
}

function optionalAuth(req, res, next) {
  if (!req.get('authorization')) return next();
  return authenticate(req, res, next);
}

function authorizeRoles(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(httpError(403, 'ROLE_FORBIDDEN', 'Your account cannot perform this action.'));
    }
    if (req.user.role === 'admin' && req.user.verificationStatus !== 'verified') {
      return next(httpError(403, 'ADMIN_ACCESS_REVOKED', 'This admin account is not currently active.'));
    }
    // While LGU officer accounts are switched off, only the platform admin team
    // (all-area admins) can use admin tools; municipal officer logins are paused.
    if (req.user.role === 'admin' && req.user.assignedMunicipality !== 'ALL' && !lguOfficersEnabled()) {
      return next(httpError(403, 'ADMIN_ACCESS_PAUSED', 'Municipal admin accounts are paused. Contact the SalbarKain admin team.'));
    }
    next();
  };
}

module.exports = { authenticate, optionalAuth, authorizeRoles, requireVerified };
