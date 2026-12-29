/**
 * Payout status and Stripe Connect onboarding for sellers.
 * Status is read from the Sharetribe stripeAccount relationship. Create and account-link
 * follow the same Marketplace API calls as the React template's stripeConnectAccount duck.
 */

const { getSdk, createCookieTokenStore } = require('../../api-util/sdk');
const { httpError } = require('../auth/httpError');
const { assertCampusVerified } = require('../auth/campusAccess');

const REQUESTED_CAPABILITIES = ['card_payments', 'transfers'];
const DEFAULT_MCC = '5734';

const requireUser = async (req, res) => {
  const tokenStore = createCookieTokenStore(req, res);
  const sdk = getSdk(req, res, tokenStore);
  let user;
  let included = [];
  try {
    const response = await sdk.currentUser.show({ include: ['stripeAccount'] });
    user = response.data.data;
    included = response.data.included || [];
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      throw httpError(401, 'sign-in-required', 'Sign in to continue.');
    }
    throw e;
  }
  assertCampusVerified(user);
  return { sdk, user, included };
};

const stripeAccountOf = (user, included) => {
  const accountRef = user?.relationships?.stripeAccount?.data;
  const accountId = accountRef?.id?.uuid || accountRef?.id;
  if (!accountId) return null;
  return (
    included.find(
      r => r.type === 'stripeAccount' && (r.id?.uuid || r.id) === accountId
    ) || accountRef
  );
};

const payoutsFromAccount = stripeAccount => {
  const attrs = stripeAccount?.attributes || {};
  const stripeConnected = Boolean(stripeAccount?.id);
  const chargesEnabled = Boolean(
    attrs.stripeConnectedData?.charges_enabled ?? attrs.chargesEnabled
  );
  const payoutsEnabled = Boolean(
    attrs.stripeConnectedData?.payouts_enabled ?? attrs.payoutsEnabled
  );
  return {
    available: 0,
    pending: 0,
    method: stripeConnected
      ? payoutsEnabled
        ? 'Stripe Connect · payouts on'
        : 'Stripe Connect · finish setup'
      : 'Not connected',
    schedule: 'After pickup is received, a session ends, or an event completes',
    history: [],
    stripeConnected,
    chargesEnabled,
    payoutsEnabled,
    onboardingComplete: stripeConnected && chargesEnabled && payoutsEnabled,
  };
};

const sharetribeMessage = (error, fallback) => {
  const first = error?.data?.errors?.[0];
  const stripeMessage = first?.meta?.stripeMessage;
  if (stripeMessage) return stripeMessage;
  if (first?.title) return first.title;
  return fallback;
};

/**
 * Business URL Stripe accepts. Localhost is rejected, so use a stable test host in development.
 */
const businessProfileURLFor = userId => {
  const root = String(process.env.REACT_APP_MARKETPLACE_ROOT_URL || '')
    .trim()
    .replace(/\/$/, '');
  const path = `/sell?seller=${encodeURIComponent(userId)}`;
  if (root && !/localhost|127\.0\.0\.1/i.test(root)) {
    return `${root}${path}`;
  }
  return `https://test-marketplace.com${path}`;
};

/**
 * Loads payout status for the signed-in user. Used by listing publish gates too.
 *
 * @param {Object} sdk Marketplace SDK
 * @returns {Promise<Object>} payouts payload
 */
exports.readPayouts = async sdk => {
  const response = await sdk.currentUser.show({ include: ['stripeAccount'] });
  const user = response.data.data;
  const included = response.data.included || [];
  return payoutsFromAccount(stripeAccountOf(user, included));
};

/**
 * Throws 403 unless Stripe Connect can charge and pay out.
 *
 * @param {Object} sdk Marketplace SDK
 */
exports.assertPayoutsReady = async sdk => {
  const payouts = await exports.readPayouts(sdk);
  if (!payouts.onboardingComplete) {
    throw httpError(
      403,
      'payouts-required',
      'Connect Stripe and finish payout setup before publishing a listing.'
    );
  }
  return payouts;
};

/**
 * GET /api/cc/payouts
 */
exports.getPayouts = async (req, res) => {
  const { user, included } = await requireUser(req, res);
  res.json({ payouts: payoutsFromAccount(stripeAccountOf(user, included)) });
};

/**
 * POST /api/cc/payouts/account
 * Body: { accountToken, country?, accountType? }
 * Creates the seller's Stripe Connect Custom account via Sharetribe.
 */
exports.createAccount = async (req, res) => {
  const { sdk, user, included } = await requireUser(req, res);
  const existing = stripeAccountOf(user, included);
  if (existing?.id) {
    throw httpError(
      409,
      'stripe-already-connected',
      'Stripe is already connected. Use Finish setup to continue onboarding.'
    );
  }

  const accountToken = String(req.body?.accountToken || '').trim();
  if (!accountToken) {
    throw httpError(400, 'account-token-required', 'Stripe account token is missing.');
  }
  const country = String(req.body?.country || 'US')
    .trim()
    .toUpperCase()
    .slice(0, 2);
  if (!/^[A-Z]{2}$/.test(country)) {
    throw httpError(400, 'country-required', 'Pick a valid country.');
  }

  const userId = user.id?.uuid || user.id;
  try {
    await sdk.stripeAccount.create(
      {
        country,
        accountToken,
        requestedCapabilities: REQUESTED_CAPABILITIES,
        businessProfileMCC: DEFAULT_MCC,
        businessProfileURL: businessProfileURLFor(userId),
      },
      { expand: true }
    );
  } catch (e) {
    throw httpError(
      e.status || 400,
      'stripe-create-failed',
      sharetribeMessage(e, 'Could not connect Stripe. Try again.')
    );
  }

  const payouts = await exports.readPayouts(sdk);
  res.status(201).json({ payouts });
};

/**
 * POST /api/cc/payouts/account-link
 * Body: { successURL, failureURL, type? }
 * Returns a Stripe-hosted onboarding URL.
 */
exports.createAccountLink = async (req, res) => {
  const { sdk, user, included } = await requireUser(req, res);
  const existing = stripeAccountOf(user, included);
  if (!existing?.id) {
    throw httpError(
      400,
      'stripe-not-connected',
      'Connect Stripe first, then open the setup link.'
    );
  }

  const successURL = String(req.body?.successURL || '').trim();
  const failureURL = String(req.body?.failureURL || '').trim();
  if (!successURL || !failureURL) {
    throw httpError(400, 'return-urls-required', 'Success and failure return URLs are required.');
  }
  // Only allow returning to this marketplace origin so a crafted body cannot open a phishing link.
  const root = String(process.env.REACT_APP_MARKETPLACE_ROOT_URL || '')
    .trim()
    .replace(/\/$/, '');
  const allowedOrigin = root || `${req.protocol}://${req.get('host')}`;
  const sameOrigin = url => {
    try {
      return new URL(url).origin === new URL(allowedOrigin).origin;
    } catch {
      return false;
    }
  };
  if (!sameOrigin(successURL) || !sameOrigin(failureURL)) {
    throw httpError(400, 'return-urls-invalid', 'Return URLs must stay on Campus Connect.');
  }

  const type = String(req.body?.type || 'account_onboarding').trim();
  const linkType = type === 'account_update' ? 'account_update' : 'account_onboarding';

  try {
    const response = await sdk.stripeAccountLinks.create({
      failureURL,
      successURL,
      type: linkType,
      collectionOptions: {
        fields: 'currently_due',
        future_requirements: 'include',
      },
    });
    const url = response.data.data.attributes.url;
    res.json({ url });
  } catch (e) {
    throw httpError(
      e.status || 400,
      'stripe-link-failed',
      sharetribeMessage(e, 'Could not open Stripe setup. Try again.')
    );
  }
};
