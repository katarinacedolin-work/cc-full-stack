/**
 * What the app knows.
 *
 * `data` is a cache of what the API last returned. Views read it and never change it. To change something,
 * call the API and then `load()` the keys it affects.
 *
 * `state` is the UI: the current view, what is selected, filters, open forms and unsaved drafts.
 */

const IS_SELLER = document.body.dataset.mode === "seller";
const HOME_VIEW = IS_SELLER ? "seller-dashboard" : "home";

const data = {
  session: { userId: "", email: "", emailVerified: false, approved: false },
  categories: [],
  schoolServices: [],
  agents: [],
  apartments: [],
  campusJobs: [],
  listings: [],
  sellers: [],
  stores: [],
  jobs: [],
  housing: [],
  ticketPosts: [],
  conversations: [],
  notifications: [],

  /* The buyer's account. */
  account: { displayName: "" },
  orders: [],

  /* The seller's account. */
  sellerOrders: [],
  door: [],
  listingStats: {},
  analytics: { days: [], sources: [], ratings: {} },
  reviews: [],
  sellerSettings: {},
  payouts: { available: 0, pending: 0, method: "", schedule: "", history: [] }
};

const LOADERS = {
  session: api.getSession,
  categories: api.getCategories,
  schoolServices: api.getSchoolServices,
  agents: api.getAgents,
  apartments: api.getApartments,
  campusJobs: api.getCampusJobs,
  listings: api.getListings,
  sellers: api.getSellers,
  stores: api.getStores,
  jobs: api.getJobs,
  housing: api.getHousing,
  ticketPosts: api.getTicketPosts,
  conversations: api.getConversations,
  notifications: api.getNotifications,
  account: api.getAccount,
  orders: api.getOrders,
  sellerOrders: api.getSellerOrders,
  door: api.getDoor,
  listingStats: api.getListingStats,
  analytics: api.getAnalytics,
  reviews: api.getReviews,
  sellerSettings: api.getSellerSettings,
  payouts: api.getPayouts
};

/** What each page fetches when it opens. */
const SHARED_DATA = ["session", "categories", "listings", "sellers", "stores", "conversations", "notifications"];
const BUYER_DATA = [...SHARED_DATA, "schoolServices", "agents", "apartments", "campusJobs", "jobs", "housing", "ticketPosts", "account", "orders"];
const SELLER_DATA = [...SHARED_DATA, "sellerOrders", "door", "listingStats", "analytics", "reviews", "sellerSettings", "payouts"];

/** Fetches the named parts of `data` again: `await load("listings", "stores")`. */
async function load(...keys) {
  await Promise.all(keys.map(async (key) => { data[key] = await LOADERS[key](); }));
}

/** Filters and selections that start over whenever someone uses the navigation. */
const NAVIGATION_DEFAULTS = {
  query: "",
  category: "All",
  sort: "recommended",
  storesFilter: "All",
  storesQuery: "",
  jobQuery: "",
  ticketQuery: "",
  selectedJobId: null,
  selectedCampusJobId: null,
  selectedHousingId: null,
  selectedAgentId: null,
  selectedApartmentId: null,
  sellKind: null,
  /* Post forms on the boards close when someone leaves the page, so they never come back half-open. */
  jobFormOpen: false,
  housingFormOpen: false,
  housingPhotoUrl: "",
  housingPhotoId: "",
  housingPhotoUploading: false,
  housingPhotoRemoved: false,
  editingBoardPostId: null,
  ticketPostKind: null
};

const state = {
  view: HOME_VIEW,
  notificationsOpen: false,
  authError: "",
  devLogin: false,
  authEmail: "",
  authNotice: "",
  googleFirstName: "",
  googleLastName: "",
  ...NAVIGATION_DEFAULTS,

  /* Buyer: what is open. The `…Return` keys remember which page a Back button goes to. */
  selectedListingId: null,
  detailReturn: null,
  selectedSellerId: null,
  selectedStoreId: null,
  storeReturn: null,
  selectedSchoolServiceId: null,
  schoolServiceReturn: null,
  selectedOrderId: null,
  selectedConversationId: null,

  /* Buyer: one store page. */
  storeTab: "shop",
  storeCollection: "All",
  storeQuery: "",
  storeKind: "all",

  /* Buyer: booking and buying. `booking` holds the open times for the service on screen (see loadBooking in ui.js). */
  booking: null,
  quantity: 1,
  checkoutEstimate: null,
  pendingCheckout: null, // an order started at checkout but not yet paid, kept so a retry reuses it
  checkoutFromOrder: null, // set when checkout was opened from an unpaid order, so Back returns to it
  config: null,

  /* Buyer: settings. */
  settingsSection: "account",

  /* Seller Hub. */
  listingsQuery: "",
  seller: {
    ordersTab: "requested",
    ordersLayout: "list",
    selectedOrderId: null,
    listingsTab: "all",
    listingsKind: "all",
    editListingId: null,
    editStoreId: null,
    draft: null,
    previewReturn: "seller-dashboard",
    analyticsRange: 30,
    inboxFilter: "all",
    notificationsFilter: "all",
    /* null is the menu on a phone; a wide screen shows the public profile beside it. */
    profileSection: null,
    reviewsFilter: "all",
    scanResult: null,
    doorEventId: null
  }
};

/* ---------- Selectors: read-only questions about `data` ---------- */

const myId = () => data.session.userId;

/** Sharetribe pause and away mode are stored as `closed`. Tabs, labels, and Turn on all read `paused`. */
const listingStatus = (listing) => {
  const status = listing?.status || "active";
  return status === "closed" ? "paused" : status;
};

/** Every listing, including the signed-in seller's drafts and paused ones. */
const everyListing = () => data.listings;
/** Only what buyers can see. */
/** Today on campus, as YYYY-MM-DD, whatever time zone the reader is in. */
const campusToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** A ticket for an event on an earlier day. Buyers aren't shown these. */
const eventOver = (listing) => listing.kind === "ticket" && Boolean(listing.eventDate) && listing.eventDate < campusToday();

const allListings = () => data.listings.filter((listing) => listingStatus(listing) === "active" && (IS_SELLER || !eventOver(listing)));
const getListing = (id) => data.listings.find((listing) => listing.id === id);
const getSeller = (id) => data.sellers.find((seller) => seller.id === id);
const getStore = (id) => data.stores.find((store) => store.id === id);
const storesForSeller = (sellerId) => data.stores.filter((store) => store.sellerId === sellerId);
/**
 * A listing is on a store only when this seller owns that store.
 * Matching `storeId` alone would let a listing show up on another seller's shop.
 */
const listingOnStore = (listing, store) =>
  Boolean(listing && store && listing.sellerId) &&
  listing.sellerId === store.sellerId &&
  (store.isDefault || listing.storeId === store.id);

/** The store this listing belongs to, or null when the store id is not one this seller owns. */
const storeForListing = (listing) => {
  const store = listing ? getStore(listing.storeId) || getStore(`seller-${listing.sellerId}`) : null;
  return listingOnStore(listing, store) ? store : null;
};

const storeListings = (store) => allListings().filter((listing) => listingOnStore(listing, store));
const storeKinds = (store) => new Set(storeListings(store).map((listing) => listing.kind));
const storeCategories = (store) => [...new Set(storeListings(store).map((listing) => listing.category))];

const selectedConversation = () => data.conversations.find((conversation) => conversation.id === state.selectedConversationId) || data.conversations[0];
const unreadCount = (items) => items.filter((item) => item.unread).length;

/** True when the search text appears in any of the given fields. An empty search matches everything. */
const matchesSearch = (query, ...fields) => fields.join(" ").toLowerCase().includes(query.trim().toLowerCase());
