/**
 * The few Google calls Campus Connect makes for a seller's calendar.
 */

const OAUTH = 'https://oauth2.googleapis.com';
const API = 'https://www.googleapis.com/calendar/v3';
const TIMEOUT_MS = 8000;

// Events on calendars the seller owns, and busy times without event details.
const CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events.owned',
  'https://www.googleapis.com/auth/calendar.freebusy',
];

const client = () => ({
  id: process.env.REACT_APP_GOOGLE_CLIENT_ID,
  secret: process.env.GOOGLE_CLIENT_SECRET,
});

const isConfigured = () => Boolean(client().id && client().secret);

const request = async (url, options = {}) => {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`Google answered ${response.status}`);
    error.status = response.status;
    error.reason = typeof body.error === 'string' ? body.error : body.error?.status;
    throw error;
  }
  return body;
};

const consentUrl = ({ redirectUri, state, loginHint }) =>
  `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: client().id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: ['openid', 'email', ...CALENDAR_SCOPES].join(' '),
    access_type: 'offline',
    // Without this Google only sends a refresh token the first time someone agrees.
    prompt: 'consent',
    state,
    ...(loginHint ? { login_hint: loginHint } : {}),
  })}`;

const token = params =>
  request(`${OAUTH}/token`, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: client().id,
      client_secret: client().secret,
      ...params,
    }),
  });

const exchangeCode = (code, redirectUri) =>
  token({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' });

const accessToken = async refreshToken =>
  (await token({ refresh_token: refreshToken, grant_type: 'refresh_token' })).access_token;

const revoke = refreshToken =>
  request(`${OAUTH}/revoke`, {
    method: 'POST',
    body: new URLSearchParams({ token: refreshToken }),
  });

const api = (access, path, { method = 'GET', body } = {}) =>
  request(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${access}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

const busyTimes = async (access, start, end) => {
  const result = await api(access, '/freeBusy', {
    method: 'POST',
    body: {
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      items: [{ id: 'primary' }],
    },
  });
  return result.calendars?.primary?.busy || [];
};

const insertEvent = (access, event) =>
  api(access, '/calendars/primary/events?sendUpdates=all', { method: 'POST', body: event });

const deleteEvent = (access, eventId) =>
  api(access, `/calendars/primary/events/${eventId}?sendUpdates=all`, { method: 'DELETE' });

module.exports = {
  CALENDAR_SCOPES,
  isConfigured,
  consentUrl,
  exchangeCode,
  accessToken,
  revoke,
  busyTimes,
  insertEvent,
  deleteEvent,
};
