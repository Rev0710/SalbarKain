import axios from 'axios';
import { syncServerClock } from './serverClock.js';

const configuredApiRoot = (import.meta.env.VITE_API_URL || '/api').replace(/\/+$/, '');
export const apiRoot = configuredApiRoot === '/api' || /\/api$/i.test(configuredApiRoot)
  ? configuredApiRoot
  : `${configuredApiRoot}/api`;
export const api = axios.create({ baseURL: apiRoot, timeout: 20000, withCredentials: true, headers: { Accept: 'application/json' } });

api.interceptors.response.use((response) => {
  syncServerClock(response.headers?.['x-server-time']);
  return response;
}, (error) => {
  syncServerClock(error.response?.headers?.['x-server-time']);
  return Promise.reject(error);
});
