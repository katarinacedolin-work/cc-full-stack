const { createCookieTokenStore, getSdk } = require('../../api-util/sdk');
const { httpError } = require('../auth/httpError');
const { assertCampusVerified } = require('../auth/campusAccess');

/**
 * The signed-in student, or a 401.
 *
 * @param {Object} req
 * @param {Object} res
 * @param {Object} [existingTokenStore] cookie token store to reuse. Pass it when later code in
 * the same request must see a token refreshed here (refresh tokens are single-use).
 * @returns {Promise<{ sdk: Object, tokenStore: Object, user: Object, userId: string }>} the
 * Marketplace SDK acting as that student, and their currentUser resource
 */
exports.requireUser = async (req, res, existingTokenStore) => {
  const tokenStore = existingTokenStore || createCookieTokenStore(req, res);
  const sdk = getSdk(req, res, tokenStore);
  try {
    const response = await sdk.currentUser.show();
    const user = response.data.data;
    return { sdk, tokenStore, user, userId: user.id.uuid };
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      throw httpError(401, 'sign-in-required', 'Sign in to continue.');
    }
    throw e;
  }
};

/**
 * The signed-in student, who must also have a verified @sdsu.edu email and an active account.
 * Listings, orders, stores, tickets, images, posting and messaging all need this.
 */
exports.requireApprovedUser = async (req, res, existingTokenStore) => {
  const found = await exports.requireUser(req, res, existingTokenStore);
  assertCampusVerified(found.user);
  return found;
};
