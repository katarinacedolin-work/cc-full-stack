/**
 * "Get help": a student writes to the Campus Connect team.
 *
 * The request is kept in Postgres for the team to read. Nothing is emailed from here.
 */

const { types } = require('sharetribe-flex-sdk');
const { httpError } = require('../auth/httpError');
const { createRateLimiter } = require('../auth/rateLimit');
const { displayNameOf } = require('../people');
const store = require('../support/store');
const { requireUser } = require('./requireUser');

const { UUID } = types;

const MAX_TOPIC_LENGTH = 120;
const MAX_MESSAGE_LENGTH = 2000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const caseLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 });

/**
 * The order a support case points at, if the signed-in student is the buyer or the provider.
 * The case would otherwise attach another student's transaction to the support tooling.
 *
 * @param {Object} params
 * @param {Object} params.sdk Marketplace SDK acting as the signed-in student
 * @param {string} params.userId the signed-in student's id
 * @param {*} params.orderId the order id from the request body, possibly empty
 * @returns {Promise<string>} the order id, or '' when none was given
 */
const verifiedOrderId = async ({ sdk, userId, orderId }) => {
  const id = String(orderId || '').trim();
  if (!id) return '';
  const notYours = httpError(
    404,
    'order-not-found',
    'We could not find that order on your account.'
  );
  if (!UUID_PATTERN.test(id)) throw notYours;

  let tx;
  try {
    // Sharetribe only shows a transaction to the two people in it.
    tx = (await sdk.transactions.show({ id: new UUID(id) })).data.data;
  } catch (e) {
    if ([400, 401, 403, 404].includes(e?.status)) throw notYours;
    throw e;
  }
  const customerId = tx.relationships?.customer?.data?.id?.uuid;
  const providerId = tx.relationships?.provider?.data?.id?.uuid;
  if (customerId !== userId && providerId !== userId) throw notYours;
  return tx.id.uuid;
};

/**
 * POST /api/cc/support
 * Body: { topic, message, orderId? }
 * Open to anyone signed in, including a student who is still waiting to be verified.
 */
exports.create = async (req, res) => {
  const { sdk, user, userId } = await requireUser(req, res);
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message) throw httpError(400, 'message-required', 'Tell us a little about what happened.');
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw httpError(
      400,
      'message-too-long',
      `Keep it under ${MAX_MESSAGE_LENGTH} characters. You can send the rest in a second request.`
    );
  }
  if (!caseLimiter.check(userId).ok) {
    throw httpError(
      429,
      'slow-down',
      'You have sent several requests already. We will get to them. Try again in an hour.'
    );
  }

  const orderId = await verifiedOrderId({ sdk, userId, orderId: req.body?.orderId });

  await store.create({
    userId,
    userName: displayNameOf(user),
    userEmail: user.attributes?.email || '',
    topic: (typeof req.body?.topic === 'string' ? req.body.topic : '')
      .trim()
      .slice(0, MAX_TOPIC_LENGTH),
    message,
    orderId,
  });
  res.status(201).json({ ok: true });
};
