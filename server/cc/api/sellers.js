/**
 * Seller profiles for /api/cc. A seller's name, handle, campus, bio and response goal are stored on their
 * Sharetribe profile (publicData), next to their stores. Ratings and review counts are not here yet: there
 * is no reviews API, so the pages leave them out rather than show numbers nobody earned.
 */

const { types } = require('sharetribe-flex-sdk');
const { getSdk } = require('../../api-util/sdk');
const { httpError } = require('../auth/httpError');
const { assertCampusVerified } = require('../auth/campusAccess');
const { hasSellerMark } = require('../auth/sellerMark');
const { normalizeEmail } = require('../auth/sdsu');
const { displayNameOf, initialsOf, accentFor } = require('../people');
const { isRemovedListing } = require('../listings/mapListing');
const { assertWithinLimit } = require('./limits');

const { UUID } = types;

/** The response-time goals a seller can pick. The Seller Hub offers the same list. */
const RESPONSE_GOALS = ['under an hour', 'a few hours', 'same day', 'a day'];

const MAX_SELLERS_PER_REQUEST = 100;

const PHOTO_INCLUDE = {
  include: ['profileImage'],
  'fields.image': ['variants.square-small', 'variants.square-small2x'],
};

const clean = value =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The public seller card for a Sharetribe user. Listings and stores can only be created by campus-verified
 * students, so anyone shown as a seller is verified.
 *
 * @param {Object} user Sharetribe user or currentUser resource
 * @returns {Object} { id, name, initials, handle, campus, bio, response, verified, accent }
 */
const toSeller = (user, included = []) => {
  const photoId = user.relationships?.profileImage?.data?.id?.uuid;
  const image = included.find(entity => entity.type === 'image' && entity.id.uuid === photoId);
  const variants = image?.attributes?.variants || {};
  const photo = (variants['square-small2x'] || variants['square-small'])?.url;
  const publicData = user.attributes?.profile?.publicData || {};
  const id = user.id.uuid;
  const name = displayNameOf(user);
  return {
    id,
    name,
    initials: initialsOf(name),
    handle: publicData.handle || '',
    campus: publicData.campus || '',
    bio: publicData.bio || '',
    response: RESPONSE_GOALS.includes(publicData.responseTime) ? publicData.responseTime : '',
    verified: true,
    accent: accentFor(id),
    ...(photo ? { photo } : {}),
  };
};

/**
 * Checks the profile form. Returns the cleaned fields, or throws a 400 with a message the seller can read.
 *
 * @param {Object} body
 * @returns {{ name: string, handle: string, campus: string, bio: string, response: string }}
 */
const cleanProfile = body => {
  const name = clean(body.name);
  if (!name) throw httpError(400, 'name-required', 'Add a name.');
  if (name.length > 48)
    throw httpError(400, 'name-too-long', 'Keep your name under 48 characters.');

  const handle = clean(body.handle).replace(/^@?/, '@');
  if (handle.length < 2) throw httpError(400, 'handle-required', 'Add a handle.');
  if (handle.length > 32)
    throw httpError(400, 'handle-too-long', 'Keep your handle under 32 characters.');

  const response = clean(body.response);
  if (response && !RESPONSE_GOALS.includes(response)) {
    throw httpError(400, 'response-goal-invalid', 'Pick a response-time goal from the list.');
  }

  return {
    name,
    handle,
    campus: clean(body.campus).slice(0, 80),
    bio: String(body.bio ?? '')
      .trim()
      .slice(0, 280),
    response,
  };
};

const requireUser = async (req, res) => {
  const sdk = getSdk(req, res);
  let user;
  try {
    const response = await sdk.currentUser.show();
    user = response.data.data;
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      throw httpError(401, 'sign-in-required', 'Sign in to continue.');
    }
    throw e;
  }
  assertCampusVerified(user);
  return { sdk, user };
};

/**
 * The development test student (CC_DEV_LOGIN_EMAIL) can open Seller Hub with no store and no listings.
 * It stays off outside development, so a production account with the same address still has to sell first.
 *
 * @param {Object} user Sharetribe currentUser
 * @returns {boolean}
 */
const isDevTestAccount = user =>
  process.env.NODE_ENV === 'development' &&
  Boolean(process.env.CC_DEV_LOGIN_EMAIL) &&
  normalizeEmail(user?.attributes?.email) === normalizeEmail(process.env.CC_DEV_LOGIN_EMAIL);

/** A signed-in student is a seller once the team has marked them. Until then the Seller Hub stays locked. */
const isSeller = user => isDevTestAccount(user) || hasSellerMark(user);

/**
 * GET /api/cc/sellers?ids=uuid,uuid
 * The public cards for the sellers behind the listings and stores on screen. Unknown ids are left out.
 */
exports.list = async (req, res) => {
  const ids = String(req.query.ids || '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean)
    .slice(0, MAX_SELLERS_PER_REQUEST);
  const sdk = getSdk(req, res);

  const found = await Promise.all(
    ids.map(async id => {
      try {
        const response = await sdk.users.show({ id: new UUID(id), ...PHOTO_INCLUDE });
        return toSeller(response.data.data, response.data.included);
      } catch (e) {
        return null;
      }
    })
  );
  res.json({ sellers: found.filter(Boolean) });
};

/**
 * GET /api/cc/seller-profile
 * The signed-in student's seller card, or null until the team has marked them as a seller.
 */
exports.show = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  let seller = null;
  if (isSeller(user)) {
    // Asked again with the picture. Only sellers need it here.
    const response = await sdk.currentUser.show(PHOTO_INCLUDE);
    seller = toSeller(response.data.data, response.data.included);
  }
  res.json({ seller });
};

/**
 * PATCH /api/cc/seller-profile
 * Saves the name (the Sharetribe display name) and the rest of the profile in publicData.
 */
exports.update = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  assertWithinLimit('profileSave', user.id.uuid);
  const fields = cleanProfile(req.body || {});
  const publicData = {
    ...(user.attributes?.profile?.publicData || {}),
    handle: fields.handle,
    campus: fields.campus,
    bio: fields.bio,
    responseTime: fields.response,
  };

  try {
    await sdk.currentUser.updateProfile({ displayName: fields.name, publicData });
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      throw httpError(401, 'sign-in-required', 'Sign in to continue.');
    }
    throw httpError(e.status || 400, 'profile-update-failed', 'Could not save your profile.');
  }

  const saved = {
    ...user,
    attributes: {
      ...user.attributes,
      profile: { ...(user.attributes?.profile || {}), displayName: fields.name, publicData },
    },
  };
  res.json({ seller: toSeller(saved) });
};

exports.RESPONSE_GOALS = RESPONSE_GOALS;
exports.toSeller = toSeller;
exports.cleanProfile = cleanProfile;
exports.isDevTestAccount = isDevTestAccount;
exports.isSeller = isSeller;
