/**
 * Shared client action helpers (REQ-011).
 */
import { api } from '../core.js';
import { store } from '../state.js';

let translate = (key) => key;
export const setTranslator = (fn) => {
  translate = typeof fn === 'function' ? fn : (key) => key;
};
export const t = (key) => translate(key);

export const post = (url, body) =>
  api(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? null : { body: JSON.stringify(body) }),
  });

export const message = (error) => error?.message ?? String(error);
export const hostChoice = () => store.get('ui').hostChoice;
export const resolvedHost = () => store.get('status').row?.host?.alias ?? hostChoice() ?? undefined;
export const query = (host) => (host ? `?host=${encodeURIComponent(host)}` : '');
