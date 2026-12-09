/**
 * First-store onboarding shared by the buyer "Apply to sell" CTA and the locked Seller Hub.
 * Creating a store unlocks /seller-profile permanently for that SDSU account.
 */

/** Stable id for a new store. Sharetribe publicData keeps whatever string we send. */
function newStoreId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `store-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Turns a display name into an @handle (letters and digits only). */
function handleFromName(name) {
  const slug = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 20);
  return slug ? `@${slug}` : "";
}

/** Opens the create-store modal. Sends unsigned visitors to sign-in first. */
function openCreateStoreModal() {
  if (!isSignedIn()) {
    setView("sign-in");
    showToast("Sign in with your SDSU email to start selling.", "error");
    return;
  }
  const defaultName = (data.account && data.account.displayName) || data.session.displayName || "";
  const defaultHandle = handleFromName(defaultName);
  renderModal(`<div class="eyebrow">Apply to sell</div>
    <h2>Create your store.</h2>
    <p class="muted">One storefront on your profile. You can edit the details later in Seller Hub.</p>
    <form data-form="create-store">
      <div class="field"><label for="create-store-name">Store name</label>
        <input id="create-store-name" name="name" required maxlength="48" value="${escapeHtml(defaultName)}" placeholder="e.g. Maya Makes Photo" autocomplete="organization" />
      </div>
      <div class="field"><label for="create-store-handle">Handle</label>
        <input id="create-store-handle" name="handle" required maxlength="24" value="${escapeHtml(defaultHandle)}" placeholder="@yourstore" autocomplete="off" />
        <span class="field-note">Letters and numbers. Shown on your public store page.</span>
      </div>
      <div class="field"><label for="create-store-tagline">Tagline <span class="muted">(optional)</span></label>
        <input id="create-store-tagline" name="tagline" maxlength="80" placeholder="What you sell in one short line" autocomplete="off" />
      </div>
      <div class="modal-actions">
        <button class="ghost-button" type="button" data-action="close-modal">Cancel</button>
        <button class="primary-button" type="submit">Create store ${icon("arrow")}</button>
      </div>
    </form>`);
}

/**
 * Creates the first store, then opens Seller Hub (or unlocks it when already on /sell).
 * If the student already has a store, skips create and goes to the hub.
 */
async function createFirstStore(fields) {
  const existing = typeof myStore === "function" ? myStore() : (data.stores || []).find((store) => store.sellerId === myId());
  if (existing) {
    closeModal();
    if (IS_SELLER) {
      setView("seller-dashboard");
      return;
    }
    location.href = "/sell";
    return;
  }

  const name = String(fields.name || "").trim();
  if (!name) throw new Error("Give the store a name.");
  let handle = String(fields.handle || handleFromName(name)).trim();
  if (!handle) throw new Error("Add a handle for your store.");
  if (!handle.startsWith("@")) handle = `@${handle}`;
  handle = `@${handle.slice(1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 23)}`;
  if (handle.length < 2) throw new Error("Handle needs at least one letter or number.");

  const tagline = String(fields.tagline || "").trim();
  await api.updateStore(newStoreId(), { name, handle, tagline });

  if (IS_SELLER) {
    await load("sellers", "stores", "payouts");
    closeModal();
    setView("seller-dashboard");
    showToast("Your store is ready. Connect payouts before you publish a listing.");
    return;
  }

  closeModal();
  location.href = "/sell";
}

Object.assign(ACTIONS, {
  "start-selling": () => openCreateStoreModal(),
  "create-store": () => openCreateStoreModal()
});

Object.assign(FORMS, {
  "create-store": async (fields) => createFirstStore(fields)
});
