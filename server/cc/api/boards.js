/**
 * The boards: the Job Board, housing posts, and the ticket chat.
 *
 * A post belongs to the student who wrote it. Nothing is bought through one; other students
 * message its author, and that conversation is opened in conversations.js.
 */

const { httpError } = require('../auth/httpError');
const { createRateLimiter } = require('../auth/rateLimit');
const { displayNameOf } = require('../people');
const db = require('../db');
const store = require('../boards/store');
const { readPost, isBoard, photoUrlOf } = require('../boards/rules');
const { toPost } = require('../boards/mapPost');
const { requireUser, requireApprovedUser } = require('./requireUser');
const safety = require('./safety');

// Plenty for someone posting by hand.
const postLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 });

/**
 * GET /api/cc/board-posts?kind=job|housing|ticket
 * Reading needs a verified campus user, same as posting: password signup creates a session
 * before the @sdsu.edu mailbox is verified, and posts carry names, locations, pay and rent.
 */
exports.list = async (req, res) => {
  const { userId } = await requireApprovedUser(req, res);
  const kind = String(req.query.kind || '');
  if (!isBoard(kind)) throw httpError(400, 'unknown-board', 'That board does not exist.');
  const rows = await safety.withoutBlocked(
    userId,
    await store.listOpen(kind),
    row => row.author_id
  );
  res.json({ posts: rows.map(row => toPost(row, userId)) });
};

/**
 * POST /api/cc/board-posts
 * Body: { kind: 'job', title, where, schedule, pay, summary }
 *     | { kind: 'housing', title, place, dates, rent, summary }
 *     | { kind: 'ticket', ticketKind: 'resell' | 'request', event, price }
 */
exports.create = async (req, res) => {
  const { user, userId } = await requireApprovedUser(req, res);
  const post = readPost(req.body);
  if (!postLimiter.check(userId).ok) {
    throw httpError(429, 'slow-down', 'That is a lot of posts at once. Try again in a while.');
  }
  if (post.kind === 'housing' && post.details.imageId) {
    const { rows } = await db.query(
      'select url from uploaded_images where image_id = $1 and user_id = $2',
      [post.details.imageId, userId]
    );
    if (!rows[0]) {
      throw httpError(400, 'photo-invalid', 'That photo could not be saved. Upload it again.');
    }
    post.details.imageUrl = photoUrlOf(rows[0].url);
  }
  const row = await store.create({ ...post, authorId: userId, authorName: displayNameOf(user) });
  res.status(201).json({ post: toPost(row, userId) });
};

/**
 * DELETE /api/cc/board-posts/:id
 * Takes your own post off its board. Conversations about it stay in both inboxes.
 */
exports.remove = async (req, res) => {
  const { userId } = await requireUser(req, res);
  const closed = await store.close({ id: req.params.id, authorId: userId });
  if (!closed) throw httpError(404, 'post-not-found', 'That post is no longer on the board.');
  res.json({ ok: true });
};
