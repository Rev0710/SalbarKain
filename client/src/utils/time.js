import { serverNow } from './serverClock.js';
// Under an hour: a live MM:SS countdown ("12:05", "00:00" when done).
// An hour or more: hours and minutes ("19h 54m") instead of "1194:18".
export function formatTimeLeft(value) {
  const seconds = Math.max(0, Math.floor((new Date(value).getTime() - serverNow()) / 1000));
  if (seconds >= 3600) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function formatCutoff(value) {
  return new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}
