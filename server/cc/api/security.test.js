/**
 * Checks that keep other sites, and sellers' own edits to Sharetribe, from changing what the
 * server trusts.
 */

// Read when the modules load, so they are set before anything is required.
process.env.REACT_APP_SHARETRIBE_SDK_CLIENT_ID = 'test-client-id';
process.env.SHARETRIBE_SDK_CLIENT_SECRET = 'test-client-secret';

jest.mock('../../api-util/sdk', () => ({
  getSdk: jest.fn(),
  createCookieTokenStore: jest.fn(() => ({})),
  typeHandlers: [],
}));

const { getSdk } = require('../../api-util/sdk');
const { isSameSiteRequest } = require('./index');
const log = require('../../log');
const { parseState, sameNonce } = require('../../api/auth/google');
const { processAliasFor } = require('../listings/mapListing');
const { laterOf } = require('../tickets/complete');

const request = (method, headers = {}) => ({
  method,
  protocol: 'http',
  get: name =>
    headers[name.toLowerCase()] ?? (name.toLowerCase() === 'host' ? 'localhost:4000' : undefined),
});

describe('isSameSiteRequest', () => {
  it('lets reads through from anywhere', () => {
    expect(isSameSiteRequest(request('GET', { origin: 'https://evil.example' }))).toBe(true);
  });

  it('accepts changes from this site', () => {
    expect(
      isSameSiteRequest(
        request('POST', { origin: 'http://localhost:4000', 'sec-fetch-site': 'same-origin' })
      )
    ).toBe(true);
  });

  it('refuses changes from another site, even with no body', () => {
    expect(isSameSiteRequest(request('POST', { origin: 'https://evil.example' }))).toBe(false);
    expect(isSameSiteRequest(request('POST', { 'sec-fetch-site': 'cross-site' }))).toBe(false);
    expect(isSameSiteRequest(request('DELETE', { 'sec-fetch-site': 'same-site' }))).toBe(false);
  });

  it('accepts a tool outside the browser, which sends neither header', () => {
    expect(isSameSiteRequest(request('POST'))).toBe(true);
  });
});

describe('log.printable', () => {
  it('drops the request, with its access token, from an SDK error', () => {
    const error = Object.assign(new Error('Request failed with status code 400'), {
      isAxiosError: true,
      status: 400,
      config: { headers: { Authorization: 'Bearer secret-token-value' } },
      request: { _header: 'Authorization: Bearer secret-token-value' },
      data: { errors: [{ status: 400, code: 'bad-request', title: 'Bad request' }] },
    });
    const printed = require('util').inspect(log.printable(error), { depth: 6 });
    expect(printed).not.toContain('secret-token-value');
    expect(log.printable(error)).toMatchObject({ status: 400, apiErrors: [expect.any(Object)] });
  });

  it('leaves other errors as they are', () => {
    const error = new Error('plain');
    expect(log.printable(error)).toBe(error);
  });
});

describe('Google sign-in state', () => {
  it('reads state that is not JSON as missing instead of crashing', () => {
    expect(parseState('not json')).toBeNull();
    expect(parseState('[1,2]')).toBeNull();
    expect(parseState('{"from":"/","nonce":"abc"}')).toEqual({ from: '/', nonce: 'abc' });
  });

  it('only matches the nonce this browser was given', () => {
    expect(sameNonce('abc123', 'abc123')).toBe(true);
    expect(sameNonce('abc123', 'abc124')).toBe(false);
    expect(sameNonce('abc123', undefined)).toBe(false);
    expect(sameNonce('', '')).toBe(false);
  });
});

describe('processAliasFor', () => {
  it('picks the process from the listing kind, never from the saved alias', () => {
    const ticket = {
      attributes: {
        publicData: { kind: 'ticket', transactionProcessAlias: 'default-purchase/release-1' },
      },
    };
    expect(processAliasFor(ticket)).toBe('cc-ticket/release-1');
  });
});

describe('laterOf', () => {
  it('keeps the event time saved at checkout when the listing moves it earlier', () => {
    expect(laterOf('2027-03-01T03:00:00Z', '2020-01-01T00:00:00Z')).toBe(
      '2027-03-01T03:00:00.000Z'
    );
  });

  it('follows the listing when the event moves later', () => {
    expect(laterOf('2027-03-01T03:00:00Z', '2027-03-08T03:00:00Z')).toBe(
      '2027-03-08T03:00:00.000Z'
    );
  });
});

describe('signup', () => {
  const { signup } = require('./auth');

  it('does not say that an email already has an account', async () => {
    getSdk.mockReturnValue({
      currentUser: {
        create: jest.fn().mockRejectedValue({
          status: 409,
          data: { errors: [{ title: 'Email address is already taken.' }] },
        }),
      },
    });
    const req = {
      ip: '10.0.0.9',
      body: {
        email: 'taken@sdsu.edu',
        password: 'long enough',
        firstName: 'A',
        lastName: 'B',
        acceptTerms: true,
      },
    };
    const error = await signup(req, {}).catch(e => e);
    expect(error.message).not.toMatch(/taken/i);
    expect(error.status).toBe(400);
  });
});
