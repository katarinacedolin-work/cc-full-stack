/**
 * Sign-up, sign-in, password reset, and email verification for /api/cc.
 */

const sharetribeSdk = require('sharetribe-flex-sdk');
const { getSdk, createCookieTokenStore, typeHandlers } = require('../../api-util/sdk');
const {
  clearPendingSignupCookieOptions,
  clearPendingSignupTokenCookieOptions,
  parseJsonCookie,
} = require('../../api-util/cookieOptions');
const { httpError } = require('../auth/httpError');
const { clientIp } = require('../auth/clientIp');
const { createRateLimiter } = require('../auth/rateLimit');
const { emailForGoogleSignup } = require('../auth/googleSignupEmail');
const { isSdsuEmail, normalizeEmail } = require('../auth/sdsu');
const { toSession } = require('../auth/sessionUser');

const CLIENT_ID = process.env.REACT_APP_SHARETRIBE_SDK_CLIENT_ID;
const GOOGLE_CLIENT_ID = process.env.REACT_APP_GOOGLE_CLIENT_ID;
const USING_SSL = process.env.REACT_APP_SHARETRIBE_USING_SSL === 'true';
const TRANSIT_VERBOSE = process.env.REACT_APP_SHARETRIBE_SDK_TRANSIT_VERBOSE === 'true';
const BASE_URL = process.env.REACT_APP_SHARETRIBE_SDK_BASE_URL;

const TERMS_VERSION = process.env.CC_TERMS_VERSION || '2026-01';

// Two kinds of limit. Per network address they are roomy, because a whole room of students on
// campus Wi-Fi can share one address. Per account they are tight, so nobody can keep guessing one
// student's password or fill their inbox.
const WINDOW_MS = 15 * 60 * 1000;
const limiter = max => createRateLimiter({ windowMs: WINDOW_MS, max });

const signupLimiter = limiter(100);
const loginLimiter = limiter(300);
const resetLimiter = limiter(100);
// Keyed by address and email together, so someone else's wrong guesses don't lock a student out.
const loginAccountLimiter = limiter(10);
const resetConfirmLimiter = limiter(10);
// Keyed by who receives the email, wherever the request comes from.
const resetEmailLimiter = limiter(5);
const resendLimiter = limiter(5);

const enforceLimit = (rateLimiter, key) => {
  const result = rateLimiter.check(key);
  if (!result.ok) {
    throw httpError(
      429,
      'rate-limited',
      `Too many attempts. Try again in ${Math.ceil(result.retryAfterSec / 60)} minutes.`
    );
  }
};

const sharetribeMessage = (error, fallback) => {
  const first = error?.data?.errors?.[0];
  return first?.title || first?.detail || fallback;
};

/**
 * Loads the signed-in user, or null.
 * Pass the same `sdk` used for login/signup in this request so the cookie token store still
 * holds the access token (a second getSdk would only see req.cookies and wipe the session).
 *
 * @param {Object} req
 * @param {Object} res
 * @param {Object} [sdk] Marketplace SDK already bound to this request's token store
 */
const loadCurrentUser = async (req, res, sdk = null) => {
  const client = sdk || getSdk(req, res);
  try {
    const response = await client.currentUser.show();
    return response.data.data;
  } catch (e) {
    if (e.status === 403 || e.status === 401) {
      return null;
    }
    throw e;
  }
};

const hasRealSharetribeKeys = () =>
  CLIENT_ID &&
  CLIENT_ID !== 'change-me' &&
  process.env.SHARETRIBE_SDK_CLIENT_SECRET &&
  process.env.SHARETRIBE_SDK_CLIENT_SECRET !== 'change-me';

/**
 * GET /api/cc/session
 */
exports.getSession = async (req, res) => {
  if (!hasRealSharetribeKeys()) {
    res.json({ session: null });
    return;
  }
  const user = await loadCurrentUser(req, res);
  res.json({ session: toSession(user) });
};

/**
 * PATCH /api/cc/account
 * Body: { displayName }
 * The name other students see next to listings, orders and messages.
 */
exports.updateAccount = async (req, res) => {
  const raw = req.body?.displayName;
  // Anything but text (an object, a list) would be saved as "[object Object]".
  const displayName = (typeof raw === 'string' ? raw : '').replace(/\s+/g, ' ').trim();
  if (!displayName) throw httpError(400, 'name-required', 'Add a display name.');
  if (displayName.length > 48) {
    throw httpError(400, 'name-too-long', 'Keep your display name under 48 characters.');
  }
  const sdk = getSdk(req, res);
  try {
    await sdk.currentUser.updateProfile({ displayName });
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      throw httpError(401, 'sign-in-required', 'Sign in to continue.');
    }
    throw httpError(
      e.status || 400,
      'account-update-failed',
      sharetribeMessage(e, 'Could not save your name.')
    );
  }
  const user = await loadCurrentUser(req, res);
  res.json({ session: toSession(user) });
};

/**
 * POST /api/cc/signup
 * Body: { email, password, firstName, lastName, acceptTerms: true }
 */
exports.signup = async (req, res) => {
  if (!hasRealSharetribeKeys()) {
    throw httpError(503, 'sharetribe-not-configured', 'Sharetribe keys are not set in .env yet.');
  }
  enforceLimit(signupLimiter, clientIp(req));
  const { email, password, firstName, lastName, acceptTerms } = req.body || {};
  const normalized = normalizeEmail(email);

  if (!isSdsuEmail(normalized)) {
    throw httpError(400, 'sdsu-email-required', 'Use your @sdsu.edu email to join Campus Connect.');
  }
  if (!password || String(password).length < 8) {
    throw httpError(400, 'weak-password', 'Choose a password with at least 8 characters.');
  }
  if (!String(firstName || '').trim() || !String(lastName || '').trim()) {
    throw httpError(400, 'name-required', 'Add your first and last name.');
  }
  if (acceptTerms !== true) {
    throw httpError(400, 'terms-required', 'Agree to the Terms and Privacy Policy to continue.');
  }

  const tokenStore = createCookieTokenStore(req, res);
  const sdk = getSdk(req, res, tokenStore);
  try {
    await sdk.currentUser.create({
      email: normalized,
      password,
      firstName: String(firstName).trim(),
      lastName: String(lastName).trim(),
      privateData: {
        termsAcceptedAt: new Date().toISOString(),
        termsVersion: TERMS_VERSION,
      },
    });
    await sdk.login({ username: normalized, password });
  } catch (e) {
    // "Email address is already taken" would tell anyone which students have accounts. A taken
    // address gets the same answer as any other refusal, pointing to sign-in and reset instead.
    if (e.status === 409) {
      throw httpError(
        400,
        'signup-failed',
        'We could not create an account with that email. If you already have one, sign in or reset your password.'
      );
    }
    throw httpError(
      e.status || 400,
      'signup-failed',
      sharetribeMessage(e, 'Could not create your account.')
    );
  }

  const user = await loadCurrentUser(req, res, sdk);
  res.status(201).json({ session: toSession(user) });
};

/**
 * POST /api/cc/login
 * Body: { email, password }
 */
exports.login = async (req, res) => {
  if (!hasRealSharetribeKeys()) {
    throw httpError(503, 'sharetribe-not-configured', 'Sharetribe keys are not set in .env yet.');
  }
  enforceLimit(loginLimiter, clientIp(req));
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;

  if (!email || !password) {
    throw httpError(400, 'credentials-required', 'Enter your email and password.');
  }
  enforceLimit(loginAccountLimiter, `${clientIp(req)} ${email}`);

  const tokenStore = createCookieTokenStore(req, res);
  const sdk = getSdk(req, res, tokenStore);
  try {
    await sdk.login({ username: email, password });
  } catch (e) {
    throw httpError(401, 'login-failed', 'That email or password is not right.');
  }

  const user = await loadCurrentUser(req, res, sdk);
  res.json({ session: toSession(user) });
};

const devLoginCredentials = () => ({
  email: normalizeEmail(process.env.CC_DEV_LOGIN_EMAIL),
  password: process.env.CC_DEV_LOGIN_PASSWORD || '',
});

/**
 * Whether the one-click test sign-in is on. It signs in as a real Sharetribe account whose email and
 * password are in .env (CC_DEV_LOGIN_EMAIL, CC_DEV_LOGIN_PASSWORD), and only when the server runs in
 * development. The routes are not mounted otherwise.
 *
 * @returns {boolean}
 */
exports.devLoginEnabled = req => {
  const { email, password } = devLoginCredentials();
  return (
    process.env.NODE_ENV === 'development' &&
    Boolean(email && password) &&
    (req ? isFromThisComputer(req) : true)
  );
};

// The test sign-in is for the developer's own browser. A dev server can be reachable from the
// local network, so a request from anywhere else is turned away. The socket address is used, not
// req.ip, which a proxy header could change.
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const isFromThisComputer = req => LOOPBACK.has(req.socket?.remoteAddress || '');
exports.isFromThisComputer = isFromThisComputer;

/**
 * GET /api/cc/dev-login
 * Tells the sign-in screen to offer the test sign-in. A 404 (the route is not mounted) means it is off.
 */
exports.devLoginStatus = (req, res) => {
  res.json({ available: exports.devLoginEnabled(req) });
};

/**
 * POST /api/cc/dev-login
 * Signs in as the test account from .env.
 */
exports.devLogin = async (req, res) => {
  if (!exports.devLoginEnabled(req)) {
    throw httpError(404, 'not-found', 'That address does not exist.');
  }
  const { email, password } = devLoginCredentials();
  const tokenStore = createCookieTokenStore(req, res);
  const sdk = getSdk(req, res, tokenStore);
  try {
    await sdk.login({ username: email, password });
  } catch (e) {
    throw httpError(
      401,
      'dev-login-failed',
      'The test account in .env could not sign in. Check CC_DEV_LOGIN_EMAIL and CC_DEV_LOGIN_PASSWORD.'
    );
  }

  const user = await loadCurrentUser(req, res, sdk);
  res.json({ session: toSession(user) });
};

/**
 * POST /api/cc/logout
 */
exports.logout = async (req, res) => {
  const sdk = getSdk(req, res);
  try {
    await sdk.logout();
  } catch (e) {
    // Already signed out is fine.
    if (e.status !== 403 && e.status !== 401) {
      throw e;
    }
  }
  res.json({ session: null });
};

/**
 * POST /api/cc/password-reset/request
 * Body: { email }
 */
exports.requestPasswordReset = async (req, res) => {
  enforceLimit(resetLimiter, clientIp(req));
  const email = normalizeEmail(req.body?.email);
  if (!isSdsuEmail(email)) {
    // Don't reveal whether the address exists.
    res.json({ ok: true });
    return;
  }
  // Counted for any SDSU address, registered or not, so the answer gives nothing away.
  enforceLimit(resetEmailLimiter, email);
  const sdk = getSdk(req, res);
  try {
    await sdk.passwordReset.request({ email });
  } catch (e) {
    // Sharetribe may error when the email is unknown; still answer ok.
  }
  res.json({ ok: true });
};

/**
 * POST /api/cc/password-reset/confirm
 * Body: { email, token, password }
 * The token comes from Sharetribe's email link: /reset-password?t=…&e=…
 */
exports.confirmPasswordReset = async (req, res) => {
  enforceLimit(resetLimiter, clientIp(req));
  const email = normalizeEmail(req.body?.email);
  const token = req.body?.token;
  const password = req.body?.password;

  if (!email || !token || !password) {
    throw httpError(
      400,
      'reset-incomplete',
      'Open the link from your email and choose a new password.'
    );
  }
  if (String(password).length < 8) {
    throw httpError(400, 'weak-password', 'Choose a password with at least 8 characters.');
  }

  enforceLimit(resetConfirmLimiter, `${clientIp(req)} ${email}`);

  const sdk = getSdk(req, res);
  try {
    await sdk.passwordReset.reset({
      email,
      passwordResetToken: token,
      newPassword: password,
    });
  } catch (e) {
    throw httpError(
      400,
      'reset-failed',
      sharetribeMessage(e, 'That reset link is invalid or has expired. Request a new one.')
    );
  }
  res.json({ ok: true });
};

/**
 * POST /api/cc/verify-email
 * Body: { token }
 * The token comes from Sharetribe's email link: /verify-email?t=…
 *
 * currentUser.verifyEmail only succeeds for the signed-in user the token was
 * issued to. A mail app or another device has no session, and Sharetribe then
 * answers 403, the same status as an invalid token. Ask for sign-in first.
 */
exports.verifyEmail = async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!token) {
    throw httpError(400, 'token-required', 'Open the verification link from your email.');
  }

  const user = await loadCurrentUser(req, res);
  if (!user) {
    throw httpError(
      401,
      'auth-required',
      'Sign in to verify this email. This link stays valid after you sign in.'
    );
  }

  const sdk = getSdk(req, res);
  try {
    await sdk.currentUser.verifyEmail({ verificationToken: token });
  } catch (e) {
    const reported = e?.data?.errors?.[0];
    const title = reported?.title;
    const genericStatus = !title || /^(forbidden|unauthorized)$/i.test(title);
    throw httpError(
      e.status || 400,
      'verify-failed',
      (!genericStatus && title) ||
        reported?.detail ||
        'That verification link is invalid, has expired, or belongs to a different account.'
    );
  }

  const verified = await loadCurrentUser(req, res);
  res.json({ session: toSession(verified) });
};

/**
 * POST /api/cc/resend-verification
 */
exports.resendVerification = async (req, res) => {
  enforceLimit(resetLimiter, clientIp(req));
  const user = await loadCurrentUser(req, res);
  if (user) enforceLimit(resendLimiter, user.id.uuid);
  const sdk = getSdk(req, res);
  try {
    await sdk.currentUser.sendVerificationEmail();
  } catch (e) {
    throw httpError(
      e.status || 400,
      'resend-failed',
      sharetribeMessage(e, 'Could not send a verification email. Sign in and try again.')
    );
  }
  res.json({ ok: true });
};

/**
 * POST /api/cc/signup-with-google
 * Body: { firstName, lastName, acceptTerms: true }
 * Uses the pending Google cookies set by /api/auth/google/callback.
 * The marketplace email is the address in the verified Google ID token.
 * `st-authinfo` is not httpOnly, so its email is not the mailbox that gets created.
 * Terms are recorded only after the caller agrees, and the timestamp comes from the server.
 */
exports.signupWithGoogle = async (req, res) => {
  enforceLimit(signupLimiter, clientIp(req));
  const idpToken = req.cookies['st-idp-token'];
  const authInfo = parseJsonCookie(req.cookies['st-authinfo']);
  if (!idpToken || authInfo?.idpId !== 'google') {
    throw httpError(400, 'google-session-expired', 'Start again with Continue with Google.');
  }
  if (!GOOGLE_CLIENT_ID) {
    throw httpError(500, 'google-not-configured', 'Google sign-in is not configured.');
  }

  // Sharetribe copies the token's verified-email flag only when this email
  // matches the token. A different address would still bind the Google subject.
  const email = await emailForGoogleSignup(idpToken, GOOGLE_CLIENT_ID, authInfo.email);

  const firstName = String(req.body?.firstName || authInfo.firstName || '').trim();
  const lastName = String(req.body?.lastName || authInfo.lastName || '').trim();
  if (!firstName || !lastName) {
    throw httpError(400, 'name-required', 'Add your first and last name.');
  }
  if (req.body?.acceptTerms !== true) {
    throw httpError(400, 'terms-required', 'Agree to the Terms and Privacy Policy to continue.');
  }

  const privateData = {
    termsAcceptedAt: new Date().toISOString(),
    termsVersion: TERMS_VERSION,
  };

  const tokenStore = sharetribeSdk.tokenStore.expressCookieStore({
    clientId: CLIENT_ID,
    req,
    res,
    secure: USING_SSL,
  });
  const sdk = sharetribeSdk.createInstance({
    transitVerbose: TRANSIT_VERBOSE,
    clientId: CLIENT_ID,
    clientSecret: process.env.SHARETRIBE_SDK_CLIENT_SECRET,
    tokenStore,
    typeHandlers,
    ...(BASE_URL ? { baseUrl: BASE_URL } : {}),
  });

  try {
    await sdk.currentUser.createWithIdp({
      idpId: 'google',
      idpClientId: GOOGLE_CLIENT_ID,
      idpToken,
      email,
      firstName,
      lastName,
      privateData,
    });
    await sdk.loginWithIdp({
      idpId: 'google',
      idpClientId: GOOGLE_CLIENT_ID,
      idpToken,
    });
  } catch (e) {
    throw httpError(
      e.status || 400,
      'google-signup-failed',
      sharetribeMessage(e, 'Could not create your account with Google.')
    );
  }

  res
    .clearCookie('st-authinfo', clearPendingSignupCookieOptions())
    .clearCookie('st-idp-token', clearPendingSignupTokenCookieOptions());

  const user = await loadCurrentUser(req, res, sdk);
  res.status(201).json({ session: toSession(user) });
};
