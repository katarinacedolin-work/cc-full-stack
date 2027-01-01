const store = require('./store');

describe('calendar token encryption', () => {
  beforeAll(() => {
    process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
  });

  it('round-trips without keeping the token readable', () => {
    const sealed = store.encrypt('1//refresh-token');
    expect(sealed).not.toContain('refresh');
    expect(store.decrypt(sealed)).toBe('1//refresh-token');
  });
});
