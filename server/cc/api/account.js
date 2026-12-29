/**
 * Deleting a Campus Connect account. App stores require that an account made in an app can be
 * deleted from inside it.
 */

const log = require('../../log');
const { httpError } = require('../auth/httpError');
const { createRateLimiter } = require('../auth/rateLimit');
const safetyStore = require('../safety/store');
const { requireUser } = require('./requireUser');

// The password is checked by Sharetribe. This keeps anyone from guessing it here.
const deleteLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5 });

/**
 * POST /api/cc/account/delete
 * Body: { password }
 *
 * Sharetribe deletes the account and closes its listings, and refuses while an order is still
 * open. Then Campus Connect's own records of the student are removed (see
 * safety/store.forgetUser) and the session ends.
 */
exports.deleteAccount = async (req, res) => {
  const { sdk, tokenStore, userId } = await requireUser(req, res);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) {
    throw httpError(400, 'password-required', 'Enter your password to delete your account.');
  }
  if (!deleteLimiter.check(userId).ok) {
    throw httpError(429, 'slow-down', 'Too many tries. Wait 15 minutes and try again.');
  }

  try {
    await sdk.currentUser.delete({ currentPassword: password });
  } catch (e) {
    if (e?.status === 403 || e?.status === 401) {
      throw httpError(403, 'wrong-password', 'That password is not right.');
    }
    if (e?.status === 409) {
      throw httpError(
        409,
        'orders-in-progress',
        'You have orders that are not finished yet. Complete or cancel them, then try again.'
      );
    }
    throw e;
  }

  try {
    await safetyStore.forgetUser(userId);
  } catch (e) {
    // The account is already gone. The team can clear what is left by the user id.
    log.error(e, 'cc-forget-deleted-user-failed', { userId });
  }

  tokenStore.removeToken();
  res.json({ session: null });
};
