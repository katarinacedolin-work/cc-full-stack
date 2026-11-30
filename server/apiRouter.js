/**
 * This file contains server side endpoints that can be used to perform backend
 * tasks that can not be handled in the browser.
 *
 * The endpoints should not clash with the application routes. Therefore, the
 * endpoints are prefixed in the main server where this file is used.
 */

const express = require('express');
const bodyParser = require('body-parser');
const { deserialize } = require('./api-util/sdk');

const initiateLoginAs = require('./api/initiate-login-as');
const loginAs = require('./api/login-as');
const transactionLineItems = require('./api/transaction-line-items');
const initiatePrivileged = require('./api/initiate-privileged');
const transitionPrivileged = require('./api/transition-privileged');
const deleteAccount = require('./api/delete-account');

const createUserWithIdp = require('./api/auth/createUserWithIdp');

const { authenticateGoogle, authenticateGoogleCallback } = require('./api/auth/google');

const { requireApprovedUser } = require('./cc/api/requireUser');

const router = express.Router();

/**
 * Express middleware that lets only campus-verified students through.
 *
 * A password signup is signed in before the @sdsu.edu mailbox is verified, so a session cookie
 * alone must not reach the privileged transaction endpoints, which act with the marketplace's
 * trusted SDK. This mirrors the check the /api/cc routes make.
 *
 * @param {Object} req
 * @param {Object} res
 * @param {Function} next
 * @returns {Promise<void>}
 */
const requireCampusVerified = async (req, res, next) => {
  try {
    await requireApprovedUser(req, res);
    next();
  } catch (e) {
    const known = Number.isInteger(e.status) && e.status >= 400 && Boolean(e.code);
    if (!known || e.status >= 500) {
      console.error(e);
    }
    const status = known ? e.status : 500;
    res.status(status).json({
      error: {
        code: known ? e.code : 'server-error',
        message: known ? e.message : 'Something went wrong on our side. Please try again.',
      },
    });
  }
};

// ================ API router middleware: ================ //

// Parse Transit body first to a string
router.use(
  bodyParser.text({
    type: 'application/transit+json',
  })
);

// Deserialize Transit body string to JS data
router.use((req, res, next) => {
  if (req.get('Content-Type') === 'application/transit+json' && typeof req.body === 'string') {
    try {
      req.body = deserialize(req.body);
    } catch (e) {
      console.error('Failed to parse request body as Transit:');
      console.error(e);
      res.status(400).send('Invalid Transit in request body.');
      return;
    }
  }
  next();
});

// ================ API router endpoints: ================ //

router.get('/initiate-login-as', initiateLoginAs);
router.get('/login-as', loginAs);
router.post('/transaction-line-items', transactionLineItems);
// Privileged transitions run with the trusted SDK, so they need a campus-verified student.
router.post('/initiate-privileged', requireCampusVerified, initiatePrivileged);
router.post('/transition-privileged', requireCampusVerified, transitionPrivileged);
router.post('/delete-account', deleteAccount);

// Create user with identity provider (e.g. Facebook or Google)
// This endpoint is called to create a new user after user has confirmed
// they want to continue with the data fetched from IdP (e.g. name and email)
router.post('/auth/create-user-with-idp', createUserWithIdp);

// Google authentication endpoints (SDSU @sdsu.edu only; see server/api/auth/google.js)

// This endpoint is called when user wants to initiate authentication with Google
router.get('/auth/google', authenticateGoogle);

// This is the route for callback URL the user is redirected after authenticating
// with Google. In this route a Passport.js custom callback is used for calling
// loginWithIdp endpoint in Sharetribe Auth API to authenticate user to the marketplace
router.get('/auth/google/callback', authenticateGoogleCallback);

module.exports = router;
