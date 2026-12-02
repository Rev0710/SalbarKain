// Device clocks are often wrong (a PC set to the wrong day, a phone that never
// synced). Every API response carries the server's time in X-Server-Time, and
// serverNow() corrects for the difference, so countdowns, NGO priority windows
// and pickup deadlines follow the server instead of the device.
let offsetMs = 0;

export function syncServerClock(headerValue) {
  const serverMs = Number(headerValue);
  if (!Number.isFinite(serverMs) || serverMs <= 0) return;
  const difference = serverMs - Date.now();
  // Ignore small differences caused by network delay.
  offsetMs = Math.abs(difference) > 5000 ? difference : 0;
}

export function serverNow() {
  return Date.now() + offsetMs;
}

export function clockOffsetMs() {
  return offsetMs;
}
