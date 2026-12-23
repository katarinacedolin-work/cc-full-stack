/**
 * Per-student limits on actions that store files or change many things at once. They are kept
 * per signed-in student rather than per IP address, because many students share the campus
 * network. Like the other limiters these live in this process's memory.
 */

const { httpError } = require('../auth/httpError');
const { createRateLimiter } = require('../auth/rateLimit');

const HOUR = 60 * 60 * 1000;

const LIMITS = {
  imageUpload: { windowMs: HOUR, max: 60 },
  listingCreate: { windowMs: HOUR, max: 30 },
  listingDuplicate: { windowMs: HOUR, max: 15 },
  listingUpdate: { windowMs: HOUR, max: 300 },
  awayMode: { windowMs: HOUR, max: 20 },
  storeSave: { windowMs: HOUR, max: 120 },
  profileSave: { windowMs: HOUR, max: 60 },
};

const limiters = Object.fromEntries(
  Object.entries(LIMITS).map(([name, options]) => [name, createRateLimiter(options)])
);

/**
 * @param {string} name one of LIMITS
 * @param {string} userId
 * @throws 429 slow-down when this student has done it too often lately
 */
exports.assertWithinLimit = (name, userId) => {
  const result = limiters[name].check(String(userId));
  if (!result.ok) {
    throw httpError(
      429,
      'slow-down',
      `That was a lot in a short time. Try again in ${Math.ceil(
        result.retryAfterSec / 60
      )} minutes.`
    );
  }
};

exports.LIMITS = LIMITS;
