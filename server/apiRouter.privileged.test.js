/**
 * @jest-environment node
 */

/**
 * Regression test for the privileged routes after an expired access token.
 *
 * The real router, real SDK and real cookie token store run against a fake Marketplace API.
 * The fake enforces the two rules that caused the bug:
 * - An expired access token gets a 401 and the SDK refreshes it.
 * - Refresh tokens are single-use, so reusing a spent one is rejected.
 *
 * Before the fix, requireCampusVerified refreshed the session in one token store and the handler
 * then used a second store built from the stale cookie. That second store retried with the spent
 * refresh token and the request failed.
 */

const http = require('http');
const express = require('express');
const cookieParser = require('cookie-parser');
const sharetribeSdk = require('sharetribe-flex-sdk');

const { UUID, Money } = sharetribeSdk.types;
const { transit } = sharetribeSdk;

const CLIENT_ID = 'test-client-id';
const COOKIE_NAME = `st-${CLIENT_ID}-token`;

// Fixtures use the SDK's UUID and Money types, the same as the real Transit responses.
const user = {
  id: new UUID('user-1'),
  type: 'currentUser',
  attributes: { state: 'active', emailVerified: true, email: 'student@sdsu.edu' },
};

const listing = {
  id: new UUID('listing-1'),
  type: 'listing',
  attributes: {
    price: new Money(1000, 'USD'),
    publicData: { unitType: 'item' },
  },
};

const transaction = {
  id: new UUID('tx-1'),
  type: 'transaction',
  attributes: {
    transitions: [],
    metadata: {},
    payinTotal: new Money(1000, 'USD'),
  },
  relationships: {
    listing: { data: { id: new UUID('listing-1'), type: 'listing' } },
  },
};

const commissionAsset = {
  type: 'jsonAsset',
  attributes: {
    data: { providerCommission: { percentage: 0 }, customerCommission: { percentage: 0 } },
  },
};

/**
 * A small fake Marketplace API. Unknown paths return 404 and are recorded, so a wrong endpoint
 * guess shows up in the test output instead of passing silently.
 *
 * `authEvents` records every refresh and token exchange in order, with its outcome.
 */
const createFakeMarketplace = () => {
  const state = {};

  const reset = () => {
    state.counter = 0;
    state.accessTokens = new Set();
    // Anonymous tokens come from client_credentials. They identify no user.
    state.anonymousTokens = new Set();
    state.anonymousRefreshTokens = new Set();
    state.refreshTokens = new Set(['rt-initial']);
    state.authEvents = [];
    state.trustedCalls = [];
    state.unknownPaths = [];
  };
  reset();

  const nextId = prefix => {
    state.counter += 1;
    return `${prefix}-${state.counter}`;
  };

  const issueTokens = ({ anonymous = false } = {}) => {
    const accessToken = nextId('at');
    const refreshToken = nextId('rt');
    state.accessTokens.add(accessToken);
    state.refreshTokens.add(refreshToken);
    if (anonymous) {
      state.anonymousTokens.add(accessToken);
      state.anonymousRefreshTokens.add(refreshToken);
    }
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: 3600,
      token_type: 'bearer',
    };
  };

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
    });
    req.on('end', () => {
      // Token endpoint replies are JSON, as in the real API. Data endpoints reply in Transit.
      const sendJson = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
      };
      const send = (status, payload) => {
        res.writeHead(status, { 'Content-Type': 'application/transit+json' });
        res.end(transit.write(payload));
      };
      const unauthorized = () => send(401, { errors: [{ status: 401 }] });

      const { pathname } = new URL(req.url, 'http://fake');
      const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
      const hasValidAccess = state.accessTokens.has(bearer);
      const isUserToken = hasValidAccess && !state.anonymousTokens.has(bearer);
      const isTrusted = bearer.startsWith('trusted-');

      if (pathname.endsWith('/auth/token')) {
        const params = new URLSearchParams(raw);
        const grantType = params.get('grant_type');

        if (grantType === 'refresh_token') {
          const refreshToken = params.get('refresh_token');
          if (!state.refreshTokens.has(refreshToken)) {
            state.authEvents.push(`refresh:${refreshToken}:rejected`);
            return sendJson(401, { error: 'invalid_grant' });
          }
          // Single-use: the refresh token is spent once it has been exchanged.
          state.refreshTokens.delete(refreshToken);
          const anonymous = state.anonymousRefreshTokens.has(refreshToken);
          state.anonymousRefreshTokens.delete(refreshToken);
          state.authEvents.push(`refresh:${refreshToken}:ok`);
          return sendJson(200, issueTokens({ anonymous }));
        }

        if (grantType === 'token_exchange') {
          const subjectToken = params.get('subject_token');
          if (!state.accessTokens.has(subjectToken) || state.anonymousTokens.has(subjectToken)) {
            state.authEvents.push(`exchange:${subjectToken}:rejected`);
            return sendJson(401, { error: 'invalid_token' });
          }
          state.authEvents.push(`exchange:${subjectToken}:ok`);
          const trustedToken = nextId('trusted');
          state.accessTokens.add(trustedToken);
          return sendJson(200, {
            access_token: trustedToken,
            token_type: 'bearer',
            expires_in: 3600,
          });
        }

        if (grantType === 'client_credentials') {
          state.authEvents.push('client_credentials');
          return sendJson(200, issueTokens({ anonymous: true }));
        }

        return sendJson(400, { error: 'unsupported_grant_type' });
      }

      if (pathname.endsWith('current_user/show')) {
        return isUserToken ? send(200, { data: user }) : unauthorized();
      }
      if (pathname.endsWith('listings/show')) {
        return hasValidAccess ? send(200, { data: listing }) : unauthorized();
      }
      if (pathname.includes('assets')) {
        // Assets come from the CDN as plain JSON.
        return sendJson(200, { data: [commissionAsset] });
      }
      if (pathname.endsWith('transactions/show')) {
        return hasValidAccess
          ? send(200, { data: transaction, included: [listing] })
          : unauthorized();
      }
      if (
        pathname.endsWith('transactions/initiate') ||
        pathname.endsWith('transactions/transition')
      ) {
        state.trustedCalls.push({ path: pathname, bearer });
        return isTrusted ? send(200, { data: transaction }) : unauthorized();
      }

      state.unknownPaths.push(pathname);
      return send(404, { errors: [{ status: 404 }] });
    });
  });

  return { server, state, reset };
};

describe('privileged routes with an expired access token', () => {
  // A session whose access token has expired. The refresh token is still valid, once.
  const expiredSession = {
    access_token: 'at-expired',
    refresh_token: 'rt-initial',
    expires_in: 3600,
    token_type: 'bearer',
  };

  const envToSet = {
    REACT_APP_SHARETRIBE_SDK_CLIENT_ID: CLIENT_ID,
    SHARETRIBE_SDK_CLIENT_SECRET: 'test-secret',
    REACT_APP_MARKETPLACE_ROOT_URL: 'http://localhost:3000',
  };
  const savedEnv = {};

  let fake;
  let appServer;
  let appUrl;
  let serialize;

  beforeAll(async () => {
    fake = createFakeMarketplace();
    await new Promise(resolve => fake.server.listen(0, '127.0.0.1', resolve));
    const fakeUrl = `http://127.0.0.1:${fake.server.address().port}`;

    Object.entries({
      ...envToSet,
      REACT_APP_SHARETRIBE_SDK_BASE_URL: fakeUrl,
      // Assets (commission) come from the CDN host, so point it at the fake as well.
      REACT_APP_SHARETRIBE_SDK_ASSET_CDN_BASE_URL: fakeUrl,
    }).forEach(([key, value]) => {
      savedEnv[key] = process.env[key];
      process.env[key] = value;
    });

    // Required after the env is set: sdk.js reads its configuration at load time.
    const apiRouter = require('./apiRouter');
    ({ serialize } = require('./api-util/sdk'));

    const app = express();
    app.use(cookieParser());
    app.use(apiRouter);

    await new Promise(resolve => {
      appServer = app.listen(0, '127.0.0.1', resolve);
    });
    appUrl = `http://127.0.0.1:${appServer.address().port}`;
  });

  beforeEach(() => {
    fake.reset();
  });

  afterAll(async () => {
    appServer.closeAllConnections();
    fake.server.closeAllConnections();
    await new Promise(resolve => appServer.close(resolve));
    await new Promise(resolve => fake.server.close(resolve));
    Object.entries(savedEnv).forEach(([key, value]) => {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    });
  });

  const postPrivileged = (path, body) =>
    fetch(`${appUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/transit+json',
        Cookie: `${COOKIE_NAME}=${encodeURIComponent(JSON.stringify(expiredSession))}`,
      },
      body: serialize(body),
    });

  // The refreshed access token (at-1) must be the one used for the trusted token exchange.
  // Refresh and exchange must each happen once, and nothing else may be called.
  const expectedAuthEvents = ['refresh:rt-initial:ok', 'exchange:at-1:ok'];

  it('initiate-privileged refreshes once and completes with a trusted token', async () => {
    const response = await postPrivileged('/initiate-privileged', {
      isSpeculative: false,
      orderData: { currency: 'USD', stockReservationQuantity: 1 },
      bodyParams: {
        transition: 'transition/request-payment',
        params: { listingId: new UUID('listing-1') },
      },
      queryParams: {},
    });

    const responseText = await response.text();
    expect({ status: response.status, body: responseText.slice(0, 200) }).toMatchObject({
      status: 200,
    });
    expect(fake.state.unknownPaths).toEqual([]);
    expect(fake.state.authEvents).toEqual(expectedAuthEvents);
    expect(fake.state.trustedCalls).toHaveLength(1);
    expect(fake.state.trustedCalls[0].bearer).toMatch(/^trusted-/);
  });

  it('transition-privileged refreshes once and completes with a trusted token', async () => {
    const response = await postPrivileged('/transition-privileged', {
      isSpeculative: false,
      orderData: { currency: 'USD', actor: 'provider', stockReservationQuantity: 1 },
      bodyParams: {
        id: new UUID('tx-1'),
        transition: 'transition/request-payment-after-inquiry',
        params: {},
      },
      queryParams: {},
    });

    const responseText = await response.text();
    expect({ status: response.status, body: responseText.slice(0, 200) }).toMatchObject({
      status: 200,
    });
    expect(fake.state.unknownPaths).toEqual([]);
    expect(fake.state.authEvents).toEqual(expectedAuthEvents);
    expect(fake.state.trustedCalls).toHaveLength(1);
    expect(fake.state.trustedCalls[0].bearer).toMatch(/^trusted-/);
  });
});
