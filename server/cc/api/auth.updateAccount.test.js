jest.mock('../../api-util/sdk', () => ({
  getSdk: jest.fn(),
  createCookieTokenStore: jest.fn(() => ({})),
  typeHandlers: [],
}));

const { getSdk } = require('../../api-util/sdk');
const { updateAccount } = require('./auth');

const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
});

describe('updateAccount', () => {
  let updateProfile;

  beforeEach(() => {
    updateProfile = jest.fn().mockResolvedValue({});
    getSdk.mockReset();
    getSdk.mockReturnValue({
      currentUser: {
        updateProfile,
        show: jest.fn().mockResolvedValue({
          data: {
            data: {
              id: { uuid: 'user-1' },
              attributes: {
                email: 'maya@sdsu.edu',
                emailVerified: true,
                state: 'active',
                profile: { displayName: 'Maya C' },
              },
            },
          },
        }),
      },
    });
  });

  it.each([{}, ['Maya'], 42, null])(
    'refuses %p as a display name instead of saving "[object Object]"',
    async displayName => {
      await expect(updateAccount({ body: { displayName } }, mockRes())).rejects.toMatchObject({
        status: 400,
        code: 'name-required',
      });
      expect(updateProfile).not.toHaveBeenCalled();
    }
  );

  it('saves a typed name with its spacing tidied', async () => {
    await updateAccount({ body: { displayName: '  Maya   C ' } }, mockRes());
    expect(updateProfile).toHaveBeenCalledWith({ displayName: 'Maya C' });
  });
});
