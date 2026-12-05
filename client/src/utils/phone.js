// Philippine mobile numbers. People type only the 10 digits after +63
// (e.g. 9171234567); the app sends +639171234567. Older saved values in other
// formats (09…, 63…, +63…) are converted when read.

export function toLocalMobile(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('63')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  return digits.slice(0, 10);
}

export function isValidLocalMobile(local) {
  return /^9\d{9}$/.test(local);
}

export function toInternationalMobile(local) {
  return isValidLocalMobile(local) ? `+63${local}` : '';
}

// For showing a saved number: +63 917 123 4567
export function formatMobile(value) {
  const local = toLocalMobile(value);
  return isValidLocalMobile(local) ? `+63 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}` : String(value || '');
}
