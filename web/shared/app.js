/**
 * The app shell. It draws the current view, keeps the header in sync, and routes clicks, form submits and
 * keys to the registries in ui.js. Loaded last, after the page's views and actions.
 *
 * Markup talks to the shell through attributes:
 *   data-view="name"     go to that view, clearing filters (a navigation link)
 *   data-action="name"   run ACTIONS[name]
 *   data-form="name"     on a <form>: run FORMS[name] with its fields when submitted
 *   data-live="key"      on an <input>: copy what is typed into state[key] and redraw
 */

/* ---------- Drawing ---------- */

/** True for a student who is signed in, has a verified @sdsu.edu email and an active account. */
function isSignedIn() {
  const session = data.session || {};
  return Boolean(session.userId && session.emailVerified && session.approved);
}

/** Nothing outside the sign-in screens can be opened without an account. */
function signedOutLocked() {
  return !isSignedIn() && !AUTH_VIEW_NAMES.includes(state.view);
}

/** What someone who is not signed in can still do: sign in or up, finish setup, or sign out. */
const SIGNED_OUT_ACTIONS = ["google-sign-in", "resend-verification", "sign-out", "confirm-sign-out", "close-modal", "switch-mode", "reload", "go-home"];

function signedOutLockedView() {
  const where = IS_SELLER ? "Seller Hub" : "Campus Connect";
  return `<div class="empty-state access-locked-state"><div class="empty-shape">${icon("shield", 26)}</div><h1>You don't have access to this page.</h1><p class="muted">Sign in with your SDSU account to use ${where}.</p><div class="access-locked-actions"><button type="button" class="primary-button" data-view="sign-in">Sign in</button><button type="button" class="ghost-button" data-view="sign-up">Create an account</button></div></div>`;
}

/** Seller Hub is only for people on the seller list. Everyone else sees the locked screen. */
function sellerHubLocked() {
  return IS_SELLER && isSignedIn() && !AUTH_VIEW_NAMES.includes(state.view) && !getSeller(myId());
}

function sellerLockedView() {
  return `<div class="seller-page"><div class="empty-state seller-locked-state"><div class="empty-shape">${icon("store", 26)}</div><h1>Apply to sell to open Seller Hub.</h1><p class="muted">Selling on Campus Connect starts with an application. Approved sellers get a store, listings, orders and payouts.</p><div class="access-locked-actions">${sellerApplyLink("Apply to sell", "primary-button")}<button type="button" class="ghost-button" data-action="switch-mode">Browse as a buyer</button></div><button type="button" class="text-button" data-action="open-help" style="margin-top:12px">Get help</button></div></div>`;
}

function render() {
  document.body.classList.toggle("seller-locked", sellerHubLocked());
  document.body.classList.toggle("signed-out", !isSignedIn());
  let view = VIEWS[state.view] || VIEWS[HOME_VIEW];
  if (signedOutLocked()) view = signedOutLockedView;
  else if (sellerHubLocked()) view = sellerLockedView;
  const draft = chatDraft();
  document.querySelector("#app-main").innerHTML = view();
  restoreChatDraft(draft);
  updateChrome();
  document.querySelectorAll(".chat-messages").forEach((thread) => { thread.scrollTop = thread.scrollHeight; });
  document.dispatchEvent(new CustomEvent("app:render"));
  if (state.view === "checkout" && typeof mountCheckoutCard === "function") {
    mountCheckoutCard(state.config?.stripePublishableKey).catch((error) => {
      const errors = document.querySelector("#stripe-card-errors");
      if (errors) errors.textContent = error.message;
    });
  }
}

/**
 * A message that is being typed survives a redraw. New messages arrive while someone is writing, and
 * the page redraws to show them.
 */
function chatDraft() {
  const box = document.querySelector(".chat-composer textarea");
  if (!box || !box.value) return null;
  return {
    conversationId: box.form.dataset.id,
    text: box.value,
    focused: document.activeElement === box,
    start: box.selectionStart,
    end: box.selectionEnd
  };
}

function restoreChatDraft(draft) {
  const box = document.querySelector(".chat-composer textarea");
  if (!draft || !box || box.form.dataset.id !== draft.conversationId) return;
  box.value = draft.text;
  if (!draft.focused) return;
  box.focus();
  box.setSelectionRange(draft.start, draft.end);
}

/** The header: which link is current, the unread badges, the avatar and the notification popover. */
function updateChrome() {
  const parent = NAV_PARENTS[state.view];
  const current = typeof parent === "function" ? parent() : parent || state.view;
  document.querySelectorAll(".desktop-header [data-view], .mobile-bottom-nav [data-view]").forEach((link) => {
    const active = link.dataset.view === current;
    link.classList.toggle("active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });

  setBadge(".messages-nav-button", unreadCount(data.conversations), "Messages");
  setBadge(".notifications-nav-button", unreadCount(data.notifications), "Notifications");
  const profileButton = document.querySelector(".profile-nav-button");
  const profileName = IS_SELLER ? getSeller(myId())?.name : data.account.displayName;
  profileButton.classList.toggle("has-photo", Boolean(profilePhoto(myId())));
  profileButton.innerHTML = avatarContents(initialsOf(profileName), myId());

  if (IS_SELLER) {
    const requests = data.sellerOrders.filter((order) => order.status === "requested").length;
    document.querySelectorAll(".seller-orders-badge").forEach((badge) => {
      badge.textContent = requests > 9 ? "9+" : String(requests);
      badge.hidden = !requests;
    });
  }

  const bell = document.querySelector(".notifications-nav-button");
  bell.classList.toggle("active", state.notificationsOpen);
  bell.setAttribute("aria-expanded", state.notificationsOpen);
  const popover = document.querySelector("#notification-popover");
  popover.hidden = !state.notificationsOpen;
  popover.innerHTML = state.notificationsOpen ? notificationPopover() : "";
}

function setBadge(buttonSelector, count, label) {
  const button = document.querySelector(buttonSelector);
  const badge = button.querySelector(".header-badge");
  badge.textContent = count > 9 ? "9+" : count;
  badge.hidden = !count;
  button.setAttribute("aria-label", count ? `${label}, ${count} unread` : label);
}

function notificationPopover() {
  const unread = unreadCount(data.notifications);
  const rows = data.notifications.map((notification) => `<button type="button" class="notification-popover-row ${notification.unread ? "unread" : ""}" data-action="open-notification" data-id="${notification.id}"><span class="activity-thumb ${accentClass(notification.accent)}"></span><span class="notification-popover-copy"><span class="notification-popover-top"><strong>${escapeHtml(notification.title)}</strong><span class="muted small">${escapeHtml(timeAgo(notification.at))}</span></span><span class="notification-popover-body muted">${escapeHtml(notification.body)}</span></span>${notification.unread ? `<span class="unread-dot" aria-label="Unread"></span>` : ""}</button>`).join("");
  return `<div class="notification-popover-header"><div><strong>Notifications</strong>${unread ? `<span class="muted small">${unread} unread</span>` : ""}</div><button type="button" class="text-button" data-action="mark-all-notifications-read">Mark all read</button></div>
    <div class="notification-popover-list">${rows || `<p class="muted small" style="padding: 14px">Nothing new yet.</p>`}</div>
    <div class="notification-popover-footer">${IS_SELLER ? `<button type="button" class="text-button" data-view="seller-notifications">View all ${icon("arrow")}</button>` : ""}<button type="button" class="ghost-button" data-action="close-notifications">Close</button></div>`;
}

function toggleNotifications(open) {
  state.notificationsOpen = open;
  updateChrome();
}

/** Goes to a view from a navigation link: filters and open items start over. */
function navigate(view) {
  closeModal();
  Object.assign(state, NAVIGATION_DEFAULTS, { notificationsOpen: false });
  if (view === "seller-profile") state.seller.profileSection = null;
  setView(view);
}

/* ---------- Shared modals ---------- */

function openHelpModal() {
  renderModal(`<div class="eyebrow">Support</div><h2>Tell us what happened.</h2>
    <p class="muted">The team reads this and replies to your SDSU email.</p>
    <form data-form="support">
      <div class="field"><label for="support-topic">What do you need help with?</label><select id="support-topic" name="topic"><option>Question about a booking</option><option>Question about a product pickup</option><option>Safety or trust concern</option><option>Payment or refund question</option></select></div>
      <div class="field"><label for="support-message">Tell us more</label><textarea id="support-message" name="message" required placeholder="Share the details we need to understand."></textarea></div>
      <div class="modal-actions"><button class="ghost-button" type="button" data-action="close-modal">Cancel</button><button class="primary-button" type="submit">Send ${icon("arrow")}</button></div>
    </form>`);
}

function openReportModal() {
  renderModal(`<div class="eyebrow">Safety and trust</div><h2>Report a concern.</h2>
    <p class="muted">Report content, a message or a handoff that does not feel right. Your report goes to the Campus Connect team for review.</p>
    <form data-form="report">
      <div class="field"><label for="report-reason">Reason</label><select id="report-reason" name="reason"><option>Unsafe meetup or behavior</option><option>Off-platform payment request</option><option>Harassment or discrimination</option><option>Listing is misleading</option></select></div>
      <div class="field"><label for="report-message">What should the team know?</label><textarea id="report-message" name="message" required placeholder="Describe what happened."></textarea></div>
      <div class="modal-actions"><button class="ghost-button" type="button" data-action="close-modal">Cancel</button><button class="danger-button" type="submit">Submit report</button></div>
    </form>`);
}

function openVerifiedModal() {
  renderModal(`<div class="success-mark">${icon("verified")}</div><div class="eyebrow">Trust detail</div><h2>Student verified</h2><p class="muted">This badge means the student confirmed an @sdsu.edu email. It does not mean a seller is university-approved, guaranteed or automatically safe.</p><div class="modal-actions"><button class="primary-button" data-action="close-modal">Got it</button></div>`);
}

function openSignOutModal() {
  renderModal(`<div class="eyebrow">Your account</div><h2>Sign out?</h2><p class="muted">You will go back to the sign-in screen.</p><div class="modal-actions"><button class="ghost-button" data-action="close-modal">Stay signed in</button><button class="danger-button" data-action="confirm-sign-out">${icon("logout")} Sign out</button></div>`);
}

/* ---------- Actions and forms every page has ---------- */

Object.assign(ACTIONS, {
  "go-home": () => navigate(HOME_VIEW),
  "switch-mode": () => {
    location.href = IS_SELLER ? "/" : "/sell";
  },
  reload: () => location.reload(),
  "close-modal": () => closeModal(),
  share: (target) => shareLink(target.dataset.path),
  "open-help": () => openHelpModal(),
  "open-report": () => openReportModal(),
  "open-verified": () => openVerifiedModal(),
  "sign-out": () => openSignOutModal(),
  "confirm-sign-out": async () => {
    sessionStorage.setItem("campus-connect-skip-dev-login", "1");
    await api.signOut();
    location.href = "/";
  },

  "toggle-notifications": () => toggleNotifications(!state.notificationsOpen),
  "close-notifications": () => toggleNotifications(false),
  "mark-all-notifications-read": async () => {
    await api.markAllNotificationsRead();
    await refresh("notifications");
    showToast("All notifications marked as read.");
  },
  "open-notification": async (target) => {
    const notification = data.notifications.find((entry) => entry.id === target.dataset.id);
    state.notificationsOpen = false;
    if (!notification) {
      await refresh("notifications");
      showToast("That notification is no longer here.", "error");
      return;
    }
    await api.markNotificationRead(notification.id);
    await refresh("notifications");
    await NOTIFICATION_TARGETS[notification.action]?.(notification);
  }
});

Object.assign(FORMS, {
  support: async (fields) => {
    await api.createSupportCase(fields);
    closeModal();
    showToast("Sent. The team will reply to your SDSU email.");
  },
  report: async (fields) => {
    await api.submitReport(fields);
    closeModal();
    showToast("Report sent. The team will review it.");
  }
});

/* ---------- Events ---------- */

/** Runs a handler for an element, ignoring repeat clicks or submits while the first one is still in flight. */
async function runOnce(element, handler, ...args) {
  if (element.dataset.busy) return;
  element.dataset.busy = "true";
  await run(handler, ...args);
  delete element.dataset.busy;
}

document.addEventListener("click", (event) => {
  if (event.target.classList.contains("modal-backdrop")) return closeModal();
  if (state.notificationsOpen && !event.target.closest(".header-popover-anchor")) toggleNotifications(false);
  const target = event.target.closest("[data-view], [data-action]");
  if (!target) return;
  if (!isSignedIn() && target.dataset.action && !SIGNED_OUT_ACTIONS.includes(target.dataset.action)) return;
  if (
    sellerHubLocked() &&
    !["open-help", "close-modal", "switch-mode", "sign-out", "confirm-sign-out", "start-selling"].includes(
      target.dataset.action
    )
  ) {
    return;
  }
  if (target.dataset.view) return navigate(target.dataset.view);
  const handler = ACTIONS[target.dataset.action];
  if (handler) runOnce(target, handler, target, event);
});

document.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  const handler = FORMS[form.dataset.form];
  if (!handler) return;
  const fields = Object.fromEntries([...new FormData(form, event.submitter)].map(([name, value]) => [name, String(value).trim()]));
  runOnce(form, handler, fields, form, event);
});

/** The named fields of a form that hold typed answers. */
const draftFields = (form) => [...form.elements].filter((field) => field.name && !["submit", "button", "file"].includes(field.type));
const draftKey = (form) => `${form.dataset.form}:${form.dataset.kind || ""}`;

/**
 * What has been typed into the page's forms, so a redraw does not wipe it. A search box redraws the
 * page on every key, and a post form may be open beside it.
 */
function formDrafts() {
  return [...document.querySelectorAll("#app-main form[data-form]")].map((form) => ({
    key: draftKey(form),
    fields: draftFields(form).map((field) => ({ name: field.name, value: field.value, checked: field.checked }))
  }));
}

function restoreFormDrafts(drafts) {
  for (const draft of drafts) {
    const form = [...document.querySelectorAll("#app-main form[data-form]")].find((candidate) => draftKey(candidate) === draft.key);
    if (!form) continue;
    const fields = draftFields(form);
    draft.fields.forEach((saved, index) => {
      const field = fields[index];
      if (!field || field.name !== saved.name) return;
      if (field.type === "checkbox" || field.type === "radio") field.checked = saved.checked;
      else field.value = saved.value;
    });
  }
}

document.addEventListener("input", (event) => {
  const input = event.target;
  if (!input.dataset.live) return;
  const caret = input.selectionStart;
  state[input.dataset.live] = input.value;
  const drafts = formDrafts();
  render();
  restoreFormDrafts(drafts);
  const redrawn = document.getElementById(input.id);
  if (!redrawn) return;
  redrawn.focus();
  redrawn.setSelectionRange(caret, caret);
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  closeModal();
  if (state.notificationsOpen) toggleNotifications(false);
});

/* ---------- Start ---------- */

async function start() {
  hydrateStaticIcons();
  try {
    await load("session");
    const gated = await gateAuth();
    if (!gated) {
      await load(...(IS_SELLER ? SELLER_DATA : BUYER_DATA).filter((key) => key !== "session"));
      /* The Seller Hub quotes the platform fee, which the server reads from the Console commission setting. */
      if (IS_SELLER) state.config = await api.getConfig().catch(() => null);
    }
  } catch (error) {
    console.error(error);
    if (error.status === 401) {
      /* The page thought someone was signed in, but the server did not (an expired session).
         Reloading would only land here again, so show the sign-in screen. */
      data.session = { userId: "", email: "", emailVerified: false, approved: false };
      state.authError = "Your session ended. Sign in again to continue.";
      setView("sign-in");
      document.dispatchEvent(new CustomEvent("app:ready"));
      return;
    }
    document.querySelector("#app-main").innerHTML = `<div class="empty-state"><div class="empty-shape">${icon("search-sad", 30)}</div><h3>Campus Connect could not load.</h3><p class="muted">${escapeHtml(error.message)}</p><button class="primary-button" data-action="reload">Try again</button></div>`;
    return;
  }
  /* The first page needs an entry too, so Back can return to it. An address with a link in it is
     left for openDeepLink. */
  const calendarResult = IS_SELLER && isSignedIn() ? new URLSearchParams(location.search).get("calendar") : null;
  if (calendarResult) {
    /* Back from Google's permission screen. Show where they started, and what happened. */
    state.view = "seller-profile";
    state.seller.profileSection = "availability";
    history.replaceState(null, "", location.pathname);
  }
  if (isSignedIn() && !location.hash) recordHistory(state.view);
  render();
  const calendarMessage = {
    connected: "Google Calendar connected.",
    permissions: "Google Calendar was not connected. Allow both calendar permissions to finish.",
    cancelled: "Google Calendar was not connected.",
    failed: "Google Calendar could not be connected. Try again."
  }[calendarResult];
  if (calendarMessage) showToast(calendarMessage);
  document.dispatchEvent(new CustomEvent("app:ready"));
}

/* An old link format: /#seller opened the Seller Hub. */
if (!IS_SELLER && location.hash === "#seller") location.replace("/sell");
else start();
