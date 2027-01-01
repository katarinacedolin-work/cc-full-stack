jest.mock('../../api-util/sdk', () => ({
  getSdk: jest.fn(),
  typeHandlers: [],
}));

jest.mock('../db', () => ({ query: jest.fn().mockResolvedValue({ rows: [] }) }));

const { getSdk } = require('../../api-util/sdk');
const stores = require('./stores');

const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
});

const savedStore = {
  id: 'maya-makes-photo',
  name: 'Maya Makes Photo',
  handle: '@mayamakes',
  tagline: 'Portraits, events and prints',
  emoji: '📸',
  accent: 'coral',
  announcement: 'Old note',
  about: 'About Maya',
  policies: { cancellation: '24 hours', pickup: 'Library steps', hours: 'Weekends' },
  collections: [{ name: 'Featured', listingIds: ['maya-portraits'] }],
  sales: 92,
  rating: '4.9',
  reviews: 52,
  followers: 400,
};

const signedInUser = {
  id: { uuid: 'user-1' },
  attributes: {
    state: 'active',
    email: 'maya@sdsu.edu',
    emailVerified: true,
    profile: {
      displayName: 'Maya Chen',
      metadata: { seller: true },
      publicData: { campus: 'SDSU', stores: [savedStore] },
    },
  },
};

describe('ownedStoreId', () => {
  const user = {
    attributes: { profile: { publicData: { stores: [{ id: 'my-store' }, { id: 12 }] } } },
  };

  const { ownedStoreId } = stores;

  it('keeps a store on this profile and ignores a blank id', () => {
    expect(ownedStoreId(user, 'my-store')).toBe('my-store');
    expect(ownedStoreId(user, 12)).toBe('12');
    expect(ownedStoreId(user, '')).toBeNull();
    expect(ownedStoreId(user, '   ')).toBeNull();
    expect(ownedStoreId(user, null)).toBeNull();
  });

  it("rejects a demo shop or another seller's store", () => {
    expect(() => ownedStoreId(user, 'maya-makes-photo')).toThrow(
      expect.objectContaining({ status: 403, code: 'store-not-owned' })
    );
  });
});

describe('stores.upsert', () => {
  let updateProfile;

  beforeEach(() => {
    updateProfile = jest.fn().mockResolvedValue({});
    getSdk.mockReset();
    getSdk.mockReturnValue({
      currentUser: {
        show: jest.fn().mockResolvedValue({ data: { data: signedInUser } }),
        updateProfile,
      },
    });
  });

  it('posts an announcement without wiping the rest of the store', async () => {
    const res = mockRes();

    await stores.upsert(
      {
        params: { id: 'maya-makes-photo' },
        body: { announcement: 'Grad season weekends are filling up.' },
      },
      res
    );

    expect(updateProfile).toHaveBeenCalledWith({
      publicData: {
        campus: 'SDSU',
        stores: [
          expect.objectContaining({
            id: 'maya-makes-photo',
            name: 'Maya Makes Photo',
            handle: '@mayamakes',
            tagline: 'Portraits, events and prints',
            about: 'About Maya',
            announcement: 'Grad season weekends are filling up.',
            sales: 92,
            rating: '4.9',
            reviews: 52,
            followers: 400,
            collections: [{ name: 'Featured', listingIds: ['maya-portraits'] }],
            policies: { cancellation: '24 hours', pickup: 'Library steps', hours: 'Weekends' },
          }),
        ],
      },
    });
    expect(res.json).toHaveBeenCalledWith({
      store: expect.objectContaining({
        announcement: 'Grad season weekends are filling up.',
        sellerId: 'user-1',
      }),
    });
  });

  it('saves about, policies and collections from the store editor', async () => {
    const res = mockRes();

    await stores.upsert(
      {
        params: { id: 'maya-makes-photo' },
        body: {
          name: 'Maya Makes Photo',
          handle: 'mayamakes',
          tagline: 'New tagline',
          emoji: '📸',
          accent: 'coral',
          announcement: '',
          about: 'Updated about',
          policies: { cancellation: 'Same day', pickup: 'Art North', hours: 'Afternoons' },
          collections: [
            { name: ' Sessions ', listingIds: ['maya-portraits'] },
            { name: '   ', listingIds: [] },
          ],
        },
      },
      res
    );

    const saved = updateProfile.mock.calls[0][0].publicData.stores[0];
    expect(saved).toMatchObject({
      name: 'Maya Makes Photo',
      handle: '@mayamakes',
      tagline: 'New tagline',
      announcement: '',
      about: 'Updated about',
      policies: { cancellation: 'Same day', pickup: 'Art North', hours: 'Afternoons' },
      collections: [{ name: 'Sessions', listingIds: ['maya-portraits'] }],
      sales: 92,
    });
  });

  it('gives an approved seller a starting store and saves it on first edit', async () => {
    const approved = {
      ...signedInUser,
      attributes: {
        ...signedInUser.attributes,
        profile: { displayName: 'Maya Chen', publicData: {}, metadata: { seller: true } },
      },
    };
    getSdk.mockReturnValue({
      currentUser: {
        show: jest.fn().mockResolvedValue({ data: { data: approved } }),
        updateProfile,
      },
    });

    const listed = mockRes();
    await stores.list({ query: { mine: '1' } }, listed);
    const [starting] = listed.json.mock.calls[0][0].stores;
    expect(starting).toMatchObject({ id: 'seller-user-1', name: 'Maya Chen', isDefault: true });
    expect(updateProfile).not.toHaveBeenCalled();

    const saved = mockRes();
    await stores.upsert({ params: { id: starting.id }, body: { name: 'Maya Prints' } }, saved);
    expect(saved.json.mock.calls[0][0].store).toMatchObject({
      name: 'Maya Prints',
      isDefault: true,
    });
    expect(updateProfile.mock.calls[0][0].publicData.stores).toHaveLength(1);
  });

  it('refuses to create a store and does not write the profile', async () => {
    await expect(
      stores.upsert({ params: { id: 'new-store' }, body: { name: 'New shop' } }, mockRes())
    ).rejects.toMatchObject({ status: 403, code: 'store-create-closed' });
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it.each([
    ['about', { about: 'x'.repeat(1001) }],
    ['name', { name: 'x'.repeat(41) }],
    ['tagline', { tagline: 'x'.repeat(81) }],
    ['announcement', { announcement: 'x'.repeat(101) }],
    ['policy', { policies: { pickup: 'x'.repeat(201) } }],
    ['collection name', { collections: [{ name: 'x'.repeat(41), listingIds: [] }] }],
  ])('refuses a %s that is too long and does not write the profile', async (label, body) => {
    await expect(
      stores.upsert({ params: { id: 'maya-makes-photo' }, body }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'store-field-too-long' });
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it('keeps answers at the limit', async () => {
    await stores.upsert(
      {
        params: { id: 'maya-makes-photo' },
        body: { about: 'x'.repeat(1000), name: 'x'.repeat(40) },
      },
      mockRes()
    );
    const saved = updateProfile.mock.calls[0][0].publicData.stores[0];
    expect(saved.about).toHaveLength(1000);
    expect(saved.name).toHaveLength(40);
  });

  it('does not save an object as text', async () => {
    await expect(
      stores.upsert({ params: { id: 'maya-makes-photo' }, body: { name: {} } }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'store-name-required' });
  });

  it('refuses to clear the name of a store that already exists', async () => {
    await expect(
      stores.upsert({ params: { id: 'maya-makes-photo' }, body: { name: '  ' } }, mockRes())
    ).rejects.toMatchObject({ status: 400, code: 'store-name-required' });
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it('refuses a second store on a profile that already has one', async () => {
    await expect(
      stores.upsert(
        {
          params: { id: 'studio' },
          body: { name: ' Studio ', handle: '@studio', sales: 500, rating: '5.0', reviews: 40 },
        },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 403, code: 'store-create-closed' });
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it('keeps stored trust metrics when the client sends its own, but never shows them', async () => {
    const res = mockRes();

    await stores.upsert(
      {
        params: { id: 'maya-makes-photo' },
        body: { name: 'Maya Makes Photo', sales: 99999, rating: '5.0', reviews: 10000 },
      },
      res
    );

    const saved = updateProfile.mock.calls[0][0].publicData.stores[0];
    expect(saved).toMatchObject({
      name: 'Maya Makes Photo',
      sales: 92,
      rating: '4.9',
      reviews: 52,
      followers: 400,
      collections: [{ name: 'Featured', listingIds: ['maya-portraits'] }],
    });
    // A seller can write these numbers straight to Sharetribe, and nothing earns them yet.
    expect(res.json).toHaveBeenCalledWith({
      store: expect.objectContaining({ sales: 0, rating: 'New', reviews: 0 }),
    });
  });

  it('refuses to create a store even when the body includes sales, rating, and reviews', async () => {
    await expect(
      stores.upsert(
        {
          params: { id: 'studio' },
          body: { name: 'Studio', sales: 9999, rating: '5.0', reviews: 500 },
        },
        mockRes()
      )
    ).rejects.toMatchObject({ status: 403, code: 'store-create-closed' });
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it('asks for sign-in when nobody is signed in', async () => {
    getSdk.mockReturnValue({
      currentUser: {
        show: jest.fn().mockRejectedValue({ status: 401 }),
        updateProfile,
      },
    });

    await expect(
      stores.upsert({ params: { id: 'maya-makes-photo' }, body: { announcement: 'Hi' } }, mockRes())
    ).rejects.toMatchObject({ status: 401, code: 'sign-in-required' });
    expect(updateProfile).not.toHaveBeenCalled();
  });
});

describe('public stores', () => {
  const author = (id, profile) => ({
    type: 'user',
    id: { uuid: id },
    attributes: { profile: { metadata: { seller: true }, ...profile } },
  });
  const listingBy = (id, publicData = {}) => ({
    attributes: { publicData },
    relationships: { author: { data: { id: { uuid: id } } } },
  });
  const catalog = {
    data: {
      data: [
        listingBy('new'),
        listingBy('new'),
        listingBy('saved'),
        listingBy('gone', { removed: true }),
      ],
      included: [
        author('new', { displayName: 'Oliver K' }),
        author('saved', { displayName: 'Maya Chen', publicData: { stores: [savedStore] } }),
        author('gone', { displayName: 'Left Already' }),
      ],
      meta: { totalPages: 1 },
    },
  };

  beforeEach(() => {
    getSdk.mockReset();
    getSdk.mockReturnValue({ listings: { query: jest.fn().mockResolvedValue(catalog) } });
  });

  it('lists every seller with a published listing, without signing in', async () => {
    const res = mockRes();
    await stores.list({ query: {} }, res);
    const listed = res.json.mock.calls[0][0].stores;
    expect(listed.map(store => store.id)).toEqual(['seller-new', 'maya-makes-photo']);
    expect(listed[0]).toMatchObject({ name: 'Oliver K', sellerId: 'new', isDefault: true });
  });

  it("opens another seller's store", async () => {
    const res = mockRes();
    await stores.show({ params: { id: 'seller-new' } }, res);
    expect(res.json.mock.calls[0][0].store.name).toBe('Oliver K');
  });
});

describe('a student the team has not marked as a seller', () => {
  it('gets no store, even with one written onto their own profile', async () => {
    const updateProfile = jest.fn();
    const unmarked = {
      ...signedInUser,
      attributes: {
        ...signedInUser.attributes,
        profile: { displayName: 'Maya Chen', publicData: { stores: [savedStore] } },
      },
    };
    getSdk.mockReturnValue({
      currentUser: {
        show: jest.fn().mockResolvedValue({ data: { data: unmarked } }),
        updateProfile,
      },
    });

    const listed = mockRes();
    await stores.list({ query: { mine: '1' } }, listed);
    expect(listed.json).toHaveBeenCalledWith({ stores: [] });
    await expect(
      stores.upsert({ params: { id: savedStore.id }, body: { name: 'Mine now' } }, mockRes())
    ).rejects.toMatchObject({ status: 403 });
    expect(updateProfile).not.toHaveBeenCalled();
  });
});
