// Municipal LGU officer accounts (invitations, activation links, jurisdiction-
// scoped admins) are switched off until SalbarKain partners with LGUs. While
// off, the platform has four roles: guest User, Merchant, NGO and Admin.
// Set ENABLE_LGU_OFFICERS=true to turn the officer features back on.
function lguOfficersEnabled() {
  return process.env.ENABLE_LGU_OFFICERS === 'true';
}

module.exports = { lguOfficersEnabled };
