/**
 * What Campus Connect does with a connected calendar. None of it may stop a booking: a Google
 * problem is logged, and the order carries on without the calendar.
 */

const crypto = require('crypto');
const log = require('../../log');
const google = require('./google');
const store = require('./store');

/** One event per booking, so accepting twice can't create two. */
const eventIdFor = transactionId =>
  crypto
    .createHash('sha256')
    .update(`cc-booking:${transactionId}`)
    .digest('hex');

/** An access token for a connected seller, or null if they have no working connection. */
const accessFor = async userId => {
  if (!google.isConfigured()) return null;
  const connection = await store.find(userId);
  if (!connection) return null;
  try {
    return await google.accessToken(connection.refreshToken);
  } catch (e) {
    // The seller removed access in their Google account. Forget it so the page offers to
    // connect again.
    if (e.reason === 'invalid_grant') await store.remove(userId);
    throw e;
  }
};

/** Busy periods from the seller's calendar, or none. */
const busyFor = async (userId, start, end) => {
  try {
    const access = await accessFor(userId);
    return access ? await google.busyTimes(access, start, end) : [];
  } catch (e) {
    log.error(e, 'cc-calendar-busy-failed');
    return [];
  }
};

/** The open windows with the busy periods cut out. */
const subtractBusy = (windows, busy) =>
  busy.reduce((open, period) => {
    const from = new Date(period.start).getTime();
    const to = new Date(period.end).getTime();
    return open.flatMap(window => {
      const start = new Date(window.start).getTime();
      const end = new Date(window.end).getTime();
      if (to <= start || from >= end) return [window];
      return [
        ...(from > start ? [{ ...window, start: new Date(start), end: new Date(from) }] : []),
        ...(to < end ? [{ ...window, start: new Date(to), end: new Date(end) }] : []),
      ];
    });
  }, windows);

/**
 * Puts an accepted booking on the seller's calendar and emails the buyer an invite.
 *
 * @returns {Promise<'sent'|'not-connected'|'failed'>}
 */
const inviteForBooking = async ({ sellerId, transactionId, start, end, ...details }) => {
  try {
    const access = await accessFor(sellerId);
    if (!access) return 'not-connected';
    const { title, location, buyerEmail, buyerName, url } = details;
    await google.insertEvent(access, {
      id: eventIdFor(transactionId),
      summary: title,
      location,
      description: `Booked through Campus Connect.${url ? `\n${url}` : ''}`,
      start: { dateTime: new Date(start).toISOString() },
      end: { dateTime: new Date(end).toISOString() },
      attendees: [{ email: buyerEmail, displayName: buyerName }],
    });
    return 'sent';
  } catch (e) {
    // 409 means this booking's event is already there.
    if (e.status === 409) return 'sent';
    log.error(e, 'cc-calendar-invite-failed');
    return 'failed';
  }
};

/** Takes a cancelled booking off both calendars. */
const cancelBookingInvite = async (sellerId, transactionId) => {
  try {
    const access = await accessFor(sellerId);
    if (access) await google.deleteEvent(access, eventIdFor(transactionId));
  } catch (e) {
    if (e.status === 404 || e.status === 410) return;
    log.error(e, 'cc-calendar-cancel-failed');
  }
};

module.exports = { eventIdFor, busyFor, subtractBusy, inviteForBooking, cancelBookingInvite };
