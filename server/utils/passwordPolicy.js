// The rule for every new password (sign-up, reset, change, admin activation):
// at least 8 characters with an uppercase letter, a lowercase letter, a number
// and a symbol, and no more than 72 bytes (bcrypt reads only the first 72).
// Existing passwords keep working; the rule applies when a password is set.
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 72;
const PASSWORD_RULE_MESSAGE = 'Use at least 8 characters with an uppercase letter, a lowercase letter, a number and a symbol.';

function passwordProblems(value) {
  if (typeof value !== 'string') return ['length'];
  const problems = [];
  if (value.length < PASSWORD_MIN_LENGTH) problems.push('length');
  if (!/[A-Z]/.test(value)) problems.push('uppercase');
  if (!/[a-z]/.test(value)) problems.push('lowercase');
  if (!/[0-9]/.test(value)) problems.push('number');
  if (!/[^A-Za-z0-9\s]/.test(value)) problems.push('symbol');
  if (Buffer.byteLength(value, 'utf8') > PASSWORD_MAX_LENGTH) problems.push('too_long');
  if (value.trim() !== value) problems.push('spaces');
  return problems;
}

function isStrongPassword(value) {
  return passwordProblems(value).length === 0;
}

function passwordMessage(value) {
  const problems = passwordProblems(value);
  if (problems.includes('too_long')) return `Use no more than ${PASSWORD_MAX_LENGTH} characters.`;
  if (problems.includes('spaces')) return 'Remove spaces at the start or end of your password.';
  return PASSWORD_RULE_MESSAGE;
}

module.exports = { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_RULE_MESSAGE, passwordProblems, isStrongPassword, passwordMessage };
