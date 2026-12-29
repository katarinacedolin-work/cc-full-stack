const { types } = require('sharetribe-flex-sdk');
const {
  toCampusOrder,
  statusFromTransaction,
  isListedOrder,
  buyerCanCancelService,
} = require('./mapOrder');

const { UUID, Money } = types;

const tx = (overrides = {}) => ({
  id: new UUID('tx-1'),
  type: 'transaction',
  attributes: {
    processName: 'default-purchase',
    processAlias: 'default-purchase/release-1',
    lastTransition: 'transition/confirm-payment',
    createdAt: '2026-01-01T00:00:00.000Z',
    lastTransitionedAt: '2026-01-01T00:05:00.000Z',
    payinTotal: new Money(2000, 'USD'),
    payoutTotal: new Money(1728, 'USD'),
    lineItems: [
      {
        code: 'line-item/item',
        quantity: 2,
        lineTotal: new Money(2000, 'USD'),
      },
      {
        code: 'line-item/provider-commission',
        lineTotal: new Money(-72, 'USD'),
      },
    ],
    protectedData: { customerNote: 'Meet at the library' },
    ...overrides.attributes,
  },
  relationships: {
    listing: { data: { id: new UUID('listing-1'), type: 'listing' } },
    customer: { data: { id: new UUID('buyer-1'), type: 'user' } },
    provider: { data: { id: new UUID('seller-1'), type: 'user' } },
    ...overrides.relationships,
  },
});

const included = [
  {
    id: new UUID('listing-1'),
    type: 'listing',
    attributes: {
      title: 'Desk lamp',
      publicData: { kind: 'product', accent: 'butter', emoji: '💡' },
    },
  },
  {
    id: new UUID('buyer-1'),
    type: 'user',
    attributes: { profile: { displayName: 'Sam Aztec', firstName: 'Sam', lastName: 'Aztec' } },
  },
  {
    id: new UUID('seller-1'),
    type: 'user',
    attributes: { profile: { displayName: 'Maya Chen', firstName: 'Maya', lastName: 'Chen' } },
  },
];

describe('statusFromTransaction', () => {
  it('maps purchase confirm-payment to confirmed', () => {
    expect(
      statusFromTransaction({
        attributes: {
          processName: 'default-purchase',
          lastTransition: 'transition/confirm-payment',
        },
      })
    ).toBe('confirmed');
  });

  it('maps ready-for-pickup flag and mark-delivered to ready', () => {
    expect(
      statusFromTransaction(
        {
          attributes: {
            processName: 'default-purchase',
            lastTransition: 'transition/mark-delivered',
          },
        },
        { readyForPickup: true }
      )
    ).toBe('ready');
  });

  it('maps booking confirm-payment to requested', () => {
    expect(
      statusFromTransaction({
        attributes: {
          processName: 'default-booking',
          lastTransition: 'transition/confirm-payment',
        },
      })
    ).toBe('requested');
  });

  it.each([
    ['transition/dispute', 'disputed'],
    ['transition/cancel-from-disputed', 'cancelled'],
    ['transition/auto-cancel-from-disputed', 'cancelled'],
    ['transition/mark-received-from-disputed', 'completed'],
  ])('maps %s to %s', (lastTransition, expected) => {
    expect(
      statusFromTransaction({ attributes: { processName: 'default-purchase', lastTransition } })
    ).toBe(expected);
  });
});

describe('isListedOrder', () => {
  const last = lastTransition => ({ attributes: { lastTransition } });

  it.each([
    'transition/request-payment',
    'transition/request-payment-after-inquiry',
  ])('shows an unpaid checkout (%s) to the buyer but not the seller', transition => {
    expect(isListedOrder(last(transition), 'customer')).toBe(true);
    expect(isListedOrder(last(transition), 'provider')).toBe(false);
  });

  it.each(['transition/inquire', 'transition/expire-payment'])(
    'never lists %s',
    transition => {
      expect(isListedOrder(last(transition), 'customer')).toBe(false);
      expect(isListedOrder(last(transition), 'provider')).toBe(false);
    }
  );

  it.each(['transition/confirm-payment', 'transition/accept', 'transition/mark-received'])(
    'lists a paid order (%s) for both sides',
    transition => {
      expect(isListedOrder(last(transition), 'customer')).toBe(true);
      expect(isListedOrder(last(transition), 'provider')).toBe(true);
    }
  );

  it('maps an unpaid checkout to the pending-payment status', () => {
    const unpaid = tx({ attributes: { lastTransition: 'transition/request-payment' } });
    expect(toCampusOrder(unpaid, included).status).toBe('pending-payment');
  });
});

describe('toCampusOrder', () => {
  it('maps a paid product order', () => {
    expect(toCampusOrder(tx(), included)).toMatchObject({
      id: 'tx-1',
      listingId: 'listing-1',
      kind: 'product',
      status: 'confirmed',
      quantity: 2,
      total: 20,
      platformFee: 0.72,
      buyer: 'Sam Aztec',
      seller: 'Maya Chen',
      title: 'Desk lamp',
      note: 'Meet at the library',
      can: expect.objectContaining({ markDelivered: true, markReceived: false, cancel: true }),
    });
  });

  describe('ticket orders', () => {
    const ticketTx = lastTransition =>
      tx({ attributes: { processName: 'cc-ticket', lastTransition } });

    it('waits for the code right after payment', () => {
      expect(toCampusOrder(ticketTx('transition/confirm-payment'), included)).toMatchObject({
        kind: 'ticket',
        status: 'confirmed',
        ticketStatus: 'pending',
        ticketCode: null,
        can: expect.objectContaining({ cancel: true, review: false }),
      });
    });

    it('carries the ticket the buyer shows at the door', () => {
      const order = toCampusOrder(ticketTx('transition/confirm-payment'), included, {
        ticket: { status: 'issued', usedAt: null, code: 'K7M3QX9RTB' },
      });
      expect(order).toMatchObject({ ticketStatus: 'issued', ticketCode: 'K7M3QX9RTB' });
    });

    it('is done once scanned, before Sharetribe has completed the order', () => {
      const order = toCampusOrder(ticketTx('transition/confirm-payment'), included, {
        ticket: { status: 'used', usedAt: '2026-12-06T03:10:00.000Z' },
      });
      expect(order).toMatchObject({
        status: 'completed',
        ticketStatus: 'used',
        ticketCode: null,
        usedAt: '2026-12-06T03:10:00.000Z',
        can: expect.objectContaining({ cancel: false }),
      });
    });

    it('can be reviewed after the order is completed', () => {
      const order = toCampusOrder(ticketTx('transition/operator-complete'), included, {
        ticket: { status: 'used', usedAt: '2026-12-06T03:10:00.000Z' },
      });
      expect(order.status).toBe('completed');
      expect(order.can.review).toBe(true);
    });

    it('is cancelled when the seller refunds it', () => {
      const order = toCampusOrder(ticketTx('transition/cancel'), included, {
        ticket: { status: 'void', usedAt: null },
      });
      expect(order).toMatchObject({ status: 'cancelled', ticketStatus: 'void' });
      expect(order.can.cancel).toBe(false);
    });
  });

  it('lets the buyer confirm receipt only after the seller marks it ready', () => {
    expect(toCampusOrder(tx(), included, { readyForPickup: true }).can.markReceived).toBe(true);
  });

  it('shows a booking as a campus date and clock', () => {
    const booked = tx({
      attributes: { processName: 'default-booking', lastTransition: 'transition/accept' },
      relationships: { booking: { data: { id: new UUID('booking-1'), type: 'booking' } } },
    });
    const booking = {
      id: new UUID('booking-1'),
      type: 'booking',
      attributes: {
        start: new Date('2026-12-02T00:00:00.000Z'),
        end: new Date('2026-12-02T01:00:00.000Z'),
      },
    };
    expect(toCampusOrder(booked, [...included, booking])).toMatchObject({
      kind: 'service',
      status: 'confirmed',
      date: '2026-12-01',
      time: '4:00 PM',
    });
  });

  it('lets the buyer cancel a confirmed booking until 24 hours before it starts', () => {
    const booked = tx({
      attributes: { processName: 'default-booking', lastTransition: 'transition/accept' },
    });
    const start = new Date('2026-12-10T20:00:00.000Z');
    const booking = { attributes: { start } };
    expect(buyerCanCancelService(booked, booking, Date.parse('2026-12-09T20:00:00.000Z'))).toBe(
      true
    );
    expect(buyerCanCancelService(booked, booking, Date.parse('2026-12-09T20:00:00.001Z'))).toBe(
      false
    );
    const waiting = tx({
      attributes: { processName: 'default-booking', lastTransition: 'transition/confirm-payment' },
    });
    expect(buyerCanCancelService(waiting, booking, Date.parse('2026-12-01T20:00:00.000Z'))).toBe(
      false
    );
  });
});
