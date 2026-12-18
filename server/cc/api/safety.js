/**
 * Reporting and blocking. App stores require both for apps where students post and message.
 *
 * Reports are kept in Postgres for the team, like support cases. safety/reports.js lists them
 * and acts on them. Blocks are enforced here on the server: two students on either side of a
 * block can't message each other, and their conversations and board posts are hidden from each
 * other. The apps also hide a blocked student's listings.
 */

const { types } = require('sharetribe-flex-sdk');
const { httpError } = require('../auth/httpError');
const { createRateLimiter } = require('../auth/rateLimit');
const { displayNameOf } = require('../people');
const boardsStore = require('../boards/store');
const messagingStore = require('../messaging/store');
const store = require('../safety/store');
const { requireUser } = require('./requireUser');

const { UUID } = types;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DETAILS_LENGTH = 1000;

exports.REPORT_REASONS = {
  spam: 'Spam',
  scam: 'Scam or fraud',
  harassment: 'Harassment or hate',
  inappropriate: 'Sexual or violent content',
  prohibited: 'Prohibited item or service',
  other: 'Something else',
};

const reportLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 20 });
const blockLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 30 });

const notFound = () => httpError(404, 'not-found', 'That is no longer here.');

const otherPersonIn = (thread, userId) =>
  thread.starter_id === userId ? thread.owner_id : thread.starter_id;

const otherNameIn = (thread, userId) =>
  thread.starter_id === userId ? thread.owner_name : thread.starter_name;

/**
 * Another student's public profile from Sharetribe, or a 404.
 */
const findPerson = async (sdk, id) => {
  if (!UUID_PATTERN.test(String(id || ''))) throw notFound();
  try {
    return (await sdk.users.show({ id: new UUID(id) })).data.data;
  } catch (e) {
    if ([400, 403, 404].includes(e?.status)) throw notFound();
    throw e;
  }
};

/**
 * What is being reported, checked: it exists and the reporter can see it.
 *
 * @returns {Promise<{ targetId: string, targetUserId: string, targetTitle: string }>}
 */
const findTarget = async ({ sdk, userId, kind, id }) => {
  const rawId = String(id || '').trim();
  if (kind === 'listing') {
    if (!UUID_PATTERN.test(rawId)) throw notFound();
    let response;
    try {
      response = await sdk.listings.show({ id: new UUID(rawId), include: ['author'] });
    } catch (e) {
      if ([400, 403, 404].includes(e?.status)) throw notFound();
      throw e;
    }
    const listing = response.data.data;
    return {
      targetId: listing.id.uuid,
      targetUserId: listing.relationships?.author?.data?.id?.uuid || '',
      targetTitle: listing.attributes?.title || '',
    };
  }
  if (kind === 'post') {
    const post = await boardsStore.findOpen(rawId);
    if (!post) throw notFound();
    return { targetId: String(post.id), targetUserId: post.author_id, targetTitle: post.title };
  }
  if (kind === 'conversation') {
    const thread = await messagingStore.findFor({ threadId: rawId, userId });
    if (!thread) throw notFound();
    return {
      targetId: String(thread.id),
      targetUserId: otherPersonIn(thread, userId),
      targetTitle: thread.context_title || `Conversation with ${otherNameIn(thread, userId)}`,
    };
  }
  if (kind === 'user') {
    const person = await findPerson(sdk, rawId);
    return {
      targetId: person.id.uuid,
      targetUserId: person.id.uuid,
      targetTitle: displayNameOf(person),
    };
  }
  throw httpError(400, 'unknown-report', 'Pick what you are reporting.');
};

/**
 * POST /api/cc/reports
 * Body: { kind: 'listing' | 'post' | 'conversation' | 'user', id, reason, details? }
 * Open to anyone signed in.
 */
exports.create = async (req, res) => {
  const { sdk, user, userId } = await requireUser(req, res);
  const kind = String(req.body?.kind || '');
  const reason = String(req.body?.reason || '');
  if (!exports.REPORT_REASONS[reason]) {
    throw httpError(400, 'reason-required', 'Pick a reason for the report.');
  }
  const details = typeof req.body?.details === 'string' ? req.body.details.trim() : '';
  if (details.length > MAX_DETAILS_LENGTH) {
    throw httpError(
      400,
      'details-too-long',
      `Keep the details under ${MAX_DETAILS_LENGTH} characters.`
    );
  }
  if (!reportLimiter.check(userId).ok) {
    throw httpError(
      429,
      'slow-down',
      'You have sent a lot of reports. We will review them. Try again in an hour.'
    );
  }

  const target = await findTarget({ sdk, userId, kind, id: req.body?.id });
  if (target.targetUserId === userId) {
    throw httpError(400, 'own-content', 'This is yours, so there is nothing to report.');
  }
  // A second report of the same thing is not saved again, and the answer is the same.
  await store.createReport({
    reporterId: userId,
    reporterName: displayNameOf(user),
    reporterEmail: user.attributes?.email || '',
    targetKind: kind,
    ...target,
    reason,
    details,
  });
  res.status(201).json({ ok: true });
};

/**
 * GET /api/cc/blocks
 * The students the signed-in student has blocked.
 */
exports.list = async (req, res) => {
  const { userId } = await requireUser(req, res);
  const rows = await store.listBlocked(userId);
  res.json({
    blocked: rows.map(row => ({
      id: row.blocked_id,
      name: row.blocked_name,
      blockedAt: row.created_at,
    })),
  });
};

/**
 * POST /api/cc/blocks
 * Body: { userId }
 */
exports.add = async (req, res) => {
  const { sdk, userId } = await requireUser(req, res);
  const otherId = String(req.body?.userId || '').trim();
  if (otherId === userId) throw httpError(400, 'own-account', 'You cannot block yourself.');
  if (!blockLimiter.check(userId).ok) {
    throw httpError(429, 'slow-down', 'That was a lot at once. Wait a moment and try again.');
  }
  const person = await findPerson(sdk, otherId);
  await store.block({
    blockerId: userId,
    blockedId: person.id.uuid,
    blockedName: displayNameOf(person),
  });
  res.status(201).json({ ok: true });
};

/**
 * DELETE /api/cc/blocks/:userId
 */
exports.remove = async (req, res) => {
  const { userId } = await requireUser(req, res);
  await store.unblock({ blockerId: userId, blockedId: String(req.params.userId || '') });
  res.json({ ok: true });
};

/**
 * Refuses when either student has blocked the other. Call it before a message is sent.
 *
 * @param {Object} thread a threads row the signed-in student is in
 * @param {string} userId the signed-in student
 */
exports.assertCanMessage = async (thread, userId) => {
  if (await store.isBlockedBetween(userId, otherPersonIn(thread, userId))) {
    throw httpError(403, 'blocked', 'You cannot message this person.');
  }
};

/**
 * Leaves out what comes from students on either side of a block with this one.
 *
 * @param {string} userId the signed-in student
 * @param {Array<Object>} rows threads or board_posts rows
 * @param {(row: Object) => string} personOf whose row it is
 * @returns {Promise<Array<Object>>}
 */
exports.withoutBlocked = async (userId, rows, personOf) => {
  if (rows.length === 0) return rows;
  const blocked = await store.blockedEitherWay(userId);
  return blocked.size === 0 ? rows : rows.filter(row => !blocked.has(personOf(row)));
};

exports.otherPersonIn = otherPersonIn;
