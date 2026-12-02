/**
 * Public client config. Safe to expose to the browser.
 */

const { getSdk, fetchCommission } = require('../../api-util/sdk');

/**
 * The provider (seller) commission from the Console commission asset, so the fee shown on the site
 * always matches what checkout charges. Returns null when it can't be read; the UI then avoids quoting a number.
 *
 * @returns {Promise<{ percentage: number|null, minimumAmount: number|null }|null>}
 *   minimumAmount is in the currency's minor units (cents).
 */
const readPlatformFee = async (req, res) => {
  try {
    const response = await fetchCommission(getSdk(req, res));
    const asset = response.data.data[0];
    const { providerCommission } = asset?.type === 'jsonAsset' ? asset.attributes.data : {};
    if (!providerCommission) return null;
    return {
      percentage: typeof providerCommission.percentage === 'number' ? providerCommission.percentage : null,
      minimumAmount: typeof providerCommission.minimum_amount === 'number' ? providerCommission.minimum_amount : null,
    };
  } catch (error) {
    return null;
  }
};

exports.getConfig = async (req, res) => {
  res.json({
    marketplaceName: process.env.REACT_APP_MARKETPLACE_NAME || 'Campus Connect',
    stripePublishableKey: process.env.REACT_APP_STRIPE_PUBLISHABLE_KEY || null,
    rootUrl: process.env.REACT_APP_MARKETPLACE_ROOT_URL || null,
    platformFee: await readPlatformFee(req, res),
  });
};
