// How a store accepts payment for reserved food.
//
// SalbarKain never handles the money. A store can accept payment at the
// counter, online straight to its own e-wallet or bank QR, or both. The QR and
// account details are only given to a buyer after their reservation succeeds,
// so nobody pays for food that is already gone.

const PAYMENT_PROVIDERS = ['GCash', 'Maya', 'Bank transfer', 'Other'];
const PAYMENT_METHODS = ['store', 'online', 'free'];

// What a store accepts. Stores that never set this up take payment at the store.
function paymentOptions(user) {
  const settings = user?.paymentSettings || {};
  const payOnline = Boolean(settings.payOnline && settings.qrUrl && settings.accountName);
  return {
    payAtStore: settings.payAtStore !== false || !payOnline,
    payOnline,
    provider: payOnline ? settings.provider || 'GCash' : null,
  };
}

// Only for the store itself, or for a buyer whose reservation chose online payment.
function onlinePaymentDetails(user) {
  const settings = user?.paymentSettings || {};
  if (!paymentOptions(user).payOnline) return null;
  return {
    provider: settings.provider || 'GCash',
    accountName: settings.accountName || '',
    accountNumber: settings.accountNumber || '',
    qrUrl: settings.qrUrl || '',
  };
}

// The store's own view of its settings, for the settings form.
function ownerPaymentSettings(user) {
  const settings = user?.paymentSettings || {};
  return {
    payAtStore: settings.payAtStore !== false,
    payOnline: Boolean(settings.payOnline),
    provider: settings.provider || 'GCash',
    accountName: settings.accountName || '',
    accountNumber: settings.accountNumber || '',
    qrUrl: settings.qrUrl || '',
  };
}

module.exports = { PAYMENT_PROVIDERS, PAYMENT_METHODS, paymentOptions, onlinePaymentDetails, ownerPaymentSettings };
