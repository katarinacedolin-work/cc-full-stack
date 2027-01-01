jest.mock('../../api-util/sdk', () => ({ getSdk: jest.fn(), typeHandlers: [] }));

const { getSdk } = require('../../api-util/sdk');
const sellersApi = require('./sellers');
const { toSeller, cleanProfile, isDevTestAccount } = require('./sellers');

const user = (profile = {}) => ({
  id: { uuid: 'seller-1' },
  attributes: { profile },
});

describe('toSeller', () => {
  it('reads the public profile fields from publicData', () => {
    const seller = toSeller(
      user({
        displayName: 'Maya Chen',
        publicData: {
          handle: '@mayamakes',
          campus: 'SDSU · Senior',
          bio: 'Photographer.',
          responseTime: 'same day',
        },
      })
    );
    expect(seller).toMatchObject({
      id: 'seller-1',
      name: 'Maya Chen',
      initials: 'MC',
      handle: '@mayamakes',
      campus: 'SDSU · Senior',
      bio: 'Photographer.',
      response: 'same day',
      verified: true,
    });
  });

  it('leaves the response goal empty when it is not one of the offered goals', () => {
    const seller = toSeller(
      user({ displayName: 'Maya Chen', publicData: { responseTime: 'soon-ish' } })
    );
    expect(seller.response).toBe('');
  });

  it('has no rating, review or sales counts, since none are stored yet', () => {
    const seller = toSeller(user({ displayName: 'Maya Chen' }));
    expect(seller).not.toHaveProperty('rating');
    expect(seller).not.toHaveProperty('reviews');
    expect(seller).not.toHaveProperty('completed');
  });
});

describe('cleanProfile', () => {
  it('trims the name and adds the @ to the handle', () => {
    expect(
      cleanProfile({
        name: '  Maya   Chen ',
        handle: 'mayamakes',
        campus: ' SDSU ',
        bio: ' Hi ',
        response: 'a day',
      })
    ).toEqual({
      name: 'Maya Chen',
      handle: '@mayamakes',
      campus: 'SDSU',
      bio: 'Hi',
      response: 'a day',
    });
  });

  it('allows an empty response goal', () => {
    expect(cleanProfile({ name: 'Maya', handle: '@maya', response: '' }).response).toBe('');
  });

  it('rejects a missing name', () => {
    expect(() => cleanProfile({ name: '  ', handle: '@maya' })).toThrow('Add a name.');
  });

  it('rejects a missing handle', () => {
    expect(() => cleanProfile({ name: 'Maya', handle: '' })).toThrow('Add a handle.');
  });

  it('lets the development test account into Seller Hub, and nobody else', () => {
    const saved = { ...process.env };
    process.env.NODE_ENV = 'development';
    process.env.CC_DEV_LOGIN_EMAIL = ' CC.Empty@sdsu.edu ';
    const account = email => ({ attributes: { email } });

    expect(isDevTestAccount(account('cc.empty@sdsu.edu'))).toBe(true);

    process.env.NODE_ENV = 'production';
    expect(isDevTestAccount(account('cc.empty@sdsu.edu'))).toBe(false);

    process.env.NODE_ENV = 'development';
    expect(isDevTestAccount(account('someone@sdsu.edu'))).toBe(false);

    process.env = saved;
  });

  it('rejects a response goal that is not on the list', () => {
    expect(() => cleanProfile({ name: 'Maya', handle: '@maya', response: 'instantly' })).toThrow(
      'Pick a response-time goal from the list.'
    );
  });
});

describe('seller flag from Console', () => {
  const show = async metadata => {
    getSdk.mockReturnValue({
      currentUser: {
        show: jest.fn().mockResolvedValue({
          data: {
            data: {
              id: { uuid: 'new-seller' },
              attributes: {
                state: 'active',
                email: 'new@sdsu.edu',
                emailVerified: true,
                profile: { displayName: 'New Seller', metadata },
              },
            },
          },
        }),
      },
      ownListings: { query: jest.fn().mockResolvedValue({ data: { data: [] } }) },
    });
    const res = { json: jest.fn() };
    await sellersApi.show({}, res);
    return res.json.mock.calls[0][0].seller;
  };

  it('opens Seller Hub before the first listing', async () => {
    expect(await show({ seller: true })).toMatchObject({ name: 'New Seller' });
  });

  it('keeps it locked without the flag', async () => {
    expect(await show({})).toBeNull();
  });
});
