/**
 * Selling is application-only. Regular students cannot create a store.
 * Paste the Google Form URL below. Every "start selling" control opens that link.
 *
 * Example: "https://forms.gle/your-form-id"
 */
const SELLER_APPLICATION_FORM_URL = "https://forms.gle/rG678dftFsP7yWuE6";

/** The seller application form URL, or an empty string until it is pasted in. */
function sellerApplicationUrl() {
  return String(SELLER_APPLICATION_FORM_URL || "").trim();
}

/**
 * An Apply to sell control. Once the Google Form URL is set, this is a real link.
 * Until then it stays a button that explains the form is not linked yet.
 */
function sellerApplyLink(label, className) {
  const url = sellerApplicationUrl();
  const text = `${label} ${icon("arrow")}`;
  if (!url) {
    return `<button type="button" class="${className}" data-action="start-selling">${text}</button>`;
  }
  return `<a class="${className}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
}

/** Opens the seller application form, or says the URL still needs to be pasted in. */
function openSellerApplication() {
  const url = sellerApplicationUrl();
  if (!url) {
    showToast("Seller applications will open here once the form is linked.");
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

Object.assign(ACTIONS, {
  "start-selling": () => openSellerApplication(),
  "create-store": () => openSellerApplication()
});
