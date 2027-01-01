/**
 * Who counts as a seller: only someone the team marked with {"seller": true} in the metadata on
 * their user page in Console. Users can't write their own metadata, so the mark can't be faked.
 * A store or a listing is not enough, because users can create those straight in Sharetribe.
 *
 * @param {Object} user Sharetribe user or currentUser
 * @returns {boolean}
 */
const hasSellerMark = user => user?.attributes?.profile?.metadata?.seller === true;

module.exports = { hasSellerMark };
