/**
 * Checkout and order transitions for /api/cc.
 */

const { types } = require('sharetribe-flex-sdk');
const {
  createCookieTokenStore,
  getSdk,
  getTrustedSdk,
  fetchCommission,
} = require('../../api-util/sdk');
const { transactionLineItems } = require('../../api-util/lineItems');
const { constructValidLineItems } = require('../../api-util/lineItemHelpers');
const { getIntegrationSdk } = require('../integrationSdk');

const MAX_REVIEW_TEXT = 1000;
const MAX_DISPUTE_REASON = 100;
const { httpError } = require('../auth/httpError');
const { assertCampusVerified } = require('../auth/campusAccess');
const log = require('../../log');
const db = require('../db');
const { parseSlot, durationMinutes } = require('../time');
const {
  toCampusOrder,
  isListedOrder,
  buyerCanCancelService,
  BOOKING_PROCESS,
  PURCHASE_PROCESS,
} = require('../orders/mapOrder');
const { processAliasFor } = require('../listings/mapListing');
const notifications = require('../notifications/store');
const { readyKey } = require('../notifications/orderEvents');
const { eventProblem } = require('../tickets/rules');
const { issueFor } = require('../tickets/complete');
const ticketStore = require('../tickets/store');
const { inviteForBooking, cancelBookingInvite } = require('../calendar');

const TICKET_PROCESS = 'cc-ticket';

const { UUID } = types;

const TX_INCLUDE = {
  expand: true,
  include: ['listing', 'provider', 'customer', 'booking'],
};

const requireUser = async (req, res) => {
  const tokenStore = createCookieTokenStore(req, res);
  const sdk = getSdk(req, res, tokenStore);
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
  return { sdk, tokenStore, user };
};

const sharetribeMessage = (error, fallback) => {
  const first = error?.data?.errors?.[0];
  return first?.title || first?.detail || fallback;
};

// Sharetribe answers 409 when the requested transition isn't allowed from the current state
// (already moved on, or not part of the process). Anything else is a real failure.
const TRANSITION_NOT_ALLOWED_CODES = ['transaction-invalid-transition'];
const isTransitionNotAllowed = error =>
  error?.status === 409 &&
  (error?.data?.errors || []).some(err => TRANSITION_NOT_ALLOWED_CODES.includes(err?.code));

const getFlags = async transactionId => {
  const { rows } = await db.query(
    'select ready_for_pickup, cancel_reason, cancelled_by, cancel_message_sent from order_flags where transaction_id = $1',
    [transactionId]
  );
  return {
    readyForPickup: Boolean(rows[0]?.ready_for_pickup),
    cancelReason: rows[0]?.cancel_reason || '',
    cancelledBy: rows[0]?.cancelled_by || '',
    cancelMessageSent: Boolean(rows[0]?.cancel_message_sent),
  };
};

// For reading an order: without Postgres it still loads, minus the ready-for-pickup notice.
const getFlagsOrNone = transactionId =>
  getFlags(transactionId).catch(e => {
    log.error(e, 'cc-order-flags-failed');
    return {};
  });

const isTicketOrder = tx => (tx.attributes?.processName || '').split('/')[0] === TICKET_PROCESS;

// What the pages may know about an order's ticket. Only the buyer gets the code.
const ticketView = (row, tx, userId) => {
  if (!row) return null;
  const isBuyer = tx.relationships?.customer?.data?.id?.uuid === userId;
  return { status: row.status, usedAt: row.used_at, ...(isBuyer ? { code: row.code } : {}) };
};

const ticketsFor = async transactions => {
  const ids = transactions.filter(isTicketOrder).map(tx => tx.id.uuid);
  try {
    return await ticketStore.findByTransactions(ids);
  } catch (e) {
    log.error(e, 'cc-order-tickets-failed');
    return new Map();
  }
};

// Everything about one order that lives in Postgres rather than in Sharetribe.
const extrasFor = async (tx, userId) => {
  const [flags, tickets] = await Promise.all([getFlagsOrNone(tx.id.uuid), ticketsFor([tx])]);
  return { ...flags, ticket: ticketView(tickets.get(tx.id.uuid), tx, userId) };
};

const markBuyerCancel = async transactionId => {
  await db.query(
    `insert into order_flags (transaction_id, cancelled_by, updated_at)
     values ($1, 'buyer', now())
     on conflict (transaction_id) do update
       set cancelled_by = 'buyer', updated_at = now()`,
    [transactionId]
  );
};

// A refund that did not happen must not leave the buyer marked as the one who cancelled.
const clearBuyerCancel = transactionId =>
  db.query(
    `update order_flags
     set cancelled_by = null, updated_at = now()
     where transaction_id = $1 and cancelled_by = 'buyer' and cancel_reason is null`,
    [transactionId]
  );

// Recorded only after the seller's cancel succeeds, so it replaces a buyer mark whose refund
// did not go through.
const markSellerCancel = transactionId =>
  db.query(
    `insert into order_flags (transaction_id, cancelled_by, updated_at)
     values ($1, 'seller', now())
     on conflict (transaction_id) do update
       set cancelled_by = 'seller', updated_at = now()`,
    [transactionId]
  );

const markCancelMessageSent = transactionId =>
  db.query(
    `update order_flags
     set cancel_message_sent = true, updated_at = now()
     where transaction_id = $1`,
    [transactionId]
  );

const saveCancelReason = async (transactionId, reason) => {
  await db.query(
    `insert into order_flags (transaction_id, cancel_reason, cancelled_by, updated_at)
     values ($1, $2, 'buyer', now())
     on conflict (transaction_id) do update
       set cancel_reason = excluded.cancel_reason, cancelled_by = 'buyer', updated_at = now()`,
    [transactionId, reason]
  );
};

/** Saves the buyer's reason and tells the seller, unless that already happened. */
const finishBuyerCancel = async (sdk, tx, reason) => {
  const flags = await getFlags(tx.id.uuid);
  const cancelReason = flags.cancelReason || reason;
  if (!flags.cancelReason) await saveCancelReason(tx.id.uuid, cancelReason);
  if (flags.cancelMessageSent) return;
  await sdk.messages.send({
    transactionId: tx.id,
    content: `Booking cancelled: ${cancelReason}`,
  });
  await markCancelMessageSent(tx.id.uuid);
};

const setReadyFlag = async (transactionId, ready) => {
  await db.query(
    `insert into order_flags (transaction_id, ready_for_pickup, updated_at)
     values ($1, $2, now())
     on conflict (transaction_id) do update
       set ready_for_pickup = excluded.ready_for_pickup,
           updated_at = now()`,
    [transactionId, ready]
  );
};

// Puts "Ready for pickup" on the buyer's bell. The worker writes the same notification when it
// sees the order marked delivered; they share a key, so the buyer is told once.
const notifyReady = async (tx, included) => {
  const buyerId = tx.relationships?.customer?.data?.id?.uuid;
  const sellerId = tx.relationships?.provider?.data?.id?.uuid;
  const listing = included.find(
    entity =>
      entity.type === 'listing' && entity.id.uuid === tx.relationships?.listing?.data?.id?.uuid
  );
  const publicData = listing?.attributes?.publicData || {};
  try {
    await notifications.write({
      userId: buyerId,
      side: 'buyer',
      category: 'orders',
      setting: 'notifyOrders',
      title: 'Ready for pickup',
      body: listing?.attributes?.title || 'Campus Connect order',
      emoji: publicData.emoji || '',
      accent: publicData.accent || 'cobalt',
      action: 'order',
      targetId: tx.id.uuid,
      dedupeKey: readyKey(tx.id.uuid),
    });
    await notifications.touch([buyerId, sellerId]);
  } catch (e) {
    // The order itself is what matters. The bell catches up from Sharetribe's event feed.
    log.error(e, 'cc-ready-notification-failed', { transactionId: tx.id.uuid });
  }
};

const loadTransaction = async (sdk, id) => {
  const response = await sdk.transactions.show({ id: new UUID(id), ...TX_INCLUDE });
  return { tx: response.data.data, included: response.data.included || [] };
};

const assertParticipant = (tx, userId, role) => {
  const customerId = tx.relationships?.customer?.data?.id?.uuid;
  const providerId = tx.relationships?.provider?.data?.id?.uuid;
  if (role === 'customer' && customerId !== userId) {
    throw httpError(403, 'not-your-order', 'That order is not yours.');
  }
  if (role === 'provider' && providerId !== userId) {
    throw httpError(403, 'not-your-sale', 'That sale is not yours.');
  }
  if (role === 'either' && customerId !== userId && providerId !== userId) {
    throw httpError(403, 'not-your-order', 'That order is not yours.');
  }
};

// Sharetribe puts the PaymentIntent's client secret here after transition/request-payment.
const stripeClientSecret = tx =>
  tx.attributes?.protectedData?.stripePaymentIntents?.default?.stripePaymentIntentClientSecret ||
  null;

const getFlagsFor = async transactionIds => {
  const flags = new Map();
  if (transactionIds.length === 0) return flags;
  try {
    const { rows } = await db.query(
      'select transaction_id, ready_for_pickup, cancel_reason, cancelled_by, cancel_message_sent from order_flags where transaction_id = any($1)',
      [transactionIds]
    );
    rows.forEach(row => {
      flags.set(row.transaction_id, {
        readyForPickup: Boolean(row.ready_for_pickup),
        cancelReason: row.cancel_reason || '',
        cancelledBy: row.cancelled_by || '',
      });
    });
  } catch (e) {
    // Orders still load when Postgres is down; they only lose the ready-for-pickup notice.
    log.error(e, 'cc-order-flags-failed');
  }
  return flags;
};

/**
 * GET /api/cc/orders?role=buyer|seller
 */
exports.list = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  // Sharetribe accepts `order` (bought) and `sale` (sold). `customer` and `provider` are rejected.
  const isSeller = req.query.role === 'seller';
  const only = isSeller ? 'sale' : 'order';
  // `isListedOrder` takes the transaction role, which differs from the query param above.
  const role = isSeller ? 'provider' : 'customer';
  const response = await sdk.transactions.query({
    only,
    ...TX_INCLUDE,
    perPage: 100,
  });
  const included = response.data.included || [];
  const transactions = response.data.data.filter(tx => isListedOrder(tx, role));
  const [flags, tickets] = await Promise.all([
    getFlagsFor(transactions.map(tx => tx.id.uuid)),
    ticketsFor(transactions),
  ]);
  const orders = transactions.map(tx =>
    toCampusOrder(tx, included, {
      ...flags.get(tx.id.uuid),
      ticket: ticketView(tickets.get(tx.id.uuid), tx, user.id.uuid),
    })
  );
  orders.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  res.json({ orders });
};

/**
 * GET /api/cc/orders/:id
 * When the buyer opens an order that is still waiting for payment, the response also carries the
 * Stripe client secret, so they can finish paying after a reload. The seller never gets it.
 */
exports.show = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  try {
    const { tx, included } = await loadTransaction(sdk, req.params.id);
    assertParticipant(tx, user.id.uuid, 'either');
    const extras = await extrasFor(tx, user.id.uuid);
    const order = toCampusOrder(tx, included, extras);
    const isBuyer = tx.relationships?.customer?.data?.id?.uuid === user.id.uuid;
    if (isBuyer && order.status === 'pending-payment') {
      res.json({ order, clientSecret: stripeClientSecret(tx) });
      return;
    }
    res.json({ order });
  } catch (e) {
    // Our own errors (a 403 from assertParticipant) go out as they are. Sharetribe SDK errors also
    // carry a status and a code, but their message is the HTTP client's, not one to show anyone.
    if (e.status && e.code && !e.response && !e.isAxiosError) throw e;
    throw httpError(404, 'order-not-found', 'That order is no longer here.');
  }
};

/**
 * POST /api/cc/orders
 * Body: { listingId, quantity?, date?, time?, paymentMethodId, note? }
 */
exports.create = async (req, res) => {
  const { sdk, tokenStore, user } = await requireUser(req, res);
  const { listingId, quantity = 1, date, time, paymentMethodId, note } = req.body || {};
  if (!listingId) throw httpError(400, 'listing-required', 'Pick a listing first.');
  if (!paymentMethodId) {
    throw httpError(400, 'payment-required', 'Add a card to pay.');
  }

  let listingResponse;
  try {
    listingResponse = await sdk.listings.show({ id: new UUID(listingId) });
  } catch (e) {
    throw httpError(404, 'listing-not-found', 'That listing is no longer here.');
  }
  const listing = listingResponse.data.data;
  const kind = listing.attributes?.publicData?.kind || 'product';
  const processAlias = processAliasFor(listing);
  const currency = listing.attributes.price?.currency || 'USD';

  if (kind === 'service' && !(date && time)) {
    throw httpError(400, 'slot-required', 'Pick a time first.');
  }
  if (kind === 'ticket') {
    const problem = eventProblem(listing.attributes.publicData);
    if (problem) {
      throw httpError(
        400,
        'tickets-not-on-sale',
        problem.code === 'event-started'
          ? 'Ticket sales for this event have ended.'
          : 'Tickets for this event are not on sale right now.'
      );
    }
  }

  const orderData = { currency };
  const params = {
    listingId: new UUID(listingId),
    // The card the buyer just typed into Stripe Elements, as a PaymentMethod id (pm_...).
    paymentMethod: paymentMethodId,
  };

  if (kind === 'service') {
    // date is YYYY-MM-DD and time is like "4:00 PM", both on the campus clock.
    const start = parseBookingStart(date, time);
    params.bookingStart = start;
    params.bookingEnd = new Date(
      start.getTime() + durationMinutes(listing.attributes.publicData) * 60 * 1000
    );
  } else {
    // A ticket order is for one ticket, so each ticket has its own code.
    params.stockReservationQuantity =
      kind === 'ticket' ? 1 : Math.max(1, Math.floor(Number(quantity)) || 1);
    orderData.stockReservationQuantity = params.stockReservationQuantity;
  }

  if (note) {
    params.protectedData = { customerNote: String(note).slice(0, 500) };
  }
  if (kind === 'ticket') {
    // The event time when the ticket was bought. A seller can edit the listing's time straight in
    // Sharetribe afterwards, so the ticket's no-show payout is timed from this copy instead.
    params.protectedData = {
      ...(params.protectedData || {}),
      eventStartsAt: listing.attributes.publicData.eventStartsAt,
    };
  }

  const commissionResponse = await fetchCommission(sdk);
  const commissionAsset = commissionResponse.data.data[0];
  const { providerCommission, customerCommission } =
    commissionAsset?.type === 'jsonAsset' ? commissionAsset.attributes.data : {};

  const lineItems = transactionLineItems(
    listing,
    {
      ...orderData,
      ...params,
      currency,
    },
    providerCommission,
    customerCommission
  );

  let initiated;
  try {
    const trustedSdk = await getTrustedSdk(req, res, tokenStore);
    initiated = await trustedSdk.transactions.initiate(
      {
        processAlias,
        transition: 'transition/request-payment',
        params: { ...params, lineItems },
      },
      TX_INCLUDE
    );
  } catch (e) {
    throw httpError(
      e.status || 400,
      'checkout-failed',
      sharetribeMessage(e, 'Could not start checkout. Check the price and try again.')
    );
  }

  const tx = initiated.data.data;
  const included = initiated.data.included || [];
  res.status(201).json({
    order: toCampusOrder(tx, included),
    clientSecret: stripeClientSecret(tx),
    transactionId: tx.id.uuid,
  });
};

/**
 * POST /api/cc/orders/:id/confirm-payment
 */
exports.confirmPayment = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  const { tx } = await loadTransaction(sdk, req.params.id);
  assertParticipant(tx, user.id.uuid, 'customer');

  try {
    const response = await sdk.transactions.transition(
      {
        id: tx.id,
        transition: 'transition/confirm-payment',
        params: {},
      },
      TX_INCLUDE
    );
    const confirmed = response.data.data;
    const included = response.data.included || [];

    let ticket = null;
    if (isTicketOrder(confirmed)) {
      try {
        ticket = await issueFor(confirmed, included);
      } catch (issueError) {
        // The buyer has paid. The worker issues the ticket from Sharetribe's event feed.
        log.error(issueError, 'cc-ticket-issue-failed', { transactionId: confirmed.id.uuid });
      }
    }

    res.json({
      order: toCampusOrder(confirmed, included, {
        ticket: ticketView(ticket, confirmed, user.id.uuid),
      }),
    });
  } catch (e) {
    throw httpError(
      e.status || 400,
      'confirm-failed',
      sharetribeMessage(e, 'Payment could not be confirmed. Try again.')
    );
  }
};

/**
 * Calendar invites for a booking that was just accepted. Never throws: the booking is accepted
 * whether or not Google cooperates.
 */
const sendCalendarInvite = async ({ data: tx, included = [] }, order) => {
  try {
    const booking = included.find(entity => entity.type === 'booking');
    const listing = included.find(entity => entity.type === 'listing');
    const buyerId = tx.relationships?.customer?.data?.id;
    const sellerId = tx.relationships?.provider?.data?.id?.uuid;
    if (!booking || !buyerId || !sellerId) return 'failed';
    const buyer = await getIntegrationSdk().users.show({ id: buyerId });
    const root = (process.env.REACT_APP_MARKETPLACE_ROOT_URL || '').replace(/\/$/, '');
    return await inviteForBooking({
      sellerId,
      transactionId: tx.id.uuid,
      start: booking.attributes.start,
      end: booking.attributes.end,
      title: listing?.attributes?.title || 'Campus Connect booking',
      location: listing?.attributes?.publicData?.meeting || '',
      buyerEmail: buyer.data.data.attributes.email,
      buyerName: order.buyer || '',
      url: root,
    });
  } catch (e) {
    log.error(e, 'cc-calendar-invite-failed');
    return 'failed';
  }
};

/**
 * POST /api/cc/orders/:id/actions/:action
 * Buyer/seller actions that use the Marketplace API as the signed-in user.
 * Actions: accept, decline, mark-delivered, mark-received, dispute, review
 */
exports.action = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  const action = req.params.action;
  const { tx, included } = await loadTransaction(sdk, req.params.id);
  const processName = (tx.attributes.processName || '').split('/')[0];
  const listing = included.find(
    entity =>
      entity.type === 'listing' && entity.id.uuid === tx.relationships?.listing?.data?.id?.uuid
  );

  const transitions = {
    accept: { transition: 'transition/accept', role: 'provider', processes: [BOOKING_PROCESS] },
    decline: { transition: 'transition/decline', role: 'provider', processes: [BOOKING_PROCESS] },
    'mark-delivered': {
      transition: 'transition/mark-delivered',
      role: 'provider',
      processes: [PURCHASE_PROCESS],
    },
    'mark-received': {
      transition: null, // chosen below
      role: 'customer',
      processes: [PURCHASE_PROCESS],
    },
    dispute: { transition: 'transition/dispute', role: 'customer', processes: [PURCHASE_PROCESS] },
    'review-customer': {
      transition: null,
      role: 'customer',
      processes: [BOOKING_PROCESS, PURCHASE_PROCESS, 'cc-ticket'],
    },
    'review-provider': {
      transition: null,
      role: 'provider',
      processes: [BOOKING_PROCESS, PURCHASE_PROCESS, 'cc-ticket'],
    },
  };

  const spec = transitions[action];
  if (!spec) throw httpError(400, 'unknown-action', 'That order action is not supported.');
  if (!spec.processes.includes(processName)) {
    throw httpError(400, 'wrong-process', 'That action does not apply to this order.');
  }
  assertParticipant(tx, user.id.uuid, spec.role);

  let transition = spec.transition;
  let params = {};

  if (action === 'mark-received') {
    const last = tx.attributes.lastTransition || '';
    const delivered = /mark-delivered/i.test(last);
    // Receipt releases the seller's payout, so it needs the seller to have marked the item ready.
    if (!delivered) {
      const flags = await getFlagsOrNone(tx.id.uuid);
      if (!flags.readyForPickup) {
        throw httpError(
          400,
          'not-ready',
          'The seller has not marked this order ready for pickup yet.'
        );
      }
    }
    transition = delivered ? 'transition/mark-received' : 'transition/mark-received-from-purchased';
  }

  if (action === 'dispute') {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!reason) throw httpError(400, 'reason-required', 'Pick a reason for the problem.');
    if (reason.length > MAX_DISPUTE_REASON || message.length > MAX_REVIEW_TEXT) {
      throw httpError(
        400,
        'text-too-long',
        `Keep the reason under ${MAX_DISPUTE_REASON} and the details under ${MAX_REVIEW_TEXT} characters.`
      );
    }
    params.protectedData = { disputeReason: reason, disputeMessage: message };
    // A reports table lands in the safety PR; for now the dispute transition + message is enough.
    if (message) {
      try {
        await sdk.messages.send({
          transactionId: tx.id,
          content: `Problem reported: ${reason}. ${message}`,
        });
      } catch (e) {
        // Non-fatal.
      }
    }
  }

  if (action === 'review-customer' || action === 'review-provider') {
    const rating = req.body?.rating;
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw httpError(400, 'rating-required', 'Pick a rating from 1 to 5.');
    }
    if (content.length > MAX_REVIEW_TEXT) {
      throw httpError(400, 'review-too-long', `Keep a review under ${MAX_REVIEW_TEXT} characters.`);
    }
    const byCustomer = action === 'review-customer';
    const first = byCustomer
      ? 'transition/review-1-by-customer'
      : 'transition/review-1-by-provider';
    const second = byCustomer
      ? 'transition/review-2-by-customer'
      : 'transition/review-2-by-provider';
    // Try first review transition; if it fails because the other party already reviewed, try second.
    transition = first;
    params = {
      reviewRating: rating,
      reviewContent: content,
    };
    try {
      const response = await sdk.transactions.transition(
        { id: tx.id, transition, params },
        TX_INCLUDE
      );
      res.json({ order: toCampusOrder(response.data.data, response.data.included || []) });
      return;
    } catch (e) {
      // Only fall back to the second review when review-1 isn't available from the current state
      // (the other party already reviewed). Timeouts, 5xx and validation errors must surface as-is,
      // otherwise review-2 fails from the wrong state and masks the real error.
      if (!isTransitionNotAllowed(e)) {
        throw httpError(
          e.status || 400,
          'action-failed',
          sharetribeMessage(e, 'Could not submit your review.')
        );
      }
      transition = second;
    }
  }

  try {
    const response = await sdk.transactions.transition(
      { id: tx.id, transition, params },
      TX_INCLUDE
    );
    if (action === 'mark-delivered') {
      // Also set the ready-for-pickup flag used by the Seller Hub UI, only after the transition
      // actually succeeded so the flag never gets ahead of the transaction state.
      await setReadyFlag(tx.id.uuid, true).catch(e => log.error(e, 'cc-order-flags-failed'));
    }
    const extras = await extrasFor(response.data.data, user.id.uuid);
    const order = toCampusOrder(response.data.data, response.data.included || [], extras);
    const calendarInvite =
      action === 'accept' ? await sendCalendarInvite(response.data, order) : undefined;
    res.json({ order, ...(calendarInvite ? { calendarInvite } : {}) });
  } catch (e) {
    throw httpError(
      e.status || 400,
      'action-failed',
      sharetribeMessage(e, 'Could not update that order.')
    );
  }
};

/**
 * POST /api/cc/orders/:id/ready-for-pickup
 * Runs mark-delivered. Only an order that is already delivered may be re-marked (idempotent retry);
 * any other order the process can't deliver is rejected with 409 `not-ready-state`.
 */
exports.readyForPickup = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  const { tx, included } = await loadTransaction(sdk, req.params.id);
  assertParticipant(tx, user.id.uuid, 'provider');

  // Prefer transitioning to mark-delivered when the process allows it. The ready flag is only
  // written once we know the order state is consistent with it, so a timeout or other real
  // Sharetribe failure never leaves the DB saying "ready" while the transaction is still purchased.
  let order;
  try {
    const response = await sdk.transactions.transition(
      { id: tx.id, transition: 'transition/mark-delivered', params: {} },
      TX_INCLUDE
    );
    await setReadyFlag(tx.id.uuid, true);
    order = toCampusOrder(response.data.data, response.data.included || [], {
      readyForPickup: true,
    });
  } catch (e) {
    if (!isTransitionNotAllowed(e)) {
      // Transient or unknown failure: let the client retry instead of faking success.
      log.error(e, 'cc-ready-for-pickup-failed');
      throw httpError(
        e.status || 500,
        'action-failed',
        sharetribeMessage(e, 'Could not mark that order ready. Please try again.')
      );
    }
    // The transition isn't available. That is only fine when the order was already marked
    // delivered (a retry); in every other state (cancelled, unpaid, booking, ticket, ...) the order
    // can't be ready for pickup, so reject instead of writing the flag and notifying the buyer.
    const processName = (tx.attributes?.processName || '').split('/')[0];
    const last = tx.attributes?.lastTransition || '';
    const alreadyDelivered =
      processName === PURCHASE_PROCESS && /transition\/(operator-)?mark-delivered$/.test(last);
    if (!alreadyDelivered) {
      throw httpError(
        409,
        'not-ready-state',
        'This order cannot be marked ready for pickup in its current state.'
      );
    }
    await setReadyFlag(tx.id.uuid, true);
    order = toCampusOrder(tx, included, { readyForPickup: true });
  }

  // Deduped by key, so a retry on an already delivered order doesn't notify twice.
  await notifyReady(tx, included);

  // When mark-delivered succeeded, Sharetribe's own message and email already tell the buyer (the
  // worker copies that message into the inbox). On a retry for an already delivered order the
  // buyer was told the first time, so no chat message is sent either way.
  res.json({ order });
};

const OPERATOR_TEXT_MAX = 1000;

/**
 * Decides whether the provider may trigger an operator-only transition right now.
 * These transitions run with Integration API credentials (payout, full refund), so the order's
 * state and timing must be verified here; the caller being the provider is not enough.
 *
 * @param {Object} tx Sharetribe transaction
 * @param {Object} [booking] Included booking entity
 * @param {string} processName Process name without the alias/version
 * @param {string} action 'cancel' | 'complete'
 * @returns {string} The transition to run
 * @throws {Error} httpError when the action is not allowed
 */
const operatorTransitionFor = (tx, booking, processName, action) => {
  const last = tx.attributes?.lastTransition || '';

  if (action === 'complete') {
    // Completing releases the payout, so it only makes sense for an accepted booking whose
    // session has already ended. Tickets are completed by scanning them at the door and
    // purchases by the buyer confirming receipt.
    if (processName === TICKET_PROCESS) {
      throw httpError(400, 'scan-to-complete', 'A ticket is completed by scanning it at the door.');
    }
    if (processName !== BOOKING_PROCESS) {
      throw httpError(
        400,
        'operator-action-not-allowed',
        'The buyer confirms receipt to complete this order.'
      );
    }
    if (last !== 'transition/accept') {
      throw httpError(409, 'wrong-order-state', 'This order is not ready to be completed.');
    }
    const end = booking?.attributes?.end;
    const endTime = end ? new Date(end).getTime() : NaN;
    if (!Number.isFinite(endTime) || endTime > Date.now()) {
      throw httpError(
        409,
        'session-not-finished',
        'You can complete a booking after the session has ended.'
      );
    }
    return 'transition/operator-complete';
  }

  // Cancel issues a full refund, so it is only allowed before the order is fulfilled.
  const cancellable =
    processName === BOOKING_PROCESS
      ? last === 'transition/accept'
      : (processName === PURCHASE_PROCESS || processName === TICKET_PROCESS) &&
        last === 'transition/confirm-payment';
  if (!cancellable) {
    throw httpError(409, 'wrong-order-state', 'This order can no longer be cancelled.');
  }
  return 'transition/cancel';
};

/**
 * After a failed cancel, checks with Sharetribe whether the order was cancelled anyway (a
 * timeout after the refund went through, or an order already cancelled in Console). Only an
 * order that is confirmed not cancelled may get its ticket back. When Sharetribe can't be
 * reached the ticket stays void: the seller can retry the cancel, and a refunded buyer is never
 * left holding a working code.
 *
 * @param {UUID} id Transaction id
 * @returns {Promise<boolean>} true when the order is still not cancelled
 */
const refundDidNotHappen = async id => {
  try {
    const response = await getIntegrationSdk().transactions.show({ id });
    return !/cancel/.test(response.data.data.attributes?.lastTransition || '');
  } catch (e) {
    log.error(e, 'ticket-restore-check-failed', { transactionId: id.uuid });
    return false;
  }
};

const BUYER_CANCEL_REASON_MAX = 200;

/**
 * POST /api/cc/orders/:id/cancel
 * The buyer cancels their own confirmed service booking. Allowed until 24 hours before it
 * starts, and only with a reason. The buyer is refunded in full.
 */
exports.buyerCancel = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  const { tx, included } = await loadTransaction(sdk, req.params.id);
  assertParticipant(tx, user.id.uuid, 'customer');

  const processName = (tx.attributes.processName || '').split('/')[0];
  if (processName !== BOOKING_PROCESS) {
    throw httpError(400, 'wrong-process', 'Only a service booking can be cancelled here.');
  }

  const reason = String(req.body?.reason || '').trim();
  const message = String(req.body?.message || '').trim();
  if (!reason) {
    throw httpError(400, 'reason-required', 'Add a reason to cancel this booking.');
  }
  if (reason === 'Other' && !message) {
    throw httpError(400, 'reason-required', 'Add a short note for the reason.');
  }
  if (reason.length > BUYER_CANCEL_REASON_MAX || message.length > OPERATOR_TEXT_MAX) {
    throw httpError(400, 'text-too-long', 'Keep the cancellation reason shorter.');
  }

  const cancelReason = message ? `${reason}. ${message}` : reason;
  const alreadyCancelled = /cancel/i.test(tx.attributes.lastTransition || '');
  if (alreadyCancelled) {
    const flags = await getFlags(tx.id.uuid);
    if (flags.cancelledBy !== 'buyer') {
      throw httpError(409, 'already-cancelled', 'This booking was already cancelled.');
    }
    await finishBuyerCancel(sdk, tx, cancelReason);
    const extras = await extrasFor(tx, user.id.uuid);
    res.json({ order: toCampusOrder(tx, included, extras) });
    return;
  }

  const booking = included.find(entity => entity.type === 'booking');
  if (!buyerCanCancelService(tx, booking)) {
    throw httpError(
      409,
      'cancel-window-closed',
      'This booking can be cancelled until 24 hours before the appointment.'
    );
  }

  // Mark the buyer as the one cancelling before the refund, so a retry can finish the
  // reason and the seller message if this request stops after Sharetribe cancels it.
  // If the mark cannot be saved, the refund does not start.
  await markBuyerCancel(tx.id.uuid);

  try {
    await getIntegrationSdk().transactions.transition({
      id: tx.id,
      transition: 'transition/cancel',
      params: {},
    });
  } catch (e) {
    // A retry after a successful cancel can race the first response. If Sharetribe already
    // cancelled the booking, keep going and return that order.
    const latest = await loadTransaction(sdk, req.params.id).catch(() => null);
    if (!/cancel/i.test(latest?.tx?.attributes?.lastTransition || '')) {
      await clearBuyerCancel(tx.id.uuid).catch(clearError =>
        log.error(clearError, 'cc-order-cancel-clear-failed')
      );
      throw httpError(
        e.status || 400,
        'cancel-failed',
        sharetribeMessage(e, 'Could not cancel that booking.')
      );
    }
  }

  await finishBuyerCancel(sdk, tx, cancelReason);
  await cancelBookingInvite(tx.relationships?.provider?.data?.id?.uuid, tx.id.uuid);

  const refreshed = await loadTransaction(sdk, req.params.id);
  const extras = await extrasFor(refreshed.tx, user.id.uuid);
  res.json({ order: toCampusOrder(refreshed.tx, refreshed.included, extras) });
};

/**
 * POST /api/cc/orders/:id/operator/:action
 * Seller-facing buttons that only the operator can run in default processes.
 * Actions: cancel, complete (bookings only, after the session has ended)
 */
exports.operatorAction = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  const { tx, included } = await loadTransaction(sdk, req.params.id);
  assertParticipant(tx, user.id.uuid, 'provider');

  const processName = (tx.attributes.processName || '').split('/')[0];
  const action = req.params.action;
  const isTicket = processName === TICKET_PROCESS;
  if (action !== 'cancel' && action !== 'complete') {
    throw httpError(400, 'unknown-action', 'That operator action is not supported.');
  }
  if (action === 'complete' && isTicket) {
    throw httpError(400, 'scan-to-complete', 'A ticket is completed by scanning it at the door.');
  }
  const booking = included.find(entity => entity.type === 'booking');
  const transition = operatorTransitionFor(tx, booking, processName, action);

  const reason = String(req.body?.reason || '')
    .trim()
    .slice(0, OPERATOR_TEXT_MAX);
  const message = String(req.body?.message || '')
    .trim()
    .slice(0, OPERATOR_TEXT_MAX);

  // The code stops working before the refund starts, so a cancelled ticket can't be scanned
  // in between.
  let voided = null;
  if (isTicket) {
    voided = await ticketStore.voidUnused(tx.id.uuid);
    if (voided === 'none') {
      // Issuance failed or the worker has not written the row yet. Write it now and void it, so
      // a later issueFor finds the void row (its insert does nothing on conflict) and a refunded
      // order can never get a working code.
      if (await issueFor(tx, included)) voided = await ticketStore.voidUnused(tx.id.uuid);
    }
    if (voided === 'used') {
      throw httpError(
        409,
        'ticket-used',
        'This ticket was already scanned at the door, so it can no longer be refunded here.'
      );
    }
  }

  try {
    const integrationSdk = getIntegrationSdk();
    // transition/cancel and transition/operator-complete have no
    // :action/update-protected-data, so passing protectedData would be rejected by Sharetribe.
    // The message is delivered to the customer as a chat message below instead.
    await integrationSdk.transactions.transition({
      id: tx.id,
      transition,
      params: {},
    });
  } catch (e) {
    // A 4xx means Sharetribe answered and refused. A timeout, a 5xx, or a 409 (another cancel
    // won the race) may mean the refund went through, so those never restore the ticket.
    const refused = e.status >= 400 && e.status < 500 && e.status !== 409;
    if (voided === 'voided' && refused && (await refundDidNotHappen(tx.id))) {
      await ticketStore.restore(tx.id.uuid);
    }
    throw httpError(
      e.status || 400,
      'operator-action-failed',
      sharetribeMessage(e, 'Could not update that order.')
    );
  }

  if (action === 'cancel' && processName === BOOKING_PROCESS) {
    await markSellerCancel(tx.id.uuid).catch(e =>
      log.error(e, 'cc-order-seller-cancel-mark-failed')
    );
    await cancelBookingInvite(user.id.uuid, tx.id.uuid);
  }

  // The reason and the note are both explanations for the buyer, so a reason picked with a blank
  // note must still reach them. Cancel is the only action that carries either value.
  const buyerNotice =
    action === 'cancel' && reason
      ? `Order cancelled: ${reason}${message ? `. ${message}` : ''}`
      : message;
  if (buyerNotice) {
    try {
      await sdk.messages.send({ transactionId: tx.id, content: buyerNotice });
    } catch (e) {
      // Non-fatal.
    }
  }

  const refreshed = await loadTransaction(sdk, req.params.id);
  const extras = await extrasFor(refreshed.tx, user.id.uuid);
  res.json({ order: toCampusOrder(refreshed.tx, refreshed.included, extras) });
};

/**
 * POST /api/cc/orders/line-items
 * Speculative totals for the checkout summary.
 */
exports.lineItems = async (req, res) => {
  const { sdk } = await requireUser(req, res);
  const { listingId, quantity = 1, date, time } = req.body || {};
  if (!listingId) throw httpError(400, 'listing-required', 'Pick a listing first.');

  const listingResponse = await sdk.listings.show({ id: new UUID(listingId) });
  const listing = listingResponse.data.data;
  const kind = listing.attributes?.publicData?.kind || 'product';
  const currency = listing.attributes.price?.currency || 'USD';
  const commissionResponse = await fetchCommission(sdk);
  const commissionAsset = commissionResponse.data.data[0];
  const { providerCommission, customerCommission } =
    commissionAsset?.type === 'jsonAsset' ? commissionAsset.attributes.data : {};

  const orderData = { currency };
  if (kind === 'service') {
    if (!(date && time)) throw httpError(400, 'slot-required', 'Pick a time first.');
    const start = parseBookingStart(date, time);
    orderData.bookingStart = start;
    orderData.bookingEnd = new Date(
      start.getTime() + durationMinutes(listing.attributes.publicData) * 60 * 1000
    );
  } else {
    orderData.stockReservationQuantity =
      kind === 'ticket' ? 1 : Math.max(1, Math.floor(Number(quantity)) || 1);
  }

  // The helper adds each line's total, which Sharetribe otherwise only adds once the order exists.
  const lineItems = constructValidLineItems(
    transactionLineItems(listing, orderData, providerCommission, customerCommission)
  );

  const payin = lineItems
    .filter(item => item.includeFor?.includes('customer'))
    .reduce((sum, item) => sum + (item.lineTotal?.amount || 0), 0);
  const payout = lineItems
    .filter(item => item.includeFor?.includes('provider'))
    .reduce((sum, item) => sum + (item.lineTotal?.amount || 0), 0);
  const fee = lineItems
    .filter(item => item.code === 'line-item/provider-commission')
    .reduce((sum, item) => sum + Math.abs(item.lineTotal?.amount || 0), 0);

  res.json({
    currency,
    payinTotal: payin / 100,
    payoutTotal: payout / 100,
    platformFee: fee / 100,
  });
};

function parseBookingStart(date, time) {
  const start = parseSlot(date, time);
  if (!start) {
    throw httpError(400, 'bad-time', 'That date and time do not look right.');
  }
  if (start.getTime() <= Date.now()) {
    throw httpError(400, 'time-passed', 'That time has already passed. Pick another one.');
  }
  return start;
}
