/**
 * Seller Hub Analytics: counting listing views, and adding up a seller's sales.
 */

const { types } = require('sharetribe-flex-sdk');
const { getSdk, createCookieTokenStore } = require('../../api-util/sdk');
const { httpError } = require('../auth/httpError');
const { assertCampusVerified } = require('../auth/campusAccess');
const { clientIp } = require('../auth/clientIp');
const { createRateLimiter } = require('../auth/rateLimit');
const { toCampusOrder, isListedOrder } = require('../orders/mapOrder');
const { buildAnalytics, DAYS, SOURCE_IDS } = require('../analytics/summary');
const { campusDateKey } = require('../time');
const log = require('../../log');
const db = require('../db');

const { UUID } = types;

const HOUR = 60 * 60 * 1000;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** At most this many pages of 100 sales are added up. */
const MAX_PAGES = 20;

// Generous, because many students share one campus address.
const viewLimiter = createRateLimiter({ windowMs: HOUR, max: 2000 });
// The same person opening the same listing again within the hour is one view.
const seen = createRateLimiter({ windowMs: HOUR, max: 1 });

const signedInUser = async sdk => {
  try {
    const response = await sdk.currentUser.show();
    return response.data.data;
  } catch (e) {
    if (e.status === 401 || e.status === 403) return null;
    throw e;
  }
};

/**
 * POST /api/cc/listings/:id/view
 * Body: { source: 'home' | 'browse' | 'store' | 'link' }
 * Anyone may open a listing, signed in or not. A seller's own visits are not counted.
 */
exports.recordView = async (req, res) => {
  const { id } = req.params;
  const source = SOURCE_IDS.includes(req.body?.source) ? req.body.source : 'link';
  if (!UUID_SHAPE.test(id) || !viewLimiter.check(clientIp(req)).ok) {
    res.status(204).end();
    return;
  }
  const sdk = getSdk(req, res);
  const viewer = await signedInUser(sdk);
  const who = viewer?.id?.uuid || `${clientIp(req)} ${req.get('user-agent') || ''}`;
  if (!seen.check(`${id} ${who}`).ok) {
    res.status(204).end();
    return;
  }
  let sellerId;
  try {
    const response = await sdk.listings.show({ id: new UUID(id), include: ['author'] });
    sellerId = response.data.data.relationships?.author?.data?.id?.uuid;
  } catch (e) {
    // A draft, a closed listing or one that is gone: nothing to count.
    if (e.status !== 403 && e.status !== 404) throw e;
  }
  if (sellerId && sellerId !== viewer?.id?.uuid) {
    await db.query(
      `insert into listing_views (listing_id, seller_id, day, source, views)
       values ($1, $2, $3, $4, 1)
       on conflict (listing_id, day, source) do update set views = listing_views.views + 1`,
      [id, sellerId, campusDateKey(), source]
    );
  }
  res.status(204).end();
};

const querySales = async sdk => {
  const transactions = [];
  const included = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await sdk.transactions.query({
      only: 'sale',
      expand: true,
      include: ['listing', 'provider', 'customer', 'booking'],
      perPage: 100,
      page,
    });
    transactions.push(...response.data.data);
    included.push(...(response.data.included || []));
    if (page >= (response.data.meta?.totalPages || 1)) break;
  }
  return { transactions, included };
};

const flagsFor = async ids => {
  if (!ids.length) return new Map();
  const { rows } = await db.query(
    'select transaction_id, ready_for_pickup from order_flags where transaction_id = any($1)',
    [ids]
  );
  return new Map(rows.map(r => [r.transaction_id, { readyForPickup: r.ready_for_pickup }]));
};

const viewsFor = async sellerId => {
  const { rows } = await db.query(
    `select listing_id, to_char(day, 'YYYY-MM-DD') as day, source, views
       from listing_views
      where seller_id = $1 and day > ($2::date - $3::int)`,
    [sellerId, campusDateKey(), DAYS]
  );
  return rows.map(r => ({ listingId: r.listing_id, day: r.day, source: r.source, views: r.views }));
};

const messagesFor = async sellerId => {
  const { rows } = await db.query(
    `select context_id, count(*)::int as count
       from threads
      where owner_id = $1 and kind = 'order' and not hidden
      group by context_id`,
    [sellerId]
  );
  return rows.map(r => ({ listingId: r.context_id, count: r.count }));
};

const reviewsFor = async (sdk, userId) => {
  try {
    const response = await sdk.reviews.query({
      subjectId: new UUID(userId),
      state: 'public',
      include: ['author', 'listing'],
      perPage: 100,
    });
    const included = response.data.included || [];
    return response.data.data
      .filter(review => review.attributes?.type === 'ofProvider')
      .map(review => {
        const authorId = review.relationships?.author?.data?.id?.uuid;
        const author = included.find(e => e.type === 'user' && e.id?.uuid === authorId);
        return {
          id: review.id.uuid,
          rating: review.attributes.rating,
          text: review.attributes.content || '',
          at: review.attributes.createdAt,
          author: author?.attributes?.profile?.displayName || 'Student',
          listingId: review.relationships?.listing?.data?.id?.uuid || null,
          reply: '',
        };
      })
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  } catch (e) {
    log.error(e, 'cc-analytics-reviews-failed');
    return [];
  }
};

/** GET /api/cc/analytics for the signed-in seller. */
exports.getAnalytics = async (req, res) => {
  const tokenStore = createCookieTokenStore(req, res);
  const sdk = getSdk(req, res, tokenStore);
  const user = await signedInUser(sdk);
  if (!user) throw httpError(401, 'sign-in-required', 'Sign in to continue.');
  assertCampusVerified(user);

  const { transactions, included } = await querySales(sdk);
  const listed = transactions.filter(tx => isListedOrder(tx, 'provider'));
  const [flags, views, messages, reviews] = await Promise.all([
    flagsFor(listed.map(tx => tx.id.uuid)),
    viewsFor(user.id.uuid),
    messagesFor(user.id.uuid),
    reviewsFor(sdk, user.id.uuid),
  ]);
  const sales = listed.map(tx => ({
    order: toCampusOrder(tx, included, flags.get(tx.id.uuid)),
    transitions: tx.attributes?.transitions || [],
  }));
  res.json({ analytics: buildAnalytics({ sales, views, messages, reviews }) });
};
