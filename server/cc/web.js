/**
 * The Campus Connect web service.
 *
 * Serves the static frontend in web/ (buyers at /, the Seller Hub at /sell), the template's
 * API at /api and the Campus Connect API at /api/cc. It doesn't use the React app or its
 * server in server/index.js; the middleware below is the part of that server this one needs.
 */

// Configure process.env with .env.* files
require('../env').configureEnv();

// This sets up Sentry, which needs to happen before Express is required.
const log = require('../log');

const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const bodyParser = require('body-parser');
const enforceSsl = require('express-enforces-ssl');
const passport = require('passport');

const auth = require('../auth');
const apiRouter = require('../apiRouter');
const ccApiRouter = require('./api');
const db = require('./db');
const { requireEnv } = require('./env');

requireEnv([
  'REACT_APP_SHARETRIBE_SDK_CLIENT_ID',
  'SHARETRIBE_SDK_CLIENT_SECRET',
  'REACT_APP_MARKETPLACE_ROOT_URL',
  'DATABASE_URL',
]);

const webDir = path.resolve(__dirname, '..', '..', 'web');
const dev = process.env.REACT_APP_ENV === 'development';
const PORT = parseInt(process.env.PORT, 10) || 4000;
const redirectSSL =
  process.env.SERVER_SHARETRIBE_REDIRECT_SSL != null
    ? process.env.SERVER_SHARETRIBE_REDIRECT_SSL
    : process.env.REACT_APP_SHARETRIBE_USING_SSL;
const TRUST_PROXY = process.env.SERVER_SHARETRIBE_TRUST_PROXY || null;
// The content security policy is on by default. REACT_APP_CSP=report only reports violations,
// and CC_CSP=off turns it off (for debugging only).
const CSP = process.env.REACT_APP_CSP;
const cspReportUrl = '/csp-report';
const cspEnabled = process.env.CC_CSP !== 'off';
const cspReportOnly = CSP === 'report';

// What Campus Connect pages load: their own files, Stripe for payments, and photos from
// Sharetribe's image CDN. No inline scripts. Inline styles are allowed because the pages set
// widths and colors with style attributes.
const CC_CSP_DIRECTIVES = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", 'https://js.stripe.com', 'https://*.js.stripe.com'],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
  fontSrc: ["'self'", 'data:'],
  connectSrc: ["'self'", 'https://api.stripe.com', 'https://*.stripe.com'],
  frameSrc: ['https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com'],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'self'"],
  reportUri: [cspReportUrl],
};

// Template API routes that Campus Connect pages use. The others (privileged checkout and
// transitions, line items, account deletion, login-as) skip Campus Connect's own order checks,
// so this server does not offer them.
const TEMPLATE_API_PATHS = new Set(['/auth/google', '/auth/google/callback']);

const app = express();

// ================ Security and transport ================ //

app.use(
  helmet({
    contentSecurityPolicy: cspEnabled
      ? { useDefaults: false, directives: CC_CSP_DIRECTIVES, reportOnly: cspReportOnly }
      : false,
    referrerPolicy: { policy: 'origin' },
  })
);

if (cspEnabled) {
  // The browser reports a policy violation by posting JSON to the report URL.
  app.use(
    cspReportUrl,
    bodyParser.json({ type: ['json', 'application/csp-report'], limit: '20kb' })
  );

  const reportValue = (req, key) => req.body?.['csp-report']?.[key] || key;
  app.post(cspReportUrl, (req, res) => {
    const directive = reportValue(req, 'effective-directive');
    const blockedUri = reportValue(req, 'blocked-uri');
    log.error(new Error(`CSP: ${directive} doesn't allow ${blockedUri}`), 'csp-violation');
    res.status(204).end();
  });
}

if (redirectSSL === 'true') {
  app.use(enforceSsl());
}

// Behind a reverse proxy such as Render's, set SERVER_SHARETRIBE_TRUST_PROXY to 'true'.
// https://expressjs.com/en/guide/behind-proxies.html
// 'true' trusts one proxy hop. Trusting every hop would read the client's address from the
// left end of X-Forwarded-For, which the client writes itself, and let anyone dodge the sign-in
// rate limits. Give a number for more hops.
if (TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
} else if (TRUST_PROXY === 'false') {
  app.disable('trust proxy');
} else if (TRUST_PROXY !== null) {
  app.set('trust proxy', TRUST_PROXY);
}

app.use(compression());
app.use(cookieParser());

// The Sharetribe SDK and the Google sign-in code set their cookies without SameSite, and the
// sign-in token could be read by any script on the page. Campus Connect pages never read the
// tokens, so they are HttpOnly, and every cookie is SameSite=Lax so other sites can't send them
// along with a form post.
const SECRET_COOKIE = /^st-.+-token$|^st-idp-token$/;
app.use((req, res, next) => {
  const setCookie = res.cookie.bind(res);
  res.cookie = (name, value, options = {}) =>
    setCookie(name, value, {
      sameSite: 'lax',
      ...options,
      ...(SECRET_COOKIE.test(name) ? { httpOnly: true } : {}),
    });
  next();
});

// For the hosting platform's health check, so it comes before the password below. The site
// still mostly works without Postgres, so a database outage is reported but isn't a failure.
app.get('/healthz', async (req, res) => {
  const database = await db
    .query('select 1')
    .then(() => 'up')
    .catch(() => 'down');
  res.json({ ok: true, database });
});

// A staging site can be put behind a password with BASIC_AUTH_USERNAME and BASIC_AUTH_PASSWORD.
if (!dev && process.env.BASIC_AUTH_USERNAME && process.env.BASIC_AUTH_PASSWORD) {
  app.use(auth.basicAuth(process.env.BASIC_AUTH_USERNAME, process.env.BASIC_AUTH_PASSWORD));
}

// ================ API ================ //

// Passport handles signing in with an identity provider, which the template's API uses.
app.use(passport.initialize());

// The more specific path has to come first.
app.use('/api/cc', ccApiRouter);
app.use('/api', (req, res, next) =>
  TEMPLATE_API_PATHS.has(req.path) ? apiRouter(req, res, next) : next()
);
app.use('/api', (req, res) =>
  res.status(404).json({ error: { code: 'not-found', message: 'That address does not exist.' } })
);

// ================ Frontend ================ //

// Pages are never cached, so a deploy shows up on the next load.
const page = file => (req, res) =>
  res.set('Cache-Control', 'no-cache').sendFile(path.join(webDir, file));

app.get('/', page('index.html'));
// Express also matches /sell/ and /SELL here. The page loads its files by relative paths, which
// break under /sell/, so anything but the exact path goes to /sell first.
app.get('/sell', (req, res, next) => {
  if (req.path !== '/sell') {
    const queryStart = req.originalUrl.indexOf('?');
    res.redirect(301, `/sell${queryStart >= 0 ? req.originalUrl.slice(queryStart) : ''}`);
    return;
  }
  page('seller.html')(req, res, next);
});
// Sharetribe's built-in emails link to these exact paths.
app.get('/verify-email', page('auth/verify-email.html'));
app.get('/reset-password', page('auth/reset-password.html'));
// The privacy policy, terms and support pages. App store listings link to these. The support
// contact comes from CC_SUPPORT_EMAIL.
const LEGAL_UPDATED = 'December 18, 2026';
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const supportContact = () => {
  const email = (process.env.CC_SUPPORT_EMAIL || '').trim();
  return email
    ? `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`
    : 'the Help page in the app';
};
const legalPage = file => {
  const template = fs.readFileSync(path.join(webDir, 'legal', file), 'utf8');
  return (req, res) =>
    res
      .set('Cache-Control', 'no-cache')
      .type('html')
      .send(
        template
          .replace(/\{\{supportContact\}\}/g, supportContact())
          .replace(/\{\{updated\}\}/g, LEGAL_UPDATED)
      );
};
app.get('/privacy', legalPage('privacy.html'));
app.get('/terms', legalPage('terms.html'));
app.get('/support', legalPage('support.html'));

// The pages' relative links still use these file names. Send them to the real paths.
app.get('/index.html', (req, res) => res.redirect(301, '/'));
app.get('/seller.html', (req, res) => res.redirect(301, '/sell'));

// Only the pages' own files are public. Anything else in web/, like its README, is not.
const ASSET_FILE = /\.(css|js|png|jpe?g|svg|html)$/i;
const assets = express.static(webDir, { index: false });
app.use((req, res, next) => (ASSET_FILE.test(req.path) ? assets(req, res, next) : next()));

app.use((req, res) => {
  res
    .status(404)
    .type('text')
    .send('Page not found.');
});

// If Sentry is set up, errors are sent there.
log.setupExpressErrorHandler(app);

// ================ Start ================ //

const server = app.listen(PORT, () => {
  console.log(`Campus Connect is listening on port ${PORT}`); // eslint-disable-line no-console
});

// Finish open requests, then close the database connections.
['SIGINT', 'SIGTERM'].forEach(signal => {
  process.on(signal, () => {
    server.close(() => db.close());
  });
});
