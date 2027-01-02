/**
 * Blocks and reports, in Postgres.
 */

const db = require('../db');

/**
 * Blocks a student. Blocking someone already blocked changes nothing.
 *
 * @param {Object} block
 * @param {string} block.blockerId
 * @param {string} block.blockedId
 * @param {string} [block.blockedName]
 */
exports.block = async ({ blockerId, blockedId, blockedName = '' }) => {
  await db.query(
    `insert into user_blocks (blocker_id, blocked_id, blocked_name)
     values ($1, $2, $3)
     on conflict (blocker_id, blocked_id) do nothing`,
    [blockerId, blockedId, blockedName]
  );
};

/**
 * @returns {Promise<boolean>} whether there was a block to remove
 */
exports.unblock = async ({ blockerId, blockedId }) => {
  const { rowCount } = await db.query(
    'delete from user_blocks where blocker_id = $1 and blocked_id = $2',
    [blockerId, blockedId]
  );
  return rowCount > 0;
};

/**
 * The students someone has blocked, newest first.
 *
 * @returns {Promise<Array<{ blocked_id: string, blocked_name: string, created_at: Date }>>}
 */
exports.listBlocked = async blockerId => {
  const { rows } = await db.query(
    `select blocked_id, blocked_name, created_at from user_blocks
     where blocker_id = $1
     order by created_at desc`,
    [blockerId]
  );
  return rows;
};

/**
 * Everyone on either side of a block with this student: the people they blocked and the people
 * who blocked them. Content between them is hidden both ways.
 *
 * @returns {Promise<Set<string>>}
 */
exports.blockedEitherWay = async userId => {
  const { rows } = await db.query(
    `select blocked_id as id from user_blocks where blocker_id = $1
     union
     select blocker_id as id from user_blocks where blocked_id = $1`,
    [userId]
  );
  return new Set(rows.map(row => row.id));
};

/**
 * @returns {Promise<boolean>} whether either student has blocked the other
 */
exports.isBlockedBetween = async (a, b) => {
  if (!a || !b) return false;
  const { rows } = await db.query(
    `select 1 from user_blocks
     where (blocker_id = $1 and blocked_id = $2) or (blocker_id = $2 and blocked_id = $1)
     limit 1`,
    [a, b]
  );
  return rows.length > 0;
};

/**
 * Saves a report for the team. A second report of the same thing by the same student while the
 * first is still open is not saved again.
 *
 * @returns {Promise<Object|null>} the content_reports row, or null when it was already reported
 */
exports.createReport = async ({
  reporterId,
  reporterName = '',
  reporterEmail = '',
  targetKind,
  targetId,
  targetUserId = '',
  targetTitle = '',
  reason,
  details = '',
}) => {
  const { rows } = await db.query(
    `insert into content_reports (reporter_id, reporter_name, reporter_email, target_kind,
       target_id, target_user_id, target_title, reason, details)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     on conflict (reporter_id, target_kind, target_id) where status = 'open' do nothing
     returning *`,
    [
      reporterId,
      reporterName,
      reporterEmail,
      targetKind,
      targetId,
      targetUserId,
      targetTitle,
      reason,
      details,
    ]
  );
  return rows[0] || null;
};

/**
 * Open reports, oldest first, for the team.
 */
exports.listOpenReports = async (limit = 100) => {
  const { rows } = await db.query(
    `select * from content_reports where status = 'open' order by created_at, id limit $1`,
    [limit]
  );
  return rows;
};

/**
 * Marks a report handled.
 *
 * @returns {Promise<Object|null>} the row, or null when there is no open report with that id
 */
exports.resolveReport = async ({ id, resolution }) => {
  const { rows } = await db.query(
    `update content_reports set status = 'resolved', resolution = $2, resolved_at = now()
     where id = $1 and status = 'open'
     returning *`,
    [id, resolution]
  );
  return rows[0] || null;
};

/**
 * Removes what Campus Connect's own database keeps about a student whose account was deleted.
 * Sharetribe deletes the account itself and closes its listings.
 *
 * Messages they sent stay with the other person, under "Deleted account". Reports stay for the
 * team, without the reporter's name and email.
 *
 * @param {string} userId
 */
exports.forgetUser = async userId => {
  await db.transaction(async client => {
    const run = (sql, params = [userId]) => client.query(sql, params);
    await run('delete from board_posts where author_id = $1');
    await run('delete from listing_views where seller_id = $1');
    await run('delete from notifications where user_id = $1');
    await run('delete from user_settings where user_id = $1');
    await run('delete from google_calendar_connections where user_id = $1');
    await run('delete from user_activity where user_id = $1');
    await run('delete from thread_state where user_id = $1');
    await run(`update threads set starter_name = 'Deleted account' where starter_id = $1`);
    await run(`update threads set owner_name = 'Deleted account' where owner_id = $1`);
    await run('delete from user_blocks where blocker_id = $1 or blocked_id = $1');
    await run(
      `update content_reports set reporter_name = '', reporter_email = '' where reporter_id = $1`
    );
    await run(`update support_cases set user_name = '', user_email = '' where user_id = $1`);
    await run('delete from event_door_helpers where helper_user_id = $1 or host_id = $1');
  });
};
