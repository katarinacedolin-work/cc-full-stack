/**
 * The Campus Connect API, mounted at /api/cc. web/shared/api.js is its only caller.
 *
 * Requests and responses are JSON. A failed request answers with
 * { error: { code, message } }, and the message is safe to show to the person using the site.
 */

const express = require('express');
const log = require('../../log');
const hubCors = require('./hubCors');
const asyncHandler = require('./asyncHandler');
const auth = require('./auth');
const listings = require('./listings');
const images = require('./images');
const storePhotos = require('./storePhotos');
const sellers = require('./sellers');
const stores = require('./stores');
const orders = require('./orders');
const config = require('./config');
const payouts = require('./payouts');
const tickets = require('./tickets');
const conversations = require('./conversations');
const people = require('./people');
const notifications = require('./notifications');
const boards = require('./boards');
const directory = require('./directory');
const support = require('./support');
const account = require('./account');
const safety = require('./safety');
const calendar = require('./calendar');
const analytics = require('./analytics');

const router = express.Router();

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const originOf = url => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

/**
 * Whether a request that changes something came from a Campus Connect page. Browsers mark
 * requests from other sites with Sec-Fetch-Site and Origin. A form on another site can still
 * post to this API with the user's cookies, and a post with no body (sign out, away mode off)
 * needs nothing else. Requests without either header come from outside a browser and carry no
 * cookies of the user's unless that tool was given them.
 *
 * @param {Object} req Express request
 * @returns {boolean}
 */
const isSameSiteRequest = req => {
  if (SAFE_METHODS.has(req.method)) return true;
  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;
  const origin = req.get('origin');
  if (!origin) return true;
  const allowed = [
    originOf(`${req.protocol}://${req.get('host')}`),
    originOf(process.env.REACT_APP_MARKETPLACE_ROOT_URL || ''),
  ];
  return allowed.includes(origin);
};

// Before the checks below, so that the Hub can read their errors too.
router.use(hubCors);

router.use((req, res, next) => {
  // Answers here are about the signed-in student. Never keep them in a shared cache.
  res.set('Cache-Control', 'no-store');
  if (!isSameSiteRequest(req)) {
    res.status(403).json({
      error: { code: 'cross-site', message: 'That request has to come from Campus Connect.' },
    });
    return;
  }
  next();
});

router.use(express.json({ limit: '2mb' }));

// ================ Auth ================ //

router.get('/session', asyncHandler(auth.getSession));
router.post('/signup', asyncHandler(auth.signup));
router.post('/login', asyncHandler(auth.login));
router.post('/logout', asyncHandler(auth.logout));
router.post('/password-reset/request', asyncHandler(auth.requestPasswordReset));
router.post('/password-reset/confirm', asyncHandler(auth.confirmPasswordReset));
router.post('/verify-email', asyncHandler(auth.verifyEmail));
router.post('/resend-verification', asyncHandler(auth.resendVerification));
router.post('/signup-with-google', asyncHandler(auth.signupWithGoogle));
router.patch('/account', asyncHandler(auth.updateAccount));
router.post('/account/delete', asyncHandler(account.deleteAccount));

if (auth.devLoginEnabled()) {
  router.get('/dev-login', asyncHandler(auth.devLoginStatus));
  router.post('/dev-login', asyncHandler(auth.devLogin));
}

// ================ Google Calendar ================ //

router.get('/calendar', asyncHandler(calendar.status));
router.get('/calendar/connect', asyncHandler(calendar.connect));
router.get('/calendar/callback', asyncHandler(calendar.callback));
router.delete('/calendar', asyncHandler(calendar.disconnect));

// ================ Listings and stores ================ //

router.get('/listings', asyncHandler(listings.list));
router.post('/listings', asyncHandler(listings.create));
router.post('/listings/away', asyncHandler(listings.setAwayMode));
router.get('/listings/:id/availability', asyncHandler(listings.availability));
router.post('/listings/:id/view', asyncHandler(analytics.recordView));
router.get('/listings/:id', asyncHandler(listings.show));
router.patch('/listings/:id', asyncHandler(listings.update));
router.post('/listings/:id/duplicate', asyncHandler(listings.duplicate));
router.delete('/listings/:id', asyncHandler(listings.remove));

// Authenticate first: the raw body parser buffers up to 10 MB in memory, so it must only run for
// signed-in, approved students.
router.post(
  '/images',
  asyncHandler(images.authorize),
  express.raw({ type: ['image/*', 'application/octet-stream'], limit: images.MAX_IMAGE_BYTES }),
  asyncHandler(images.upload)
);

router.put(
  '/store-header',
  asyncHandler(images.authorize),
  express.raw({ type: ['image/*'], limit: storePhotos.MAX_HEADER_BYTES }),
  asyncHandler(storePhotos.uploadHeader)
);
router.delete('/store-header', asyncHandler(storePhotos.removeHeader));
router.get('/store-headers/:userId', asyncHandler(storePhotos.showHeader));
router.put(
  '/profile-photo',
  asyncHandler(images.authorize),
  express.raw({ type: ['image/*'], limit: images.MAX_IMAGE_BYTES }),
  asyncHandler(storePhotos.uploadProfilePhoto)
);

router.get('/sellers', asyncHandler(sellers.list));
router.get('/seller-profile', asyncHandler(sellers.show));
router.patch('/seller-profile', asyncHandler(sellers.update));

router.get('/stores', asyncHandler(stores.list));
router.get('/stores/:id', asyncHandler(stores.show));
router.put('/stores/:id', asyncHandler(stores.upsert));

// ================ Orders and payouts ================ //

router.get('/config', asyncHandler(config.getConfig));
router.get('/orders', asyncHandler(orders.list));
router.post('/orders', asyncHandler(orders.create));
router.post('/orders/line-items', asyncHandler(orders.lineItems));
router.get('/orders/:id', asyncHandler(orders.show));
router.post('/orders/:id/confirm-payment', asyncHandler(orders.confirmPayment));
router.post('/orders/:id/ready-for-pickup', asyncHandler(orders.readyForPickup));
router.post('/orders/:id/actions/:action', asyncHandler(orders.action));
router.post('/orders/:id/cancel', asyncHandler(orders.buyerCancel));
router.post('/orders/:id/operator/:action', asyncHandler(orders.operatorAction));
router.get('/analytics', asyncHandler(analytics.getAnalytics));
router.get('/payouts', asyncHandler(payouts.getPayouts));
router.post('/payouts/account', asyncHandler(payouts.createAccount));
router.post('/payouts/account-link', asyncHandler(payouts.createAccountLink));

// ================ Tickets ================ //

router.post('/tickets/scan', asyncHandler(tickets.scan));
router.get('/tickets/door', asyncHandler(tickets.door));
router.post('/tickets/door-helpers', asyncHandler(tickets.addHelper));
router.delete('/tickets/door-helpers/:listingId/:email', asyncHandler(tickets.removeHelper));

// ================ Messages and notifications ================ //

router.get('/people', asyncHandler(people.search));
router.get('/conversations', asyncHandler(conversations.list));
router.post('/conversations', asyncHandler(conversations.open));
router.post('/conversations/:id/messages', asyncHandler(conversations.send));
router.post('/conversations/:id/read', asyncHandler(conversations.markRead));
router.post('/conversations/:id/done', asyncHandler(conversations.setDone));

router.get('/notifications', asyncHandler(notifications.list));
router.post('/notifications/read-all', asyncHandler(notifications.markAllRead));
router.post('/notifications/:id/read', asyncHandler(notifications.markRead));
router.get('/settings', asyncHandler(notifications.getSettings));
router.patch('/settings', asyncHandler(notifications.updateSettings));
router.get('/changes', asyncHandler(notifications.changes));

// ================ Boards, the directory and support ================ //

router.get('/board-posts', asyncHandler(boards.list));
router.post('/board-posts', asyncHandler(boards.create));
router.patch('/board-posts/:id', asyncHandler(boards.update));
router.delete('/board-posts/:id', asyncHandler(boards.remove));
router.get('/directory', asyncHandler(directory.list));
router.post('/support', asyncHandler(support.create));

// ================ Reports and blocks ================ //

router.post('/reports', asyncHandler(safety.create));
router.get('/blocks', asyncHandler(safety.list));
router.post('/blocks', asyncHandler(safety.add));
router.delete('/blocks/:userId', asyncHandler(safety.remove));

// ================ Fallbacks ================ //

router.use((req, res) => {
  res.status(404).json({ error: { code: 'not-found', message: 'That address does not exist.' } });
});

/**
 * Turns an error that is not one of ours into a status and a message that can be shown.
 * Sharetribe SDK errors carry a status and a code too, but their message is the HTTP
 * client's ("Request failed with status code 404"). Body parser errors have a status and
 * no code.
 *
 * @param {Error} err
 * @returns {{ status: number, code: string, message: string }|null} null for a server error
 */
const describeError = err => {
  if (err?.type === 'entity.parse.failed') {
    return { status: 400, code: 'bad-request', message: 'That request could not be read.' };
  }
  if (err?.type === 'entity.too.large') {
    return { status: 413, code: 'too-large', message: 'That is too much to send at once.' };
  }
  const status = Number(err?.status);
  if (!Number.isInteger(status) || status < 400) return null;
  const fromSdk = Boolean(err.response || err.isAxiosError);
  // httpError() always sets both status and code. Keep those messages, including 503.
  if (!fromSdk && err.code) return { status, code: err.code, message: err.message };
  if (status >= 500) return null;
  if (status === 401) {
    return { status, code: 'sign-in-required', message: 'Sign in to continue.' };
  }
  if (status === 403) {
    return { status, code: 'not-allowed', message: 'Your account cannot do that.' };
  }
  if (status === 404) {
    return { status, code: 'not-found', message: 'That is no longer here.' };
  }
  if (status === 409) {
    return {
      status,
      code: 'conflict',
      message: 'That changed in the meantime. Refresh and try again.',
    };
  }
  if (status === 429) {
    return { status, code: 'slow-down', message: 'That was a lot at once. Wait a moment.' };
  }
  return {
    status: 400,
    code: 'request-failed',
    message: 'That did not work. Check what you entered and try again.',
  };
};

// Express recognizes an error handler by its four arguments.
// eslint-disable-next-line no-unused-vars
router.use((err, req, res, next) => {
  const known = describeError(err);
  // httpError() messages are expected. Everything else is worth a look.
  if (!known || known.status >= 500 || err.response || err.isAxiosError) {
    log.error(err, 'cc-api-request-failed', { path: req.path });
  }
  if (known) {
    res.status(known.status).json({ error: { code: known.code, message: known.message } });
    return;
  }
  res.status(500).json({
    error: { code: 'server-error', message: 'Something went wrong on our side. Please try again.' },
  });
});

router.describeError = describeError;
router.isSameSiteRequest = isSameSiteRequest;

module.exports = router;
