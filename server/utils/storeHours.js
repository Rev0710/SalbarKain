// Store hours are saved as "HH:MM" in Philippine time (UTC+8, no daylight saving).
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function parseTime(value) {
  if (typeof value !== 'string' || !TIME_PATTERN.test(value)) return null;
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

// Minutes since midnight in Manila for the given instant.
function manilaMinutes(now = new Date()) {
  const local = new Date(new Date(now).getTime() + MANILA_OFFSET_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

// The next moment (strictly after `now`) the clock in Manila reads `time`.
function nextOccurrence(time, now = new Date()) {
  const minutes = parseTime(time);
  if (minutes == null) return null;
  const nowMs = new Date(now).getTime();
  const local = new Date(nowMs + MANILA_OFFSET_MS);
  const midnightLocalMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  let occurrence = midnightLocalMs + minutes * 60 * 1000 - MANILA_OFFSET_MS;
  if (occurrence <= nowMs) occurrence += DAY_MS;
  return new Date(occurrence);
}

// true / false when both times are known, null when the opening time is not set.
// Handles stores that close after midnight (closing earlier than opening).
function isOpenNow(openingTime, closingTime, now = new Date()) {
  const open = parseTime(openingTime);
  const close = parseTime(closingTime);
  if (open == null || close == null || open === close) return null;
  const current = manilaMinutes(now);
  return open < close ? current >= open && current < close : current >= open || current < close;
}

module.exports = { TIME_PATTERN, parseTime, nextOccurrence, isOpenNow };
