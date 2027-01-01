/**
 * Store header photos (/api/cc/store-header) and profile pictures (/api/cc/profile-photo).
 * Both take raw image bytes. The browser shrinks a photo before sending it.
 */

const { types } = require('sharetribe-flex-sdk');
const { httpError } = require('../auth/httpError');
const { hasSellerMark } = require('../auth/sellerMark');
const { requireApprovedUser } = require('./requireUser');
const { assertWithinLimit } = require('./limits');
const { imageFile } = require('./imageFile');
const db = require('../db');
const log = require('../../log');

const { UUID } = types;

const MAX_HEADER_BYTES = 2 * 1024 * 1024;
exports.MAX_HEADER_BYTES = MAX_HEADER_BYTES;

/** What the bytes really are, whatever the request says. Anything else is refused. */
const imageTypeOf = bytes => {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length > 8 && bytes.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'image/png';
  return null;
};

const readImage = req => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    throw httpError(400, 'image-required', 'Choose a photo to upload.');
  }
  const type = imageTypeOf(req.body);
  if (!type) throw httpError(400, 'image-invalid', 'Use a JPEG or PNG photo.');
  return type;
};

/** PUT /api/cc/store-header: sellers only. */
exports.uploadHeader = async (req, res) => {
  const { user, userId } = req.approvedUser || (await requireApprovedUser(req, res));
  if (!hasSellerMark(user)) {
    throw httpError(403, 'store-required', 'Apply to sell before adding a store photo.');
  }
  const type = readImage(req);
  if (req.body.length > MAX_HEADER_BYTES) {
    throw httpError(413, 'image-too-large', 'Header photos must be 2 MB or smaller.');
  }
  await db.query(
    `insert into store_headers (user_id, content_type, data) values ($1, $2, $3)
     on conflict (user_id) do update set content_type = $2, data = $3, updated_at = now()`,
    [userId, type, req.body]
  );
  res.status(204).end();
};

/** DELETE /api/cc/store-header */
exports.removeHeader = async (req, res) => {
  const { userId } = await requireApprovedUser(req, res);
  await db.query('delete from store_headers where user_id = $1', [userId]);
  res.status(204).end();
};

/** GET /api/cc/store-headers/:userId: public, like the store it sits on. */
exports.showHeader = async (req, res) => {
  const found = await db.query('select content_type, data from store_headers where user_id = $1', [
    req.params.userId,
  ]);
  const row = found.rows[0];
  if (!row) throw httpError(404, 'photo-not-found', 'That photo is no longer here.');
  res.set({
    'Content-Type': row.content_type,
    'X-Content-Type-Options': 'nosniff',
    // The link changes when the photo does.
    'Cache-Control': 'public, max-age=86400',
  });
  res.send(row.data);
};

/**
 * Header photo links by seller id. A store still shows, with its plain color, if these can't be read.
 *
 * @param {string[]} userIds
 * @returns {Promise<Map<string, string>>}
 */
exports.headerUrls = async userIds => {
  if (userIds.length === 0) return new Map();
  try {
    const found = await db.query(
      'select user_id, updated_at from store_headers where user_id = any($1)',
      [userIds]
    );
    return new Map(
      found.rows.map(row => [
        row.user_id,
        `/api/cc/store-headers/${encodeURIComponent(row.user_id)}?v=${new Date(
          row.updated_at
        ).getTime()}`,
      ])
    );
  } catch (e) {
    log.error(e, 'cc-store-headers-failed');
    return new Map();
  }
};

/** PUT /api/cc/profile-photo: the account's own picture, saved on the Sharetribe profile. */
exports.uploadProfilePhoto = async (req, res) => {
  const { sdk } = req.approvedUser || (await requireApprovedUser(req, res));
  const type = readImage(req);
  try {
    const image = imageFile(req.body, type);
    const uploaded = await sdk.images.upload({ image }, { expand: true });
    await sdk.currentUser.updateProfile({
      profileImageId: new UUID(uploaded.data.data.id.uuid),
    });
  } catch (e) {
    log.error(e, 'cc-profile-photo-failed', { sharetribe: e.data?.errors });
    throw httpError(e.status || 400, 'photo-upload-failed', 'Could not save that photo.');
  }
  res.status(204).end();
};
