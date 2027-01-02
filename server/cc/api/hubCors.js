/**
 * Lets the Campus Connect Business Hub, a separate site on its own subdomain, read the signed-in
 * seller's name and analytics. Reading only: requests that change something are still refused by
 * the same-site check in ./index.js. The Hub has to be on campusconnect.market, because browsers
 * don't send the sign-in cookie to a different site.
 */
const DEFAULT_HUB_ORIGIN = 'https://hub.campusconnect.market';

const PATHS = new Set(['/session', '/analytics']);

module.exports = (req, res, next) => {
  if (req.method === 'GET' && PATHS.has(req.path)) {
    res.vary('Origin');
    const allowed = process.env.CC_HUB_ORIGIN || DEFAULT_HUB_ORIGIN;
    if (req.get('origin') === allowed) {
      res.set('Access-Control-Allow-Origin', allowed);
      res.set('Access-Control-Allow-Credentials', 'true');
    }
  }
  next();
};
