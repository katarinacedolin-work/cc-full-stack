jest.mock('../../api-util/sdk', () => ({
  getSdk: jest.fn(),
  createCookieTokenStore: jest.fn(() => ({})),
  typeHandlers: [],
}));

const { getSdk, createCookieTokenStore } = require('../../api-util/sdk');
const { devLogin, devLoginEnabled } = require('./auth');

const fromHere = { body: {}, socket: { remoteAddress: '127.0.0.1' } };

const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
});

const testUser = {
  id: { uuid: 'user-1' },
  attributes: {
    email: 'tester@sdsu.edu',
    emailVerified: true,
    state: 'active',
    profile: { firstName: 'Test', lastName: 'Er' },
  },
};

describe('dev login', () => {
  const saved = { ...process.env };

  beforeEach(() => {
    getSdk.mockReset();
    createCookieTokenStore.mockClear();
    process.env.NODE_ENV = 'development';
    process.env.CC_DEV_LOGIN_EMAIL = ' Tester@SDSU.edu ';
    process.env.CC_DEV_LOGIN_PASSWORD = 'correct horse';
  });

  afterAll(() => {
    process.env = saved;
  });

  it('is on only in development with both credentials set', () => {
    expect(devLoginEnabled()).toBe(true);

    process.env.NODE_ENV = 'production';
    expect(devLoginEnabled()).toBe(false);

    process.env.NODE_ENV = 'development';
    process.env.CC_DEV_LOGIN_PASSWORD = '';
    expect(devLoginEnabled()).toBe(false);
  });

  it('signs in with the .env credentials and returns the session', async () => {
    const login = jest.fn().mockResolvedValue({});
    getSdk.mockReturnValue({
      login,
      currentUser: { show: jest.fn().mockResolvedValue({ data: { data: testUser } }) },
    });
    const res = mockRes();

    await devLogin(fromHere, res);

    expect(login).toHaveBeenCalledWith({ username: 'tester@sdsu.edu', password: 'correct horse' });
    expect(res.json).toHaveBeenCalledWith({
      session: expect.objectContaining({ userId: 'user-1', email: 'tester@sdsu.edu' }),
    });
  });

  it('turns away a request from another computer on the network', async () => {
    const fromNetwork = { body: {}, socket: { remoteAddress: '192.168.1.20' } };
    await expect(devLogin(fromNetwork, mockRes())).rejects.toMatchObject({ status: 404 });
    expect(devLoginEnabled(fromNetwork)).toBe(false);
    expect(devLoginEnabled(fromHere)).toBe(true);
  });

  it('explains which settings to check when Sharetribe rejects the credentials', async () => {
    getSdk.mockReturnValue({ login: jest.fn().mockRejectedValue({ status: 401 }) });

    await expect(devLogin(fromHere, mockRes())).rejects.toMatchObject({
      status: 401,
      code: 'dev-login-failed',
    });
  });

  it('refuses outside development, without calling Sharetribe', async () => {
    process.env.NODE_ENV = 'production';
    const login = jest.fn();
    getSdk.mockReturnValue({ login });

    await expect(devLogin(fromHere, mockRes())).rejects.toMatchObject({ status: 404 });
    expect(login).not.toHaveBeenCalled();
  });
});
