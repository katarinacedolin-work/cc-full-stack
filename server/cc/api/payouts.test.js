jest.mock('../../api-util/sdk', () => ({
  getSdk: jest.fn(),
  createCookieTokenStore: jest.fn(() => ({})),
  typeHandlers: [],
}));

const { getSdk } = require('../../api-util/sdk');
const payouts = require('./payouts');

const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
});

const verifiedUser = {
  id: { uuid: 'user-1' },
  attributes: {
    state: 'active',
    email: 'maya@sdsu.edu',
    emailVerified: true,
    profile: { displayName: 'Maya Chen', publicData: {} },
  },
  relationships: { stripeAccount: { data: null } },
};

const connectedAccount = {
  id: { uuid: 'sa-1' },
  type: 'stripeAccount',
  attributes: {
    stripeConnectedData: { charges_enabled: true, payouts_enabled: true },
  },
};

describe('payouts', () => {
  beforeEach(() => {
    process.env.REACT_APP_MARKETPLACE_ROOT_URL = 'http://localhost:4000';
    getSdk.mockReset();
  });

  it('reports onboardingComplete when charges and payouts are on', async () => {
    const user = {
      ...verifiedUser,
      relationships: { stripeAccount: { data: { id: { uuid: 'sa-1' }, type: 'stripeAccount' } } },
    };
    getSdk.mockReturnValue({
      currentUser: {
        show: jest.fn().mockResolvedValue({ data: { data: user, included: [connectedAccount] } }),
      },
    });
    const res = mockRes();
    await payouts.getPayouts({}, res);
    expect(res.json).toHaveBeenCalledWith({
      payouts: expect.objectContaining({
        stripeConnected: true,
        chargesEnabled: true,
        payoutsEnabled: true,
        onboardingComplete: true,
      }),
    });
  });

  it('creates a Stripe account with the token and default MCC', async () => {
    const create = jest.fn().mockResolvedValue({ data: { data: connectedAccount } });
    getSdk.mockReturnValue({
      currentUser: {
        show: jest
          .fn()
          .mockResolvedValueOnce({ data: { data: verifiedUser, included: [] } })
          .mockResolvedValueOnce({
            data: {
              data: {
                ...verifiedUser,
                relationships: {
                  stripeAccount: { data: { id: { uuid: 'sa-1' }, type: 'stripeAccount' } },
                },
              },
              included: [connectedAccount],
            },
          }),
      },
      stripeAccount: { create },
    });
    const res = mockRes();
    await payouts.createAccount(
      { body: { accountToken: 'ct_test', country: 'US' }, protocol: 'http', get: () => 'localhost:4000' },
      res
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        country: 'US',
        accountToken: 'ct_test',
        businessProfileMCC: '5734',
        requestedCapabilities: ['card_payments', 'transfers'],
      }),
      { expand: true }
    );
    expect(create.mock.calls[0][0].businessProfileURL).toMatch(/^https:\/\/test-marketplace\.com\//);
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('rejects account-link return URLs off this marketplace', async () => {
    const user = {
      ...verifiedUser,
      relationships: { stripeAccount: { data: { id: { uuid: 'sa-1' }, type: 'stripeAccount' } } },
    };
    getSdk.mockReturnValue({
      currentUser: {
        show: jest.fn().mockResolvedValue({ data: { data: user, included: [connectedAccount] } }),
      },
      stripeAccountLinks: { create: jest.fn() },
    });
    await expect(
      payouts.createAccountLink(
        {
          body: {
            successURL: 'https://evil.example/ok',
            failureURL: 'https://evil.example/fail',
          },
          protocol: 'http',
          get: () => 'localhost:4000',
        },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 400, code: 'return-urls-invalid' });
  });

  it('assertPayoutsReady blocks publish when Stripe is incomplete', async () => {
    getSdk.mockReturnValue({});
    const sdk = {
      currentUser: {
        show: jest.fn().mockResolvedValue({ data: { data: verifiedUser, included: [] } }),
      },
    };
    await expect(payouts.assertPayoutsReady(sdk)).rejects.toMatchObject({
      status: 403,
      code: 'payouts-required',
    });
  });
});
