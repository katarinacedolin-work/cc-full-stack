/**
 * The data layer. This is the only file that knows where data comes from.
 *
 * Every function on `api` is async and takes and returns plain JSON, so each one maps onto one request
 * to the Campus Connect server (`/api/cc`).
 *
 * What the rest of the app relies on:
 *  - Results are copies. Nothing the app holds changes until it asks again.
 *  - A failure is a thrown Error whose message can be shown to the user as it is.
 *  - Anything a server would decide is decided there: ids, timestamps, stock, order status, who is notified.
 *  - "Me" is whoever is signed in.
 *  - Lists that cannot be loaded come back empty rather than failing the whole page. A few things have no
 *    server behind them yet (listing stats, analytics and seller reviews). They are empty until they do.
 */
const api = (() => {
  const asSeller = document.body.dataset.mode === "seller";

  const fail = (message) => { throw new Error(message); };
  const pick = (source, keys) => Object.fromEntries(keys.filter((key) => key in source).map((key) => [key, source[key]]));
  const requireAll = (fields, keys, message) => keys.every((key) => String(fields[key] ?? "").trim()) || fail(message);

  /**
   * What listings are sorted into. Listings come from the server with a category name, and a name that is
   * not in this list is still shown. `kind` says whether the category is for services or for products.
   */
  const CATEGORIES = [
    { name: "Learn", dot: "sky", kind: "service", icon: "book-open" },
    { name: "Create", dot: "lilac", kind: "service", icon: "palette" },
    { name: "Beauty", dot: "coral", kind: "service", icon: "sparkles" },
    { name: "Tech", dot: "mint", kind: "service", icon: "laptop" },
    { name: "Lifestyle", dot: "butter", kind: "service", icon: "sun" },
    { name: "Help", dot: "sky", kind: "service", icon: "hand-helping" },
    { name: "Events", dot: "coral", kind: "service", icon: "calendar-star" },
    { name: "Furniture", dot: "butter", kind: "product", icon: "lamp" },
    { name: "Clothing", dot: "lilac", kind: "product", icon: "shirt" },
    { name: "Textbooks", dot: "sky", kind: "product", icon: "book" }
  ];

  /** How many days of history the Seller Hub charts can look back over (the longest range is 90, and it compares to the 90 before). */
  const ANALYTICS_DAYS = 180;

  const listeners = new Set();
  const emit = (event) => listeners.forEach((listener) => listener(event));

  /* ---------- Endpoints ---------- */

  async function ccFetch(path, options = {}) {
    const response = await fetch(`/api/cc${path}`, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
      body: options.body != null ? JSON.stringify(options.body) : undefined
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload?.error?.message || "Something went wrong. Please try again.");
      error.status = response.status;
      error.code = payload?.error?.code;
      throw error;
    }
    return payload;
  }

  /* Which half of the site this page is. Each has its own inbox and its own bell. */
  const side = asSeller ? "seller" : "buyer";
  const threadPath = (id, rest = "") => `/conversations/${encodeURIComponent(id)}${rest}`;

  /* The last session the server returned, for the name and email on the account page. */
  let lastSession = null;

  const NOTIFY_KEYS = ["notifyMessages", "notifyOrders", "notifyRequests", "notifyReviews"];

  /** Which kinds of notification reach the bell. Everything is on when the server can't be asked. */
  async function getNotifySettings() {
    try {
      const { settings } = await ccFetch("/settings");
      return settings;
    } catch {
      return {};
    }
  }

  /** Saves the notification switches among `changes`, and answers whether there were any. */
  async function saveNotifySettings(changes) {
    const switches = pick(changes, NOTIFY_KEYS);
    if (!Object.keys(switches).length) return false;
    await ccFetch("/settings", { method: "PATCH", body: switches });
    return true;
  }

  /* ---------- Boards and the directory ---------- */

  /**
   * School services, apartment buildings, agents and campus jobs arrive in one request, and the team
   * changes them rarely, so they are asked for once per page. A failed request is tried again the
   * next time.
   */
  let directory = null;
  function getDirectory() {
    directory ||= ccFetch("/directory").catch((error) => {
      console.error(error);
      directory = null;
      return { schoolServices: [], apartments: [], agents: [], campusJobs: [] };
    });
    return directory;
  }

  /** What is on one board ("job", "housing" or "ticket"), newest first. Empty, rather than the page failing, when it can't be loaded. */
  async function getBoard(kind) {
    try {
      const { posts } = await ccFetch(`/board-posts?kind=${kind}`);
      return posts;
    } catch (error) {
      console.error(error);
      return [];
    }
  }

  async function postToBoard(kind, fields) {
    const { post } = await ccFetch("/board-posts", { method: "POST", body: { ...fields, kind } });
    return post;
  }

  /* ---------- Changes that arrive on their own ---------- */

  const CHANGES_EVERY_MS = 20000;
  const NO_CHANGES = { user: "", key: "", at: null, known: false };
  let changes = NO_CHANGES;
  let changesTimer = null;
  /** Bumped whenever watching stops, so a poll that was in flight at that moment can tell it is stale. */
  let changesGeneration = 0;

  /** Asks whether a message, notification or order changed since the last time, and tells the listeners if so. */
  async function checkForChanges() {
    if (document.visibilityState !== "visible") return;
    const generation = changesGeneration;
    try {
      const query = changes.key ? `?user=${encodeURIComponent(changes.user)}&key=${encodeURIComponent(changes.key)}` : "";
      const next = await ccFetch(`/changes${query}`);
      /* The student changed (sign-out or login) while this was in flight: its answer belongs to the previous student. */
      if (generation !== changesGeneration) return;
      const changed = changes.known && next.at !== changes.at;
      changes = { ...next, known: true };
      if (changed) emit({ type: "changed" });
    } catch (error) {
      /* Signed out: stop watching, and forget the student, until someone signs in. Anything else is tried again next round. */
      if (error.status === 401 && generation === changesGeneration) stopWatchingChanges();
    }
  }

  /** Stops polling and forgets whose changes were being followed, so the next student starts clean. */
  function stopWatchingChanges() {
    changesGeneration += 1;
    window.clearInterval(changesTimer);
    changesTimer = null;
    document.removeEventListener("visibilitychange", checkForChanges);
    changes = NO_CHANGES;
  }

  function watchForChanges() {
    if (changesTimer) return;
    changesTimer = window.setInterval(checkForChanges, CHANGES_EVERY_MS);
    document.addEventListener("visibilitychange", checkForChanges);
    checkForChanges();
  }

  /** A different student is now signed in on this page: start over with their session, and watch again if anyone is listening. */
  function restartWatchingChanges() {
    stopWatchingChanges();
    if (listeners.size) watchForChanges();
  }

  /** Away mode is stored on the Sharetribe profile, so the session is where to read it. */
  async function readAwayMode() {
    try {
      const { session } = await ccFetch("/session");
      return Boolean(session?.awayMode);
    } catch {
      return false;
    }
  }

  /* The page asks for the numbers and the per-listing numbers at once: one request serves both. */
  let analyticsRequest = null;
  function readAnalytics() {
    analyticsRequest ||= ccFetch("/analytics")
      .then((reply) => reply.analytics)
      // The charts need a full window of days to draw, even when the numbers could not be read.
      .catch(() => ({
        days: Array.from({ length: ANALYTICS_DAYS }, () => ({ views: 0, orders: 0, earnings: 0 })),
        sources: [],
        ratings: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
        listingStats: {},
        reviews: []
      }))
      .finally(() => { analyticsRequest = null; });
    return analyticsRequest;
  }

  const endpoints = {
    /* Session */

    getSession: async () => {
      const session = (await ccFetch("/session")).session;
      lastSession = session || null;
      return session || { userId: "" };
    },
    signOut: async () => {
      try {
        await ccFetch("/logout", { method: "POST", body: {} });
      } catch {
        // Already signed out is fine.
      }
      stopWatchingChanges();
    },
    signup: async (fields) => {
      const { session } = await ccFetch("/signup", { method: "POST", body: fields });
      restartWatchingChanges();
      return session;
    },
    login: async (fields) => {
      const { session } = await ccFetch("/login", { method: "POST", body: fields });
      restartWatchingChanges();
      return session;
    },
    /** Development only. Signs in as the empty test student. The route is absent outside development. */
    devLogin: async () => {
      const { session } = await ccFetch("/dev-login", { method: "POST", body: {} });
      restartWatchingChanges();
      return session;
    },
    signupWithGoogle: async (fields) => {
      const { session } = await ccFetch("/signup-with-google", { method: "POST", body: fields });
      restartWatchingChanges();
      return session;
    },
    requestPasswordReset: (email) => ccFetch("/password-reset/request", { method: "POST", body: { email } }),
    resendVerification: () => ccFetch("/resend-verification", { method: "POST", body: {} }),

    /* Catalog */

    getCategories: () => CATEGORIES,
    /**
     * What the team lists by hand. An agent is
     * { id, name, initials, brokerage, focus, summary, website, accent }.
     * A campus job is
     * { id, title, kicker, meta, price, accent, emoji, summary, facts, website, websiteLabel }.
     */
    getSchoolServices: async () => (await getDirectory()).schoolServices,
    getAgents: async () => (await getDirectory()).agents,
    getApartments: async () => (await getDirectory()).apartments,
    getCampusJobs: async () => (await getDirectory()).campusJobs,

    /**
     * The sellers behind what is on screen: the owners of the listings and stores that came back, and the signed-in
     * seller once the team has marked them.
     */
    getSellers: async () => {
      const [listings, stores, mine] = await Promise.all([
        endpoints.getListings().catch(() => []),
        endpoints.getStores(),
        endpoints.getMySellerProfile()
      ]);
      // Student job and housing cards show who posted them, so those students are looked up too.
      const posters = document.body.dataset.mode === "seller" ? [] : (await Promise.all([endpoints.getJobs().catch(() => []), endpoints.getHousing().catch(() => [])])).flat();
      const ids = [...new Set([...listings.map((entry) => entry.sellerId), ...stores.map((entry) => entry.sellerId), ...posters.map((post) => post.posterId)].filter(Boolean))].slice(0, 100);
      const others = ids.length
        ? (await ccFetch(`/sellers?ids=${encodeURIComponent(ids.join(","))}`).catch(() => ({ sellers: [] }))).sellers
        : [];
      const byId = new Map(others.map((seller) => [seller.id, seller]));
      // Seller Hub opens only when the server says this account is a seller, whatever it has listed.
      if (!mine && document.body.dataset.mode === "seller") return [];
      // Anyone with a listing is in this list, so only this flag says the account is an approved seller.
      if (mine) byId.set(mine.id, { ...mine, approved: true });
      return [...byId.values()];
    },

    /** The signed-in student's own seller card, or null until the team has marked them as a seller. */
    getMySellerProfile: async () => (await ccFetch("/seller-profile").catch(() => ({ seller: null }))).seller,
    getStores: async () => {
      try {
        const { stores } = await ccFetch(`/stores${document.body.dataset.mode === "seller" ? "?mine=1" : ""}`);
        // Empty is a real result: anonymous browse and a seller with no store.
        return Array.isArray(stores) ? stores : [];
      } catch {
        return [];
      }
    },
    /**
     * A failed `/listings` request is an error: nothing stands in for the live catalog.
     */
    getListings: async () => {
      const mine = document.body.dataset.mode === "seller";
      const { listings } = await ccFetch(`/listings${mine ? "?mine=1" : ""}`);
      if (!Array.isArray(listings)) fail("Could not load listings.");
      return listings;
    },
    /** Open times for a service. `duration` is set for a full calendar. */
    getAvailability: async (listingId) => {
      const availability = await ccFetch(`/listings/${encodeURIComponent(listingId)}/availability`);
      return { duration: availability.duration ?? null, slots: availability.slots || [] };
    },

    createListing: async (fields) => {
      requireAll(fields, ["title", "description"], "Add a title and a description.");
      if (!(Number(fields.price) > 0)) fail("Add a price.");
      const { listing } = await ccFetch("/listings", { method: "POST", body: fields });
      return listing;
    },

    /** `changes` may hold any editable listing field, plus `collection` (the name of the store collection it belongs in). */
    updateListing: async (id, changes) => {
      const { listing } = await ccFetch(`/listings/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: changes
      });
      return listing;
    },

    duplicateListing: async (id) => {
      const { listing } = await ccFetch(`/listings/${encodeURIComponent(id)}/duplicate`, {
        method: "POST",
        body: {}
      });
      return listing;
    },

    deleteListing: async (id) => {
      await ccFetch(`/listings/${encodeURIComponent(id)}`, { method: "DELETE" });
    },

    /** `kind` is "store-header" or "profile-photo". */
    uploadPhoto: async (kind, blob) => {
      const response = await fetch(`/api/cc/${kind}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": blob.type || "image/jpeg" },
        body: blob
      });
      if (response.ok) return;
      const payload = await response.json().catch(() => ({}));
      fail(payload?.error?.message || "Could not upload that photo.");
    },

    removeStoreHeader: async () => {
      await ccFetch("/store-header", { method: "DELETE" });
    },

    uploadListingImage: async (file) => {
      const response = await fetch(
        `/api/cc/images?filename=${encodeURIComponent(file.name || "photo.jpg")}`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file
        }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) fail(payload?.error?.message || "Could not upload that photo.");
      return payload.image;
    },

    /* Boards */

    /**
     * What students posted. Nothing is bought through a post; people message whoever wrote it.
     * A job or a place is { id, title, kicker, meta, price, accent, emoji, summary, facts: [[label, value]],
     * poster, posterId, initials, mine, postedAt }.
     * A ticket post is { id, kind: "resell" | "request", event, price, name, posterId, initials, accent, mine, postedAt }.
     */
    getJobs: () => getBoard("job"),
    getHousing: () => getBoard("housing"),
    getTicketPosts: () => getBoard("ticket"),

    /** `fields`: title, where, schedule, pay, summary. */
    postJob: (fields) => postToBoard("job", fields),

    /** `fields`: title, place, dates, rent, summary, and an optional uploaded photo. */
    postHousing: (fields) => postToBoard("housing", fields),

    /** `kind` is "resell" (with a price) or "request". */
    postTicket: ({ kind, event, price }) => postToBoard("ticket", { ticketKind: kind, event, price }),

    /** Changes one of your own job or housing posts. `fields` are the same as when posting it. */
    updateBoardPost: async (id, fields) => {
      const { post } = await ccFetch(`/board-posts/${encodeURIComponent(id)}`, { method: "PATCH", body: fields });
      return post;
    },

    /** Takes one of your own posts off its board. Conversations about it stay in the inbox. */
    removeBoardPost: async (id) => { await ccFetch(`/board-posts/${encodeURIComponent(id)}`, { method: "DELETE" }); },

    /* Account */

    /** The name and email come from the session, and the notification switches from the server. */
    getAccount: async () => {
      if (!lastSession) await endpoints.getSession();
      return {
        displayName: lastSession?.displayName || "",
        email: lastSession?.email || "",
        ...(await getNotifySettings())
      };
    },

    updateAccount: async (changes) => {
      if ("displayName" in changes) {
        if (!String(changes.displayName).trim()) fail("Add a display name.");
        const { session } = await ccFetch("/account", { method: "PATCH", body: { displayName: changes.displayName } });
        lastSession = session;
      }
      await saveNotifySettings(changes);
      return endpoints.getAccount();
    },

    /* Buying */

    getConfig: async () => {
      const payload = await ccFetch("/config");
      return payload;
    },

    getOrders: async () => {
      try {
        const { orders } = await ccFetch("/orders?role=buyer");
        return orders;
      } catch {
        return [];
      }
    },

    estimateOrder: async ({ listingId, date, time, quantity }) => {
      const payload = await ccFetch("/orders/line-items", {
        method: "POST",
        body: { listingId, date, time, quantity }
      });
      return payload;
    },

    /**
     * Starts checkout with a Stripe payment method id, then the client confirms the PaymentIntent
     * and calls confirmOrderPayment.
     */
    placeOrder: async ({ listingId, date, time, quantity, paymentMethodId, note }) => {
      const payload = await ccFetch("/orders", {
        method: "POST",
        body: { listingId, date, time, quantity, paymentMethodId, note }
      });
      return payload;
    },

    /**
     * One of the buyer's own orders. While it is still waiting for payment, the reply also has
     * the Stripe `clientSecret` needed to finish paying, for example after a reload.
     */
    getOrderForPayment: async (orderId) => {
      const { order, clientSecret } = await ccFetch(`/orders/${encodeURIComponent(orderId)}`);
      return { order, clientSecret: clientSecret || null };
    },

    confirmOrderPayment: async (orderId) => {
      const { order } = await ccFetch(`/orders/${encodeURIComponent(orderId)}/confirm-payment`, {
        method: "POST",
        body: {}
      });
      return order;
    },

    orderAction: async (orderId, action, body = {}) => {
      const { order, calendarInvite } = await ccFetch(
        `/orders/${encodeURIComponent(orderId)}/actions/${encodeURIComponent(action)}`,
        { method: "POST", body }
      );
      return calendarInvite ? { ...order, calendarInvite } : order;
    },

    /** Buyer confirms pickup ("Got it"). */
    confirmOrderReceived: (orderId) => api.orderAction(orderId, "mark-received"),

    /** Buyer cancels a service booking. The reason is required. */
    cancelServiceBooking: async (orderId, { reason, message } = {}) => {
      if (!String(reason || "").trim()) fail("Add a reason to cancel this booking.");
      if (String(reason).trim() === "Other" && !String(message || "").trim()) {
        fail("Add a short note for the reason.");
      }
      const { order } = await ccFetch(`/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: "POST",
        body: { reason, message }
      });
      return order;
    },

    /** Buyer opens a dispute after the seller marked the order ready / delivered. */
    reportOrderProblem: (orderId, { reason, message } = {}) =>
      api.orderAction(orderId, "dispute", { reason, message }),

    /** Leave a review after the order is complete. */
    submitOrderReview: (orderId, { rating, content } = {}) =>
      api.orderAction(orderId, "review-customer", { rating, content }),

    /* Messages and notifications, for whoever is signed in */

    /**
     * This page's inbox, newest first. Each conversation is
     * { id, kind, name, initials, accent, personId, context, unread, done, messages: [{ from: "me" | "them", text, at }] },
     * plus sellerId, listingId and orderId where there is one.
     * The inbox is empty, rather than the page failing, when it can't be loaded.
     */
    getConversations: async () => {
      try {
        const { conversations } = await ccFetch(`/conversations?side=${side}`);
        return conversations;
      } catch (error) {
        console.error(error);
        return [];
      }
    },

    /**
     * Finds or starts the conversation about an order ({ orderId }), about a listing ({ listingId }), about a
     * job, housing or ticket post ({ postId }), or with a seller ({ sellerId }). The other person hears nothing
     * until the first message is sent.
     */
    searchPeople: async (q) => (await ccFetch(`/people?q=${encodeURIComponent(q)}`)).people,
    openConversation: async ({ orderId, listingId, postId, sellerId, personId }) => {
      const about = orderId ? { orderId } : listingId ? { listingId } : postId ? { postId } : personId ? { personId } : { sellerId };
      const { conversation } = await ccFetch("/conversations", { method: "POST", body: about });
      return conversation;
    },

    sendMessage: async (conversationId, text) => {
      if (!text) fail("Write a message first.");
      const { conversation } = await ccFetch(threadPath(conversationId, "/messages"), { method: "POST", body: { text } });
      return conversation;
    },

    markConversationRead: async (id) => { await ccFetch(threadPath(id, "/read"), { method: "POST", body: {} }); },

    /**
     * This page's bell, newest first. Each is { id, unread, category, title, body, at, emoji, accent, action },
     * plus orderId, conversationId or listingId for where a click leads.
     */
    getNotifications: async () => {
      try {
        const { notifications } = await ccFetch(`/notifications?side=${side}`);
        return notifications;
      } catch (error) {
        console.error(error);
        return [];
      }
    },
    markNotificationRead: async (id) => { await ccFetch(`/notifications/${encodeURIComponent(id)}/read`, { method: "POST", body: {} }); },
    markAllNotificationsRead: async () => { await ccFetch(`/notifications/read-all?side=${side}`, { method: "POST", body: {} }); },

    /* Support */

    /** Sends a request to the Campus Connect team. `orderId` ties it to an order. */
    createSupportCase: async ({ topic, message, orderId }) => {
      if (!message) fail("Tell us a little about what happened.");
      await ccFetch("/support", { method: "POST", body: { topic, message, orderId } });
    },

    /** A report is a support request the team reads, with the reason as its topic. */
    submitReport: ({ reason, message }) => {
      if (!message) fail("Describe what happened.");
      return endpoints.createSupportCase({ topic: `Report · ${reason}`, message });
    },

    /* Selling: orders */

    /** Newest activity first. */
    getSellerOrders: async () => {
      try {
        const { orders } = await ccFetch("/orders?role=seller");
        return orders;
      } catch {
        return [];
      }
    },

    /**
     * Seller Hub buttons. Products never accept (purchase has no accept step). Reschedule and
     * request-review are removed. Cancel/complete for paid orders go through the operator API.
     */
    updateOrderStatus: async (id, status, { reason, message } = {}) => {
      if (status === "confirmed") return api.orderAction(id, "accept");
      if (status === "ready") {
        const { order } = await ccFetch(`/orders/${encodeURIComponent(id)}/ready-for-pickup`, {
          method: "POST",
          body: {}
        });
        return order;
      }
      if (status === "completed") {
        const { order } = await ccFetch(`/orders/${encodeURIComponent(id)}/operator/complete`, {
          method: "POST",
          body: {}
        });
        return order;
      }
      if (status === "cancelled") {
        // Declining a booking request uses the provider decline transition.
        try {
          return await api.orderAction(id, "decline", { reason, message });
        } catch {
          const { order } = await ccFetch(`/orders/${encodeURIComponent(id)}/operator/cancel`, {
            method: "POST",
            body: { reason, message }
          });
          return order;
        }
      }
      fail("That order can't move to that step.");
    },

    rescheduleOrder: () => fail("Reschedule is not available. Message the buyer and cancel if you need a new time."),

    requestReview: () => fail("Campus Connect sends review reminders automatically."),

    /* Selling: tickets at the door */

    /** Checks a ticket code at the door. Returns { ok, title, message } and marks a valid ticket used. */
    scanTicket: (code) => ccFetch("/tickets/scan", { method: "POST", body: { code } }),

    /**
     * The events the signed-in student can scan tickets for:
     * [{ listingId, title, when, role: "host" | "helper", sold, used, helpers: [{ userId, name, email }] }].
     */
    getDoor: async () => {
      try {
        const { events } = await ccFetch("/tickets/door");
        return events;
      } catch {
        return [];
      }
    },

    /** Lets another student scan tickets for one of the host's events. */
    addDoorHelper: (listingId, email) =>
      ccFetch("/tickets/door-helpers", { method: "POST", body: { listingId, email } }),

    removeDoorHelper: (listingId, email) =>
      ccFetch(`/tickets/door-helpers/${encodeURIComponent(listingId)}/${encodeURIComponent(email)}`, { method: "DELETE" }),

    /* Selling: messages */

    setConversationDone: async (id, done) => { await ccFetch(threadPath(id, "/done"), { method: "POST", body: { done: Boolean(done) } }); },

    /** Finds or starts the seller's thread with the buyer of an order. */
    openOrderConversation: (orderId) => endpoints.openConversation({ orderId }),

    /* Selling: performance */

    /** { [listingId]: { views, saves, messages, orders } } */
    getListingStats: async () => (await readAnalytics()).listingStats,
    /** { days: [{ views, orders, earnings }] oldest first and ending today, sources: [{ label, share }], ratings: { 5: n, … } } */
    getAnalytics: async () => {
      const { days, sources, ratings } = await readAnalytics();
      return { days, sources, ratings };
    },

    /** Counts one opening of a listing. It never gets in the way of showing it. */
    recordListingView: (id, source) => {
      ccFetch(`/listings/${encodeURIComponent(id)}/view`, { method: "POST", body: { source } }).catch(() => {});
    },
    getReviews: async () => (await readAnalytics()).reviews,

    replyToReview: () => fail("Replying to reviews is not available yet."),

    /* Selling: settings */

    /** The notification switches from the server, and away mode from the profile. */
    getSellerSettings: async () => ({
      awayMode: await readAwayMode(),
      calendar: await ccFetch("/calendar").catch(() => ({ configured: false })),
      ...(await getNotifySettings())
    }),

    disconnectCalendar: () => ccFetch("/calendar", { method: "DELETE" }),

    /** Turning `awayMode` on pauses every active listing. Turning it off brings those same listings back. */
    updateSellerSettings: async (changes) => {
      // Read the saved flag before applying the click, so the server is only asked when it changes.
      const wasAway = "awayMode" in changes ? await readAwayMode() : null;
      await saveNotifySettings(changes);
      if ("awayMode" in changes && Boolean(changes.awayMode) !== wasAway) {
        await ccFetch("/listings/away", { method: "POST", body: { away: Boolean(changes.awayMode) } });
      }
      return endpoints.getSellerSettings();
    },

    updateSellerProfile: async (fields) => {
      const { seller } = await ccFetch("/seller-profile", { method: "PATCH", body: fields });
      return seller;
    },

    /** `changes`: name, handle, tagline, emoji, accent, announcement, about, policies, collections. */
    updateStore: async (id, changes) => {
      const fields = pick(changes, [
        "name", "handle", "tagline", "emoji", "accent", "announcement", "about", "policies", "collections"
      ]);
      if ("name" in fields && !String(fields.name).trim()) fail("Give the store a name.");
      if (fields.handle) fields.handle = fields.handle.replace(/^@?/, "@");
      if (fields.collections) {
        fields.collections = fields.collections
          .filter((collection) => String(collection.name || "").trim())
          .map((collection) => ({ name: collection.name.trim(), listingIds: collection.listingIds || [] }));
      }
      const { store } = await ccFetch(`/stores/${encodeURIComponent(id)}`, { method: "PUT", body: fields });
      return store;
    },

    /* Selling: payouts */

    /** { available, pending, method, schedule, history: [{ id, at, amount, status }] }. Empty when it can't be loaded. */
    getPayouts: async () => {
      try {
        const { payouts } = await ccFetch("/payouts");
        return payouts;
      } catch (error) {
        console.error(error);
        return { available: 0, pending: 0, method: "", schedule: "", history: [] };
      }
    },

    /** Creates the seller's Stripe Connect account from a client account token. */
    createPayoutAccount: async ({ accountToken, country = "US" }) => {
      if (!accountToken) fail("Stripe account token is missing.");
      const { payouts } = await ccFetch("/payouts/account", {
        method: "POST",
        body: { accountToken, country }
      });
      return payouts;
    },

    /**
     * Opens a Stripe-hosted onboarding / update link.
     * @returns {Promise<string>} Stripe account link URL
     */
    createPayoutAccountLink: async ({ successURL, failureURL, type = "account_onboarding" }) => {
      const { url } = await ccFetch("/payouts/account-link", {
        method: "POST",
        body: { successURL, failureURL, type }
      });
      if (!url) fail("Stripe did not return a setup link.");
      return url;
    },

    withdraw: () => fail("Payouts go to your Stripe account on a schedule. There is no manual withdraw.")
  };

  /* Every endpoint is async and copies what goes in and what comes out, the way a request would. */
  const copy = (value) => (value === undefined ? undefined : structuredClone(value));
  const remote = Object.fromEntries(
    Object.entries(endpoints).map(([name, endpoint]) => [
      name,
      async (...args) => copy(await endpoint(...copy(args)))
    ])
  );

  return {
    ...remote,

    /**
     * Calls `listener(event)` when something changes without the user doing it.
     * Events:
     *   { type: "changed" }  a message, a notification or an order of the signed-in student changed. The page
     *                        asks the server every few seconds while it is in front, and reloads what it shows.
     */
    subscribe: (listener) => {
      listeners.add(listener);
      watchForChanges();
    }
  };
})();
