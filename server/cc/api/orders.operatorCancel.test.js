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
const { issueFor } = require('../tickets/complete');
const orders = require('./orders');

const { UUID, Money } = types;

const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
});

const ticketOrder = lastTransition => ({
  id: new UUID('tx-1'),
  type: 'transaction',
  attributes: {
    processName: 'cc-ticket/release-1',
    lastTransition,
    payinTotal: new Money(2000, 'USD'),
    lineItems: [],
  },
  relationships: {
    listing: { data: { id: new UUID('listing-1'), type: 'listing' } },
    customer: { data: { id: new UUID('buyer-1'), type: 'user' } },
    provider: { data: { id: new UUID('seller-1'), type: 'user' } },
  },
});

describe('operator cancel of a ticket order', () => {
  let sdk;
  let integrationSdk;

  // Sharetribe refuses or fails the cancel with `error`, and reports `lastTransition` afterwards.
  const cancelWithFailure = async ({ error, lastTransition }) => {
    integrationSdk.transactions.transition.mockRejectedValue(error);
    integrationSdk.transactions.show.mockResolvedValue({
      data: { data: ticketOrder(lastTransition) },
    });
    const req = { params: { id: 'tx-1', action: 'cancel' }, body: {} };
    await expect(orders.operatorAction(req, mockRes())).rejects.toMatchObject({
      status: error.status,
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    sdk = {
      currentUser: {
        show: jest.fn().mockResolvedValue({
          data: {
            data: {
              id: { uuid: 'seller-1' },
              attributes: { state: 'active', email: 'seller@sdsu.edu', emailVerified: true },
            },
          },
        }),
      },
      transactions: {
        show: jest.fn().mockResolvedValue({
          data: { data: ticketOrder('transition/confirm-payment'), included: [] },
        }),
      },
    };
    integrationSdk = {
      transactions: { transition: jest.fn(), show: jest.fn() },
    };
    getSdk.mockReturnValue(sdk);
    getIntegrationSdk.mockReturnValue(integrationSdk);
    ticketStore.voidUnused.mockResolvedValue('voided');
    ticketStore.findByTransactions.mockResolvedValue(new Map());
    db.query.mockResolvedValue({ rows: [] });
  });

  it('cancels the ticket and the order when Sharetribe accepts it', async () => {
    integrationSdk.transactions.transition.mockResolvedValue({});
    const req = { params: { id: 'tx-1', action: 'cancel' }, body: {} };
    await orders.operatorAction(req, mockRes());
    expect(ticketStore.voidUnused).toHaveBeenCalledWith('tx-1');
    expect(ticketStore.restore).not.toHaveBeenCalled();
  });

  it('writes and voids the ticket first when the order has none yet, so it cannot be issued after the refund', async () => {
    ticketStore.voidUnused.mockResolvedValueOnce('none').mockResolvedValueOnce('voided');
    issueFor.mockResolvedValue({ status: 'issued' });
    integrationSdk.transactions.transition.mockResolvedValue({});
    const req = { params: { id: 'tx-1', action: 'cancel' }, body: {} };
    await orders.operatorAction(req, mockRes());
    expect(issueFor).toHaveBeenCalled();
    expect(ticketStore.voidUnused).toHaveBeenCalledTimes(2);
    expect(issueFor.mock.invocationCallOrder[0]).toBeLessThan(
      integrationSdk.transactions.transition.mock.invocationCallOrder[0]
    );
  });

  it('refuses to complete a ticket and tells the seller it is completed by scanning', async () => {
    const req = { params: { id: 'tx-1', action: 'complete' }, body: {} };
    await expect(orders.operatorAction(req, mockRes())).rejects.toMatchObject({
      status: 400,
      code: 'scan-to-complete',
    });
    expect(integrationSdk.transactions.transition).not.toHaveBeenCalled();
  });

  it('does not give the ticket back when the cancel times out, because the refund may have gone through', async () => {
    await cancelWithFailure({
      error: { status: 504 },
      lastTransition: 'transition/confirm-payment',
    });
    expect(ticketStore.restore).not.toHaveBeenCalled();
  });

  it('does not give the ticket back when Sharetribe says the order is already cancelled', async () => {
    await cancelWithFailure({
      error: { status: 400 },
      lastTransition: 'transition/cancel',
    });
    expect(ticketStore.restore).not.toHaveBeenCalled();
  });

  it('gives the ticket back when Sharetribe refused the cancel and the order is still paid', async () => {
    await cancelWithFailure({
      error: { status: 400 },
      lastTransition: 'transition/confirm-payment',
    });
    expect(ticketStore.restore).toHaveBeenCalledWith('tx-1');
  });

  it('keeps the ticket void when Sharetribe cannot be asked whether the order was cancelled', async () => {
    integrationSdk.transactions.transition.mockRejectedValue({ status: 400 });
    integrationSdk.transactions.show.mockRejectedValue(new Error('network down'));
    const req = { params: { id: 'tx-1', action: 'cancel' }, body: {} };
    await expect(orders.operatorAction(req, mockRes())).rejects.toMatchObject({ status: 400 });
    expect(ticketStore.restore).not.toHaveBeenCalled();
  });
});
