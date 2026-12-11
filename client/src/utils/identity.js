const DEVICE_KEY = 'salbarkain:deviceToken';
const GUEST_KEY = 'salbarkain_guest';

function readGuest() {
  try {
    const current = JSON.parse(localStorage.getItem(GUEST_KEY) || 'null');
    if (current && typeof current === 'object') return current;
    // Migrate profiles saved by earlier builds without discarding a buyer's details.
    const legacy = {
      name: localStorage.getItem('salbarkain:buyerName') || '',
      phone: localStorage.getItem('salbarkain:buyerPhone') || '',
    };
    return legacy.name || legacy.phone ? legacy : {};
  } catch { return {}; }
}

export function getGuestProfile() {
  const guest = readGuest();
  return { name: typeof guest.name === 'string' ? guest.name : '', phone: typeof guest.phone === 'string' ? guest.phone : '' };
}

export function saveGuestProfile({ name, phone }) {
  const guest = { ...readGuest(), name: String(name || '').trim(), phone: String(phone || '').trim(), deviceToken: getDeviceToken() };
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(guest));
    // Keep legacy keys synchronized for versions already open in another tab.
    localStorage.setItem('salbarkain:buyerName', guest.name);
    localStorage.setItem('salbarkain:buyerPhone', guest.phone);
  } catch { /* The form still works for this reservation if storage is unavailable. */ }
  return guest;
}

// crypto.randomUUID needs Safari 15.4+ (and HTTPS); older iPhones and Macs get the same kind of id another way.
function newDeviceId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try { return crypto.randomUUID(); } catch { /* fall through */ }
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getDeviceToken() {
  try {
    let value = localStorage.getItem(DEVICE_KEY);
    if (!value || !/^[a-zA-Z0-9-]{16,100}$/.test(value)) {
      value = newDeviceId();
      localStorage.setItem(DEVICE_KEY, value);
    }
    const guest = readGuest();
    if (guest.deviceToken !== value) localStorage.setItem(GUEST_KEY, JSON.stringify({ ...guest, deviceToken: value }));
    return value;
  } catch { return newDeviceId(); }
}
