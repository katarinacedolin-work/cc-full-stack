/** Buyer actions: what every button (ACTIONS) and form (FORMS) on the buyer pages does. */

/* ---------- Helpers ---------- */

/** Makes an action that copies values into `state` and redraws: `update((target) => ({ storeTab: target.dataset.tab }))`. */
const update = (changes) => (target) => {
  Object.assign(state, changes(target));
  render();
};

/** Names one checkout (listing, slot and quantity), so a retry can find the order it already started. */
const checkoutKeyFor = (listingId, date, time, quantity) => [listingId, date || "", time || "", quantity].join("|");

/** Loads the public Stripe settings the first time checkout needs them. */
async function ensureConfig() {
  if (state.config) return;
  try {
    state.config = await api.getConfig();
  } catch {
    state.config = {};
  }
}

const STORE_PAGE_DEFAULTS = { storeTab: "shop", storeCollection: "All", storeQuery: "", storeKind: "all" };
const ACCOUNT_SETTING_LABELS = { notifyMessages: "Message notifications", notifyOrders: "Order notifications", profileVisible: "Profile visibility", showCampus: "Campus on your profile" };

/** The buyer views that redraw when a message, a notification or an order changes on its own. */
const BUYER_LIVE_VIEWS = ["inbox", "you", "order"];

/** Opens a listing page. A service also needs its open times, which are fetched first. */
async function openListing(id, detailReturn = null) {
  closeModal();
  const booking = getListing(id)?.kind === "service" ? await loadBooking(id) : null;
  setView("listing", { selectedListingId: id, detailReturn, booking, quantity: 1 });
}

function openStore(id, storeReturn = null) {
  closeModal();
  setView("store", { selectedStoreId: id, storeReturn, ...STORE_PAGE_DEFAULTS });
}

/** Opens the Chore Board, or one chore on it, remembering which page to go back to. */
function openChoreBoard(choreId = null) {
  const boardReturn = ["stores", "book", "you", "home"].includes(state.view) ? state.view : state.boardReturn || "book";
  setView("chore-board", { boardReturn, selectedChoreId: choreId, choreFormOpen: false });
}

/** Finds or starts a conversation (see api.openConversation) and shows it in the Inbox. */
async function openConversation(about) {
  const conversation = await api.openConversation(about);
  await load("conversations");
  setView("inbox", { selectedConversationId: conversation.id });
}

function openOrderProblemModal(orderId) {
  renderModal(`<div class="eyebrow">Report a problem</div><h2>What went wrong?</h2>
    <p class="muted">We hold the payout while support looks at this. Pick a reason and add a short note.</p>
    <form data-form="submit-order-problem" data-id="${escapeHtml(orderId)}">
      <div class="field"><label for="order-problem-reason">Reason</label><select id="order-problem-reason" name="reason" required>
        <option value="did-not-receive">I did not get it</option>
        <option value="not-as-described">Not as described</option>
        <option value="other">Something else</option>
      </select></div>
      <div class="field"><label for="order-problem-message">What should we know?</label><textarea id="order-problem-message" name="message" required placeholder="A short note helps support resolve this faster."></textarea></div>
      <div class="modal-actions"><button class="ghost-button" type="button" data-action="close-modal">Cancel</button><button class="danger-button" type="submit">Report problem</button></div>
    </form>`);
}

function openOrderReviewModal(orderId) {
  renderModal(`<div class="eyebrow">Leave a review</div><h2>How did it go?</h2>
    <p class="muted">Reviews are public and tied to this completed order.</p>
    <form data-form="order-review" data-id="${escapeHtml(orderId)}">
      <div class="field"><label for="order-review-rating">Rating</label><select id="order-review-rating" name="rating" required>
        <option value="5">5 · Excellent</option>
        <option value="4">4 · Good</option>
        <option value="3">3 · Okay</option>
        <option value="2">2 · Poor</option>
        <option value="1">1 · Bad</option>
      </select></div>
      <div class="field"><label for="order-review-content">Review (optional)</label><textarea id="order-review-content" name="content" placeholder="What should other students know?"></textarea></div>
      <div class="modal-actions"><button class="ghost-button" type="button" data-action="close-modal">Cancel</button><button class="primary-button" type="submit">Submit review ${icon("star")}</button></div>
    </form>`);
}

/* ---------- Actions ---------- */

Object.assign(ACTIONS, {
  /* Browsing */

  "choose-category": update((target) => ({ category: target.dataset.category })),
  "clear-filters": update(() => ({ query: "", category: "All" })),
  "open-sort": () => openSortModal(),
  "open-filters": () => openFiltersModal(),
  "set-sort": (target) => {
    closeModal();
    state.sort = target.dataset.sort;
    render();
  },
  "open-school-service": (target) => setView("school-service", { selectedSchoolServiceId: target.dataset.id, schoolServiceReturn: state.view === "school-service" ? state.schoolServiceReturn : state.view }),
  "back-from-school-service": () => setView(["search", "home"].includes(state.schoolServiceReturn) ? state.schoolServiceReturn : "book", { selectedSchoolServiceId: null }),

  /* Listings, booking and checkout */

  "open-listing": (target) => openListing(target.dataset.id, state.view === "store" ? state.selectedStoreId : state.view === "chore-board" ? "chore-board" : state.view === "listing" ? state.detailReturn : null),
  "back-from-detail": () => {
    const listing = getListing(state.selectedListingId);
    if (state.detailReturn === "chore-board" || (listing && isChoreListing(listing))) return setView("chore-board", { detailReturn: null });
    if (getStore(state.detailReturn)) return setView("store", { selectedStoreId: state.detailReturn, detailReturn: null });
    return setView(listing?.kind === "ticket" ? "tickets" : listing?.kind === "product" ? "shop" : "book");
  },
  "select-booking-date": (target) => {
    pickBookingDate(state.booking, target.dataset.date);
    render();
  },
  "shift-booking-month": (target) => {
    shiftBookingMonth(state.booking, target.dataset.delta);
    render();
  },
  "select-booking-time": (target) => {
    state.booking.time = target.dataset.time;
    render();
  },
  "toggle-more-times": () => {
    state.booking.expanded = !state.booking.expanded;
    render();
  },
  "increase-quantity": update(() => ({ quantity: Math.max(1, Math.min(getListing(state.selectedListingId).quantityAvailable, state.quantity + 1)) })),
  "decrease-quantity": update(() => ({ quantity: Math.max(1, state.quantity - 1) })),
  "start-checkout": async (target) => {
    const listingId = target.dataset.id;
    const listing = getListing(listingId);
    if (listing?.kind === "service" && !(state.booking?.date && state.booking?.time)) {
      throw new Error("Pick a date and time first.");
    }
    await ensureConfig();
    let checkoutEstimate = null;
    try {
      checkoutEstimate = await api.estimateOrder({
        listingId,
        date: state.booking?.date,
        time: state.booking?.time,
        quantity: state.quantity
      });
    } catch {
      checkoutEstimate = null;
    }
    // setView re-renders, and render() mounts the Stripe card itself; mounting here too would race it.
    setView("checkout", { selectedListingId: listingId, checkoutEstimate, checkoutFromOrder: null });
  },
  "back-from-checkout": () => {
    unmountCardElement();
    if (state.checkoutFromOrder) {
      return setView("order", { selectedOrderId: state.checkoutFromOrder, checkoutFromOrder: null, checkoutEstimate: null });
    }
    setView("listing", { checkoutEstimate: null });
  },
  /**
   * Finishes paying for an order that was started but not paid, for example after a reload. The
   * order and its PaymentIntent already exist, so this never starts a second charge.
   */
  "resume-payment": async (target) => {
    const { order, clientSecret } = await api.getOrderForPayment(target.dataset.id);
    if (order.status !== "pending-payment") {
      await refresh("orders");
      return setView("order", { selectedOrderId: order.id });
    }
    await ensureConfig();
    const publishableKey = state.config?.stripePublishableKey;
    if (!publishableKey) throw new Error("Checkout is not configured yet. Add a Stripe publishable key.");
    if (!clientSecret) throw new Error("This payment cannot be resumed. Start a new order from the listing.");

    const intentStatus = await getPaymentIntentStatus(publishableKey, clientSecret);
    if (intentStatus === "requires_capture" || intentStatus === "succeeded") {
      // The card was already charged and only the order was left unconfirmed, so no card is needed.
      const confirmed = await api.confirmOrderPayment(order.id);
      if (state.pendingCheckout?.transactionId === order.id) state.pendingCheckout = null;
      await load("orders", "listings");
      setView("order", { selectedOrderId: confirmed.id });
      showToast("Payment received. Your order is in.");
      return;
    }
    if (intentStatus === "processing") throw new Error("Your payment is still processing. Check back in a moment.");
    if (intentStatus === "canceled") {
      await refresh("orders");
      throw new Error("This payment expired. Start a new order from the listing.");
    }

    if (!getListing(order.listingId)) throw new Error("That listing is no longer available.");
    const quantity = order.quantity || 1;
    // The card from the first attempt is not usable any more, so it has to be entered again.
    state.pendingCheckout = {
      key: checkoutKeyFor(order.listingId, order.date, order.time, quantity),
      transactionId: order.id,
      clientSecret,
      attempted: true,
      paid: false
    };
    setView("checkout", {
      selectedListingId: order.listingId,
      quantity,
      booking: order.date ? { date: order.date, time: order.time } : null,
      checkoutEstimate: { payinTotal: order.total },
      checkoutFromOrder: order.id
    });
  },
  "confirm-order": async (target) => {
    const listingId = target.dataset.id;
    const publishableKey = state.config?.stripePublishableKey;
    if (!publishableKey) throw new Error("Checkout is not configured yet. Add a Stripe publishable key.");

    const billingDetails = {
      name: data.account.displayName || undefined,
      email: data.session.email || undefined
    };
    const { date, time } = state.booking || {};
    const checkoutKey = checkoutKeyFor(listingId, date, time, state.quantity);

    // A charged order that was never confirmed has to be finished before buying anything else.
    if (state.pendingCheckout?.paid && state.pendingCheckout.key !== checkoutKey) {
      throw new Error(
        "You already paid for another order that is not confirmed yet. Finish that checkout first."
      );
    }

    // A failed attempt leaves its order waiting for payment. Retrying the same checkout finishes
    // that order instead of starting a second one, so the buyer is never charged twice.
    let pending = state.pendingCheckout?.key === checkoutKey ? state.pendingCheckout : null;
    if (!pending) {
      const paymentMethodId = await createCardPaymentMethod(publishableKey, billingDetails);
      const payload = await api.placeOrder({
        listingId,
        date,
        time,
        quantity: state.quantity,
        paymentMethodId
      });
      pending = {
        key: checkoutKey,
        transactionId: payload.transactionId || payload.order?.id,
        clientSecret: payload.clientSecret || null,
        attempted: false,
        paid: !payload.clientSecret
      };
      state.pendingCheckout = pending;
    }
    if (!pending.paid) {
      const retryWithCard = pending.attempted;
      pending.attempted = true;
      pending.busy = true;
      try {
        await confirmCardPayment(publishableKey, pending.clientSecret, { retryWithCard, billingDetails });
        pending.paid = true;
      } finally {
        pending.busy = false;
      }
    }
    const order = await api.confirmOrderPayment(pending.transactionId);
    state.pendingCheckout = null;
    unmountCardElement();
    await load("orders", "listings");
    setView("order", { selectedOrderId: order.id, checkoutEstimate: null, checkoutFromOrder: null });
    showToast("Payment received. Your order is in.");
  },
  "open-order": (target) => setView("order", { selectedOrderId: target.dataset.id }),
  "refresh-order": () => refresh("orders"),
  "got-it": async (target) => {
    await api.confirmOrderReceived(target.dataset.id);
    await refresh("orders", "notifications");
    showToast("Marked as received. Thanks for confirming.");
  },
  "report-order-problem": (target) => openOrderProblemModal(target.dataset.id),
  "open-order-review": (target) => openOrderReviewModal(target.dataset.id),

  /* Sellers and stores */

  "open-seller": (target) => setView("seller", { selectedSellerId: target.dataset.id }),
  "open-seller-reviews": (target) => openSellerReviewsModal(getSeller(target.dataset.id)),
  "open-store": (target) => openStore(target.dataset.id, state.view === "housing" ? "housing" : state.view === "store" ? state.storeReturn : null),
  "back-from-store": () => setView(state.storeReturn === "housing" ? "housing" : "stores", { storeReturn: null }),
  "set-store-tab": update((target) => ({ storeTab: target.dataset.tab })),
  "set-store-collection": update((target) => ({ storeCollection: target.dataset.collection })),
  "set-store-kind": update((target) => ({ storeKind: target.dataset.kind })),
  "clear-store-filters": update(() => ({ storeCollection: "All", storeQuery: "", storeKind: "all" })),
  "set-stores-filter": update((target) => ({ storesFilter: target.dataset.filter })),
  "clear-stores-filters": update(() => ({ storesFilter: "All", storesQuery: "" })),
  "search-stores": (target) => setView("stores", { storesFilter: "All", storesQuery: target.dataset.query }),

  /* Messages */

  "message-seller": (target) => openConversation({ sellerId: target.dataset.seller, listingId: target.dataset.listing, orderId: target.dataset.order }),
  "message-store": (target) => openConversation({ sellerId: getStore(target.dataset.id).sellerId }),
  "message-agent": (target) => openConversation({ agentId: target.dataset.id }),
  "message-board-item": (target) => openConversation(target.dataset.kind === "job" ? { jobId: target.dataset.id } : { housingId: target.dataset.id }),
  "select-conversation": update((target) => ({ selectedConversationId: target.dataset.id })),

  /* Job Board and Housing */

  "toggle-job-form": update(() => ({ jobFormOpen: !state.jobFormOpen })),
  "toggle-housing-form": update(() => ({ housingFormOpen: !state.housingFormOpen })),
  "open-job": (target) => setView("jobs", { selectedJobId: target.dataset.id, jobFormOpen: false }),
  "open-housing": (target) => setView("housing", { selectedHousingId: target.dataset.id, selectedAgentId: null, selectedApartmentId: null, housingFormOpen: false }),
  "open-agent": (target) => setView("housing", { selectedAgentId: target.dataset.id, selectedHousingId: null, selectedApartmentId: null, housingFormOpen: false }),
  "open-apartment": (target) => setView("housing", { selectedApartmentId: target.dataset.id, selectedHousingId: null, selectedAgentId: null, housingFormOpen: false }),
  "close-board-item": update(() => ({ selectedJobId: null, selectedHousingId: null, selectedAgentId: null, selectedApartmentId: null })),

  /* Tickets */

  "open-ticket-post": update((target) => ({ ticketDmPostId: null, ticketPostKind: state.ticketPostKind === target.dataset.kind ? null : target.dataset.kind })),
  "close-ticket-post": update(() => ({ ticketPostKind: null })),
  "open-ticket-dm": update((target) => ({ ticketPostKind: null, ticketDmPostId: target.dataset.id })),
  "close-ticket-dm": update(() => ({ ticketDmPostId: null })),

  /* Chore Board */

  "open-chore-board": () => openChoreBoard(),
  "open-chore": (target) => openChoreBoard(target.dataset.id),
  "close-chore": update(() => ({ selectedChoreId: null })),
  "toggle-chore-form": update(() => ({ choreFormOpen: !state.choreFormOpen })),
  "offer-chore": async (target) => {
    const chore = await api.offerOnChore(target.dataset.id);
    await refresh("chores", "conversations");
    showToast(`Offer sent to ${firstName(chore.poster)}. They approve before anyone is paid.`);
  },
  "approve-chore": async (target) => {
    await api.approveChore(target.dataset.id);
    await load("chores");
    setView("chore-pay", { selectedChoreId: target.dataset.id });
  },
  "open-chore-pay": (target) => setView("chore-pay", { selectedChoreId: target.dataset.id }),
  "back-from-chore-pay": () => setView("chore-board"),
  "confirm-chore-pay": async (target) => {
    const order = await api.payForChore(target.dataset.id);
    await load("chores", "orders");
    setView("order", { selectedOrderId: order.id });
    showToast(`You paid ${firstName(order.payee)} through Campus Connect.`);
  },

  /* Settings */

  "set-settings-section": update((target) => ({ settingsSection: target.dataset.section })),
  "toggle-setting": async (target) => {
    const { key } = target.dataset;
    const account = await api.updateAccount({ [key]: !data.account[key] });
    await refresh("account");
    showToast(`${ACCOUNT_SETTING_LABELS[key]} ${account[key] ? "on" : "off"}.`);
  },
  "set-default-payment": async (target) => {
    await api.setDefaultPaymentMethod(target.dataset.id);
    await refresh("paymentMethods");
    showToast("Default card updated.");
  },
  "remove-payment": async (target) => {
    await api.removePaymentMethod(target.dataset.id);
    await refresh("paymentMethods");
    showToast("Card removed.");
  },

  /* Selling */

  "choose-sell-kind": update((target) => ({ sellKind: target.dataset.kind, sellMerchandiseType: target.dataset.kind === "product" ? state.sellMerchandiseType : null })),
  "choose-merchandise-type": update((target) => ({ sellMerchandiseType: target.dataset.merchandiseType })),
  "cancel-sell": update(() => ({ sellKind: null, sellMerchandiseType: null }))
});

/* ---------- Forms ---------- */

Object.assign(FORMS, {
  "global-search": ({ query }) => setView("search", { query, category: "All" }),
  filters: ({ category }) => {
    closeModal();
    Object.assign(state, { category });
    render();
  },

  "send-message": async ({ message }, form) => {
    const conversation = await api.sendMessage(form.dataset.id, message);
    /* Sent, so it is no longer a draft to keep across the redraw. */
    form.reset();
    state.selectedConversationId = conversation.id;
    await refresh("conversations");
  },
  "send-ticket-dm": async ({ message }) => {
    await api.sendTicketMessage(state.ticketDmPostId, message);
    await refresh("ticketPosts");
  },

  "post-job": async (fields) => {
    await api.postJob(fields);
    state.jobFormOpen = false;
    await refresh("jobs");
    showToast("Your job is on the board.");
  },
  "post-housing": async (fields) => {
    await api.postHousing(fields);
    state.housingFormOpen = false;
    await refresh("housing");
    showToast("Your place is on the board.");
  },
  "post-chore": async (fields) => {
    await api.postChore(fields);
    state.choreFormOpen = false;
    await refresh("chores");
    showToast("Your chore is on the board.");
  },
  "post-ticket": async (fields, form) => {
    await api.postTicket({ ...fields, kind: form.dataset.kind });
    state.ticketPostKind = null;
    await refresh("ticketPosts");
    showToast("Posted in the ticket chat.");
  },

  "save-account": async ({ displayName }) => {
    await api.updateAccount({ displayName });
    await refresh("account", "session", "sellers", "listings");
    showToast("Account saved.");
  },
  "save-payment": async (fields) => {
    const method = await api.addPaymentMethod(fields);
    await refresh("paymentMethods");
    showToast(`${method.brand} ending in ${method.last4} saved for this session.`);
  },

  "submit-order-problem": async (fields, form) => {
    const order = data.orders.find((entry) => entry.id === form.dataset.id);
    if (order?.kind === "product") {
      await api.reportOrderProblem(form.dataset.id, fields);
    } else {
      // Services and tickets have no dispute transition; file a support case until the reports table lands.
      await api.createSupportCase({
        topic: `Order problem · ${fields.reason}`,
        message: `Order ${form.dataset.id}: ${fields.message}`
      });
    }
    closeModal();
    await refresh("orders", "notifications");
    showToast("Problem reported. Support will follow up from this order.");
  },

  "order-review": async (fields, form) => {
    await api.submitOrderReview(form.dataset.id, {
      rating: Number(fields.rating),
      content: fields.content
    });
    closeModal();
    await refresh("orders", "notifications");
    showToast("Thanks for the review.");
  },

  "publish-listing": async (fields) => {
    const listing = await api.createListing({ ...fields, kind: state.sellKind, merchandiseType: state.sellMerchandiseType });
    await load("listings");
    Object.assign(state, { sellKind: null, sellMerchandiseType: null });
    await openListing(listing.id);
    showToast("Your demo listing is live in this session.");
  }
});

/* ---------- Notifications ---------- */

Object.assign(NOTIFICATION_TARGETS, {
  /* What the notification is about may be newer than what the page last loaded. */
  order: async (notification) => {
    await load("orders");
    if (!data.orders.some((order) => order.id === notification.orderId)) return setView("you");
    setView("order", { selectedOrderId: notification.orderId });
  },
  inbox: async (notification) => {
    await load("conversations");
    setView("inbox", { selectedConversationId: notification.conversationId });
  },
  store: (notification) => openStore(notification.storeId),
  listing: (notification) => openListing(notification.listingId)
});

/* ---------- Buyer page only. The Seller Hub loads this file too, to preview listings and stores as a buyer. ---------- */

/** Links copied with Share look like index.html#/listing/<id>. */
const DEEP_LINKS = {
  listing: (id) => openListing(id),
  store: (id) => openStore(id),
  seller: (id) => setView("seller", { selectedSellerId: id }),
  job: (id) => setView("jobs", { selectedJobId: id }),
  housing: (id) => setView("housing", { selectedHousingId: id }),
  agent: (id) => setView("housing", { selectedAgentId: id }),
  apartment: (id) => setView("housing", { selectedApartmentId: id }),
  chore: (id) => openChoreBoard(id),
  "school-service": (id) => setView("school-service", { selectedSchoolServiceId: id })
};

function openDeepLink() {
  const [, kind, id] = location.hash.match(/^#\/([\w-]+)\/([\w-]+)$/) || [];
  if (!DEEP_LINKS[kind]) return;
  history.replaceState(null, "", location.pathname);
  run(DEEP_LINKS[kind], id);
}

if (!IS_SELLER) {
  document.addEventListener("app:ready", openDeepLink);
  window.addEventListener("hashchange", openDeepLink);

  /* Whichever conversation is open in the Inbox counts as read. */
  document.addEventListener("app:render", () => run(async () => {
    const open = state.view === "inbox" && selectedConversation();
    if (!open?.unread) return;
    await api.markConversationRead(open.id);
    /* Reading a conversation also clears its notification. */
    await refresh("conversations", "notifications");
  }));

  api.subscribe((event) => run(async () => {
    /* A new message, a notification, or a seller acting on one of your orders. */
    if (event.type === "changed") {
      await load("conversations", "notifications", "orders");
      return showChanges(BUYER_LIVE_VIEWS);
    }
    /* The poster of a chore you offered to take approves and pays on their own time. */
    if (event.type !== "chore-paid") return;
    await load("chores", "orders", "conversations");
    showToast(`${firstName(event.poster)} approved you and paid through Campus Connect.`);
    if (state.view === "chore-board" && state.selectedChoreId === event.choreId) setView("order", { selectedOrderId: event.orderId });
    else render();
  }));

  /* Ctrl or ⌘ K jumps to search. */
  document.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    if (!document.querySelector("#browse-search-input")) navigate("search");
    document.querySelector("#browse-search-input").focus();
  });
}
