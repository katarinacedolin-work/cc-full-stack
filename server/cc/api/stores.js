/**
 * Stores live in the seller's Sharetribe profile publicData.stores array.
 */

const { getSdk } = require('../../api-util/sdk');
const { httpError } = require('../auth/httpError');
const { assertCampusVerified } = require('../auth/campusAccess');
const { hasSellerMark } = require('../auth/sellerMark');
const { accentOf, emojiOf, isRemovedListing } = require('../listings/mapListing');
const { assertWithinLimit } = require('./limits');
const { headerUrls } = require('./storePhotos');

const requireUser = async (req, res) => {
  const sdk = getSdk(req, res);
  let user;
  try {
    const response = await sdk.currentUser.show();
    user = response.data.data;
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      throw httpError(401, 'sign-in-required', 'Sign in to continue.');
    }
    throw e;
  }
  assertCampusVerified(user);
  return { sdk, user };
};

const storesOf = user => {
  const stores = user.attributes?.profile?.publicData?.stores;
  return Array.isArray(stores) ? stores : [];
};

/**
 * Ids of stores saved on this seller's profile.
 *
 * @param {Object} user Sharetribe current user
 * @returns {string[]}
 */
exports.storeIdsOf = user =>
  storesOf(user)
    .map(store => (store && store.id != null ? String(store.id) : ''))
    .filter(Boolean);

/**
 * Puts a listing in one of the seller's store collections, and takes it out of the others.
 * Buyers browse collections by the listing ids saved on the store, so this is what makes a
 * collection choice show up on the store page.
 *
 * @param {Object} sdk Sharetribe SDK for the signed-in seller
 * @param {Object} user current user
 * @param {string|null} storeId
 * @param {string} listingId
 * @param {string} collectionName empty when the listing should leave every collection
 */
exports.saveListingCollection = async (sdk, user, storeId, listingId, collectionName) => {
  if (!storeId || !listingId) return;
  const stores = storesOf(user);
  const current = stores.find(store => String(store.id) === String(storeId));
  if (!current) return;
  const wanted = String(collectionName || '').trim();
  const listingKey = String(listingId);
  const collections = (Array.isArray(current.collections) ? current.collections : []).map(
    collection => ({
      ...collection,
      listingIds: (Array.isArray(collection.listingIds) ? collection.listingIds : []).filter(
        id => String(id) !== listingKey
      ),
    })
  );
  if (wanted) {
    const target = collections.find(collection => collection.name === wanted);
    if (target) target.listingIds = [...target.listingIds, listingKey];
  }
  const nextStores = stores.map(store =>
    String(store.id) === String(current.id) ? { ...current, collections } : store
  );
  await sdk.currentUser.updateProfile({
    publicData: {
      ...(user.attributes?.profile?.publicData || {}),
      stores: nextStores,
    },
  });
};

/**
 * Store id to write onto a listing. Empty means the listing is not in a store.
 * Any other id must already be on the signed-in seller's profile, so a listing
 * cannot be published onto a demo shop or another seller's storefront.
 *
 * @param {Object} user Sharetribe current user
 * @param {string|null|undefined} storeId
 * @returns {string|null}
 */
exports.ownedStoreId = (user, storeId) => {
  if (storeId == null || String(storeId).trim() === '') return null;
  const id = String(storeId);
  if (!exports.storeIdsOf(user).includes(id)) {
    throw httpError(403, 'store-not-owned', 'That store is not on your profile.');
  }
  return id;
};

const readText = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');

/**
 * The store as buyers see it. Stores live in the seller's profile publicData, which the seller can
 * also write straight to Sharetribe. So only known fields are passed on, as text of the allowed
 * length, and the numbers that should be earned (sales, rating, reviews) are never read from it.
 */
const toStore = (store, seller) => {
  const profile = seller?.attributes?.profile || {};
  const policies =
    store.policies && typeof store.policies === 'object' && !Array.isArray(store.policies)
      ? store.policies
      : {};
  return {
    id: String(store.id),
    name: readText(store.name, LIMITS.name),
    handle: readText(store.handle, LIMITS.handle + 1),
    tagline: readText(store.tagline, LIMITS.tagline),
    announcement: readText(store.announcement, LIMITS.announcement),
    about: readText(store.about, LIMITS.about),
    policies: POLICY_KEYS.reduce((next, key) => {
      if (typeof policies[key] === 'string') next[key] = policies[key].slice(0, LIMITS.policy);
      return next;
    }, {}),
    collections: (Array.isArray(store.collections) ? store.collections : [])
      .filter(collection => collection && typeof collection.name === 'string')
      .slice(0, LIMITS.collections)
      .map(collection => ({
        name: collection.name.slice(0, LIMITS.collectionName),
        listingIds: Array.isArray(collection.listingIds)
          ? collection.listingIds.filter(id => typeof id === 'string').slice(0, 500)
          : [],
      })),
    emoji: emojiOf(store.emoji, '✦'),
    accent: accentOf(store.accent, 'cobalt'),
    sales: 0,
    rating: 'New',
    reviews: 0,
    reviewsSample: [],
    sellerId: seller?.id?.uuid || '',
    sellerName: profile.displayName || '',
    // The store every approved seller starts with holds all of their listings, saved or not.
    ...(String(store.id) === startingStoreId(seller) ? { isDefault: true } : {}),
  };
};

const startingStoreId = seller => (seller?.id?.uuid ? `seller-${seller.id.uuid}` : null);

const MAX_LISTING_PAGES = 10;

/**
 * The store an approved seller has before they save any changes to it, such as someone who signed
 * up through Sharetribe. It holds all of that seller's listings.
 */
const defaultStore = (seller, missing = 'Not added yet') => {
  const profile = seller.attributes?.profile || {};
  const publicData = profile.publicData || {};
  return toStore(
    {
      id: startingStoreId(seller),
      name: (profile.displayName || 'Student store').slice(0, LIMITS.name),
      handle: publicData.handle || '',
      about: publicData.bio || profile.bio || '',
      policies: { cancellation: missing, pickup: missing, hours: missing },
    },
    seller
  );
};

/** Approved the same way Seller Hub is. Required here because sellers.js also requires this file. */
const isApprovedSeller = user => require('./sellers').isSeller(user);

/** Adds each seller's header photo to their store. */
const withHeaders = async list => {
  const urls = await headerUrls([...new Set(list.map(store => store.sellerId).filter(Boolean))]);
  return list.map(store =>
    urls.has(store.sellerId) ? { ...store, headerUrl: urls.get(store.sellerId) } : store
  );
};

/** The stores of every marked seller with a published listing. */
const publicStores = async sdk => {
  const sellers = new Map();
  for (let page = 1; page <= MAX_LISTING_PAGES; page += 1) {
    const response = await sdk.listings.query({ include: ['author'], page, perPage: 100 });
    const authors = new Map(
      (response.data.included || [])
        .filter(entity => entity.type === 'user')
        .map(entity => [entity.id.uuid, entity])
    );
    response.data.data
      .filter(listing => !isRemovedListing(listing))
      .forEach(listing => {
        const author = authors.get(listing.relationships?.author?.data?.id?.uuid);
        if (author && hasSellerMark(author)) sellers.set(author.id.uuid, author);
      });
    if (page >= (response.data.meta?.totalPages || 1)) break;
  }

  return withHeaders(
    [...sellers.values()].flatMap(seller => {
      const saved = storesOf(seller);
      return saved.length > 0 ? saved.map(store => toStore(store, seller)) : [defaultStore(seller)];
    })
  );
};

/**
 * GET /api/cc/stores
 * Every seller's store, for buyers. With mine=1, only the signed-in seller's store.
 */
exports.list = async (req, res) => {
  if (req.query?.mine !== '1') {
    res.json({ stores: await publicStores(getSdk(req, res)) });
    return;
  }
  try {
    const { user } = await requireUser(req, res);
    if (!isApprovedSeller(user)) {
      res.json({ stores: [] });
      return;
    }
    const saved = storesOf(user).map(store => toStore(store, user));
    if (saved.length === 0) {
      // Blank policies, so the store editor opens with empty fields.
      res.json({ stores: await withHeaders([defaultStore(user, '')]) });
      return;
    }
    res.json({ stores: await withHeaders(saved) });
  } catch (e) {
    if (e.status === 401 || e.code === 'not-verified') {
      res.json({ stores: [] });
      return;
    }
    throw e;
  }
};

/**
 * GET /api/cc/stores/:id
 */
exports.show = async (req, res) => {
  const store = (await publicStores(getSdk(req, res))).find(entry => entry.id === req.params.id);
  if (!store) {
    throw httpError(404, 'store-not-found', 'That store is no longer here.');
  }
  res.json({ store });
};

const text = value =>
  (typeof value === 'string' || typeof value === 'number' ? String(value) : '').trim();

// The longest answer each store field takes. Seller Hub's store form uses the same limits.
const LIMITS = {
  name: 40,
  handle: 24,
  tagline: 80,
  announcement: 100,
  about: 1000,
  policy: 200,
  collectionName: 40,
  collections: 20,
};

const limited = (value, max, label, shownMax = max) => {
  if (value.length > max) {
    throw httpError(
      400,
      'store-field-too-long',
      `Keep the ${label} to ${shownMax} characters or fewer.`
    );
  }
  return value;
};

const POLICY_KEYS = ['cancellation', 'pickup', 'hours'];

const cleanCollections = collections =>
  (Array.isArray(collections) ? collections : [])
    .filter(collection => collection && text(collection.name))
    .slice(0, LIMITS.collections)
    .map(collection => ({
      name: limited(text(collection.name), LIMITS.collectionName, 'collection name'),
      listingIds: Array.isArray(collection.listingIds)
        ? collection.listingIds.filter(id => typeof id === 'string').slice(0, 500)
        : [],
    }));

const cleanPolicies = (policies, current) => {
  const incoming =
    policies && typeof policies === 'object' && !Array.isArray(policies) ? policies : {};
  const prior = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
  return POLICY_KEYS.reduce((next, key) => {
    if (key in incoming) next[key] = limited(text(incoming[key]), LIMITS.policy, 'policy');
    else if (key in prior) next[key] = prior[key];
    return next;
  }, {});
};

/**
 * A partial edit is laid over the store that is already saved, so omitted fields keep their values.
 * Sales, rating, and reviews are copied from that store and never from the request.
 */
const applyStoreChanges = (current, body) => {
  const next = {
    ...current,
    sales: current.sales ?? 0,
    rating: current.rating ?? 'New',
    reviews: current.reviews ?? 0,
  };
  if ('name' in body) {
    const name = text(body.name);
    if (!name) throw httpError(400, 'store-name-required', 'Give the store a name.');
    next.name = limited(name, LIMITS.name, 'store name');
  }
  if ('handle' in body) {
    const handle = text(body.handle);
    next.handle = handle
      ? limited(handle.replace(/^@?/, '@'), LIMITS.handle + 1, 'handle', LIMITS.handle)
      : current.handle || current.id;
  }
  if ('tagline' in body) next.tagline = limited(text(body.tagline), LIMITS.tagline, 'tagline');
  if ('emoji' in body) next.emoji = emojiOf(body.emoji, current.emoji || '✦');
  if ('accent' in body) next.accent = accentOf(body.accent, current.accent || 'cobalt');
  if ('announcement' in body) {
    next.announcement = limited(text(body.announcement), LIMITS.announcement, 'announcement');
  }
  if ('about' in body) {
    next.about = limited(
      typeof body.about === 'string' ? body.about : '',
      LIMITS.about,
      'about text'
    );
  }
  if ('policies' in body) next.policies = cleanPolicies(body.policies, current.policies);
  if ('collections' in body) next.collections = cleanCollections(body.collections);
  next.emoji = emojiOf(next.emoji, '✦');
  next.accent = accentOf(next.accent, 'cobalt');
  return next;
};

/**
 * PUT /api/cc/stores/:id
 * Updates the signed-in seller's store. The first save of an approved seller's starting store
 * adds it to their profile. Regular students cannot create a store; selling starts with an application.
 * Body fields are optional on an existing store, so an announcement can be posted on its own.
 */
exports.upsert = async (req, res) => {
  const { sdk, user } = await requireUser(req, res);
  assertWithinLimit('storeSave', user.id.uuid);
  if (!isApprovedSeller(user)) {
    throw httpError(
      403,
      'store-create-closed',
      'Stores are set up after a seller application is approved.'
    );
  }
  const body = req.body || {};
  const id = req.params.id;
  const existing = storesOf(user);
  let current = existing.find(store => store.id === id);
  const firstSave = !current && existing.length === 0 && id === startingStoreId(user);
  if (firstSave) {
    const { name, handle, about } = defaultStore(user, '');
    current = { id, name, handle, about, policies: {}, collections: [] };
  }
  if (!current) {
    throw httpError(
      403,
      'store-create-closed',
      'Stores are set up after a seller application is approved.'
    );
  }

  const next = applyStoreChanges(current, body);
  const stores = firstSave ? [next] : existing.map(store => (store.id === id ? next : store));

  await sdk.currentUser.updateProfile({
    publicData: {
      ...(user.attributes?.profile?.publicData || {}),
      stores,
    },
  });

  res.json({ store: toStore(next, user) });
};
