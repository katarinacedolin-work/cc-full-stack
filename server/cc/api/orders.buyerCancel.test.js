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

  it('withdraws a request the seller has not accepted yet', async () => {
    showOrder('transition/confirm-payment', hoursFromNow(48));
    await orders.buyerCancel(
      { params: { id: 'tx-1' }, body: { reason: 'I booked the wrong time' } },
      mockRes()
    );
    expect(integrationSdk.transactions.transition).toHaveBeenCalledWith(
      expect.objectContaining({ transition: 'transition/operator-decline' })
    );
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
