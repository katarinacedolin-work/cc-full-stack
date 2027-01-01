/**
 * The inbox: opening conversations, reading them, and sending messages.
 *
 * A conversation about a listing or an order is carried by a Sharetribe transaction, so
 * Sharetribe emails the other person when a message arrives. The first message about a listing
 * starts that transaction as an inquiry. Every other conversation, with a seller or about a
 * board post, lives in Postgres only.
 */

const { types } = require('sharetribe-flex-sdk');
const { httpError } = require('../auth/httpError');
const { createRateLimiter } = require('../auth/rateLimit');
const log = require('../../log');
const { displayNameOf } = require('../people');
const { processAliasFor } = require('../listings/mapListing');
const store = require('../messaging/store');
const { deliver } = require('../messaging/deliver');
const { toConversation } = require('../messaging/mapConversation');
const { threadFromTransaction } = require('../messaging/fromTransaction');
const notifications = require('../notifications/store');
const boards = require('../boards/store');
const { contextTitleOf } = require('../boards/mapPost');
const { requireUser, requireApprovedUser } = require('./requireUser');
const safety = require('./safety');

const { UUID } = types;

const MAX_MESSAGE_LENGTH = 2000;
// New conversations one student can start in a day. Replies and reopening are not counted.
const MAX_NEW_CONVERSATIONS_PER_DAY = 40;

const assertCanStartConversation = async userId => {
  if ((await store.startedToday(userId)) >= MAX_NEW_CONVERSATIONS_PER_DAY) {
    throw httpError(
      429,
      'too-many-conversations',
      'You have started a lot of conversations today. Try again tomorrow.'
    );
  }
};

// The kind of conversation each kind of board post starts.
const THREAD_KIND = { job: 'job', housing: 'housing', ticket: 'ticket-post' };

// Fast enough for a real chat, slow enough that a script can't flood someone's inbox.
const sendLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30 });
const openLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30 });

const sideOf = req => (req.query.side === 'seller' ? 'seller' : 'buyer');

const asUuid = (value, error) => {
  const id = String(value || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw error;
  return new UUID(id);
};

const notFound = () => httpError(404, 'conversation-not-found', 'That conversation is not here.');

// The conversation, if the signed-in student is one of the two people in it.
const threadFor = async (threadId, userId) => {
  const thread = await store.findFor({ threadId, userId });
  if (!thread) throw notFound();
  return thread;
};

const respondWith = async (res, threadId, userId, status = 200) => {
  const thread = await threadFor(threadId, userId);
  const messages = await store.messagesFor([thread.id]);
  res
    .status(status)
    .json({ conversation: toConversation(thread, messages.get(thread.id) || [], userId) });
};

/**
 * GET /api/cc/conversations?side=buyer|seller
 */
exports.list = async (req, res) => {
  const { userId } = await requireUser(req, res);
  const threads = await safety.withoutBlocked(
    userId,
    await store.listFor({ userId, side: sideOf(req) }),
    thread => safety.otherPersonIn(thread, userId)
  );
  const messages = await store.messagesFor(threads.map(thread => thread.id));
  res.json({
    conversations: threads.map(thread =>
      toConversation(thread, messages.get(thread.id) || [], userId)
    ),
  });
};

const openForOrder = async ({ sdk, orderId }) => {
  const missing = httpError(404, 'order-not-found', 'That order is no longer here.');
  let response;
  try {
    // Sharetribe only shows a transaction to the two people in it.
    response = await sdk.transactions.show({
      id: asUuid(orderId, missing),
      include: ['listing', 'customer', 'provider'],
    });
  } catch (e) {
    throw missing;
  }
  const tx = response.data.data;
  return (
    (await store.findByTransaction(tx.id.uuid)) ||
    store.create(threadFromTransaction(tx, response.data.included || []))
  );
};

const openForListing = async ({ sdk, user, userId, listingId }) => {
  const missing = httpError(404, 'listing-not-found', 'That listing is no longer here.');
  let response;
  try {
    response = await sdk.listings.show({ id: asUuid(listingId, missing), include: ['author'] });
  } catch (e) {
    throw missing;
  }
  const listing = response.data.data;
  const authorId = listing.relationships?.author?.data?.id?.uuid;
  if (!authorId) throw missing;
  if (authorId === userId) {
    throw httpError(400, 'own-listing', 'This is your own listing.');
  }
  const existing = await store.findForListing({ listingId: listing.id.uuid, starterId: userId });
  if (existing) return existing;
  await assertCanStartConversation(userId);

  const author = (response.data.included || []).find(
    entity => entity.type === 'user' && entity.id.uuid === authorId
  );
  return store.create({
    kind: 'order',
    contextId: listing.id.uuid,
    contextTitle: listing.attributes.title || '',
    starterId: userId,
    starterName: displayNameOf(user),
    ownerId: authorId,
    ownerName: displayNameOf(author),
  });
};

// Whether a student has a store or a published listing, which is what makes them a seller.
const sellsSomething = async (sdk, other) => {
  const stores = other.attributes?.profile?.publicData?.stores;
  if (Array.isArray(stores) && stores.length > 0) return true;
  try {
    const response = await sdk.listings.query({ authorId: other.id, perPage: 1 });
    return (response.data.data || []).length > 0;
  } catch (e) {
    return false;
  }
};

// `personal` is a message to a student found by name. It stays on the buyer pages for both people,
// because the one who receives it may not have a Seller Hub. `sellerId` alone is a buyer writing to
// a seller, which the seller reads in Seller Hub.
const openDirect = async ({ sdk, user, userId, sellerId, personal }) => {
  const contextId = personal ? store.PERSONAL : '';
  const missing = httpError(
    404,
    'student-not-found',
    'That student is no longer on Campus Connect.'
  );
  if (String(sellerId) === userId) {
    throw httpError(400, 'own-profile', 'This is your own profile.');
  }
  let other;
  try {
    other = (await sdk.users.show({ id: asUuid(sellerId, missing) })).data.data;
  } catch (e) {
    throw missing;
  }
  if (other.attributes?.banned || other.attributes?.deleted) throw missing;

  const existing = await store.findDirect(userId, other.id.uuid, contextId);
  if (existing) return existing;
  // A new direct conversation is only for reaching a seller. Account ids are on every listing,
  // so without this anyone could write to any student.
  if (!personal && !(await sellsSomething(sdk, other))) {
    throw httpError(403, 'not-a-seller', 'You can message students about what they sell.');
  }
  await assertCanStartConversation(userId);
  return store.create({
    kind: 'direct',
    contextId,
    starterId: userId,
    starterName: displayNameOf(user),
    ownerId: other.id.uuid,
    ownerName: displayNameOf(other),
  });
};

// A conversation about a post is between its author and the student who answered it.
const openForPost = async ({ user, userId, postId }) => {
  const post = await boards.findOpen(postId);
  if (!post) throw httpError(404, 'post-not-found', 'That post is no longer on the board.');
  if (post.author_id === userId) throw httpError(400, 'own-post', 'This is your own post.');
  const kind = THREAD_KIND[post.kind];
  // Answering the same post again goes back to that conversation instead of starting another.
  const existing = await store.findForPost({ kind, postId: post.id, starterId: userId });
  if (existing) return existing;
  await assertCanStartConversation(userId);
  return store.create({
    kind,
    contextId: String(post.id),
    contextTitle: contextTitleOf(post),
    starterId: userId,
    starterName: displayNameOf(user),
    ownerId: post.author_id,
    ownerName: post.author_name,
  });
};

/**
 * POST /api/cc/conversations
 * Body: { orderId } | { listingId } | { sellerId } | { postId }
 * Finds the conversation about that order, that listing or that board post, or with that
 * seller, and starts one when there is none. Nothing reaches the other person until a message
 * is sent.
 */
exports.open = async (req, res) => {
  const { sdk, user, userId } = await requireApprovedUser(req, res);
  if (!openLimiter.check(userId).ok) {
    throw httpError(429, 'slow-down', 'That was a lot at once. Wait a moment and try again.');
  }
  const { orderId, listingId, sellerId, postId, personId } = req.body || {};

  let thread;
  if (orderId) thread = await openForOrder({ sdk, orderId });
  else if (listingId) thread = await openForListing({ sdk, user, userId, listingId });
  else if (postId) thread = await openForPost({ user, userId, postId });
  else if (sellerId) thread = await openDirect({ sdk, user, userId, sellerId });
  else if (personId) {
    thread = await openDirect({ sdk, user, userId, sellerId: personId, personal: true });
  }
  else throw httpError(400, 'nothing-to-open', 'Pick who to message first.');
  if (!thread) throw notFound();
  await safety.assertCanMessage(thread, userId);

  // Having it open is what makes an empty conversation show up in this person's inbox.
  await store.markRead({ threadId: thread.id, userId });
  await notifications.markThreadRead({ threadId: thread.id, userId });
  await respondWith(res, thread.id, userId, 201);
};

// The first message about a listing starts a Sharetribe transaction to carry the conversation.
const startInquiry = async (sdk, thread) => {
  const gone = httpError(
    409,
    'listing-unavailable',
    'This listing is not available right now, so its seller cannot be messaged about it.'
  );
  let listing;
  try {
    listing = (await sdk.listings.show({ id: new UUID(thread.context_id) })).data.data;
  } catch (e) {
    throw gone;
  }
  try {
    const response = await sdk.transactions.initiate({
      processAlias: processAliasFor(listing),
      transition: 'transition/inquire',
      params: { listingId: listing.id },
    });
    return response.data.data.id.uuid;
  } catch (e) {
    log.error(e, 'cc-inquiry-failed', { listingId: thread.context_id });
    throw gone;
  }
};

/**
 * POST /api/cc/conversations/:id/messages
 * Body: { text }
 */
exports.send = async (req, res) => {
  const { sdk, userId } = await requireApprovedUser(req, res);
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) throw httpError(400, 'message-required', 'Write a message first.');
  if (text.length > MAX_MESSAGE_LENGTH) {
    throw httpError(
      400,
      'message-too-long',
      `Keep a message under ${MAX_MESSAGE_LENGTH} characters.`
    );
  }
  if (!sendLimiter.check(userId).ok) {
    throw httpError(429, 'slow-down', 'You are sending messages very fast. Wait a moment.');
  }

  let thread = await threadFor(req.params.id, userId);
  await safety.assertCanMessage(thread, userId);

  if (thread.kind === 'order') {
    if (!thread.transaction_id) {
      // Only the buyer can turn a question into a Sharetribe inquiry.
      if (thread.starter_id !== userId) throw notFound();
      const transactionId = await startInquiry(sdk, thread);
      thread = await store.attachTransaction(thread.id, transactionId);
    }
    let sent;
    try {
      sent = await sdk.messages.send({
        transactionId: new UUID(thread.transaction_id),
        content: text,
      });
    } catch (e) {
      log.error(e, 'cc-message-send-failed', { threadId: thread.id });
      throw httpError(502, 'send-failed', 'That message could not be sent. Try again.');
    }
    const message = sent.data.data;
    await deliver({
      thread,
      senderId: userId,
      body: text,
      sharetribeId: message.id.uuid,
      createdAt: message.attributes?.createdAt || null,
    });
  } else {
    await deliver({ thread, senderId: userId, body: text });
  }

  await respondWith(res, thread.id, userId, 201);
};

/**
 * POST /api/cc/conversations/:id/read
 */
exports.markRead = async (req, res) => {
  const { userId } = await requireUser(req, res);
  const thread = await threadFor(req.params.id, userId);
  await store.markRead({ threadId: thread.id, userId });
  await notifications.markThreadRead({ threadId: thread.id, userId });
  res.json({ ok: true });
};

/**
 * POST /api/cc/conversations/:id/done
 * Body: { done }
 */
exports.setDone = async (req, res) => {
  const { userId } = await requireUser(req, res);
  const thread = await threadFor(req.params.id, userId);
  await store.setDone({ threadId: thread.id, userId, done: req.body?.done === true });
  res.json({ ok: true });
};
