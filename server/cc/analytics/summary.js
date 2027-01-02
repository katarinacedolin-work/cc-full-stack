/**
 * Turns a seller's sales and listing views into what the Analytics page draws. Days are campus
 * days.
 */

const { campusDateKey } = require('../time');

/** 180, so the longest range the page offers (90 days) has a previous period to compare with. */
const DAYS = 180;

const SOURCES = [
  { id: 'browse', label: 'Browse and search' },
  { id: 'home', label: 'Home page' },
  { id: 'store', label: 'Your store page' },
  { id: 'link', label: 'Shared links and alerts' },
];

const COMPLETED = /complete|mark-received/i;

/** When an order was finished. A later review does not move it. */
const completedAt = (order, transitions = []) =>
  transitions.find(entry => COMPLETED.test(entry.transition || ''))?.createdAt || order.updatedAt;

/** The last `count` campus days, oldest first and ending today. */
const dayKeys = (now, count = DAYS) => {
  const [year, month, day] = campusDateKey(now)
    .split('-')
    .map(Number);
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(year, month - 1, day - (count - 1 - index))).toISOString().slice(0, 10)
  );
};

/**
 * @param {Object} input
 * @param {Array<{ order: Object, transitions: Array }>} input.sales paid orders, as toCampusOrder gives them
 * @param {Array<{ listingId: string, day: string, source: string, views: number }>} input.views
 * @param {Array<{ rating: number }>} input.reviews public reviews of the seller
 * @param {Array<{ listingId: string, count: number }>} [input.messages] conversations per listing
 * @param {Date} [input.now]
 */
exports.buildAnalytics = ({ sales, views, reviews, messages = [], now = new Date() }) => {
  const keys = dayKeys(now);
  const byDay = new Map(keys.map(key => [key, { views: 0, orders: 0, earnings: 0 }]));
  const listingStats = {};
  const statsFor = id => {
    listingStats[id] = listingStats[id] || { views: 0, messages: 0, orders: 0 };
    return listingStats[id];
  };

  sales
    .filter(({ order }) => order.status !== 'cancelled' && order.status !== 'pending-payment')
    .forEach(({ order, transitions }) => {
      if (order.listingId) statsFor(order.listingId).orders += 1;
      const placed = byDay.get(campusDateKey(order.placedAt || now));
      if (placed) placed.orders += 1;
      if (order.status !== 'completed') return;
      const earned = byDay.get(campusDateKey(completedAt(order, transitions) || now));
      // Added up in cents, so a long run of prices does not drift.
      if (earned) earned.earnings = Math.round((earned.earnings + order.payout) * 100) / 100;
    });

  messages.forEach(row => {
    statsFor(row.listingId).messages += row.count;
  });

  const bySource = {};
  views.forEach(row => {
    statsFor(row.listingId).views += row.views;
    const day = byDay.get(row.day);
    if (!day) return;
    day.views += row.views;
    bySource[row.source] = (bySource[row.source] || 0) + row.views;
  });
  const seen = Object.values(bySource).reduce((sum, count) => sum + count, 0);

  const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  reviews.forEach(({ rating }) => {
    if (counts[rating] !== undefined) counts[rating] += 1;
  });

  return {
    days: keys.map(key => byDay.get(key)),
    sources: seen
      ? SOURCES.map(({ id, label }) => ({
          label,
          share: Math.round(((bySource[id] || 0) / seen) * 100),
        }))
      : [],
    ratings: counts,
    listingStats,
    reviews,
  };
};

exports.DAYS = DAYS;
exports.SOURCE_IDS = SOURCES.map(source => source.id);
