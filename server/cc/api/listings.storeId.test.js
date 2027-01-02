jest.mock('../../api-util/sdk', () => ({
  getSdk: jest.fn(),
  typeHandlers: [],
}));

const { getSdk } = require('../../api-util/sdk');
const listings = require('./listings');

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
      displayName: 'Maya Chen',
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
    attributes: {
      stripeConnectedData: { charges_enabled: true, payouts_enabled: true },
    },
  },
];

const ownListing = storeId => ({
  id: { uuid: 'listing-1' },
  type: 'listing',
  attributes: {
    title: 'Tutoring',
    description: 'Calc',
    state: 'published',
    price: { amount: 3000, currency: 'USD' },
    publicData: { kind: 'service', category: 'Learn', unit: 'hour', storeId },
  },
  relationships: {
    author: { data: { id: { uuid: 'user-1' }, type: 'user' } },
    images: { data: [] },
  },
});

const sdkFor = listing => {
  const createDraft = jest
    .fn()
    .mockResolvedValue({ data: { data: { id: { uuid: 'listing-1' } } } });
  const update = jest.fn().mockResolvedValue({});
  const show = jest.fn().mockResolvedValue({ data: { data: listing, included: [] } });
  getSdk.mockReturnValue({
    currentUser: {
      show: jest.fn().mockResolvedValue({ data: { data: user, included: stripeIncluded } }),
      updateProfile: jest.fn().mockResolvedValue({}),
    },
    ownListings: {
      createDraft,
      publishDraft: jest.fn().mockResolvedValue({}),
      update,
      show,
      open: jest.fn().mockResolvedValue({}),
      close: jest.fn().mockResolvedValue({}),
    },
  });
  return { createDraft, update };
};

const serviceFields = storeId => ({
  title: 'Tutoring',
  description: 'Calc II',
  price: 30,
  kind: 'service',
  ...(storeId === undefined ? {} : { storeId }),
});

describe('listing store ownership', () => {
  beforeEach(() => {
    getSdk.mockReset();
  });

  it('refuses a create when the student has a store but no seller mark', async () => {
    getSdk.mockReturnValue({
      currentUser: {
        show: jest.fn().mockResolvedValue({
          data: {
            data: {
              ...user,
              attributes: {
                ...user.attributes,
                profile: { publicData: user.attributes.profile.publicData },
              },
            },
            included: stripeIncluded,
          },
        }),
      },
      ownListings: { createDraft: jest.fn() },
    });
    await expect(listings.create({ body: serviceFields() }, mockRes())).rejects.toMatchObject({
      status: 403,
      code: 'store-required',
    });
  });

  it('rejects a create that names a store the seller does not own', async () => {
    const { createDraft } = sdkFor(ownListing(null));
    await expect(
      listings.create({ body: serviceFields('maya-makes-photo') }, mockRes())
    ).rejects.toMatchObject({ status: 403, code: 'store-not-owned' });
    expect(createDraft).not.toHaveBeenCalled();
  });

  it('puts a new listing on the seller store when the form does not name one', async () => {
    const owned = sdkFor(ownListing('my-store'));
    await listings.create({ body: serviceFields('my-store') }, mockRes());
    expect(owned.createDraft.mock.calls[0][0].publicData.storeId).toBe('my-store');

    const plain = sdkFor(ownListing(null));
    await listings.create({ body: serviceFields() }, mockRes());
    expect(plain.createDraft.mock.calls[0][0].publicData.storeId).toBe('my-store');
  });

  it("rejects an update onto someone else's store and drops a store the seller no longer owns", async () => {
    const foreign = sdkFor(ownListing('my-store'));
    await expect(
      listings.update(
        { params: { id: 'listing-1' }, body: { storeId: 'maya-makes-photo' } },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 403, code: 'store-not-owned' });
    expect(foreign.update).not.toHaveBeenCalled();

    const { update } = sdkFor(ownListing('maya-makes-photo'));
    await listings.update({ params: { id: 'listing-1' }, body: { title: 'Calc II' } }, mockRes());
    expect(update.mock.calls[0][0].publicData.storeId).toBe('my-store');
  });

  it("keeps the seller's own store on a partial edit and on a duplicate", async () => {
    const { update } = sdkFor(ownListing('my-store'));
    await listings.update({ params: { id: 'listing-1' }, body: { title: 'Calc II' } }, mockRes());
    expect(update.mock.calls[0][0].publicData.storeId).toBe('my-store');

    const { createDraft } = sdkFor(ownListing('my-store'));
    await listings.duplicate({ params: { id: 'listing-1' }, body: {} }, mockRes());
    expect(createDraft.mock.calls[0][0].publicData.storeId).toBe('my-store');

    const stolen = sdkFor(ownListing('maya-makes-photo'));
    await listings.duplicate({ params: { id: 'listing-1' }, body: {} }, mockRes());
    expect(stolen.createDraft.mock.calls[0][0].publicData.storeId).toBeNull();
  });

  it('saves the collection choice onto the store buyers browse', async () => {
    const listing = ownListing('my-store');
    const { update } = sdkFor(listing);
    const sdk = getSdk();
    sdk.currentUser.show.mockResolvedValue({
      data: {
        data: {
          ...user,
          attributes: {
            ...user.attributes,
            profile: {
              ...user.attributes.profile,
              publicData: {
                stores: [
                  {
                    id: 'my-store',
                    name: 'Mine',
                    collections: [{ name: 'Sessions', listingIds: [] }],
                  },
                ],
              },
            },
          },
        },
        included: stripeIncluded,
      },
    });
    await listings.update(
      { params: { id: 'listing-1' }, body: { collection: 'Sessions' } },
      mockRes()
    );
    expect(update).toHaveBeenCalled();
    const saved = sdk.currentUser.updateProfile.mock.calls[0][0].publicData.stores[0];
    expect(saved.collections).toEqual([{ name: 'Sessions', listingIds: ['listing-1'] }]);
  });
});
