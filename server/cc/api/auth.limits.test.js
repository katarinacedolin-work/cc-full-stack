// The sign-in limits: roomy for a shared network, tight for one account.
process.env.REACT_APP_SHARETRIBE_SDK_CLIENT_ID = 'test-client-id';
process.env.SHARETRIBE_SDK_CLIENT_SECRET = 'test-client-secret';

const mockSdk = {
  login: jest.fn(),
  passwordReset: { request: jest.fn() },
};
jest.mock('../../api-util/sdk', () => ({
  getSdk: () => mockSdk,
  createCookieTokenStore: () => ({}),
  typeHandlers: [],
}));

const { login, requestPasswordReset } = require('./auth');

const res = { json: () => {} };
const from = (ip, body) => ({ ip, headers: {}, socket: {}, cookies: {}, body });
const guess = (ip, email) => login(from(ip, { email, password: 'wrong-password' }), res);

describe('sign-in limits', () => {
  // Set here because the test runner clears mock behavior before each test.
  beforeEach(() => {
    mockSdk.login.mockRejectedValue({ status: 401 });
    mockSdk.passwordReset.request.mockResolvedValue({});
  });

  it('stops repeated guesses at one account without blocking the others on that network', async () => {
    for (let i = 0; i < 10; i += 1) {
      await expect(guess('198.51.100.1', 'a@sdsu.edu')).rejects.toMatchObject({ status: 401 });
    }
    await expect(guess('198.51.100.1', 'a@sdsu.edu')).rejects.toMatchObject({ status: 429 });
    await expect(guess('198.51.100.1', 'b@sdsu.edu')).rejects.toMatchObject({ status: 401 });
    // The student's own network is not locked out by someone else's guesses.
    await expect(guess('198.51.100.2', 'a@sdsu.edu')).rejects.toMatchObject({ status: 401 });
  });

  it('sends one student no more than five reset emails, from any address', async () => {
    for (let i = 0; i < 5; i += 1) {
      await requestPasswordReset(from(`203.0.113.${i}`, { email: 'c@sdsu.edu' }), res);
    }
    await expect(
      requestPasswordReset(from('203.0.113.9', { email: 'c@sdsu.edu' }), res)
    ).rejects.toMatchObject({ status: 429 });
    expect(mockSdk.passwordReset.request).toHaveBeenCalledTimes(5);
  });
});
