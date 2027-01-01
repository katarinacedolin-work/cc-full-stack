jest.mock('../../api-util/sdk', () => ({
  getSdk: jest.fn(),
  typeHandlers: [],
}));

const { getSdk } = require('../../api-util/sdk');
const listings = require('./listings');

const LISTING_ID = '00000000-0000-4000-8000-000000000002';

const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
});

const user = {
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
  relationships: { stripeAccount: { data: { id: { uuid: 'sa-1' }, type: 'stripeAccount' } } },
};
const stripeIncluded = [
  {
    id: { uuid: 'sa-1' },
    type: 'stripeAccount',
    attributes: { stripeConnectedData: { charges_enabled: true, payouts_enabled: true } },
  },
];

const listingOf = ({ kind = 'product', amount = 2400, state = 'draft', unit } = {}) => ({
  id: { uuid: LISTING_ID },
  type: 'ownListing',
  attributes: {
    title: 'Calc textbook',
    description: 'Used once',
    state,
    price: amount == null ? null : { amount, currency: 'USD' },
    publicData: { kind, category: 'Learn', ...(unit ? { unit, duration: unit } : {}) },
  },
  relationships: { currentStock: { data: { id: { uuid: 'stock-1' }, type: 'stock' } } },
});

const sdkFor = listing => {
  const sdk = {
    currentUser: {
      show: jest.fn().mockResolvedValue({ data: { data: user, included: stripeIncluded } }),
    },
    ownListings: {
      createDraft: jest.fn().mockResolvedValue({ data: { data: { id: { uuid: LISTING_ID } } } }),
      publishDraft: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      show: jest.fn().mockResolvedValue({
        data: {
          data: listing,
          included: [{ id: { uuid: 'stock-1' }, type: 'stock', attributes: { quantity: 3 } }],
        },
      }),
      open: jest.fn().mockResolvedValue({}),
      close: jest.fn().mockResolvedValue({}),
    },
    stock: { compareAndSet: jest.fn().mockResolvedValue({}) },
  };
  getSdk.mockReturnValue(sdk);
  return sdk;
};

const edit = body => listings.update({ params: { id: LISTING_ID }, body }, mockRes());

const product = extra => ({
  title: 'Calc textbook',
  description: 'Used once',
  price: 24,
  kind: 'product',
  draft: true,
  ...extra,
});

beforeEach(() => getSdk.mockReset());

describe('editing a listing', () => {
  it.each([
    [{ title: '   ' }, 'title-required'],
    [{ title: { a: 1 } }, 'title-required'],
    [{ title: 'x'.repeat(71) }, 'title-too-long'],
    [{ description: '' }, 'description-required'],
    [{ description: ['x'] }, 'description-required'],
  ])('refuses %p before saving', async (body, code) => {
    const sdk = sdkFor(listingOf());
    await expect(edit(body)).rejects.toMatchObject({ status: 400, code });
    expect(sdk.ownListings.update).not.toHaveBeenCalled();
  });

  it.each(['abc', '', -4, 2.5, '1e3', 10001, null])('refuses a stock of %p', async quantity => {
    const sdk = sdkFor(listingOf());
    await expect(edit({ quantityAvailable: quantity })).rejects.toMatchObject({
      status: 400,
      code: 'quantity-invalid',
    });
    expect(sdk.ownListings.update).not.toHaveBeenCalled();
    expect(sdk.stock.compareAndSet).not.toHaveBeenCalled();
  });

  it.each([[0, 0], ['7', 7], [10000, 10000]])('sets a stock of %p', async (quantity, newTotal) => {
    const sdk = sdkFor(listingOf());
    await edit({ quantityAvailable: quantity });
    expect(sdk.stock.compareAndSet.mock.calls[0][0]).toMatchObject({ oldTotal: 3, newTotal });
  });
});

describe('creating a listing', () => {
  it('refuses a missing description', async () => {
    const sdk = sdkFor(listingOf());
    await expect(
      listings.create({ body: product({ description: ' ' }) }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'description-required' });
    expect(sdk.ownListings.createDraft).not.toHaveBeenCalled();
  });

  it('refuses a stock that is not a whole number', async () => {
    const sdk = sdkFor(listingOf());
    await expect(
      listings.create({ body: product({ quantityAvailable: 'abc' }) }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'quantity-invalid' });
    expect(sdk.ownListings.createDraft).not.toHaveBeenCalled();
  });

  it('starts with one in stock when none is given', async () => {
    const sdk = sdkFor(listingOf());
    await listings.create({ body: product({ quantityAvailable: '' }) }, mockRes());
    expect(sdk.stock.compareAndSet.mock.calls[0][0]).toMatchObject({ newTotal: 1 });
  });
});

describe('publishing a listing', () => {
  it('refuses a draft saved without a price', async () => {
    const sdk = sdkFor(listingOf({ amount: null }));
    await expect(edit({ status: 'active' })).rejects.toMatchObject({
      status: 400,
      code: 'price-required',
    });
    expect(sdk.ownListings.publishDraft).not.toHaveBeenCalled();
  });

  it('publishes a draft with a price', async () => {
    const sdk = sdkFor(listingOf());
    await edit({ status: 'active' });
    expect(sdk.ownListings.publishDraft).toHaveBeenCalled();
  });
});

describe('service length', () => {
  it.each(['0 min', '2 min', '13 hours', '100000 min'])('refuses %p', async unit => {
    const sdk = sdkFor(listingOf({ kind: 'service', unit: 'hour' }));
    await expect(edit({ unit, duration: unit })).rejects.toMatchObject({
      status: 400,
      code: 'duration-invalid',
    });
    expect(sdk.ownListings.update).not.toHaveBeenCalled();
  });

  it.each(['1 hour 30 min', 'session', '45 min'])('accepts %p', async unit => {
    const sdk = sdkFor(listingOf({ kind: 'service', unit: 'hour' }));
    await edit({ unit, duration: unit });
    expect(sdk.ownListings.update.mock.calls[0][0].publicData.unit).toBe(unit);
  });

  it('refuses an unreadable length on a new service', async () => {
    const sdk = sdkFor(listingOf());
    await expect(
      listings.create(
        { body: product({ kind: 'service', duration: '0 min', unit: '0 min' }) },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 400, code: 'duration-invalid' });
    expect(sdk.ownListings.createDraft).not.toHaveBeenCalled();
  });

  it('leaves an older service alone on an edit that does not touch its length', async () => {
    const sdk = sdkFor(listingOf({ kind: 'service', unit: '0 min' }));
    await edit({ title: 'Renamed' });
    expect(sdk.ownListings.update).toHaveBeenCalled();
  });
});

describe('event dates', () => {
  it.each([
    ['2027-02-30', '8:00 PM'],
    ['2027-13-01', '8:00 PM'],
    ['2027-01-40', '8:00 PM'],
    ['2027-01-10', '13:00 PM'],
  ])('refuses %s %s', async (eventDate, eventTime) => {
    const sdk = sdkFor(listingOf({ kind: 'ticket' }));
    await expect(edit({ eventDate, eventTime })).rejects.toMatchObject({
      status: 400,
      code: 'event-time-invalid',
    });
    expect(sdk.ownListings.update).not.toHaveBeenCalled();
  });
});
