import axios from 'axios';
import { syncServerClock } from './serverClock.js';

const configuredApiRoot = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
export const apiRoot = configuredApiRoot === '/api' || /\/api$/i.test(configuredApiRoot)
  ? configuredApiRoot
  : `${configuredApiRoot}/api`;
export const SESSION_ENDED_EVENT = 'salbarkain:session-ended';
const SESSION_ENDED_CODES = new Set(['INVALID_TOKEN', 'SESSION_EXPIRED', 'ACCOUNT_DELETED']);
export const api = axios.create({ baseURL: apiRoot, timeout: 20000, withCredentials: true, headers: { Accept: 'application/json' } });

api.interceptors.response.use((response) => {
  syncServerClock(response.headers?.['x-server-time']);
  return response;
}, (error) => {
  syncServerClock(error.response?.headers?.['x-server-time']);
  // The server no longer accepts this sign-in (it expired after 7 days, the
  // password was changed on another device, or the account was removed).
  // Tell the app so it can sign out and ask for a fresh sign-in, instead of
  // every screen failing with errors.
  const code = error.response?.data?.code;
  const sentToken = error.config?.headers?.Authorization;
  // A late reply to a request sent with an older token (just before a
  // password change) must not sign out the session that replaced it.
  if (error.response?.status === 401 && SESSION_ENDED_CODES.has(code) && sentToken && sentToken === api.defaults.headers.common.Authorization) {
    window.dispatchEvent(new CustomEvent(SESSION_ENDED_EVENT, { detail: { message: error.response.data.message } }));
  }
  return Promise.reject(error);
});
