jest.mock('../../api-util/sdk', () => ({
  getSdk: jest.fn(),
  typeHandlers: [],
}));

const { getSdk } = require('../../api-util/sdk');
const listings = require('./listings');

const LISTING_ID = '00000000-0000-4000-8000-000000000001';

const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
});

const userWithStripe = connected => ({
  id: { uuid: 'user-1' },
  attributes: {
    state: 'active',
    email: 'maya@sdsu.edu',
    emailVerified: true,
    profile: {
      metadata: { seller: true },
      publicData: { stores: [{ id: 'my-store', name: 'Mine' }] },
    },
  },
  relationships: connected
    ? { stripeAccount: { data: { id: { uuid: 'sa-1' }, type: 'stripeAccount' } } }
    : {},
});

const stripeIncluded = [
  {
    id: { uuid: 'sa-1' },
    type: 'stripeAccount',
    attributes: { stripeConnectedData: { charges_enabled: true, payouts_enabled: true } },
  },
];

const draftListing = {
  id: { uuid: LISTING_ID },
  type: 'ownListing',
  attributes: {
    title: 'Calc textbook',
    description: 'Used once',
    state: 'draft',
    price: { amount: 2400, currency: 'USD' },
    publicData: { kind: 'service', category: 'Learn', unit: 'hour' },
  },
  relationships: {},
};

const sdkFor = ({ payoutsReady }) => {
  const sdk = {
    currentUser: {
      show: jest.fn().mockResolvedValue({
        data: {
          data: userWithStripe(payoutsReady),
          included: payoutsReady ? stripeIncluded : [],
        },
      }),
    },
    ownListings: {
      createDraft: jest.fn().mockResolvedValue({ data: { data: { id: { uuid: LISTING_ID } } } }),
      publishDraft: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      show: jest.fn().mockResolvedValue({ data: { data: draftListing, included: [] } }),
      open: jest.fn().mockResolvedValue({}),
      close: jest.fn().mockResolvedValue({}),
    },
  };
  getSdk.mockReturnValue(sdk);
  return sdk;
};

const service = extra => ({
  title: 'Tutoring',
  description: 'Calc II',
  price: 30,
  kind: 'service',
  ...extra,
});

describe('publishing a listing without payouts', () => {
  beforeEach(() => getSdk.mockReset());

  it('says payouts are needed and saves no draft', async () => {
    const sdk = sdkFor({ payoutsReady: false });
    await expect(listings.create({ body: service() }, mockRes())).rejects.toMatchObject({
      status: 403,
      code: 'payouts-required',
      message: 'Connect Stripe and finish payout setup before publishing a listing.',
    });
    expect(sdk.ownListings.createDraft).not.toHaveBeenCalled();
  });

  it('still saves a draft, which needs no payouts', async () => {
    const sdk = sdkFor({ payoutsReady: false });
    await listings.create({ body: service({ draft: true }) }, mockRes());
    expect(sdk.ownListings.createDraft).toHaveBeenCalled();
    expect(sdk.ownListings.publishDraft).not.toHaveBeenCalled();
  });

  it('refuses to publish an existing draft before saving the edit', async () => {
    const sdk = sdkFor({ payoutsReady: false });
    await expect(
      listings.update(
        { params: { id: LISTING_ID }, body: { status: 'active', title: 'New title' } },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 403, code: 'payouts-required' });
    expect(sdk.ownListings.update).not.toHaveBeenCalled();
    expect(sdk.ownListings.publishDraft).not.toHaveBeenCalled();
  });
});

describe('listing prices', () => {
  beforeEach(() => getSdk.mockReset());

  it.each([0, 0.004, 0.01, 0.99, -5, 'abc', ''])('refuses a price of %p', async price => {
    const sdk = sdkFor({ payoutsReady: true });
    await expect(listings.create({ body: service({ price }) }, mockRes())).rejects.toMatchObject({
      status: 400,
      code: 'price-required',
    });
    expect(sdk.ownListings.createDraft).not.toHaveBeenCalled();
  });

  it('refuses a price over $10,000', async () => {
    const sdk = sdkFor({ payoutsReady: true });
    await expect(
      listings.create({ body: service({ price: 10000.01 }) }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'price-too-high' });
    expect(sdk.ownListings.createDraft).not.toHaveBeenCalled();
  });

  it.each([1, 24.5, 10000])('accepts a price of %p', async price => {
    const sdk = sdkFor({ payoutsReady: true });
    await listings.create({ body: service({ price }) }, mockRes());
    expect(sdk.ownListings.createDraft.mock.calls[0][0].price.amount).toBe(Math.round(price * 100));
  });

  it('checks the price on an edit too', async () => {
    const sdk = sdkFor({ payoutsReady: true });
    await expect(
      listings.update({ params: { id: LISTING_ID }, body: { price: 0.01 } }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'price-required' });
    expect(sdk.ownListings.update).not.toHaveBeenCalled();
  });

  it('leaves the price alone on an edit that does not change it', async () => {
    const sdk = sdkFor({ payoutsReady: true });
    await listings.update({ params: { id: LISTING_ID }, body: { title: 'Renamed' } }, mockRes());
    expect(sdk.ownListings.update).toHaveBeenCalled();
  });
});

describe('pre-owned listings', () => {
  beforeEach(() => getSdk.mockReset());

  it('cannot be created', async () => {
    const sdk = sdkFor({ payoutsReady: true });
    const body = { title: 'Desk', description: 'Used', price: 30, kind: 'product' };
    await expect(
      listings.create({ body: { ...body, merchandiseType: 'resale' } }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'pre-owned-off' });
    expect(sdk.ownListings.createDraft).not.toHaveBeenCalled();
  });
});
