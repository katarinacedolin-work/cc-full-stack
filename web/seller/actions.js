/** Seller Hub actions: overrides buyer preview handlers and registers seller ACTIONS, FORMS and notification targets. */

const PREVIEW_TOAST = "Buyers use this in the live app. Preview is read-only here.";

const SELLER_SETTING_LABELS = {
  notifyRequests: "Order notifications",
  notifyMessages: "Message notifications",
  notifyReviews: "Review notifications",
  awayMode: "Away mode"
};

const sellerUpdate = (changes) => (target) => {
  Object.assign(state.seller, changes(target));
  render();
};

function formatTime(value) {
  if (!value) return "12:00 PM";
  const [hour, minute] = String(value).split(":").map(Number);
  return clockLabel(hour * 60 + (minute || 0));
}

function rememberPreviewReturn() {
  if (state.view.startsWith("seller-")) state.seller.previewReturn = state.view;
}

function exitPreview() {
  setView(state.seller.previewReturn || "seller-dashboard");
}

function previewReadOnly() {
  showToast(PREVIEW_TOAST);
}

/** "7:00 PM" as "19:00", the form a time input takes. */
function clock24(label) {
  const [, hour, minute, meridiem] = String(label || "").match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i) || [];
  if (!hour) return "";
  const hours = (Number(hour) % 12) + (meridiem.toUpperCase() === "PM" ? 12 : 0);
  return `${String(hours).padStart(2, "0")}:${minute}`;
}

function openListingEditor(id) {
  const listing = getListing(id);
  if (!listing) return;
  const store = myStore();
  closeModal();
  state.seller.editListingId = id;
  state.seller.draft = {
    title: listing.title,
    category: listing.category,
    price: String(listing.price),
    unit: listing.unit || "",
    description: listing.description || "",
    collection: store?.collections.find((collection) => collection.listingIds.includes(id))?.name || "",
    meeting: listing.meeting || "",
    availability: listing.availability || "",
    slots: [...(listing.slots || []).filter((slot) => slot !== "Choose a time")],
    quantityAvailable: String(listing.quantityAvailable ?? 1),
    condition: listing.condition || "New",
    status: listingStatus(listing) === "soldout" ? "active" : listingStatus(listing),
    emoji: listing.emoji,
    accent: listing.accent,
    /* Events only. */
    eventDate: listing.eventDate || "",
    eventTime: clock24(listing.time),
    venue: listing.venue || listing.location || "",
    host: listing.host || ""
  };
  setView("seller-listing-edit");
}

function openStoreEditor(id) {
  const store = getStore(id || myStore()?.id);
  if (!store) return;
  closeModal();
  state.seller.editStoreId = store.id;
  state.seller.draft = {
    name: store.name,
    handle: store.handle,
    tagline: store.tagline,
    emoji: store.emoji,
    accent: store.accent,
    announcement: store.announcement || "",
    about: store.about || "",
    cancellation: store.policies?.cancellation || "",
    pickup: store.policies?.pickup || "",
    hours: store.policies?.hours || "",
    collections: store.collections.map((collection) => ({ name: collection.name, listingIds: [...collection.listingIds] }))
  };
  setView("seller-store-edit");
}

/**
 * Creates a Stripe Connect account if needed, then sends the seller to Stripe-hosted onboarding.
 * Return URLs land on /sell?payouts=return|refresh (handled on app:ready).
 */
async function connectSellerPayouts() {
  if (!state.config) {
    state.config = await api.getConfig().catch(() => ({}));
  }
  const publishableKey = state.config?.stripePublishableKey;
  if (!publishableKey) {
    throw new Error("Add REACT_APP_STRIPE_PUBLISHABLE_KEY to connect payouts.");
  }

  await load("payouts");
  const payouts = data.payouts || {};
  const successURL = `${location.origin}/sell?payouts=return`;
  const failureURL = `${location.origin}/sell?payouts=refresh`;

  if (!payouts.stripeConnected) {
    showToast("Connecting Stripe…");
    const token = await createConnectAccountToken(publishableKey, { country: "US" });
    await api.createPayoutAccount(token);
    await load("payouts");
  }

  const linkType = data.payouts?.onboardingComplete ? "account_update" : "account_onboarding";
  const url = await api.createPayoutAccountLink({ successURL, failureURL, type: linkType });
  location.href = url;
}

function openSellerOrder(id) {
  closeModal();
  state.seller.selectedOrderId = id;
  setView("seller-order");
}

function refreshSellerPreview() {
  if (state.view === "seller-listing-edit") {
    const node = document.querySelector("#seller-listing-preview");
    if (node) node.innerHTML = listingCard(draftListing());
  }
  if (state.view === "seller-store-edit") {
    const node = document.querySelector("#seller-store-preview");
    if (node) node.innerHTML = storeCard(draftStore());
  }
}

let ticketScanStream = null;
let lastScan = { code: "", at: 0 };
/* Bumped every time a watch loop starts or the camera stops, so an older loop can tell it was replaced. */
let ticketWatchId = 0;

function stopTicketScan() {
  ticketWatchId += 1;
  ticketScanStream?.getTracks().forEach((track) => track.stop());
  ticketScanStream = null;
}

async function applyScan(code) {
  lastScan = { code: String(code), at: Date.now() };
  try {
    state.seller.scanResult = await api.scanTicket(code);
    const result = state.seller.scanResult;
    await refresh("sellerOrders", "door");
    showToast(result.ok ? "Ticket marked used." : result.title, result.ok ? "success" : "error");
  } finally {
    /* The page was drawn again, so the camera needs its new video element. It stays on for the next person in line. */
    if (ticketScanStream) watchTicketCamera();
  }
}

/* iPhone browsers have no built-in QR reader, so jsQR (web/shared/vendor, Apache-2.0) reads the codes there. */
let jsQrLoading = null;

function loadJsQr() {
  jsQrLoading ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "shared/vendor/jsQR.js";
    script.onload = () => resolve(window.jsQR);
    script.onerror = () => {
      script.remove();
      jsQrLoading = null;
      reject(new Error("The QR reader did not load."));
    };
    document.head.append(script);
  });
  return jsQrLoading;
}

/** A function that returns the QR text in the video right now, or "" when there is none. */
async function qrReader() {
  if ("BarcodeDetector" in window) {
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    return async (video) => (await detector.detect(video))[0]?.rawValue || "";
  }
  const jsQR = await loadJsQr();
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let lastRead = 0;
  return async (video) => {
    /* A few reads a second, on a smaller copy, keeps the phone from heating up. */
    if (!video.videoWidth || Date.now() - lastRead < 150) return "";
    lastRead = Date.now();
    const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(frame.data, frame.width, frame.height)?.data || "";
  };
}

/** Shows the running camera on the page and reads QR codes from it until one is found. */
async function watchTicketCamera() {
  const video = document.querySelector("#ticket-scan-video");
  const note = document.querySelector("#ticket-scan-note");
  if (!video || !ticketScanStream) return;
  const watchId = ++ticketWatchId;
  video.srcObject = ticketScanStream;
  video.hidden = false;
  await video.play().catch(() => {});
  const read = await qrReader().catch(() => null);
  if (watchId !== ticketWatchId) return;
  if (!read) {
    if (note) note.textContent = "Camera is on, but the QR reader did not load. Enter the code under the buyer's QR.";
    return;
  }
  if (note) note.textContent = "Point the camera at the buyer's QR code.";
  const watch = async () => {
    const replaced = () => watchId !== ticketWatchId || !ticketScanStream || !video.isConnected;
    if (replaced() || state.view !== "seller-scan") return;
    try {
      const value = await read(video);
      if (replaced()) return;
      /* A code still in front of the camera is not scanned again right away. */
      const repeat = value === lastScan.code && Date.now() - lastScan.at < 4000;
      if (value && !repeat) return run(() => applyScan(value));
    } catch { /* keep watching */ }
    requestAnimationFrame(watch);
  };
  watch();
}

async function startTicketCamera() {
  const note = document.querySelector("#ticket-scan-note");
  if (!navigator.mediaDevices?.getUserMedia) {
    if (note) note.textContent = "This browser cannot open the camera. Enter the code under the QR instead.";
    return;
  }
  try {
    stopTicketScan();
    ticketScanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    await watchTicketCamera();
  } catch {
    if (note) note.textContent = "Camera permission was blocked. Enter the code under the QR instead.";
  }
}

/* ---------- Actions ---------- */

Object.assign(ACTIONS, {
  "seller-exit-preview": () => exitPreview(),

  "back-from-detail": () => exitPreview(),
  "back-from-store": () => setView(state.seller.previewReturn || "seller-stores", { storeReturn: null }),

  "message-seller": previewReadOnly,
  "message-store": previewReadOnly,
  "confirm-order": previewReadOnly,
  "start-checkout": previewReadOnly,
  "got-it": previewReadOnly,
  "report-order-problem": previewReadOnly,
  "open-order-review": previewReadOnly,

  "seller-new-listing": () => {
    state.sellKind = null;
    setView("seller-new");
  },

  "seller-edit-listing": (target) => openListingEditor(target.dataset.id),

  "seller-preview-listing": async (target) => {
    const listing = getListing(target.dataset.id);
    if (!listing) return;
    rememberPreviewReturn();
    const booking = listing.kind === "service" ? await loadBooking(listing.id) : null;
    setView("listing", { selectedListingId: listing.id, detailReturn: null, booking, quantity: 1 });
  },

  "seller-preview-profile": () => {
    rememberPreviewReturn();
    setView("seller", { selectedSellerId: myId() });
  },

  "seller-preview-store": (target) => {
    const storeId = target.dataset.id || myStore()?.id;
    if (!storeId) return;
    rememberPreviewReturn();
    setView("store", { selectedStoreId: storeId, storeReturn: null, storeTab: "shop", storeCollection: "All", storeQuery: "", storeKind: "all" });
  },

  "seller-toggle-listing-status": async (target) => {
    const listing = getListing(target.dataset.id);
    if (!listing) return;
    const status = listingStatus(listing);
    const next = status === "active" ? "paused" : "active";
    if (next === "active" && !data.payouts?.onboardingComplete) {
      await load("payouts");
      if (!data.payouts?.onboardingComplete) {
        setView("seller-payouts");
        throw new Error("Connect Stripe and finish payout setup before publishing a listing.");
      }
    }
    await api.updateListing(listing.id, { status: next });
    await refresh("listings");
    showToast(next === "active" ? `${listing.title} is live for buyers.` : `${listing.title} is paused and hidden from buyers.`);
  },

  "seller-duplicate-listing": async (target) => {
    const copy = await api.duplicateListing(target.dataset.id);
    await refresh("listings");
    showToast("Duplicated as a draft.");
    openListingEditor(copy.id);
  },

  "seller-delete-listing": (target) => {
    const listing = getListing(target.dataset.id);
    if (listing) openDeleteListingModal(listing);
  },

  "seller-confirm-delete-listing": async (target) => {
    const listing = getListing(target.dataset.id);
    await api.deleteListing(target.dataset.id);
    closeModal();
    await refresh("listings", "stores");
    showToast(`${listing?.title || "Listing"} deleted.`);
    setView("seller-listings");
  },

  "seller-set-listings-tab": (target) => {
    state.seller.listingsTab = target.dataset.tab;
    if (state.view === "seller-listings") render();
    else setView("seller-listings");
  },
  "seller-set-listings-kind": sellerUpdate((target) => ({ listingsKind: target.dataset.kind })),
  "seller-clear-listing-filters": () => {
    Object.assign(state, { listingsQuery: "" });
    Object.assign(state.seller, { listingsTab: "all", listingsKind: "all" });
    render();
  },

  "seller-set-draft-status": (target) => {
    if (state.seller.draft) state.seller.draft.status = target.dataset.status;
    render();
  },
  "seller-set-draft-accent": (target) => {
    if (state.seller.draft) state.seller.draft.accent = target.dataset.accent;
    render();
  },

  "seller-add-slot": () => {
    const draft = state.seller.draft;
    if (!draft) return;
    const day = document.querySelector("#seller-slot-day")?.value || "Today";
    const time = formatTime(document.querySelector("#seller-slot-time")?.value);
    const slot = `${day} · ${time}`;
    if (draft.slots.includes(slot)) return showToast("That slot is already open.", "error");
    draft.slots.push(slot);
    render();
  },

  "seller-remove-slot": (target) => {
    state.seller.draft?.slots.splice(Number(target.dataset.index), 1);
    render();
  },

  "seller-open-order": (target) => openSellerOrder(target.dataset.id),

  "seller-back-to-orders": () => {
    const order = getSellerOrder(state.seller.selectedOrderId);
    if (order) state.seller.ordersTab = order.status;
    state.seller.ordersLayout = "list";
    setView("seller-orders");
  },

  "seller-set-orders-tab": sellerUpdate((target) => ({ ordersTab: target.dataset.tab })),
  "seller-set-orders-layout": (target) => {
    state.seller.ordersLayout = target.dataset.layout;
    if (state.view === "seller-orders") render();
    else setView("seller-orders");
  },

  "seller-order-accept": async (target) => {
    const order = await api.updateOrderStatus(target.dataset.id, "confirmed");
    await refresh("sellerOrders", "notifications", "listings");
    const calendarNote = {
      sent: " Calendar invite sent.",
      "not-connected": " Connect Google Calendar under Availability to send invites.",
      failed: " The calendar invite didn't send."
    }[order.calendarInvite] || "";
    showToast(`Accepted. ${firstName(order.buyer)} has been notified.${calendarNote}`);
  },

  "seller-order-ready": async (target) => {
    try {
      await api.updateOrderStatus(target.dataset.id, "ready");
    } catch (error) {
      // Reload the orders so a stale "Mark ready" button goes away if the order has moved on,
      // then rethrow so run() shows the API's message (e.g. the 409 not-ready-state copy).
      await refresh("sellerOrders").catch(() => {});
      throw error;
    }
    await refresh("sellerOrders", "notifications", "listings");
    showToast("Marked ready. The buyer knows where to meet you.");
  },

  "seller-order-complete": async (target) => {
    const order = await api.updateOrderStatus(target.dataset.id, "completed");
    await refresh("sellerOrders", "notifications", "listings", "payouts");
    const payout = order.payout != null ? order.payout : order.amount;
    showToast(`Completed. ${money(payout)} is headed to Stripe.`);
  },

  "seller-order-decline": (target) => openOrderReasonModal(getSellerOrder(target.dataset.id), "decline"),
  "seller-order-cancel": (target) => openOrderReasonModal(getSellerOrder(target.dataset.id), "cancel"),

  "seller-order-reschedule": async () => {
    throw new Error("Reschedule is not available. Message the buyer and cancel if you need a new time.");
  },

  "seller-order-thanks": async () => {
    throw new Error("Campus Connect sends review reminders automatically.");
  },

  "seller-message-buyer": async (target) => {
    const conversation = await api.openOrderConversation(target.dataset.id);
    await refresh("conversations");
    setView("seller-inbox", { selectedConversationId: conversation.id });
  },

  "seller-start-scan": () => startTicketCamera(),
  "seller-open-door-helper": sellerUpdate((target) => ({ doorEventId: target.dataset.id })),
  "seller-close-door-helper": sellerUpdate(() => ({ doorEventId: null })),
  "seller-remove-door-helper": async (target) => {
    await api.removeDoorHelper(target.dataset.listing, target.dataset.email);
    await refresh("door");
    showToast("They can no longer scan tickets for this event.");
  },

  "seller-set-inbox-filter": sellerUpdate((target) => ({ inboxFilter: target.dataset.filter })),

  "seller-toggle-done": async (target) => {
    const conversation = data.conversations.find((entry) => entry.id === target.dataset.id);
    await api.setConversationDone(target.dataset.id, !conversation?.done);
    await refresh("conversations");
    showToast(conversation?.done ? "Moved back to active." : "Marked as done.");
  },

  "seller-quick-reply": (target) => {
    const input = document.querySelector(".chat-composer textarea");
    if (!input) return;
    input.value = input.value ? `${input.value} ${target.dataset.text}` : target.dataset.text;
    input.focus();
  },

  "seller-open-context": (target) => {
    const conversation = data.conversations.find((entry) => entry.id === target.dataset.id);
    if (conversation?.orderId && getSellerOrder(conversation.orderId)) return openSellerOrder(conversation.orderId);
    if (conversation?.listingId) openListingEditor(conversation.listingId);
  },

  "seller-set-notifications-filter": sellerUpdate((target) => ({ notificationsFilter: target.dataset.filter })),
  "seller-open-notification-settings": () => {
    state.seller.profileSection = "notifications";
    setView("seller-profile");
  },

  "seller-set-profile-section": (target) => {
    state.seller.profileSection = target.dataset.section;
    setView("seller-profile");
  },

  "seller-toggle-setting": async (target) => {
    const { key } = target.dataset;
    await api.updateSellerSettings({ [key]: !data.sellerSettings[key] });
    await refresh("sellerSettings", "listings");
    const label = SELLER_SETTING_LABELS[key] || target.getAttribute("aria-label") || key;
    if (key === "awayMode") {
      showToast(data.sellerSettings.awayMode ? "Away mode on. All active listings are paused." : "Welcome back. Your listings are live again.");
    } else {
      showToast(`${label} ${data.sellerSettings[key] ? "on" : "off"}.`);
    }
  },

  "seller-connect-calendar": () => {
    location.href = "/api/cc/calendar/connect";
  },

  "seller-disconnect-calendar": async () => {
    await api.disconnectCalendar();
    await refresh("sellerSettings");
    showToast("Google Calendar disconnected.");
  },

  "seller-premium": () => {},
  "seller-toggle-premium": () => closeModal(),

  "seller-edit-store": (target) => openStoreEditor(target.dataset.id || myStore()?.id),
  "seller-share-store": (target) => shareLink(`store/${target.dataset.id || myStore()?.id}`),
  "seller-post-announcement": () => openAnnouncementModal(),

  "seller-remove-collection": (target) => {
    state.seller.draft?.collections.splice(Number(target.dataset.index), 1);
    render();
  },

  "seller-set-reviews-filter": sellerUpdate((target) => ({ reviewsFilter: target.dataset.filter })),
  "seller-withdraw": () => {
    throw new Error("Payouts go to your Stripe account on a schedule. There is no manual withdraw.");
  },
  "seller-change-method": () => connectSellerPayouts(),
  "seller-connect-payouts": () => connectSellerPayouts(),

  "seller-set-range": sellerUpdate((target) => ({ analyticsRange: Number(target.dataset.range) }))
});

/* ---------- Forms ---------- */

Object.assign(FORMS, {
  "publish-listing": async (fields, form) => {
    const asDraft = fields.intent === "draft";
    if (!asDraft && !data.payouts?.onboardingComplete) {
      await load("payouts");
      if (!data.payouts?.onboardingComplete) {
        setView("seller-payouts");
        throw new Error("Connect Stripe and finish payout setup before publishing a listing.");
      }
    }
    const listing = await api.createListing({
      ...fields,
      kind: state.sellKind,
      merchandiseType: state.sellKind === "product" ? "new" : null,
      draft: asDraft
    });
    await load("listings");
    state.sellKind = null;
    if (listing.kind === "service" && !asDraft) {
      openListingEditor(listing.id);
      showToast("Your service is live. Weekly hours control when buyers can book.");
      return;
    }
    if (listing.kind === "ticket") await load("door");
    state.seller.listingsTab = asDraft ? "draft" : "all";
    setView("seller-listings");
    showToast(asDraft ? "Saved as a draft. Only you can see it." : `${listing.title} is live.`);
  },

  "seller-save-listing": async () => {
    const id = state.seller.editListingId;
    const draft = state.seller.draft;
    if (!id || !draft) return;
    const shared = {
      title: draft.title,
      price: draft.price,
      description: draft.description,
      emoji: draft.emoji,
      accent: draft.accent,
      status: draft.status,
      collection: draft.collection
    };
    const byKind = getListing(id)?.kind === "ticket"
      ? { eventDate: draft.eventDate, eventTime: draft.eventTime, venue: draft.venue, host: draft.host, quantityAvailable: draft.quantityAvailable }
      : { category: draft.category, unit: draft.unit, meeting: draft.meeting, quantityAvailable: draft.quantityAvailable, condition: draft.condition, availability: draft.availability };
    await api.updateListing(id, { ...shared, ...byKind });
    state.seller.draft = null;
    state.seller.editListingId = null;
    await refresh("listings", "door");
    setView("seller-listings");
    showToast("Listing saved.");
  },

  "seller-order-reason": async (fields, form) => {
    const reason = [fields.reason, fields.message].filter(Boolean).join(". ");
    await api.updateOrderStatus(form.dataset.id, "cancelled", { reason });
    closeModal();
    await refresh("sellerOrders", "notifications", "listings", "payouts");
    showToast(form.dataset.kind === "decline" ? "Request declined. The buyer wasn't charged." : "Order cancelled and refunded.");
  },

  "seller-reschedule": async (fields, form) => {
    const [date, time] = (fields.slot || "").split("|");
    await api.rescheduleOrder(form.dataset.id, { date, time });
    closeModal();
    await refresh("sellerOrders", "notifications", "listings");
    showToast("New time sent to the buyer.");
  },

  "seller-save-profile": async (fields) => {
    await api.updateSellerProfile(fields);
    await refresh("sellers", "listings");
    showToast("Profile saved.");
  },

  "seller-remove-header": async () => {
    await api.removeStoreHeader();
    await refresh("stores");
    render();
    showToast("Header photo removed.");
  },

  "seller-save-store": async () => {
    const id = state.seller.editStoreId;
    const draft = state.seller.draft;
    if (!id || !draft) return;
    await api.updateStore(id, {
      name: draft.name,
      handle: draft.handle,
      tagline: draft.tagline,
      emoji: draft.emoji,
      accent: draft.accent,
      announcement: draft.announcement,
      about: draft.about,
      policies: { cancellation: draft.cancellation, pickup: draft.pickup, hours: draft.hours },
      collections: draft.collections
    });
    state.seller.draft = null;
    state.seller.editStoreId = null;
    await refresh("stores");
    setView("seller-stores");
    showToast("Store saved.");
  },

  "seller-review-reply": async (fields, form) => {
    await api.replyToReview(form.dataset.id, fields.reply);
    await refresh("reviews");
    showToast("Reply posted publicly.");
  },

  "seller-scan-code": async (fields) => {
    await applyScan(fields.code);
  },

  "seller-add-door-helper": async (fields, form) => {
    await api.addDoorHelper(form.dataset.listing, fields.email);
    state.seller.doorEventId = null;
    await refresh("door");
    showToast("Added. Once they sign in with that email, they can scan tickets for this event from Seller Hub.");
  },

  "seller-withdraw": async () => {
    throw new Error("Payouts go to your Stripe account on a schedule. There is no manual withdraw.");
  },

  "seller-payout-method": async () => connectSellerPayouts(),

  "seller-announcement": async (fields) => {
    const store = myStore();
    if (!store) return;
    await api.updateStore(store.id, { announcement: fields.text });
    closeModal();
    await refresh("stores");
    showToast(`Posted to ${store.name}.`);
  },

});

/* ---------- Notifications ---------- */

Object.assign(NOTIFICATION_TARGETS, {
  /* What the notification is about may be newer than what the page last loaded. */
  order: async (notification) => {
    if (!notification?.orderId) return;
    await load("sellerOrders");
    if (!getSellerOrder(notification.orderId)) return setView("seller-orders");
    openSellerOrder(notification.orderId);
  },
  inbox: async (notification) => {
    if (!notification?.conversationId) return;
    await load("conversations");
    setView("seller-inbox", { selectedConversationId: notification.conversationId });
  },
  listing: (notification) => {
    if (!notification?.listingId || !getListing(notification.listingId)) return;
    openListingEditor(notification.listingId);
  },
  reviews: () => setView("seller-reviews"),
  /* A host added you as a door helper for one of their events. */
  scan: async () => {
    await load("door");
    setView("seller-scan");
  }
});

/** The Seller Hub views that redraw when a message, a notification or an order changes on its own. */
const SELLER_LIVE_VIEWS = ["seller-dashboard", "seller-inbox", "seller-notifications"];

/* ---------- Seller-only UI wiring ---------- */

if (IS_SELLER) {
  let lastView = null;

  /* Stripe Connect returns here after hosted onboarding. */
  document.addEventListener("app:ready", () => {
    const params = new URLSearchParams(location.search);
    const payoutsReturn = params.get("payouts");
    if (!payoutsReturn) return;
    history.replaceState({}, "", "/sell");
    run(async () => {
      await load("payouts");
      setView("seller-payouts");
      if (payoutsReturn === "return") {
        showToast(
          data.payouts?.onboardingComplete
            ? "Stripe payouts are ready."
            : "Stripe saved. Finish any remaining steps if status still says Setup."
        );
      } else {
        showToast("Stripe setup was interrupted. You can try again.", "error");
      }
    });
  });

  /* A new order, a message from a buyer, or a notification. */
  api.subscribe((event) => run(async () => {
    if (event.type !== "changed") return;
    await load("conversations", "notifications", "sellerOrders");
    showChanges(SELLER_LIVE_VIEWS);
  }));

  document.addEventListener("app:render", () => {
    if (state.view !== "seller-scan" && lastView === "seller-scan") stopTicketScan();
    lastView = state.view;

    /* Any redraw on the scan page (door helpers, refreshes) swaps the video node, so hand it the camera again. */
    if (state.view === "seller-scan" && ticketScanStream) watchTicketCamera();

    run(async () => {
      const open = state.view === "seller-inbox" && selectedConversation();
      if (open?.unread) {
        await api.markConversationRead(open.id);
        /* Reading a conversation also clears its notification. */
        await refresh("conversations", "notifications");
      }
    });

  });

  document.addEventListener("input", (event) => {
    const field = event.target;
    const draft = state.seller.draft;
    if (!draft) return;
    if (field.dataset.draft) {
      draft[field.dataset.draft] = field.value;
      if (field.hasAttribute("data-rerender")) render();
      else refreshSellerPreview();
      return;
    }
    if (field.dataset.collectionName !== undefined) {
      draft.collections[Number(field.dataset.collectionName)].name = field.value;
      return;
    }
    if (field.dataset.collectionIndex !== undefined) {
      const collection = draft.collections[Number(field.dataset.collectionIndex)];
      collection.listingIds = field.checked
        ? [...new Set([...collection.listingIds, field.value])]
        : collection.listingIds.filter((listingId) => listingId !== field.value);
    }
  });

}

// On phones the filter pills are a dropdown; choosing an option presses the matching pill.
document.addEventListener("change", (event) => {
  if (!event.target.matches(".tab-select")) return;
  event.target.nextElementSibling.querySelector(`[data-tab="${event.target.value}"]`)?.click();
});

/** A smaller JPEG copy, so a large phone photo uploads quickly. */
async function shrinkPhoto(file, maxWidth) {
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) throw new Error("That file isn't a photo we can read. Try a JPEG or PNG.");
  const scale = Math.min(1, maxWidth / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
}

document.addEventListener("change", (event) => {
  const kind = event.target.dataset.photo;
  const file = event.target.files?.[0];
  if (!kind || !file) return;
  run(async () => {
    showToast("Uploading photo…");
    await api.uploadPhoto(kind, await shrinkPhoto(file, kind === "store-header" ? 1600 : 800));
    await refresh(kind === "store-header" ? "stores" : "sellers");
    render();
    showToast("Photo saved.");
  });
});

/* The search box on the phone's profile menu hides the rows that don't match. */
document.addEventListener("input", (event) => {
  if (!event.target.matches("[data-profile-search]")) return;
  const query = event.target.value.trim().toLowerCase();
  const menu = event.target.closest(".profile-menu");
  menu.querySelectorAll(".profile-group").forEach((group) => {
    let shown = 0;
    group.querySelectorAll(".profile-row").forEach((row) => {
      row.hidden = !row.textContent.toLowerCase().includes(query);
      if (!row.hidden) shown += 1;
    });
    group.hidden = !shown;
  });
  menu.querySelector(".profile-none").hidden = Boolean(menu.querySelector(".profile-group:not([hidden])"));
});
