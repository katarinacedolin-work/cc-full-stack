/**
 * The address of the visitor making a request, for rate limits.
 *
 * On Render every request passes through Cloudflare and then Render's own proxies, so `req.ip`
 * is one of those proxies and many students would share one limit. Cloudflare puts the
 * visitor's address in CF-Connecting-IP and overwrites whatever the visitor sent there. The
 * header is only believed on Render (which sets RENDER=true); anywhere else it could be faked.
 */

const net = require('net');

exports.clientIp = req => {
  const fromCloudflare = process.env.RENDER === 'true' && req.headers?.['cf-connecting-ip'];
  if (fromCloudflare && net.isIP(fromCloudflare)) return fromCloudflare;
  return req.ip || req.socket?.remoteAddress || 'unknown';
};
