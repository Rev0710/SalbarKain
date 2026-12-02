// Municipal LGU officer accounts (invitations, activation links, jurisdiction-
// scoped admins) are switched off until SalbarKain partners with LGUs. While
// off, the platform has four roles: guest User, Merchant, NGO and Admin.
// Set ENABLE_LGU_OFFICERS=true to turn the officer features back on.
function lguOfficersEnabled() {
  return process.env.ENABLE_LGU_OFFICERS === 'true';
}

// Residents sign in before they can see the marketplace and reserve food.
// Set ALLOW_GUEST_RESERVATIONS=true to let people reserve without an account
// again (name + mobile number + device), as the prototype originally did.
function guestReservationsAllowed() {
  return process.env.ALLOW_GUEST_RESERVATIONS === 'true';
}

module.exports = { lguOfficersEnabled, guestReservationsAllowed };
