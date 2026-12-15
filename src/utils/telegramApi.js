/**
 * The Telegram page's calls. Thin on purpose: the components hold no URLs and the tests drive
 * them with a stub `api`.
 *
 * The browser never sees a Telegram chat id. The server speaks to the relay, which holds the bot.
 */

/** How often the page asks whether the code has been typed into the bot yet. */
export const LINK_POLL_MS = 3000;

export const fetchMe = (api) => api.get('/telegram/me/').then((r) => r.data);
export const savePrefs = (api, prefs) => api.patch('/telegram/me/', prefs).then((r) => r.data);
export const newMyCode = (api) => api.post('/telegram/me/link-code/', {}).then((r) => r.data);
export const unlinkMe = (api, { linkId, notMe = false } = {}) => api
  .post('/telegram/me/unlink/', { ...(linkId != null ? { link_id: linkId } : {}), not_me: notMe })
  .then((r) => r.data);
export const testMe = (api) => api.post('/telegram/me/test/', {}).then((r) => r.data);

export const fetchGroups = (api) => api.get('/telegram/groups/').then((r) => r.data);
export const createGroup = (api, body) => api.post('/telegram/groups/', body).then((r) => r.data);
export const updateGroup = (api, id, body) => api.patch(`/telegram/groups/${id}/`, body).then((r) => r.data);
export const deleteGroup = (api, id) => api.delete(`/telegram/groups/${id}/`);
export const newGroupCode = (api, id) => api.post(`/telegram/groups/${id}/link-code/`, {}).then((r) => r.data);
export const unlinkGroup = (api, id) => api.post(`/telegram/groups/${id}/unlink/`, {}).then((r) => r.data);
export const testGroup = (api, id) => api.post(`/telegram/groups/${id}/test/`, {}).then((r) => r.data);

/** The server's own words when it gave any, else the fallback. */
export function errorText(err, fallback) {
  const data = err?.response?.data;
  return data?.message || data?.detail || data?.error || fallback;
}

/** Whole seconds until `expiresAt`, never below zero. */
export function secondsLeft(expiresAt, now = Date.now()) {
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end)) return 0;
  return Math.max(0, Math.floor((end - now) / 1000));
}

/** "9:05" from 545 seconds. */
export function formatCountdown(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The first link whose id was not there before -- i.e. the one this code just made. */
export function newLink(links, idsBefore) {
  return (links || []).find((link) => !idsBefore.has(link.id)) || null;
}
