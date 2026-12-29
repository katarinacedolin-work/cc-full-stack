jest.mock('../../api-util/sdk', () => ({
  createCookieTokenStore: jest.fn(),
  getSdk: jest.fn(),
  getTrustedSdk: jest.fn(),
  fetchCommission: jest.fn(),
}));
jest.mock('../../api-util/lineItems', () => ({ transactionLineItems: jest.fn() }));
jest.mock('../../api-util/lineItemHelpers', () => ({ constructValidLineItems: jest.fn() }));
jest.mock('../integrationSdk', () => ({ getIntegrationSdk: jest.fn() }));
jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../../log', () => ({ error: jest.fn() }));
jest.mock('../tickets/store', () => ({
  voidUnused: jest.fn(),
  restore: jest.fn(),
  findByTransactions: jest.fn(),
  findByTransaction: jest.fn(),
}));
jest.mock('../tickets/complete', () => ({ issueFor: jest.fn() }));

const { types } = require('sharetribe-flex-sdk');
const { getSdk } = require('../../api-util/sdk');
const { getIntegrationSdk } = require('../integrationSdk');
const db = require('../db');
const ticketStore = require('../tickets/store');
const orders = require('./orders');

const { UUID, Money } = types;

const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
});

const hoursFromNow = hours => new Date(Date.now() + hours * 60 * 60 * 1000);

const bookingOrder = (lastTransition, start) => ({
  tx: {
    id: new UUID('tx-1'),
    type: 'transaction',
    attributes: {
      processName: 'default-booking/release-1',
      lastTransition,
      payinTotal: new Money(2500, 'USD'),
      lineItems: [],
    },
    relationships: {
      listing: { data: { id: new UUID('listing-1'), type: 'listing' } },
      customer: { data: { id: new UUID('buyer-1'), type: 'user' } },
      provider: { data: { id: new UUID('seller-1'), type: 'user' } },
      booking: { data: { id: new UUID('booking-1'), type: 'booking' } },
    },
  },
  included: [
    {
      id: new UUID('booking-1'),
      type: 'booking',
      attributes: { start, end: new Date(start.getTime() + 60 * 60 * 1000) },
    },
  ],
});

describe('buyer cancel of a service booking', () => {
  let sdk;
  let integrationSdk;

  const showOrder = (lastTransition, start) => {
    const { tx, included } = bookingOrder(lastTransition, start);
    sdk.transactions.show.mockResolvedValue({ data: { data: tx, included } });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    sdk = {
      currentUser: {
        show: jest.fn().mockResolvedValue({
          data: {
            data: {
              id: { uuid: 'buyer-1' },
              attributes: { state: 'active', email: 'buyer@sdsu.edu', emailVerified: true },
            },
          },
        }),
      },
      transactions: { show: jest.fn() },
      messages: { send: jest.fn().mockResolvedValue({}) },
    };
    integrationSdk = { transactions: { transition: jest.fn().mockResolvedValue({}) } };
    getSdk.mockReturnValue(sdk);
    getIntegrationSdk.mockReturnValue(integrationSdk);
    db.query.mockResolvedValue({ rows: [] });
    ticketStore.findByTransactions.mockResolvedValue(new Map());
  });

  it('cancels a confirmed booking more than 24 hours away and keeps the reason', async () => {
    const start = hoursFromNow(48);
    showOrder('transition/accept', start);
    const res = mockRes();
    await orders.buyerCancel(
      { params: { id: 'tx-1' }, body: { reason: 'I no longer need this', message: 'Schedule changed' } },
      res
    );

    expect(integrationSdk.transactions.transition).toHaveBeenCalledWith({
      id: expect.anything(),
      transition: 'transition/cancel',
      params: {},
    });
    expect(sdk.messages.send).toHaveBeenCalledWith({
      transactionId: expect.anything(),
      content: 'Booking cancelled: I no longer need this. Schedule changed',
    });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('cancel_reason'), [
      'tx-1',
      'I no longer need this. Schedule changed',
    ]);
    expect(res.json).toHaveBeenCalled();
  });

  it('does not cancel a request the seller has not accepted yet', async () => {
    showOrder('transition/confirm-payment', hoursFromNow(48));
    await expect(
      orders.buyerCancel(
        { params: { id: 'tx-1' }, body: { reason: 'I booked the wrong time' } },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 409, code: 'cancel-window-closed' });
    expect(integrationSdk.transactions.transition).not.toHaveBeenCalled();
  });

  it('requires a note when the reason is Other', async () => {
    showOrder('transition/accept', hoursFromNow(48));
    await expect(
      orders.buyerCancel({ params: { id: 'tx-1' }, body: { reason: 'Other' } }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'reason-required' });
    expect(integrationSdk.transactions.transition).not.toHaveBeenCalled();
  });

  it('returns the cancelled order when a successful cancel is retried', async () => {
    showOrder('transition/cancel', hoursFromNow(48));
    db.query.mockResolvedValue({
      rows: [
        {
          cancel_reason: 'I no longer need this',
          cancelled_by: 'buyer',
          cancel_message_sent: true,
        },
      ],
    });
    const res = mockRes();
    await orders.buyerCancel(
      { params: { id: 'tx-1' }, body: { reason: 'I no longer need this' } },
      res
    );
    expect(integrationSdk.transactions.transition).not.toHaveBeenCalled();
    expect(sdk.messages.send).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0].order.status).toBe('cancelled');
  });

  it('sends the seller message when the reason was saved and the message was not', async () => {
    showOrder('transition/cancel', hoursFromNow(48));
    db.query.mockResolvedValue({
      rows: [
        {
          cancelled_by: 'buyer',
          cancel_reason: 'I no longer need this',
          cancel_message_sent: false,
        },
      ],
    });
    await orders.buyerCancel(
      { params: { id: 'tx-1' }, body: { reason: 'I no longer need this' } },
      mockRes()
    );
    expect(sdk.messages.send).toHaveBeenCalledWith({
      transactionId: expect.anything(),
      content: 'Booking cancelled: I no longer need this',
    });
  });

  it('does not refund when the buyer cancel cannot be recorded', async () => {
    showOrder('transition/accept', hoursFromNow(48));
    db.query.mockRejectedValue(new Error('flags unavailable'));
    await expect(
      orders.buyerCancel(
        { params: { id: 'tx-1' }, body: { reason: 'I no longer need this' } },
        mockRes()
      )
    ).rejects.toThrow('flags unavailable');
    expect(integrationSdk.transactions.transition).not.toHaveBeenCalled();
  });

  it('clears the buyer mark when the refund does not go through', async () => {
    showOrder('transition/accept', hoursFromNow(48));
    integrationSdk.transactions.transition.mockRejectedValue({ status: 500 });
    await expect(
      orders.buyerCancel(
        { params: { id: 'tx-1' }, body: { reason: 'I no longer need this' } },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 500, code: 'cancel-failed' });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('cancelled_by = null'), ['tx-1']);
    expect(sdk.messages.send).not.toHaveBeenCalled();
  });

  it('finishes the reason and seller message when a cancel stopped after the refund', async () => {
    showOrder('transition/cancel', hoursFromNow(48));
    db.query.mockResolvedValue({ rows: [{ cancelled_by: 'buyer', cancel_reason: null }] });
    await orders.buyerCancel(
      { params: { id: 'tx-1' }, body: { reason: 'I no longer need this' } },
      mockRes()
    );
    expect(integrationSdk.transactions.transition).not.toHaveBeenCalled();
    expect(sdk.messages.send).toHaveBeenCalledWith({
      transactionId: expect.anything(),
      content: 'Booking cancelled: I no longer need this',
    });
  });

  it('does not treat a seller cancellation as the buyer cancelling', async () => {
    showOrder('transition/cancel', hoursFromNow(48));
    await expect(
      orders.buyerCancel(
        { params: { id: 'tx-1' }, body: { reason: 'I no longer need this' } },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 409, code: 'already-cancelled' });
    expect(sdk.messages.send).not.toHaveBeenCalled();
  });

  it('refuses a cancel with no reason', async () => {
    showOrder('transition/accept', hoursFromNow(48));
    await expect(
      orders.buyerCancel({ params: { id: 'tx-1' }, body: { reason: '   ' } }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'reason-required' });
    expect(integrationSdk.transactions.transition).not.toHaveBeenCalled();
  });

  it('refuses a cancel inside the last 24 hours', async () => {
    showOrder('transition/accept', hoursFromNow(12));
    await expect(
      orders.buyerCancel(
        { params: { id: 'tx-1' }, body: { reason: 'I no longer need this' } },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 409, code: 'cancel-window-closed' });
    expect(integrationSdk.transactions.transition).not.toHaveBeenCalled();
  });

  it('refuses a cancel from the seller', async () => {
    sdk.currentUser.show.mockResolvedValue({
      data: {
        data: {
          id: { uuid: 'seller-1' },
          attributes: { state: 'active', email: 'seller@sdsu.edu', emailVerified: true },
        },
      },
    });
    showOrder('transition/accept', hoursFromNow(48));
    await expect(
      orders.buyerCancel(
        { params: { id: 'tx-1' }, body: { reason: 'I no longer need this' } },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(integrationSdk.transactions.transition).not.toHaveBeenCalled();
  });
});
