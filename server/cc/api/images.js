/**
 * Listing image upload for /api/cc/images.
 *
 * Body: raw image bytes. Query: filename (optional). Content-Type: image/jpeg|png|webp|…
 */

const { httpError } = require('../auth/httpError');
const { requireApprovedUser } = require('./requireUser');
const { assertWithinLimit } = require('./limits');
const db = require('../db');
const { photoUrlOf } = require('../boards/rules');
const { imageFile } = require('./imageFile');

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
exports.MAX_IMAGE_BYTES = MAX_IMAGE_BYTES;

/**
 * Runs BEFORE the raw body parser on POST /api/cc/images, so that only approved students can make
 * the server buffer an upload. Requests that declare a body over the limit are refused without
 * reading it. The signed-in user is kept on req for the upload handler.
 */
exports.authorize = async (req, res, next) => {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_IMAGE_BYTES) {
    throw httpError(413, 'image-too-large', 'Photos must be 10 MB or smaller.');
  }
  req.approvedUser = await requireApprovedUser(req, res);
  // Checked before the body is read, so a refused upload isn't buffered first.
  assertWithinLimit('imageUpload', req.approvedUser.userId);
  next();
};

/**
 * POST /api/cc/images
 */
exports.upload = async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    throw httpError(400, 'image-required', 'Choose a photo to upload.');
  }
  if (req.body.length > MAX_IMAGE_BYTES) {
    throw httpError(400, 'image-too-large', 'Photos must be 10 MB or smaller.');
  }

  const { sdk } = req.approvedUser || (await requireApprovedUser(req, res));
  const filename = String(req.query.filename || 'photo.jpg').replace(/[^\w.\-]+/g, '_');

  try {
    // The Sharetribe SDK accepts a Buffer as the image file body.
    const response = await sdk.images.upload(
      {
        image: imageFile(req.body, req.headers?.['content-type']),
      },
      {
        expand: true,
      }
    );
    const image = response.data.data;
    const variants = image.attributes?.variants || {};
    const preview =
      variants['listing-card'] ||
      variants['scaled-medium'] ||
      variants['landscape-crop'] ||
      Object.values(variants)[0];
    const url = preview?.url || null;
    // Housing posts may use this picture only after it is recorded for the student who uploaded it.
    if (image.id?.uuid && url) {
      try {
        await db.query(
          `insert into uploaded_images (image_id, user_id, url)
           values ($1, $2, $3)
           on conflict (image_id) do nothing`,
          [image.id.uuid, (req.approvedUser || {}).userId, photoUrlOf(url)]
        );
      } catch (e) {
        if (e.status !== 400) throw e;
      }
    }

    res.status(201).json({
      image: {
        id: image.id.uuid,
        url,
        filename,
      },
    });
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      throw httpError(401, 'sign-in-required', 'Sign in to upload a photo.');
    }
    const first = e?.data?.errors?.[0];
    throw httpError(
      e.status || 400,
      'upload-failed',
      first?.title || first?.detail || 'Could not upload that photo.'
    );
  }
};
