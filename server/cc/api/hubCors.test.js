const hubCors = require('./hubCors');

const run = (method, path, origin) => {
  const headers = {};
  const res = { vary: () => {}, set: (name, value) => (headers[name] = value) };
  const next = jest.fn();
  hubCors({ method, path, get: () => origin }, res, next);
  expect(next).toHaveBeenCalled();
  return headers;
};

describe('hubCors', () => {
  const hub = 'https://hub.campusconnect.market';

  it('lets the Business Hub read analytics and the session', () => {
    ['/analytics', '/session'].forEach(path => {
      expect(run('GET', path, hub)).toEqual({
        'Access-Control-Allow-Origin': hub,
        'Access-Control-Allow-Credentials': 'true',
      });
    });
  });

  it('allows no other site, path or method', () => {
    expect(run('GET', '/analytics', 'https://hub.campusconnect.market.evil.com')).toEqual({});
    expect(run('GET', '/analytics', undefined)).toEqual({});
    expect(run('GET', '/payouts', hub)).toEqual({});
    expect(run('POST', '/analytics', hub)).toEqual({});
  });
});
