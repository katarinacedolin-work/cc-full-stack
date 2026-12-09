/**
 * Who may use the commerce routes. A password signup is signed in right away, before the
 * student has proved they control the @sdsu.edu mailbox, so a session alone proves nothing.
 */

const { httpError } = require('./httpError');
const { isSdsuEmail } = require('./sdsu');

/**
 * @param {Object} user Sharetribe currentUser resource
 * @returns {boolean} true when the account is active and its @sdsu.edu email is verified.
 *   The active state alone is not enough: it is also true for unverified users unless
 *   "require approval to join" is on in Console.
 */
exports.isCampusVerified = user => {
  const attributes = user?.attributes || {};
  return (
    attributes.state === 'active' &&
    attributes.emailVerified === true &&
    isSdsuEmail(attributes.email)
  );
};

/**
 * Throws a 403 unless the user has verified their @sdsu.edu email.
 *
 * @param {Object} user Sharetribe currentUser resource
 * @returns {Object} the same user
 */
exports.assertCampusVerified = user => {
  if (!exports.isCampusVerified(user)) {
    throw httpError(403, 'not-verified', 'Finish verifying your SDSU email first.');
  }
  return user;
};
