/**
 * The bell, its settings, and the check the pages make to learn that something changed.
 */

const crypto = require('crypto');
const { httpError } = require('../auth/httpError');
const store = require('../notifications/store');
const { accentOf, emojiOf } = require('../listings/mapListing');
const { requireUser } = require('./requireUser');

const sideOf = req => (req.query.side === 'seller' ? 'seller' : 'buyer');

// Which field of a notification holds the id its click leads to.
const TARGET_FIELD = {
  order: 'orderId',
  inbox: 'conversationId',
  listing: 'listingId',
  scan: 'listingId',
};

const toNotification = row => {
  const notification = {
    id: String(row.id),
    unread: !row.read_at,
    category: row.category,
    title: row.title,
    body: row.body,
    at: new Date(row.created_at).toISOString(),
    // Both come from listing data and end up in the bell's markup, so only known-safe values leave.
    emoji: emojiOf(row.emoji, '🔔'),
    accent: accentOf(row.accent, 'cobalt'),
    action: row.action,
  };
  const field = TARGET_FIELD[row.action];
  if (field && row.target_id) notification[field] = row.target_id;
  return notification;
};

/**
 * GET /api/cc/notifications?side=buyer|seller
 */
exports.list = async (req, res) => {
  const { userId } = await requireUser(req, res);
  const rows = await store.list({ userId, side: sideOf(req) });
  res.json({ notifications: rows.map(toNotification) });
};

/**
 * POST /api/cc/notifications/:id/read
 */
exports.markRead = async (req, res) => {
  const { userId } = await requireUser(req, res);
  if (!/^\d{1,18}$/.test(req.params.id)) {
    throw httpError(404, 'notification-not-found', 'That notification is no longer here.');
  }
  await store.markRead({ id: req.params.id, userId });
  res.json({ ok: true });
};

/**
 * POST /api/cc/notifications/read-all?side=buyer|seller
 */
exports.markAllRead = async (req, res) => {
  const { userId } = await requireUser(req, res);
  await store.markAllRead({ userId, side: sideOf(req) });
  res.json({ ok: true });
};

/**
 * GET /api/cc/settings
 * Which kinds of notification reach the bell.
 */
exports.getSettings = async (req, res) => {
  const { userId } = await requireUser(req, res);
  res.json({ settings: await store.getSettings(userId) });
};

/**
 * PATCH /api/cc/settings
 * Body: any of { notifyMessages, notifyOrders, notifyRequests, notifyReviews } as booleans
 */
exports.updateSettings = async (req, res) => {
  const { userId } = await requireUser(req, res);
  res.json({ settings: await store.updateSettings(userId, req.body || {}) });
};

// ================ Changes ================ //

// An open page asks every few seconds whether anything changed. Checking the session with
// Sharetribe that often would be wasteful, so the first answer includes a key that proves who
// is asking. The key only opens this one timestamp, and it expires quickly. Only a request
// with a checked session cookie gets a new key; an answer to a key just repeats that key. So a
// copied URL (access log, proxy, shared link) stops working within KEY_LIFETIME_MS of the last
// time the session was checked, including after the student signs out, and cannot be
// extended by replaying it. Once a key has lapsed the request falls back to the session
// cookie, which is checked with Sharetribe as usual.
const configuredSecret = process.env.SHARETRIBE_SDK_CLIENT_SECRET;
// The placeholder from .env-template is public knowledge, so it can't sign anything.
// The keys get a secret of their own, CC_CHANGES_SECRET. Without it, one is derived from the
// client secret, so a key is never signed with the client secret itself.
const baseSecret =
  process.env.CC_CHANGES_SECRET ||
  (configuredSecret && configuredSecret !== 'change-me' ? configuredSecret : '');
const SECRET = baseSecret
  ? crypto
      .createHmac('sha256', baseSecret)
      .update('cc-changes-key')
      .digest('hex')
  : '';

// Long enough for a few polls (every 20 seconds), short enough that a leaked key is of little use.
const KEY_LIFETIME_MS = 60 * 1000;

const sign = (userId, expiresAt) =>
  crypto
    .createHmac('sha256', SECRET)
    .update(`cc-changes:${userId}:${expiresAt}`)
    .digest('hex');

/** A key for this student that stops working KEY_LIFETIME_MS from `now`. Format: `<expiry>.<mac>`. */
const keyFor = (userId, now = Date.now()) => {
  const expiresAt = now + KEY_LIFETIME_MS;
  return `${expiresAt}.${sign(userId, expiresAt)}`;
};

/** Whether `key` was issued for this student and has not expired. */
const keyIsValid = (key, userId, now = Date.now()) => {
  const [expiry, mac, ...rest] = String(key).split('.');
  const expiresAt = Number(expiry);
  if (!mac || rest.length || !/^\d{1,16}$/.test(expiry) || expiresAt < now) return false;
  // A key can't be valid for longer than one lifetime, whatever its expiry claims.
  if (expiresAt > now + KEY_LIFETIME_MS) return false;
  const given = Buffer.from(mac);
  const expected = Buffer.from(sign(userId, expiresAt));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
};

exports.keyFor = keyFor;
exports.keyIsValid = keyIsValid;

/**
 * GET /api/cc/changes
 * GET /api/cc/changes?user=<id>&key=<key from an earlier answer>
 * Answers { user, key, at }, where `at` moves whenever a message, notification or order of
 * this student changes. The key in the answer is good for about a minute. It is only renewed
 * by a request that carries the session cookie, never by one that presents a key.
 */
exports.changes = async (req, res) => {
  let userId = String(req.query.user || '');
  let key = String(req.query.key || '');
  const known = Boolean(SECRET && userId && key && keyIsValid(key, userId));
  if (!known) {
    // Only a checked session can start a key. A request that came in on a key is never given
    // a new one, so a leaked URL can't renew itself: it stops working when it expires.
    ({ userId } = await requireUser(req, res));
    key = SECRET ? keyFor(userId) : '';
  }
  res.set('Cache-Control', 'no-store');
  res.json({
    user: userId,
    key,
    at: await store.changedAt(userId),
  });
};
