describe('changes key', () => {
  let notifications;

  beforeEach(() => {
    jest.resetModules();
    process.env.SHARETRIBE_SDK_CLIENT_SECRET = 'a-real-test-secret';
    jest.doMock('../notifications/store', () => ({}));
    jest.doMock('./requireUser', () => ({ requireUser: jest.fn() }));
    notifications = require('./notifications');
  });

  it('accepts a fresh key for the student it was issued to', () => {
    const now = Date.now();
    expect(notifications.keyIsValid(notifications.keyFor('u1', now), 'u1', now)).toBe(true);
  });

  it('rejects a key for another student', () => {
    const now = Date.now();
    expect(notifications.keyIsValid(notifications.keyFor('u1', now), 'u2', now)).toBe(false);
  });

  it('rejects an expired key', () => {
    const now = Date.now();
    const key = notifications.keyFor('u1', now);
    expect(notifications.keyIsValid(key, 'u1', now + 61 * 1000)).toBe(false);
  });

  it('rejects a key whose expiry was pushed out', () => {
    const now = Date.now();
    const [, mac] = notifications.keyFor('u1', now).split('.');
    const forged = `${now + 365 * 24 * 3600 * 1000}.${mac}`;
    expect(notifications.keyIsValid(forged, 'u1', now)).toBe(false);
  });

  it('rejects malformed keys', () => {
    expect(notifications.keyIsValid('', 'u1')).toBe(false);
    expect(notifications.keyIsValid('abc', 'u1')).toBe(false);
    expect(notifications.keyIsValid('1.2.3', 'u1')).toBe(false);
  });
});

describe('changes', () => {
  const load = () => {
    jest.resetModules();
    process.env.SHARETRIBE_SDK_CLIENT_SECRET = 'a-real-test-secret';
    const requireUser = jest.fn().mockResolvedValue({ userId: 'u1' });
    jest.doMock('../notifications/store', () => ({
      changedAt: jest.fn().mockResolvedValue('2026-01-01T00:00:00.000Z'),
    }));
    jest.doMock('./requireUser', () => ({ requireUser }));
    return { notifications: require('./notifications'), requireUser };
  };
  const ask = async (notifications, query) => {
    const res = { set: jest.fn(), json: jest.fn() };
    await notifications.changes({ query }, res);
    return res.json.mock.calls[0][0];
  };

  it('checks the session when there is no key, and hands out a key', async () => {
    const { notifications, requireUser } = load();
    const answer = await ask(notifications, {});
    expect(requireUser).toHaveBeenCalledTimes(1);
    expect(notifications.keyIsValid(answer.key, 'u1')).toBe(true);
  });

  it('answers a valid key without a session, and repeats that key instead of renewing it', async () => {
    const { notifications, requireUser } = load();
    const key = notifications.keyFor('u1', Date.now() - 30 * 1000);
    const answer = await ask(notifications, { user: 'u1', key });
    expect(requireUser).not.toHaveBeenCalled();
    expect(answer.key).toBe(key);
  });

  it('falls back to the session once the key has lapsed', async () => {
    const { notifications, requireUser } = load();
    const key = notifications.keyFor('u1', Date.now() - 2 * 60 * 1000);
    const answer = await ask(notifications, { user: 'u1', key });
    expect(requireUser).toHaveBeenCalledTimes(1);
    expect(answer.key).not.toBe(key);
  });
});

describe('list', () => {
  const run = async row => {
    jest.resetModules();
    jest.doMock('../notifications/store', () => ({ list: jest.fn().mockResolvedValue([row]) }));
    jest.doMock('./requireUser', () => ({
      requireUser: jest.fn().mockResolvedValue({ userId: 'u1' }),
    }));
    const notifications = require('./notifications');
    const res = { json: jest.fn() };
    await notifications.list({ query: {} }, res);
    return res.json.mock.calls[0][0].notifications[0];
  };

  const base = {
    id: 1,
    category: 'orders',
    title: 't',
    body: 'b',
    created_at: new Date(),
    action: 'order',
  };

  it('keeps an allowlisted accent and a plain emoji', async () => {
    const n = await run({ ...base, emoji: '💡', accent: 'butter' });
    expect(n.emoji).toBe('💡');
    expect(n.accent).toBe('butter');
  });

  it('replaces markup in accent and emoji with safe defaults', async () => {
    const n = await run({
      ...base,
      emoji: '<img src=x onerror=alert(1)>',
      accent: 'sky"><img src=x onerror=alert(1)>',
    });
    expect(n.emoji).toBe('🔔');
    expect(n.accent).toBe('cobalt');
  });
});
