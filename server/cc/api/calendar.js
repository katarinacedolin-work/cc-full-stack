/**
 * Connecting a seller's Google Calendar.
 */

const crypto = require('crypto');
const log = require('../../log');
const google = require('../calendar/google');
const store = require('../calendar/store');
const { httpError } = require('../auth/httpError');
const { requireApprovedUser, requireUser } = require('./requireUser');

const STATE_COOKIE = 'cc-calendar-state';
const STATE_PATH = '/api/cc/calendar';
const STATE_MAX_AGE_MS = 10 * 60 * 1000;

const rootUrl = () => (process.env.REACT_APP_MARKETPLACE_ROOT_URL || '').replace(/\/$/, '');
const redirectUri = () => `${rootUrl()}/api/cc/calendar/callback`;
const backToSellerHub = result => `${rootUrl()}/sell?calendar=${result}`;

const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: rootUrl().startsWith('https://'),
  path: STATE_PATH,
});

/** GET /api/cc/calendar */
exports.status = async (req, res) => {
  const { userId } = await requireUser(req, res);
  const configured = google.isConfigured();
  const connection = configured ? await store.find(userId) : null;
  res.json({
    configured,
    connected: Boolean(connection),
    email: connection?.googleEmail || '',
  });
};

/** GET /api/cc/calendar/connect sends the seller to Google's permission screen. */
exports.connect = async (req, res) => {
  const { user, userId } = await requireApprovedUser(req, res);
  if (!google.isConfigured()) {
    throw httpError(503, 'calendar-not-set-up', 'Google Calendar is not set up yet.');
  }
  // Tied to this account, so a link from someone else can't attach their calendar to it.
  const state = crypto.randomBytes(24).toString('hex');
  res.cookie(STATE_COOKIE, `${state}.${userId}`, {
    ...cookieOptions(),
    maxAge: STATE_MAX_AGE_MS,
  });
  res.redirect(
    google.consentUrl({
      redirectUri: redirectUri(),
      state,
      loginHint: user.attributes.email,
    })
  );
};

/** The address inside Google's ID token, which came straight from Google over HTTPS. */
const emailFrom = idToken => {
  try {
    return JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString()).email || '';
  } catch (e) {
    return '';
  }
};

/** GET /api/cc/calendar/callback is where Google sends the seller back. */
exports.callback = async (req, res) => {
  const { userId } = await requireApprovedUser(req, res);
  const [state, owner] = String(req.cookies?.[STATE_COOKIE] || '').split('.');
  res.clearCookie(STATE_COOKIE, cookieOptions());

  const { code, state: returned } = req.query;
  if (!code || !state || returned !== state || owner !== userId) {
    res.redirect(backToSellerHub('cancelled'));
    return;
  }

  try {
    const tokens = await google.exchangeCode(String(code), redirectUri());
    // Google lets people untick individual permissions.
    const granted = String(tokens.scope || '').split(' ');
    if (!tokens.refresh_token || !google.CALENDAR_SCOPES.every(s => granted.includes(s))) {
      res.redirect(backToSellerHub('permissions'));
      return;
    }
    await store.save(userId, emailFrom(tokens.id_token), tokens.refresh_token);
    res.redirect(backToSellerHub('connected'));
  } catch (e) {
    log.error(e, 'cc-calendar-connect-failed');
    res.redirect(backToSellerHub('failed'));
  }
};

/** DELETE /api/cc/calendar */
exports.disconnect = async (req, res) => {
  const { userId } = await requireUser(req, res);
  const connection = await store.find(userId).catch(() => null);
  await store.remove(userId);
  // Google's sign-in and this share one client, and revoking ends both permissions there.
  if (connection) {
    await google.revoke(connection.refreshToken).catch(e => log.error(e, 'cc-calendar-revoke'));
  }
  res.json({ connected: false });
};
