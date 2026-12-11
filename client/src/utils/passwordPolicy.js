// The same rule the server uses for every new password.
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 72;
export const PASSWORD_RULES = [
  { key: 'length', label: 'At least 8 characters', test: value => value.length >= PASSWORD_MIN },
  { key: 'uppercase', label: 'One uppercase letter (A–Z)', test: value => /[A-Z]/.test(value) },
  { key: 'lowercase', label: 'One lowercase letter (a–z)', test: value => /[a-z]/.test(value) },
  { key: 'number', label: 'One number (0–9)', test: value => /[0-9]/.test(value) },
  { key: 'symbol', label: 'One symbol, like ! @ # $ or *', test: value => /[^A-Za-z0-9\s]/.test(value) },
];
export function isStrongPassword(value) {
  const text = typeof value === 'string' ? value : '';
  return PASSWORD_RULES.every(rule => rule.test(text)) && text.trim() === text && new TextEncoder().encode(text).length <= PASSWORD_MAX;
}
export const PASSWORD_HINT = 'Use at least 8 characters with an uppercase letter, a lowercase letter, a number and a symbol.';
