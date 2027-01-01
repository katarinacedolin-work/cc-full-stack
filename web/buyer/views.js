/** Buyer views. Each function returns markup built from `data` and `state`. Nothing here changes either one. */

/* ---------- Listing cards ---------- */

function listingConditionLabel(listing) {
  if (listing.kind !== "product") return "";
  return listing.condition || "Good condition";
}

function merchandiseTypeLabel(listingOrType) {
  const type = typeof listingOrType === "string" ? listingOrType : listingOrType?.merchandiseType;
  return type === "new" ? "New & student-made" : type === "resale" ? "Pre-owned" : "";
}

function listingCertificationLabel(listing) {
  const certification = listing.certification || getSeller(listing.sellerId)?.certification;
  return listing.kind === "service" && certification ? `Certified ${certification}` : "";
}

/** Shown in place of a page whose listing, order, store or profile no longer exists. */
function missingView(what) {
  return `<div class="empty-state"><div class="empty-shape">${icon("search-sad", 30)}</div><h3>That ${what} is no longer here.</h3><p class="muted">It may have been removed since you last saw it.</p><button class="primary-button" data-action="go-home">Back to the start ${icon("arrow")}</button></div>`;
}

function listingProductMetaLine(listing) {
  if (listing.kind !== "product") return "";
  return [merchandiseTypeLabel(listing), listing.availability].filter(Boolean).join(" · ");
}

function shortCardText(text, maxLength = 72) {
  const trimmed = String(text || "").trim();
  if (trimmed.length <= maxLength) return trimmed;
  const slice = trimmed.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(" ");
  const base = (lastSpace > 24 ? slice.slice(0, lastSpace) : slice).trim();
  return `${base}…`;
}

/**
 * Who runs an event. The host name is whatever the seller typed, and nothing checks it, so when
 * it differs from the seller the verified student selling the tickets is named too.
 */
function ticketHost(listing) {
  const host = String(listing.host || "").trim();
  const seller = String(listing.seller || "").trim();
  if (host && seller && host.toLowerCase() !== seller.toLowerCase()) return `${host} · sold by ${seller}`;
  return host || seller || "Campus event";
}

function ticketSchedule(listing) {
  if (listing.date || listing.time || listing.location) return [listing.date, listing.time, listing.location].filter(Boolean).join(" · ");
  return [listing.availability, listing.meeting].filter(Boolean).join(" · ");
}

function ticketPriceLabel(amount) {
  const value = Number(amount);
  if (!value) return "Free";
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;
}

function ticketListingCard(listing) {
  const blurb = listing.summary || listing.description;
  const figure = `<span class="board-card-emoji" aria-hidden="true">${emojiHtml(listing.emoji)}</span>`;
  return `<article class="board-card ticket-card">
    <button type="button" class="board-card-button" data-action="open-listing" data-id="${listing.id}">
      ${framedMedia("span", `board-card-visual ${accentClass(listing.accent)}`, listing.title, figure)}
      <span class="board-card-body">
        <span class="board-card-kicker">${escapeHtml(ticketHost(listing))}</span>
        <span class="board-card-title">${escapeHtml(listing.title)}</span>
        <span class="board-card-meta">${escapeHtml(ticketSchedule(listing))}</span>
        ${blurb ? `<span class="board-card-summary">${escapeHtml(shortCardText(blurb, 90))}</span>` : ""}
        <span class="board-card-price">${ticketPriceLabel(listing.price)}</span>
      </span>
    </button>
  </article>`;
}

function listingCardMetaHtml(listing) {
  const meta =
    listing.kind === "product"
      ? listingProductMetaLine(listing)
      : listing.kind === "ticket"
        ? [listing.availability, listing.meeting].filter(Boolean).join(" · ")
        : listing.kind === "service"
          ? shortCardText(listing.description)
          : "";
  return meta ? `<div class="listing-meta-line muted small">${escapeHtml(meta)}</div>` : "";
}

function listingVisual(listing, detail = false) {
  const figure = `<span class="detail-figure" aria-hidden="true">${emojiHtml(listing.emoji)}</span>`;
  if (detail) return framedMedia("div", `detail-visual ${accentClass(listing.accent)}`, listing.title, figure);
  const caption = listing.kind === "service" ? listingCertificationLabel(listing) : listingConditionLabel(listing);
  const captionHtml = caption ? `<span class="visual-caption">${escapeHtml(caption)}</span>` : "";
  return framedMedia("div", `listing-visual ${accentClass(listing.accent)}`, listing.title, "", { after: captionHtml });
}

function listingCard(listing) {
  if (listing.kind === "ticket") return ticketListingCard(listing);
  return `<article class="listing-card">
    <button type="button" class="listing-card-button" data-action="open-listing" data-id="${listing.id}">
      ${listingVisual(listing)}
      <div class="listing-body">
        <div class="listing-title">${escapeHtml(listing.title)}</div>
        ${listingCardMetaHtml(listing)}
        <div class="seller-line">${personMark("span", "mini-avatar", listing.initials, listing.sellerId)}<span class="seller-name">${escapeHtml(listing.seller)}</span>${identityMark(listing)}</div>
        <div class="listing-meta">${listingPriceHtml(listing)}<span class="rating">${icon("star", 14)} ${escapeHtml(listing.rating)} <span class="muted">(${escapeHtml(listing.reviews)})</span></span></div>
      </div>
    </button>
  </article>`;
}

function scrollSectionLink(link) {
  if (!link) return "";
  if (link.view) return `<button class="text-button" data-view="${link.view}">${escapeHtml(link.label)} ${icon("arrow")}</button>`;
  const attrs = [`data-action="${escapeHtml(link.action)}"`];
  if (link.id) attrs.push(`data-id="${escapeHtml(link.id)}"`);
  if (link.query !== undefined) attrs.push(`data-query="${escapeHtml(link.query)}"`);
  return `<button class="text-button" ${attrs.join(" ")}>${escapeHtml(link.label)} ${icon("arrow")}</button>`;
}

function listingScrollSection(title, listings, link, sectionClass = "") {
  if (!listings.length) return "";
  const extraClass = sectionClass ? ` ${sectionClass}` : "";
  return `<section class="section section-home-shelf${extraClass}"><div class="section-header section-header-shelf"><h2>${title}</h2>${scrollSectionLink(link)}</div><div class="home-scroll-row listing-scroll-row">${listings.map(listingCard).join("")}</div></section>`;
}

function storeScrollSection(title, storeList, link) {
  if (!storeList.length) return "";
  return `<section class="section section-home-shelf"><div class="section-header section-header-shelf"><h2>${title}</h2>${scrollSectionLink(link)}</div><div class="home-scroll-row store-scroll-row">${storeList.map(storeCard).join("")}</div></section>`;
}

function categoryChipIcon(category) {
  return `<span class="category-chip-icon ${category.dot}" aria-hidden="true">${icon(category.icon, 22)}</span>`;
}

function shopCategoryNames() {
  return [...new Set(allListings().filter((listing) => listing.kind === "product" && listing.merchandiseType !== "resale" && !listing.storeOnly).map((listing) => listing.category))];
}

function categoryChips(kind = "all") {
  const allowed = kind === "product" ? new Set(shopCategoryNames()) : null;
  const visible = data.categories.filter((category) => (kind === "all" || category.kind === kind) && (!allowed || allowed.has(category.name))).slice(0, kind === "all" ? 7 : 10);
  return visible.map((category) => `<button type="button" class="category-chip ${state.category === category.name ? "active" : ""}" data-action="choose-category" data-category="${category.name}">${categoryChipIcon(category)}${category.name}</button>`).join("");
}

/* ---------- Home ---------- */

/** Compact price for home cards: "$45" instead of "$45.00". */
function homePriceLabel(listing) {
  if (listing.kind === "ticket") return ticketPriceLabel(listing.price);
  const amount = Number(listing.price);
  if (!amount) return "Free";
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

function homeListingMeta(listing) {
  const kind = listing.category || (listing.kind === "product" ? "Product" : "Service");
  return `${kind} · ${homePriceLabel(listing)}`;
}

/** Campus events for the Today at SDSU card, from live ticket listings only. */
function campusTodayEvents() {
  const tickets = allListings()
    .filter((listing) => listing.kind === "ticket" && listing.eventDate === campusToday())
    .sort((a, b) => String(a.eventStartsAt).localeCompare(String(b.eventStartsAt)))
    .slice(0, 2);
  return tickets.map((listing, index) => ({
    listingId: listing.id,
    when: listing.time || "Today",
    title: listing.title,
    place: listing.location || listing.meeting || "",
    tone: index === 0 ? "now" : "later",
  }));
}

function todayEventRow(event) {
  const attrs = event.listingId
    ? `data-action="open-listing" data-id="${escapeHtml(event.listingId)}"`
    : `data-view="tickets"`;
  return `<button type="button" class="today-event" ${attrs}>
    <span class="today-event-when"><span class="today-dot ${escapeHtml(event.tone)}" aria-hidden="true"></span>${escapeHtml(event.when)}</span>
    <span class="today-event-title">${escapeHtml(event.title)}</span>
    ${event.place ? `<span class="today-event-place">${escapeHtml(event.place)}</span>` : ""}
  </button>`;
}

function todayAtSdsuCard() {
  return `<section class="today-card" aria-label="What's happening on campus today">
    <div class="today-card-copy">
      <div class="today-kicker">Today at SDSU</div>
      <div class="today-events">${campusTodayEvents().map(todayEventRow).join("") || `<p class="today-empty">Nothing on campus today</p>`}</div>
    </div>
    <img class="today-card-photo" src="photos/sdsu-today.png" alt="" />
  </section>`;
}

function homePopularCard(listing) {
  return `<article class="home-popular-card">
    <button type="button" class="home-popular-button" data-action="open-listing" data-id="${listing.id}">
      ${framedMedia("div", `home-popular-visual ${accentClass(listing.accent)}`, listing.title, `<span class="visual-figure" aria-hidden="true">${emojiHtml(listing.emoji)}</span>`)}
      <div class="home-popular-title">${escapeHtml(listing.title)}</div>
      <div class="home-popular-meta">${escapeHtml(homeListingMeta(listing))}</div>
      <div class="home-popular-rating">${icon("star", 13)} ${escapeHtml(listing.rating)} <span class="muted">(${escapeHtml(listing.reviews)})</span></div>
    </button>
  </article>`;
}

function homeRecommendedRow(listing) {
  return `<article class="home-recommended-row">
    <button type="button" class="home-recommended-button" data-action="open-listing" data-id="${listing.id}">
      ${framedMedia("div", `home-recommended-thumb ${accentClass(listing.accent)}`, listing.title, `<span class="visual-figure" aria-hidden="true">${emojiHtml(listing.emoji)}</span>`)}
      <span class="home-recommended-copy">
        <span class="home-recommended-title">${escapeHtml(listing.title)}</span>
        <span class="home-recommended-meta">${escapeHtml(homeListingMeta(listing))}</span>
        <span class="home-recommended-rating">${icon("star", 13)} ${escapeHtml(listing.rating)} <span class="muted">(${escapeHtml(listing.reviews)})</span></span>
      </span>
    </button>
  </article>`;
}

function homeView() {
  const shelf = allListings().filter((listing) => !listing.storeOnly && listing.kind !== "ticket");
  const popular = [...shelf].sort((a, b) => b.reviews + b.completed - (a.reviews + a.completed)).slice(0, 4);
  const shown = new Set(popular);
  const recommended = [...shelf.filter((listing) => !shown.has(listing)), ...popular].slice(0, 6);
  return `<div class="home-page">
    ${todayAtSdsuCard()}
    <section class="section section-home-shelf home-section">
      <div class="section-header section-header-shelf"><h2>Popular on campus</h2><button class="text-button" data-view="book">See all ${icon("arrow")}</button></div>
      ${popular.length ? `<div class="home-popular-grid">${popular.map(homePopularCard).join("")}</div>` : `<p class="muted">Nothing popular is listed yet.</p>`}
    </section>
    <section class="section section-home-shelf home-section">
      <div class="section-header section-header-shelf"><h2>Recommended for you</h2></div>
      ${recommended.length ? `<div class="home-recommended-list">${recommended.map(homeRecommendedRow).join("")}</div>` : `<p class="muted">Nothing is listed yet.</p>`}
    </section>
  </div>`;
}

/* ---------- Book, Shop and Search ---------- */

function matchingSchoolServices() {
  return data.schoolServices.filter((service) => (state.category === "All" || service.category === state.category) && matchesSearch(state.query, service.title, service.provider, service.category, service.description, service.hours));
}

function schoolServiceCard(service) {
  return `<article class="school-service-card">
    <button type="button" class="school-service-button" data-action="open-school-service" data-id="${escapeHtml(service.id)}">
      ${framedMedia("div", `listing-visual ${accentClass(service.accent)}`, service.title, `<span class="visual-figure" aria-hidden="true">${emojiHtml(service.emoji)}</span>`, { after: schoolBadgeHtml(), image: service.image })}
      <div class="school-service-body">
        <div class="listing-title">${escapeHtml(service.title)}</div>
        <div class="listing-meta-line muted small">${escapeHtml(service.hours)}</div>
        <p class="school-service-copy">${escapeHtml(shortCardText(service.description, 120))}</p>
        <div class="seller-line"><span class="seller-name">${escapeHtml(service.provider)}</span></div>
      </div>
    </button>
  </article>`;
}

function schoolServiceDetailView(service) {
  if (!service) return browseView("service");
  const backView = state.schoolServiceReturn === "search" || state.schoolServiceReturn === "home" ? state.schoolServiceReturn : "book";
  const backLabel = backView === "search" ? "results" : backView === "home" ? "Home" : "Services";
  const others = data.schoolServices.filter((entry) => entry.id !== service.id);
  const more = others.length
    ? `<section class="section section-home-shelf"><div class="section-header section-header-shelf"><h2>More school services</h2></div><div class="home-scroll-row listing-scroll-row">${others.map(schoolServiceCard).join("")}</div></section>`
    : "";
  return `<div class="page-top-row"><button class="back-button" data-action="back-from-school-service">${icon("chevron-left")} Back to ${backLabel}</button><div class="button-row"><button class="ghost-button" data-action="share" data-path="school-service/${service.id}">${icon("share")} Share</button></div></div>
    <div class="detail-layout">
      <div class="detail-gallery">${framedMedia("div", `detail-visual ${accentClass(service.accent)}`, service.title, `<span class="detail-figure" aria-hidden="true">${emojiHtml(service.emoji)}</span>`, { before: schoolBadgeHtml(), image: service.image })}</div>
      <div class="detail-copy">
        <div class="eyebrow">${escapeHtml(service.category)} · School-provided service</div>
        <h1>${escapeHtml(service.title)}</h1>
        <p class="lede">${escapeHtml(service.description)}</p>
        <div class="detail-actions"><a class="primary-button school-service-link" href="${escapeHtml(service.website)}" target="_blank" rel="noopener noreferrer">${escapeHtml(service.websiteLabel)} ${icon("arrow")}</a></div>
        <div class="seller-card"><div class="seller-card-main"><div><div class="small muted">Provided by</div><div class="seller-name">${escapeHtml(service.provider)}</div><div class="seller-sub">${schoolBadgeHtml("pill")}</div></div></div></div>
        <div class="detail-block"><h3>Hours</h3><div class="info-row info-row-line"><span class="trust-icon">${icon("calendar")}</span><strong>${escapeHtml(service.hours)}</strong></div><p class="muted small">This service is run by the university. Their site has the request form and the latest hours.</p></div>
      </div>
    </div>
    ${more}`;
}

function schoolProvidedSection() {
  const cards = matchingSchoolServices().map(schoolServiceCard);
  if (!cards.length) return "";
  return `<section class="section section-home-shelf section-browse-shelf"><div class="section-header section-header-shelf"><h2>School-provided services</h2></div><div class="home-scroll-row listing-scroll-row">${cards.join("")}</div></section>`;
}

const SORT_OPTIONS = { recommended: "Recommended", "price-low": "Price: low to high", "price-high": "Price: high to low", rating: "Top rated" };

/** The listings on a browse page ("service", "product" or "all") after search, category, filters and sort. */
function browseResults(kind) {
  const searching = Boolean(state.query.trim());
  const results = allListings().filter((listing) => {
    if (kind !== "all" && listing.kind !== kind) return false;
    if (kind === "product" && listing.merchandiseType === "resale") return false;
    if (listing.storeOnly && !searching) return false;
    if (state.category !== "All" && listing.category !== state.category) return false;
    return matchesSearch(state.query, listing.title, listing.seller, listing.category, listing.description, merchandiseTypeLabel(listing), storeForListing(listing)?.name || "");
  });
  const order = {
    "price-low": (a, b) => a.price - b.price,
    "price-high": (a, b) => b.price - a.price,
    rating: (a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0)
  }[state.sort];
  return order ? results.sort(order) : results;
}

/** Empty products page: either nothing listed yet, or filters hid every item. */
function productEmptyState() {
  const filtered = state.category !== "All" || Boolean(state.query.trim());
  if (filtered) {
    return `<div class="empty-state empty-state-shop">
      <div class="empty-shape empty-shape-shop">${icon("search", 28)}</div>
      <h3>No products match</h3>
      <p class="muted">Try another category or clear your search to see everything listed on campus.</p>
      <div class="button-row"><button class="ghost-button" data-action="clear-filters">Clear filters</button></div>
    </div>`;
  }
  return `<div class="empty-state empty-state-shop">
    <div class="empty-shape empty-shape-shop">${icon("bag", 28)}</div>
    <h3>No products available</h3>
    <p class="muted">Nothing is listed for sale on campus right now. Check back soon, or apply to sell.</p>
    <div class="button-row">
      <button class="ghost-button" data-view="book">Browse services</button>
      ${sellerApplyLink("Apply to sell", "primary-button")}
    </div>
  </div>`;
}

function browseView(kind) {
  const service = kind === "service";
  const product = kind === "product";
  const query = state.query.trim();
  const results = browseResults(kind);
  const matchingStores = query ? data.stores.filter((store) => matchesSearch(query, store.name, store.handle, store.tagline, getSeller(store.sellerId).name, ...store.collections.map((collection) => collection.name))) : [];
  const title = service ? "Book something useful." : product ? "New and student-made." : query ? `Results for “${escapeHtml(query)}”` : "Find what you need.";
  const sortButton = (label) => `<button class="text-button" data-action="open-sort">${label} ${icon("chevron-down")}</button>`;
  const resultsHeader = service
    ? `<div class="section-header section-header-shelf section-browse-main"><h2>${SORT_OPTIONS[state.sort]}</h2>${sortButton("Sort")}</div>`
    : `<div class="section-header" style="margin-top: 12px"><span class="result-count">${plural(results.length, "result")} · SDSU</span>${sortButton(SORT_OPTIONS[state.sort])}</div>`;
  const productCards = results.map(listingCard);
  const productMid = Math.ceil(productCards.length / 2);
  const productGrid = `${productCards.slice(0, productMid).join("")}${ourYardAd()}${productCards.slice(productMid).join("")}`;
  const resultsGrid = results.length
    ? service
      ? `<section class="section section-browse-main"><div class="listing-grid listing-grid-recommended">${results.map(listingCard).join("")}</div></section>`
      : `<div class="listing-grid">${product ? productGrid : results.map(listingCard).join("")}</div>`
    : product
      ? productEmptyState()
      : `<div class="empty-state"><div class="empty-shape">${icon("search-sad", 30)}</div><h3>No matches yet.</h3><p class="muted">Try another category or search for something nearby.</p><div class="button-row"><button class="ghost-button" data-action="clear-filters">Clear filters</button>${sellerApplyLink("Apply to sell", "primary-button")}</div></div>`;
  const categoryBar = `<div class="category-row"><div class="filter-bar"><button type="button" class="filter-button category-chip ${state.category === "All" ? "active" : ""}" data-action="choose-category" data-category="All"><span class="category-chip-icon cobalt" aria-hidden="true">${icon("grid", 22)}</span>All</button>${categoryChips(kind)}</div><button type="button" class="ghost-button" data-action="open-filters">${icon("plus")} Filters${state.category === "All" ? "" : " · 1"}</button></div>`;
  const body = `${product ? "" : schoolProvidedSection()}
    ${matchingStores.length ? `<div class="search-stores">${storeScrollSection("Stores", matchingStores, { action: "search-stores", query, label: "See all matching stores" })}</div>` : ""}
    ${results.length ? resultsHeader : ""}
    ${resultsGrid}`;
  return `<div class="browse-header"><div><div class="eyebrow">${product ? "Products" : service ? "Services" : "Search"}</div><h1>${title}</h1></div></div>
    <div class="browse-filters">
      <form class="global-search browse-page-search">${icon("search")}<input id="browse-search-input" data-live="query" type="search" value="${escapeHtml(state.query)}" placeholder="What do you need?" aria-label="Search the marketplace" autocomplete="off" /><kbd>⌘ K</kbd></form>
      ${categoryBar}${service || product ? body : ""}
    </div>
    ${service || product ? "" : body}`;
}

/** A sponsored Our Yard banner on Shop. Opens their campus marketplace. */
function ourYardAd() {
  return `<a class="housing-partner-button shop-ad" href="https://ouryardthrift.com/" target="_blank" rel="noopener noreferrer">
      <span class="housing-partner-copy">
        <span class="eyebrow">On campus</span>
        <span class="housing-partner-name">Our Yard</span>
        <span class="housing-partner-tagline">Buy and sell with students at your school, and unlock deals from local businesses near campus.</span>
        <span class="housing-partner-steps"><span>${icon("shirt", 14)} Student listings</span><span>${icon("home", 14)} Meet up on campus</span><span>${icon("store", 14)} Local deals</span></span>
      </span>
      <span class="housing-partner-aside">
        <span class="housing-partner-price">Free <small>to join</small></span>
        <span class="housing-partner-go">Open Our Yard ${icon("arrow")}</span>
      </span>
    </a>`;
}

function openSortModal() {
  const rows = Object.entries(SORT_OPTIONS).map(([id, label]) => `<button type="button" class="activity-row" data-action="set-sort" data-sort="${id}"><span class="activity-title">${label}</span><span class="list-save-state ${state.sort === id ? "in-list" : ""}">${state.sort === id ? "Selected" : "Choose"}</span></button>`).join("");
  renderModal(`<div class="eyebrow">Browse controls</div><h2>Sort results.</h2><div class="notification-list">${rows}</div>`);
}

function openFiltersModal() {
  const option = (value, label, selected) => `<option value="${escapeHtml(value)}" ${selected ? "selected" : ""}>${escapeHtml(label)}</option>`;
  const categoryNames = state.view === "shop"
    ? ["All", ...data.categories.filter((category) => shopCategoryNames().includes(category.name)).map((category) => category.name)]
    : ["All", ...data.categories.map((category) => category.name)];
  const categoryOptions = categoryNames.map((name) => option(name, name, name === state.category)).join("");
  renderModal(`<div class="eyebrow">Browse controls</div><h2>Filter what you need.</h2><form data-form="filters"><div class="field"><label for="modal-category">Category</label><select id="modal-category" name="category">${categoryOptions}</select></div><div class="modal-actions"><button class="ghost-button" type="button" data-action="close-modal">Cancel</button><button class="primary-button" type="submit">Apply filters</button></div></form>`);
}

/* ---------- Listing detail, checkout and orders ---------- */

function trustBadges(listing) {
  return `<span class="trust-symbols">${identityPill(listing)}<span class="trust-rating">${icon("star", 16)} ${escapeHtml(listing.rating)}</span></span>`;
}

/** The first `count` items, with `selected` swapped into the last place when it would otherwise be cut off. */
function firstFew(items, count, selected) {
  const few = items.slice(0, count);
  return few.includes(selected) || !items.includes(selected) ? few : [...few.slice(0, -1), selected];
}

/**
 * The time picker on a service page, drawn from state.booking. Services booked from weekly hours get the full
 * calendar. Services with a few fixed openings get quick buttons, with the calendar behind "See more times".
 */
function bookingPicker() {
  const booking = state.booking;
  const heading = `<h3>When can it happen?</h3>`;
  const calendar = () => bookingCalendar(booking, { dateAction: "select-booking-date", monthAction: "shift-booking-month", slotAction: "select-booking-time" });
  if (!booking?.slots.length) return `<div class="detail-block">${heading}<p class="muted small">No open times right now. Message the seller to ask about one.</p></div>`;
  if (booking.duration) return `<div class="detail-block">${heading}<p class="muted small">Choose a day, then a time. Each opening is ${booking.duration} minutes.</p>${calendar()}</div>`;
  const intro = `<p class="muted small">Pick a slot that works for you. The seller confirms the appointment after checkout.</p>`;
  if (booking.expanded) return `<div class="detail-block">${heading}${intro}${calendar()}<button type="button" class="text-button see-more-times is-open" data-action="toggle-more-times">Show fewer times ${icon("chevron-down", 14)}</button></div>`;
  const dates = [...new Set(booking.slots.map((slot) => slot.date))];
  const times = slotsOn(booking, booking.date).map((slot) => slot.time);
  const dateButtons = firstFew(dates, 4, booking.date).map((date) => `<button type="button" class="option-button date-button ${booking.date === date ? "active" : ""}" data-action="select-booking-date" data-date="${date}"><strong>${parseDateKey(date).getDate()}</strong><span>${escapeHtml(dayLabel(date))}</span></button>`).join("");
  const timeButtons = firstFew(times, 3, booking.time).map((time) => `<button type="button" class="option-button ${booking.time === time ? "active" : ""}" data-action="select-booking-time" data-time="${escapeHtml(time)}">${escapeHtml(time)}</button>`).join("");
  const more = dates.length > 4 || times.length > 3 ? `<button type="button" class="text-button see-more-times" data-action="toggle-more-times">See more times ${icon("chevron-down", 14)}</button>` : "";
  return `<div class="detail-block">${heading}${intro}<div class="date-options">${dateButtons}</div><div class="time-options">${timeButtons}</div>${more}</div>`;
}

function listingDetailView(listing) {
  if (!listing) return missingView("listing");
  const service = listing.kind === "service";
  const ticket = listing.kind === "ticket";
  const store = storeForListing(listing);
  const returnStore = getStore(state.detailReturn);
  const sellerCard = store
    ? `<div class="seller-card sold-by-card"><div class="seller-card-main"><div class="${storeMarkClass(store)}" aria-hidden="true">${storeMarkContents(store)}</div><div><div class="small muted">Sold by</div><div class="seller-name">${escapeHtml(store.name)}</div><div class="seller-sub">Run by <button type="button" class="inline-link" data-action="open-seller" data-id="${listing.sellerId}">${escapeHtml(listing.seller)}</button> ${trustBadges(listing)}</div></div></div><button class="text-button visit-store-button" data-action="open-store" data-id="${store.id}">Visit store ${icon("arrow")}</button></div>`
    : `<div class="seller-card"><div class="seller-card-main">${personMark("div", "seller-avatar", listing.initials, listing.sellerId)}<div><div class="seller-name">${escapeHtml(listing.seller)}</div><div class="seller-sub">${escapeHtml(listing.campus)}</div>${trustBadges(listing)}</div></div><button class="text-button" data-action="open-seller" data-id="${listing.sellerId}">View profile ${icon("arrow")}</button></div>`;
  const soldOut = !service && listing.quantityAvailable < 1;
  /* The server stops selling once an event starts, so the button says so. */
  const salesEnded = ticket && Boolean(listing.eventStartsAt) && new Date(listing.eventStartsAt) <= new Date();
  const unavailable = soldOut || salesEnded || (service && !state.booking?.time);
  const backLabel = returnStore ? escapeHtml(returnStore.name) : ticket ? "Tickets" : service ? "Services" : "Products";
  const kindLabel = service ? "Service" : ticket ? escapeHtml(ticketHost(listing)) : escapeHtml(merchandiseTypeLabel(listing) || "Product");
  const buyLabel = salesEnded ? "Sales ended" : soldOut ? "Sold out" : service ? "Book this time" : ticket ? "Buy ticket" : "Buy now";
  const detailBlock = service
    ? bookingPicker()
    : ticket
      ? `<div class="detail-block"><h3>At the door</h3><div class="info-row info-row-line"><span class="trust-icon">${icon("calendar")}</span><div><span class="small muted">Date and time</span><strong>${escapeHtml([listing.date, listing.time].filter(Boolean).join(" · ") || listing.availability)}</strong></div></div><div class="info-row info-row-line"><span class="trust-icon">${icon("check")}</span><div><span class="small muted">Location</span><strong>${escapeHtml(listing.location || listing.meeting)}</strong></div></div><p class="ticket-detail-price">${ticketPriceLabel(listing.price)}</p><p class="muted small">Buying this gives you a QR code. ${escapeHtml(ticketHost(listing))} scans it once at the door, and that scan marks the ticket used.</p><span class="small muted">${listing.quantityAvailable} left</span></div>`
      : `<div class="detail-block"><h3>Pickup details</h3><div class="info-row info-row-line"><span class="trust-icon">${icon("check")}</span><strong>${escapeHtml(listing.availability)}</strong></div><div class="info-row info-row-line"><span class="trust-icon">${icon("handshake")}</span><strong>Meet in public and message in the app</strong></div><div class="quantity-control"><button data-action="decrease-quantity" aria-label="Decrease quantity">${icon("minus")}</button><output>${state.quantity}</output><button data-action="increase-quantity" aria-label="Increase quantity">${icon("plus")}</button></div><span class="small muted" style="margin-left: 10px">${listing.quantityAvailable} available</span></div>`;
  const moreFromStore = store ? storeListings(store).filter((entry) => entry.id !== listing.id).slice(0, 8) : [];
  return `<div class="page-top-row"><button class="back-button" data-action="back-from-detail">${icon("chevron-left")} Back to ${backLabel}</button><div class="button-row"><button class="ghost-button" data-action="share" data-path="listing/${listing.id}">${icon("share")} Share</button></div></div>
    <div class="detail-layout"><div class="detail-gallery">${listingVisual(listing, true)}</div>
      <div class="detail-copy"><div class="eyebrow">${ticket ? kindLabel : `${escapeHtml(listing.category)} · ${kindLabel}`}</div><h1>${escapeHtml(listing.title)}</h1>${ticket ? `<p class="ticket-detail-when">${escapeHtml(ticketSchedule(listing))}</p>` : ""}<p class="lede">${escapeHtml(listing.description)}</p>
        ${listing.sellerId === myId()
          ? `<p class="muted" style="margin: 23px 0 12px">This is your listing.</p><div class="detail-actions"><button class="danger-button" data-action="delete-own-listing" data-id="${listing.id}">${icon("trash")} Delete</button></div>`
          : `<div class="detail-actions"><button class="primary-button" data-action="start-checkout" data-id="${listing.id}" ${unavailable ? "disabled" : ""}>${buyLabel} ${unavailable ? "" : icon("arrow")}</button><button class="icon-button" data-action="message-seller" data-seller="${listing.sellerId}" data-listing="${listing.id}" aria-label="Message seller">${icon("chat")}</button></div>`}
        ${sellerCard}
        ${detailBlock}
      </div>
    </div>
    ${moreFromStore.length ? listingScrollSection(`More from ${escapeHtml(store.name)}`, moreFromStore, { action: "open-store", id: store.id, label: "Visit store" }) : ""}`;
}

function checkoutView(listing) {
  if (!listing) return missingView("listing");
  const service = listing.kind === "service";
  const ticket = listing.kind === "ticket";
  const quantity = service || ticket ? 1 : state.quantity;
  const estimate = state.checkoutEstimate;
  const total = estimate?.payinTotal ?? listing.price * quantity;
  const steps = service
    ? `<div class="step"><span class="step-number">2</span><div><strong>${escapeHtml(slotLabel(state.booking))}</strong><p>${escapeHtml(listing.meeting)} · ${escapeHtml(listing.unit)}</p></div></div><div class="step"><span class="step-number">3</span><div><strong>Cancellation terms</strong><p>Free cancellation up to 24 hours before the appointment. Cancel from your order page, and include a reason.</p></div></div>`
    : ticket
      ? `<div class="step"><span class="step-number">2</span><div><strong>${escapeHtml(ticketSchedule(listing))}</strong><p>${escapeHtml(ticketHost(listing))}</p></div></div><div class="step"><span class="step-number">3</span><div><strong>Your QR code</strong><p>It shows up as soon as you pay. They scan it once at the door.</p></div></div>`
      : `<div class="step"><span class="step-number">2</span><div><strong>${plural(quantity, "item")}</strong><p>${escapeHtml(listing.availability)} · ${escapeHtml(listing.meeting)}</p></div></div><div class="step"><span class="step-number">3</span><div><strong>Campus pickup</strong><p>The seller will mark the order ready, then you confirm you got it.</p></div></div>`;
  const priceLine = listing.price ? `${ticket ? ticketPriceLabel(listing.price) : money(listing.price)}${service ? ` / ${escapeHtml(listing.unit)}` : ticket ? "" : " each"}` : "Free";
  return `<div class="page-top-row"><button class="back-button" data-action="back-from-checkout">${icon("chevron-left")} Back to ${state.checkoutFromOrder ? "order" : "listing"}</button><span class="small muted">Secure checkout · Stripe</span></div>
    <div class="checkout-layout"><section class="checkout-panel"><div class="eyebrow">${ticket ? escapeHtml(ticketHost(listing)) : service ? "Services" : "Products"}</div><h1>${ticket ? "Review your ticket." : service ? "Review your booking." : "Review your order."}</h1><p class="lede">${ticket ? "One purchase, one QR code. Bring it to the door." : service ? "Make sure the time and price look right before you pay." : "Make sure the seller, quantity and pickup details look right before you pay."}</p>
      <div class="step-list">
        <div class="step"><span class="step-number">1</span><div><strong>${escapeHtml(listing.title)}</strong><p>${escapeHtml(ticket ? ticketHost(listing) : listing.seller)} · ${priceLine}</p></div></div>
        ${steps}
        <div class="step"><span class="step-number">4</span><div><strong>Card</strong><div id="stripe-card-element" class="stripe-card-element"></div><p class="muted small" id="stripe-card-errors" role="alert"></p></div></div>
      </div>
      <div class="button-row stretch"><button class="primary-button" data-action="confirm-order" data-id="${listing.id}">Pay ${money(total)} ${icon("arrow")}</button><button class="ghost-button" data-action="open-help">Questions about this order?</button></div>
    </section><aside class="summary-card"><div class="summary-visual">${cardThumb(listing.title, listing.accent, listing.emoji)}<div><strong>${escapeHtml(listing.title)}</strong><div class="small muted">${escapeHtml(ticket ? ticketSchedule(listing) : listing.seller)}</div></div></div><div class="summary-line"><span>${ticket ? "Ticket" : service ? "Service" : `Item × ${quantity}`}</span><strong>${money(total)}</strong></div><div class="summary-line total"><span>Total</span><strong>${money(total)}</strong></div><p class="checkout-disclaimer">You pay the listed price. Campus Connect's fee comes out of the seller's payout.</p></aside></div>`;
}

/** Where a ticket order stands for the buyer: "pending" | "valid" | "used" | "ended" | "cancelled". */
function ticketState(order) {
  if (order.status === "cancelled" || order.ticketStatus === "void") return "cancelled";
  if (order.ticketStatus === "used") return "used";
  if (order.status === "completed") return "ended";
  return order.ticketCode ? "valid" : "pending";
}

const TICKET_STATE = {
  pending: { label: "Almost ready", heading: "Your ticket is on its way.", note: "Your payment went through. The code shows up here in a moment." },
  valid: { label: "Valid", heading: "Your ticket is ready.", note: "Show this QR code at the door. One scan marks it used." },
  used: { label: "Used", heading: "This ticket has been used.", note: "This code will not scan again." },
  ended: { label: "Event ended", heading: "This event is over.", note: "This ticket was not scanned at the door." },
  cancelled: { label: "Cancelled", heading: "This ticket was cancelled.", note: "You were refunded in full, and the code no longer works." }
};

function ticketPass(order, listing) {
  const stateName = ticketState(order);
  const copy = TICKET_STATE[stateName];
  const showCode = order.ticketCode && stateName !== "cancelled";
  const note = stateName === "used" && order.usedAt ? `Scanned ${escapeHtml(timeAgo(order.usedAt))}. ${copy.note}` : copy.note;
  return `<div class="ticket-pass ${stateName === "valid" ? "" : "is-used"} ${showCode ? "" : "no-code"}">
    <div class="ticket-pass-copy">
      <div class="eyebrow">${copy.label}</div>
      <h2>${escapeHtml(listing?.title || order.title || "Ticket")}</h2>
      <p>${escapeHtml(listing ? ticketSchedule(listing) : "")}</p>
      ${showCode ? `<p class="ticket-pass-code">${escapeHtml(order.ticketCode)}</p>` : ""}
      <p class="muted small">${note}</p>
    </div>
    ${showCode ? `<div class="ticket-pass-qr">${qrSvg(order.ticketCode)}</div>` : ""}
  </div>`;
}

const BUYER_ORDER_STATUS = {
  service: { "pending-payment": "Payment needed", requested: "Awaiting confirmation", confirmed: "Upcoming", completed: "Completed", cancelled: "Cancelled", disputed: "Problem reported" },
  product: { "pending-payment": "Payment needed", requested: "Awaiting confirmation", confirmed: "Paid", ready: "Ready for pickup", completed: "Picked up", cancelled: "Cancelled", disputed: "Problem reported" },
  ticket: { "pending-payment": "Payment needed", confirmed: "Valid", completed: "Used", cancelled: "Cancelled" }
};
/** What the buyer can do with a ticket order, by where it stands. */
function ticketOrderButtons(order) {
  const stateName = ticketState(order);
  const buttons = [];
  if (stateName === "pending") buttons.push(`<button class="primary-button" data-action="refresh-order">Check again</button>`);
  if (order.can?.review) buttons.push(`<button class="ghost-button" data-action="open-order-review" data-id="${order.id}">${icon("star")} Leave a review</button>`);
  if (stateName !== "cancelled") buttons.push(`<button class="ghost-button" data-action="report-order-problem" data-id="${order.id}">Report a problem</button>`);
  return buttons.join("");
}

const buyerOrderStatus = (order) => BUYER_ORDER_STATUS[order.kind]?.[order.status] || order.status;
/** Orders that are actually placed. A checkout still waiting for payment is listed, but is not an order yet. */
const placedOrders = () => data.orders.filter((order) => order.status !== "pending-payment");
const buyerOrderWhen = (order) => (order.date ? slotLabel(order) : order.note || "");

function orderView(order) {
  if (!order) return missingView("order");
  const backToYou = `<button class="back-button" data-view="you">${icon("chevron-left")} Back to You</button>`;
  const listing = getListing(order.listingId);
  if (order.kind === "ticket" && order.status !== "pending-payment") {
    return `<div class="page-top-row">${backToYou}<button class="ghost-button" data-view="tickets">More tickets</button></div>
      <div class="order-success ticket-order"><div class="eyebrow">Ticket</div><h1>${TICKET_STATE[ticketState(order)].heading}</h1><p class="lede">${escapeHtml(listing ? ticketHost(listing) : order.seller || "The host")} scans the code at the door.</p>${ticketPass(order, listing)}<div class="button-row ticket-order-actions">${ticketOrderButtons(order)}</div></div>`;
  }
  const service = order.kind === "service";
  const unpaid = order.status === "pending-payment";
  const cancelled = order.status === "cancelled";
  const disputed = order.status === "disputed";
  const waiting = order.status === "requested";
  const ready = order.status === "ready";
  const completed = order.status === "completed";
  const eyebrow = unpaid
    ? "Payment needed"
    : cancelled
      ? "Cancelled"
      : disputed
        ? "Problem reported"
        : completed
          ? "Completed"
          : ready
            ? "Ready for pickup"
            : !service
              ? "Order placed"
              : waiting
                ? "Booking requested"
                : "Booking confirmed";
  const heading = unpaid
    ? "Finish paying to place this order."
    : cancelled
      ? "This one was cancelled."
      : disputed
        ? "Support has this one."
        : completed
          ? "All done."
          : ready
            ? "Ready when you are."
            : !service
              ? "That one is yours."
              : waiting
                ? "Your request is in."
                : "You are on the calendar.";
  const lede = unpaid
    ? "Your payment did not go through yet, so the seller has not seen this order. Unpaid orders expire on their own after about 15 minutes."
    : cancelled
      ? order.cancelReason
        ? `Cancelled and refunded. Reason: ${order.cancelReason}`
        : "The seller cancelled this order."
      : disputed
        ? "Your report is linked to this order. Keep payments and messages on Campus Connect."
        : completed
          ? "Pickup is confirmed. You can leave a review for the seller."
          : ready
            ? "The seller marked this ready. Confirm when you have it, or report a problem."
            : waiting
              ? "The seller has your request. You will get a notification when they answer."
              : "It is saved in your activity, and updates show up in your notifications.";
  const rows = [
    [service ? "Service" : "Product", listing?.title || "Campus Connect listing"],
    service ? ["When", buyerOrderWhen(order)] : ["Quantity", order.quantity || order.qty || 1],
    ["Status", buyerOrderStatus(order)],
    ["Total", money(order.total)],
    ["Order reference", `CC-${order.id.slice(-4).toUpperCase()}`]
  ].map(([label, value]) => `<div class="order-detail-row"><span>${label}</span><strong>${escapeHtml(value)}</strong></div>`).join("");

  const can = order.can || {};
  const actionButtons = [];
  if (unpaid) {
    actionButtons.push(`<button class="primary-button" data-action="resume-payment" data-id="${order.id}">Finish payment ${icon("arrow")}</button>`);
  }
  if (service && can.buyerCancel && !cancelled && !disputed && !completed) {
    actionButtons.push(`<button class="danger-button" data-action="cancel-service-booking" data-id="${order.id}">Cancel booking</button>`);
  }
  if (!service && can.markReceived && !cancelled && !disputed && !completed) {
    actionButtons.push(`<button class="primary-button" data-action="got-it" data-id="${order.id}">${icon("check")} Got it</button>`);
  }
  if (!service && can.dispute && ready) {
    actionButtons.push(`<button class="danger-button" data-action="report-order-problem" data-id="${order.id}">Report a problem</button>`);
  }
  if ((service || order.kind === "ticket") && completed) {
    actionButtons.push(`<button class="ghost-button" data-action="report-order-problem" data-id="${order.id}">Report a problem</button>`);
  }
  if (can.review && completed) {
    actionButtons.push(`<button class="ghost-button" data-action="open-order-review" data-id="${order.id}">${icon("star")} Leave a review</button>`);
  }
  actionButtons.push(`<button class="ghost-button" data-view="you">View activity</button>`);
  if (!actionButtons.some((html) => html.includes('data-view="home"'))) {
    actionButtons.push(`<button class="ghost-button" data-view="home">Keep exploring</button>`);
  }

  const cancelClosed = service && order.status === "confirmed" && !can.buyerCancel && !cancelled && !disputed && !completed;
  const cancelNote = cancelClosed
    ? `<p class="muted small">Cancellation closed. A service booking can be cancelled until 24 hours before the appointment.</p>`
    : "";

  return `<div class="page-top-row">${backToYou}${listing ? `<button class="ghost-button" data-action="message-seller" data-seller="${listing.sellerId}" data-listing="${listing.id}" data-order="${order.id}">${icon("chat")} Message seller</button>` : ""}</div>
    <div class="order-success">${cancelled || disputed || unpaid ? "" : `<div class="success-mark">${icon("check")}</div>`}<div class="eyebrow">${eyebrow}</div><h1>${heading}</h1><p class="lede">${escapeHtml(lede)}</p><div class="order-detail-card">${rows}</div>${cancelNote}<div class="button-row">${actionButtons.join("")}</div></div>`;
}

/* ---------- Sellers and stores ---------- */

function sellerView(seller) {
  if (!seller) return missingView("profile");
  const listings = allListings().filter((listing) => listing.sellerId === seller.id);
  const sellerStores = storesForSeller(seller.id);
  return `<div class="page-top-row"><button class="ghost-button" data-action="share" data-path="seller/${seller.id}">${icon("share")} Share profile</button></div>
    <section class="seller-hero"><div class="seller-hero-main">${personMark("div", "seller-avatar", seller.initials, seller.id)}<div>${identityPill(seller)}<h1>${escapeHtml(seller.name)}</h1><p class="muted" style="margin-bottom:0">${escapeHtml(seller.campus)} · ${escapeHtml(seller.handle)}</p>${seller.response ? `<div class="seller-stats"><span>Replies in <strong>${escapeHtml(seller.response)}</strong></span></div>` : ""}</div></div></section>
    <section class="section" style="margin-top: 28px"><p class="lede">${escapeHtml(seller.bio)}</p></section>
    ${sellerStores.length ? `<section class="section seller-stores"><div class="section-header section-header-shelf"><h2>${sellerStores.length === 1 ? "Store" : "Stores"} by ${escapeHtml(firstName(seller.name))}</h2></div><div class="store-grid">${sellerStores.map(storeCard).join("")}</div></section>` : ""}
    <div class="seller-tabs"><button class="seller-tab active">All listings (${listings.length})</button></div>
    ${listings.length ? `<div class="listing-grid">${listings.map(listingCard).join("")}</div>` : `<div class="empty-state"><div class="empty-shape">✦</div><h3>Listings are on the way.</h3><p class="muted">This seller is getting their storefront ready.</p></div>`}`;
}

function openSellerReviewsModal(seller) {
  const reviews = storesForSeller(seller.id).flatMap((store) => store.reviewsSample || []);
  const rows = reviews.length
    ? reviews.map((review) => `<div class="notification-item"><span class="trust-icon">${icon("star")}</span><div><strong>“${escapeHtml(review.text)}”</strong><p>${"★".repeat(review.rating)}${"☆".repeat(5 - review.rating)} · ${escapeHtml(review.author)}</p></div></div>`).join("")
    : `<p class="muted">No written reviews yet.</p>`;
  renderModal(`<div class="eyebrow">Completed transactions</div><h2>What students say about ${escapeHtml(firstName(seller.name))}</h2><div class="notification-list">${rows}</div><div class="modal-actions"><button class="primary-button" data-action="close-modal">Done</button></div>`);
}

function storeKindChips(store) {
  const kinds = storeKinds(store);
  return `${kinds.has("service") ? `<span class="store-kind-chip">${icon("calendar", 13)} Services</span>` : ""}${kinds.has("product") ? `<span class="store-kind-chip">${icon("bag", 13)} Products</span>` : ""}${kinds.has("ticket") ? `<span class="store-kind-chip">${icon("ticket", 13)} Tickets</span>` : ""}`;
}

function storePreviewEmojis(store, count = 3) {
  return storeListings(store).slice(0, count).map((listing) => `<span>${emojiHtml(listing.emoji)}</span>`).join("");
}

function storeCard(store) {
  const seller = getSeller(store.sellerId);
  const count = storeListings(store).length;
  return `<article class="store-card">
    <button type="button" class="store-card-button" data-action="open-store" data-id="${store.id}">
      <span class="${storeBannerClass(store)}">${storeBannerContents(store)}</span>
      ${personMark("span", "store-card-logo", seller.initials, seller.id, `aria-hidden="true"`)}
      <span class="store-card-body">
        <span class="store-card-name">${escapeHtml(store.name)}${identityMark(seller)}</span>
        <span class="store-card-owner">by ${escapeHtml(seller.name)}</span>
        <span class="store-card-tagline">${escapeHtml(store.tagline)}</span>
        <span class="store-card-meta"><span class="muted">${plural(count, "listing")}</span></span>
        <span class="store-kind-chips">${storeKindChips(store)}</span>
      </span>
    </button>
  </article>`;
}

function storeShopTab(store, listings) {
  const kinds = storeKinds(store);
  const activeCollection = store.collections.find((collection) => collection.name === state.storeCollection);
  const filtered = listings.filter((listing) => {
    const inCollection = !activeCollection || activeCollection.listingIds.includes(listing.id);
    const matchesKind = state.storeKind === "all" || listing.kind === state.storeKind;
    return inCollection && matchesKind && matchesSearch(state.storeQuery, listing.title, listing.category, listing.description);
  });
  const collectionChips = [{ name: "All", count: listings.length }, ...store.collections.map((collection) => ({ name: collection.name, count: listings.filter((listing) => collection.listingIds.includes(listing.id)).length }))]
    .map((collection) => `<button type="button" class="category-chip ${state.storeCollection === collection.name || (collection.name === "All" && !activeCollection) ? "active" : ""}" data-action="set-store-collection" data-collection="${escapeHtml(collection.name)}">${escapeHtml(collection.name)}<span class="store-collection-count">${collection.count}</span></button>`).join("");
  const hasFilters = Boolean(activeCollection || state.storeQuery.trim() || state.storeKind !== "all");
  return `<div class="store-toolbar">
      ${store.collections.length ? `<div class="store-collections" aria-label="Store collections">${collectionChips}</div>` : ""}
      <div class="store-toolbar-row">
        <form class="global-search store-search">${icon("search")}<input id="store-search-input" data-live="storeQuery" type="search" value="${escapeHtml(state.storeQuery)}" placeholder="Search ${escapeHtml(store.name)}" aria-label="Search this store" autocomplete="off" /></form>
        ${kinds.size > 1 ? `<div class="segmented"><button class="segment ${state.storeKind === "all" ? "active" : ""}" data-action="set-store-kind" data-kind="all">All</button>${kinds.has("service") ? `<button class="segment ${state.storeKind === "service" ? "active" : ""}" data-action="set-store-kind" data-kind="service">Services</button>` : ""}${kinds.has("product") ? `<button class="segment ${state.storeKind === "product" ? "active" : ""}" data-action="set-store-kind" data-kind="product">Products</button>` : ""}${kinds.has("ticket") ? `<button class="segment ${state.storeKind === "ticket" ? "active" : ""}" data-action="set-store-kind" data-kind="ticket">Tickets</button>` : ""}</div>` : ""}
      </div>
    </div>
    <div class="section-header" style="margin-top: 12px"><span class="result-count">${plural(filtered.length, "listing")}${activeCollection ? ` in ${escapeHtml(activeCollection.name)}` : ""}</span>${hasFilters ? `<button class="text-button" data-action="clear-store-filters">Clear filters</button>` : ""}</div>
    ${filtered.length ? `<div class="listing-grid">${filtered.map(listingCard).join("")}</div>` : `<div class="empty-state"><div class="empty-shape">${icon("search-sad", 30)}</div><h3>Nothing matches in this store.</h3><p class="muted">Try another collection or clear your search.</p><button class="ghost-button" data-action="clear-store-filters">Clear filters</button></div>`}`;
}

function storeReviewsTab(store) {
  const reviewRows = (store.reviewsSample || []).map((review) => {
    const listing = getListing(review.listingId);
    const stars = Math.min(5, Math.max(0, Math.round(Number(review.rating)) || 0));
    return `<article class="store-review"><div class="store-review-top"><strong>${escapeHtml(review.author)}</strong><span class="store-review-stars" aria-label="${stars} out of 5 stars">${"★".repeat(stars)}${"☆".repeat(5 - stars)}</span></div><p>“${escapeHtml(review.text)}”</p>${listing ? `<button type="button" class="store-review-listing" data-action="open-listing" data-id="${listing.id}"><span aria-hidden="true">${emojiHtml(listing.emoji)}</span> ${escapeHtml(listing.title)} ${icon("chevron-right", 14)}</button>` : ""}</article>`;
  }).join("");
  return `<div class="store-reviews">
    <div class="store-review-summary"><div class="store-review-score">${escapeHtml(store.rating)}</div><div><div class="store-review-stars large">★★★★★</div><p class="muted small" style="margin:4px 0 0">${escapeHtml(store.reviews)} reviews · every review is tied to a completed booking or pickup</p></div></div>
    <div class="store-review-list">${reviewRows}</div>
  </div>`;
}

function storeAboutTab(store, seller) {
  const otherStores = storesForSeller(seller.id).filter((entry) => entry.id !== store.id);
  return `<div class="store-about">
    <div>
      <div class="detail-block"><h3>About this store</h3><p class="lede" style="margin:0">${escapeHtml(store.about)}</p></div>
      <div class="detail-block"><h3>Store policies</h3>
        <div class="info-row"><span class="trust-icon">${icon("calendar")}</span><div><strong>Cancellations & returns</strong><span>${escapeHtml(store.policies.cancellation)}</span></div></div>
        <div class="info-row"><span class="trust-icon">${icon("bag")}</span><div><strong>Pickup & delivery</strong><span>${escapeHtml(store.policies.pickup)}</span></div></div>
        <div class="info-row"><span class="trust-icon">${icon("sun")}</span><div><strong>Hours</strong><span>${escapeHtml(store.policies.hours)}</span></div></div>
        ${seller.response ? `<div class="info-row"><span class="trust-icon">${icon("chat")}</span><div><strong>Response time</strong><span>Usually replies in ${escapeHtml(seller.response)}</span></div></div>` : ""}
        <div class="trust-note">Keep payments and messages in the app. Store policies are set by the student seller and shown again before checkout.</div>
      </div>
    </div>
    <aside class="store-about-side">
      <div class="seller-card"><div class="seller-card-main">${personMark("div", "seller-avatar", seller.initials, seller.id)}<div><div class="small muted">Run by</div><div class="seller-name">${escapeHtml(seller.name)} ${identityMark(seller)}</div><div class="seller-sub">${escapeHtml(seller.campus)}</div></div></div><button class="text-button" data-action="open-seller" data-id="${seller.id}">Profile ${icon("arrow")}</button></div>
      ${otherStores.length ? `<div class="store-about-more"><h3>More stores by ${escapeHtml(firstName(seller.name))}</h3><div class="store-grid store-grid-compact">${otherStores.map(storeCard).join("")}</div></div>` : ""}
    </aside>
  </div>`;
}

function storeView(store) {
  if (!store) return storesView();
  const seller = getSeller(store.sellerId);
  const listings = storeListings(store);
  const tabs = [
    { id: "shop", label: `Shop (${listings.length})` },
    ...(store.reviewsSample ? [{ id: "reviews", label: "Reviews" }] : []),
    { id: "about", label: "About" }
  ];
  const tabContent = state.storeTab === "reviews" ? storeReviewsTab(store) : state.storeTab === "about" ? storeAboutTab(store, seller) : storeShopTab(store, listings);
  const backLabel = state.storeReturn === "housing" ? "Housing" : "Stores";
  return `<div class="page-top-row"><button class="back-button" data-action="back-from-store">${icon("chevron-left")} Back to ${backLabel}</button><button class="ghost-button" data-action="share" data-path="store/${store.id}">${icon("share")} Share store</button></div>
    <section class="store-hero">
      <div class="${storeBannerClass(store, "store-hero-banner")}">${storeBannerContents(store, `<span class="store-hero-previews" aria-hidden="true">${storePreviewEmojis(store, 4)}</span>`)}</div>
      <div class="store-hero-body">
        <div class="store-hero-logo ${accentClass(store.accent)}" aria-hidden="true">${emojiHtml(store.emoji)}</div>
        <div class="store-hero-info">
          <div class="store-hero-kicker">${identityPill(seller)}<span>${escapeHtml(store.handle)}</span></div>
          <h1>${escapeHtml(store.name)}</h1>
          <p class="store-hero-tagline">${escapeHtml(store.tagline)}</p>
          <button type="button" class="store-owner-link" data-action="open-seller" data-id="${seller.id}">${personMark("span", "mini-avatar", seller.initials, seller.id)}<span>Run by <strong>${escapeHtml(seller.name)}</strong></span>${identityMark(seller)}</button>
          ${seller.response ? `<div class="seller-stats"><span>Replies in <strong>${escapeHtml(seller.response)}</strong></span></div>` : ""}
        </div>
        <div class="store-hero-actions">
          <button type="button" class="ghost-button" data-action="message-store" data-id="${store.id}">${icon("chat")} Message</button>
        </div>
      </div>
    </section>
    ${store.announcement ? `<div class="store-announcement"><span class="trust-icon">${icon("bell")}</span><span>${escapeHtml(store.announcement)}</span></div>` : ""}
    <div class="seller-tabs store-tabs" role="tablist">${tabs.map((tab) => `<button type="button" role="tab" class="seller-tab ${state.storeTab === tab.id ? "active" : ""}" aria-selected="${state.storeTab === tab.id}" data-action="set-store-tab" data-tab="${tab.id}">${tab.label}</button>`).join("")}</div>
    ${tabContent}`;
}

function storeMatchesQuery(store, query) {
  return matchesSearch(query, store.name, store.handle, store.tagline, getSeller(store.sellerId).name, ...store.collections.map((collection) => collection.name), ...storeListings(store).flatMap((listing) => [listing.title, listing.category]));
}

function storesView() {
  const storeCategoryNames = new Set(data.stores.flatMap(storeCategories));
  const filters = [
    { id: "All", label: "All stores", icon: "grid", dot: "cobalt" },
    { id: "service", label: "Services", icon: "calendar", dot: "sky" },
    { id: "product", label: "Products", icon: "bag", dot: "butter" },
    ...data.categories.filter((category) => storeCategoryNames.has(category.name)).map((category) => ({ id: category.name, label: category.name, icon: category.icon, dot: category.dot }))
  ];
  const activeFilter = state.storesFilter;
  const filtered = data.stores.filter((store) => {
    const matchesFilter = activeFilter === "All"
      || (activeFilter === "service" || activeFilter === "product" ? storeKinds(store).has(activeFilter)
        : storeCategories(store).includes(activeFilter));
    return matchesFilter && storeMatchesQuery(store, state.storesQuery);
  }).sort((a, b) => (b.followers || 0) - (a.followers || 0));
  return `<div class="browse-header"><div><div class="eyebrow">Stores</div><h1>Shop by student store.</h1></div></div>
    <div class="browse-filters">
      <form class="global-search browse-page-search">${icon("search")}<input id="stores-search-input" data-live="storesQuery" type="search" value="${escapeHtml(state.storesQuery)}" placeholder="Search stores, sellers or what they sell" aria-label="Search stores" autocomplete="off" /></form>
      <div class="filter-bar">${filters.map((filter) => `<button type="button" class="category-chip ${activeFilter === filter.id ? "active" : ""}" data-action="set-stores-filter" data-filter="${escapeHtml(filter.id)}"><span class="category-chip-icon ${filter.dot}" aria-hidden="true">${icon(filter.icon, 22)}</span>${escapeHtml(filter.label)}</button>`).join("")}</div>
    </div>
    <div class="section-header" style="margin-top: 12px"><span class="result-count">${plural(filtered.length, "store")} · SDSU</span></div>
    ${filtered.length ? `<div class="store-grid">${filtered.map(storeCard).join("")}</div>` : `<div class="empty-state"><div class="empty-shape">${icon("search-sad", 30)}</div><h3>No stores match yet.</h3><p class="muted">Try another filter or search for something else.</p><button class="ghost-button" data-action="clear-stores-filters">Clear filters</button></div>`}`;
}

/* ---------- Job Board and Housing ---------- */

function contentBoardCard(item, action, { picture = true } = {}) {
  const figure = `<span class="board-card-emoji" aria-hidden="true">${emojiHtml(item.emoji)}</span>`;
  const visual = picture
    ? framedMedia("span", `board-card-visual ${accentClass(item.accent)}`, item.title, figure, { image: item.image || "" })
    : "";
  const face = `${visual}
      <span class="board-card-body">
        <span class="board-card-kicker">${escapeHtml(item.kicker)}</span>
        <span class="board-card-title">${escapeHtml(item.title)}</span>
        <span class="board-card-meta">${escapeHtml(item.meta)}</span>
        <span class="board-card-price">${escapeHtml(item.price)}</span>
      </span>`;
  return `<article class="board-card"><button type="button" class="board-card-button" data-action="${action}" data-id="${item.id}">${face}</button></article>`;
}

function boardInquiryDetail(kind, item) {
  const job = kind === "job";
  const backLabel = job ? "Job Board" : "Housing";
  const backButton = (content, className) => `<button class="${className}" data-action="close-board-item">${content}</button>`;
  const facts = item.facts.map(([label, value]) => `<div class="info-row info-row-line"><span class="trust-icon">${icon("check")}</span><strong>${escapeHtml(label)} · ${escapeHtml(value)}</strong></div>`).join("");
  const messageAction = item.mine
    ? `<p class="muted" style="margin: 23px 0 12px">You posted this. Students who write to you about it show up in your Inbox. It comes off the board by itself after 60 days.</p><div class="detail-actions"><button class="primary-button" data-action="edit-board-post" data-kind="${kind}" data-id="${item.id}">Edit</button><button class="danger-button" data-action="delete-board-post" data-kind="${kind}" data-id="${item.id}">${icon("trash")} Delete</button></div>`
    : `<div class="detail-actions"><button class="primary-button" data-action="message-board-item" data-id="${item.id}">${icon("chat")} Message ${escapeHtml(firstName(item.poster))}</button></div>`;
  const others = (job ? data.jobs : data.housing).filter((entry) => entry.id !== item.id).slice(0, 8);
  const more = others.length
    ? `<section class="section section-home-shelf"><div class="section-header section-header-shelf"><h2>${job ? "More jobs" : "More places"}</h2>${backButton(`Back to ${backLabel} ${icon("arrow")}`, "text-button")}</div><div class="home-scroll-row listing-scroll-row">${others.map((entry) => contentBoardCard(entry, job ? "open-job" : "open-housing", { picture: !job })).join("")}</div></section>`
    : "";
  return `<div class="page-top-row">${backButton(`${icon("chevron-left")} Back to ${backLabel}`, "back-button")}<div class="button-row"><button class="ghost-button" data-action="share" data-path="${kind}/${item.id}">${icon("share")} Share</button></div></div>
    <div class="${job ? "detail-layout detail-layout-text" : "detail-layout"}">${job ? "" : `<div class="detail-gallery">${framedMedia("div", `detail-visual ${accentClass(item.accent)}`, item.title, `<span class="detail-figure" aria-hidden="true">${emojiHtml(item.emoji)}</span>`, { image: item.image || "" })}</div>`}
      <div class="detail-copy"><div class="eyebrow">${escapeHtml(item.kicker)} · ${job ? "Job" : "Housing"}</div><h1>${escapeHtml(item.title)}</h1><span class="price">${escapeHtml(item.price)}</span>
        ${messageAction}
        <div class="seller-card"><div class="seller-card-main">${personMark("div", "seller-avatar", item.initials, item.posterId)}<div><div class="small muted">${item.mine ? "Posted by you" : job ? "Hiring contact" : "Posted by"}</div><div class="seller-name">${escapeHtml(item.poster)}</div><div class="seller-sub">${studentVerifiedPill()}</div></div></div></div>
        <div class="detail-block board-role"><div class="board-description"><h3>Description</h3><p>${escapeHtml(item.summary)}</p></div><div class="board-facts"><h3>${job ? "The role" : "The place"}</h3>${facts}<div class="trust-note">Keep the conversation in the app. ${job ? "Pay and the schedule get confirmed in messages." : "Rent, dates, and a tour get confirmed in messages."}</div></div></div>
      </div>
    </div>
    ${more}`;
}

function jobPostForm(job) {
  const editing = Boolean(job);
  return `<form class="form-card job-post-form" data-form="${editing ? "edit-job" : "post-job"}"${editing ? ` data-id="${escapeHtml(job.id)}"` : ""}>
    <div class="eyebrow">${editing ? "Edit job" : "Post a job"}</div>
    <h3>${editing ? "Update this job." : "Put a job on the board."}</h3>
    <p class="muted small">Other SDSU students can see it and message you. It stays up for 60 days, or until you delete it.</p>
    <div class="form-grid">
      <div class="field"><label for="job-title">Job title</label><input id="job-title" name="title" required maxlength="60" placeholder="e.g. Move-in helper" value="${escapeHtml(job?.title || "")}" /></div>
      <div class="field"><label for="job-where">Where</label><input id="job-where" name="where" required maxlength="60" placeholder="e.g. Tenochca" value="${escapeHtml(job?.kicker || "")}" /></div>
      <div class="field"><label for="job-schedule">Schedule</label><input id="job-schedule" name="schedule" required maxlength="60" placeholder="e.g. Saturday morning" value="${escapeHtml(job?.meta || "")}" /></div>
      <div class="field"><label for="job-pay">Pay</label><input id="job-pay" name="pay" required maxlength="24" placeholder="e.g. $20/hr" value="${escapeHtml(job?.price || "")}" /></div>
      <div class="field full"><label for="job-summary">What the job is</label><textarea id="job-summary" name="summary" required maxlength="240" placeholder="What should a student know before they take it?">${escapeHtml(job?.summary || "")}</textarea></div>
    </div>
    <div class="button-row" style="margin-top: 16px"><button class="primary-button" type="submit">${editing ? "Save changes" : `Post job ${icon("arrow")}`}</button><button class="ghost-button" type="button" data-action="${editing ? "cancel-board-edit" : "toggle-job-form"}">Cancel</button></div>
  </form>`;
}

function jobScheduleLabel(job) {
  const schedule = (job.facts || []).find(([label]) => label === "Schedule");
  const pretty = String(schedule ? schedule[1] : "")
    .replace(/seasonal part time/i, "Seasonal part-time")
    .replace(/full time/i, "Full-time")
    .replace(/part time/i, "Part-time");
  return [job.kicker, pretty].filter(Boolean).join(" · ");
}

function jobPayParts(price) {
  const match = String(price).match(/^(.*?)(\/hr|\/yr)$/i);
  if (!match) return { amount: price, unit: "" };
  return { amount: match[1], unit: match[2].toLowerCase() === "/hr" ? "/ hr" : "/ yr" };
}

function campusJobCard(job) {
  const { amount, unit } = jobPayParts(job.price);
  const employer = job.logo
    ? `<img class="job-row-logo" src="${escapeHtml(job.logo)}" alt="${escapeHtml(job.meta)}" />`
    : escapeHtml(job.meta);
  const pay = job.price
    ? `<span class="job-row-pay">${escapeHtml(amount)}${unit ? `<span class="job-row-unit"> ${escapeHtml(unit)}</span>` : ""}</span>`
    : "";
  return `<article class="job-row"><button type="button" class="job-row-button" data-action="open-campus-job" data-id="${job.id}">
      <span class="job-row-top"><span class="job-row-employer">${employer}</span><span class="job-row-aside">${escapeHtml(jobScheduleLabel(job))}</span></span>
      <span class="job-row-title">${escapeHtml(job.title)}</span>
      <span class="job-row-foot">${pay}<span class="job-row-view">View job</span></span>
    </button></article>`;
}

function campusJobSection(jobs = data.campusJobs, title = "SDSU jobs") {
  if (!jobs.length) return "";
  return `<section class="section section-home-shelf" id="sdsu-jobs"><div class="section-header section-header-shelf"><h2>${escapeHtml(title)}</h2></div><div class="job-list">${jobs.map(campusJobCard).join("")}</div></section>`;
}

function campusJobDetail(job) {
  const facts = (job.facts || []).map(([label, value]) => `<div class="info-row info-row-line"><span class="trust-icon">${icon("check")}</span><strong>${escapeHtml(label)} · ${escapeHtml(value)}</strong></div>`).join("");
  const others = data.campusJobs.filter((entry) => entry.id !== job.id).slice(0, 8);
  const more = others.length
    ? `<section class="section section-home-shelf"><div class="section-header section-header-shelf"><h2>More SDSU jobs</h2><button class="text-button" data-action="close-board-item">Back to Job Board ${icon("arrow")}</button></div><div class="job-list">${others.map(campusJobCard).join("")}</div></section>`
    : "";
  return `<div class="page-top-row"><button class="back-button" data-action="close-board-item">${icon("chevron-left")} Back to Job Board</button><div class="button-row"><button class="ghost-button" data-action="share" data-path="campus-job/${job.id}">${icon("share")} Share</button></div></div>
    <div class="detail-layout detail-layout-text">
      <div class="detail-copy"><div class="eyebrow">${escapeHtml(job.kicker)} · Campus job</div><h1>${escapeHtml(job.title)}</h1>${job.price ? `<span class="price">${escapeHtml(job.price)}</span>` : ""}
        <div class="detail-actions"><a class="primary-button" href="${escapeHtml(job.website)}" target="_blank" rel="noopener noreferrer">${escapeHtml(job.websiteLabel || "Apply on employer site")} ${icon("arrow")}</a></div>
        <div class="detail-block board-role"><div class="board-description"><h3>Description</h3><p>${escapeHtml(job.summary)}</p></div><div class="board-facts"><h3>The role</h3>${facts}<div class="trust-note">You apply with ${escapeHtml(job.meta)}. This is not a student post, so there is no Campus Connect inbox for it.</div></div></div>
      </div>
    </div>
    ${more}`;
}

function jobBoardView() {
  const selected = data.jobs.find((job) => job.id === state.selectedJobId);
  if (selected && state.editingBoardPostId === selected.id) {
    return `<div class="page-top-row"><button class="back-button" data-action="cancel-board-edit">${icon("chevron-left")} Back to job</button></div>${jobPostForm(selected)}`;
  }
  if (selected) return boardInquiryDetail("job", selected);
  const campusJob = data.campusJobs.find((job) => job.id === state.selectedCampusJobId);
  if (campusJob) return campusJobDetail(campusJob);

  const q = state.jobQuery;
  const campusJobs = data.campusJobs.filter((job) => matchesSearch(q, job.title, job.kicker, job.meta, job.summary, job.price));
  const jobs = data.jobs.filter((job) => matchesSearch(q, job.title, job.kicker, job.meta, job.summary, job.poster, job.price));
  const anyJobs = data.campusJobs.length || data.jobs.length;
  const anyMatch = campusJobs.length || jobs.length;
  const exploreJobs = data.campusJobs.length
    ? `<button class="ghost-button" data-action="explore-campus-jobs">Explore SDSU jobs</button>`
    : `<button class="ghost-button" data-view="book">Explore services</button>`;
  const studentGrid = jobs.length
    ? `<div class="board-grid">${jobs.map((job) => contentBoardCard(job, "open-job", { picture: false })).join("")}</div>`
    : data.jobs.length
      ? `<div class="empty-state"><div class="empty-shape">${icon("search-sad", 30)}</div><h3>No student posts match that.</h3><p class="muted">Try a role, a workplace, or part of the pay.</p></div>`
      : `<div class="empty-state"><div class="empty-shape">${icon("search-sad", 30)}</div><h3>No student jobs posted yet.</h3><p class="muted">Know of one? Post it and other students can message you.</p><div class="button-row">${exploreJobs}<button class="primary-button" data-action="toggle-job-form">Post a job ${icon("plus")}</button></div></div>`;
  const emptySearch = anyJobs && !anyMatch
    ? `<div class="empty-state"><div class="empty-shape">${icon("search-sad", 30)}</div><h3>No jobs match that.</h3><p class="muted">Try a role, a workplace, or part of the pay.</p></div>`
    : "";

  return `<div class="browse-header"><div><div class="eyebrow">Campus work</div><h1>Job Board</h1></div><button class="primary-button" data-action="toggle-job-form">${state.jobFormOpen ? "Close" : `Post a job ${icon("plus")}`}</button></div>
    <form class="global-search browse-page-search">${icon("search")}<input id="job-search-input" data-live="jobQuery" type="search" value="${escapeHtml(state.jobQuery)}" placeholder="Search jobs" aria-label="Search jobs" autocomplete="off" /></form>
    ${state.jobFormOpen ? jobPostForm() : ""}
    ${emptySearch}
    ${emptySearch ? "" : campusJobSection(campusJobs, "SDSU jobs")}
    ${emptySearch ? "" : `<section class="section section-home-shelf"><div class="section-header section-header-shelf"><h2>Posted by students</h2></div>${studentGrid}</section>`}`;
}

function housingPostForm(home) {
  const editing = Boolean(home);
  return `<form class="form-card job-post-form" data-form="${editing ? "edit-housing" : "post-housing"}"${editing ? ` data-id="${escapeHtml(home.id)}"` : ""}>
    <div class="eyebrow">${editing ? "Edit place" : "Post a place"}</div>
    <h3>${editing ? "Update this room or sublease." : "Put a room or sublease on the board."}</h3>
    <p class="muted small">Other SDSU students can see it and message you. It stays up for 60 days, or until you delete it.</p>
    <div class="form-grid">
      <div class="field"><label for="housing-title">What's available</label><input id="housing-title" name="title" required maxlength="60" placeholder="e.g. Private room in a 3-bedroom" value="${escapeHtml(home?.title || "")}" /></div>
      <div class="field"><label for="housing-place">Neighborhood</label><input id="housing-place" name="place" required maxlength="60" placeholder="e.g. College Area" value="${escapeHtml(home?.kicker || "")}" /></div>
      <div class="field"><label for="housing-dates">Dates</label><input id="housing-dates" name="dates" required maxlength="60" placeholder="e.g. Jan–May" value="${escapeHtml(home?.meta || "")}" /></div>
      <div class="field"><label for="housing-rent">Rent</label><input id="housing-rent" name="rent" required maxlength="24" placeholder="e.g. $900/mo" value="${escapeHtml(home?.price || "")}" /></div>
      <div class="field full"><label for="housing-summary">Details</label><textarea id="housing-summary" name="summary" required maxlength="240" placeholder="Furnished? Roommates? How far from campus?">${escapeHtml(home?.summary || "")}</textarea></div>
      <div class="field full housing-photo-field">
        <label for="housing-photo">Photo</label>
        <span class="field-note">Add a photo of the place. Students see it on the board.</span>
        ${state.housingPhotoUrl ? `<img class="housing-photo-preview" src="${escapeHtml(state.housingPhotoUrl)}" alt="Photo of the place" />` : ""}
        <input id="housing-photo" type="file" accept="image/*" ${state.housingPhotoUploading ? "disabled" : ""} />
        <div class="button-row">
          <span class="small muted">${state.housingPhotoUploading ? "Uploading photo…" : state.housingPhotoUrl ? "Photo added." : "Optional. JPG, PNG, or WebP."}</span>
          ${state.housingPhotoUrl ? `<button class="ghost-button" type="button" data-action="remove-housing-photo">Remove photo</button>` : ""}
        </div>
      </div>
    </div>
    <div class="button-row" style="margin-top: 16px"><button class="primary-button" type="submit">${editing ? "Save changes" : `Post place ${icon("arrow")}`}</button><button class="ghost-button" type="button" data-action="${editing ? "cancel-board-edit" : "toggle-housing-form"}">Cancel</button></div>
  </form>`;
}

function realEstateAgentCard(agent) {
  return `<article class="listing-card">
    <button type="button" class="listing-card-button" data-action="open-agent" data-id="${escapeHtml(agent.id)}">
      ${framedMedia("div", `listing-visual ${accentClass(agent.accent)}`, agent.name, "", { after: `<span class="agent-badge">${icon("home", 13)} Licensed agent</span>` })}
      <div class="listing-body">
        <div class="listing-title">${escapeHtml(agent.name)}</div>
        <div class="listing-meta-line muted small">${escapeHtml(shortCardText(agent.summary))}</div>
        <div class="seller-line">${personMark("span", "mini-avatar", agent.initials, agent.id)}<span class="seller-name">${escapeHtml(agent.brokerage)}</span></div>
        <div class="listing-meta"><span class="muted small">${escapeHtml(agent.focus)}</span></div>
      </div>
    </button>
  </article>`;
}

function apartmentSection(buildings = data.apartments, title = "Nearby apartment buildings") {
  if (!buildings.length) return "";
  return `<section class="section section-home-shelf"><div class="section-header section-header-shelf"><h2>${title}</h2></div><div class="home-scroll-row listing-scroll-row">${buildings.map((building) => contentBoardCard(building, "open-apartment")).join("")}</div></section>`;
}

function apartmentDetail(building) {
  const facts = building.facts.map(([label, value]) => `<div class="info-row info-row-line"><span class="trust-icon">${icon("check")}</span><strong>${escapeHtml(label)} · ${escapeHtml(value)}</strong></div>`).join("");
  const others = data.apartments.filter((entry) => entry.id !== building.id);
  const more = others.length
    ? `<section class="section section-home-shelf"><div class="section-header section-header-shelf"><h2>More buildings</h2><button class="text-button" data-action="close-board-item">Back to Housing ${icon("arrow")}</button></div><div class="home-scroll-row listing-scroll-row">${others.map((entry) => contentBoardCard(entry, "open-apartment")).join("")}</div></section>`
    : "";
  return `<div class="page-top-row"><button class="back-button" data-action="close-board-item">${icon("chevron-left")} Back to Housing</button><div class="button-row"><button class="ghost-button" data-action="share" data-path="apartment/${building.id}">${icon("share")} Share</button></div></div>
    <div class="detail-layout"><div class="detail-gallery">${framedMedia("div", `detail-visual ${accentClass(building.accent)}`, building.title, `<span class="detail-figure" aria-hidden="true">${emojiHtml(building.emoji)}</span>`)}</div>
      <div class="detail-copy"><div class="eyebrow">${escapeHtml(building.kicker)} · Apartment building</div><h1>${escapeHtml(building.title)}</h1><span class="price">${escapeHtml(building.price)}</span>
        <div class="detail-block board-role"><div class="board-description"><h3>Description</h3><p>${escapeHtml(building.summary)}</p></div><div class="board-facts"><h3>The building</h3>${facts}<div class="trust-note">Leasing is with the building. Student subleases are in Posted by students.</div></div></div>
      </div>
    </div>
    ${more}`;
}

function realEstateAgentSection(agents = data.agents, title = "Real estate agents") {
  if (!agents.length) return "";
  return `<section class="section section-home-shelf section-browse-shelf"><div class="section-header section-header-shelf"><h2>${title}</h2></div><div class="home-scroll-row listing-scroll-row">${agents.map(realEstateAgentCard).join("")}</div></section>`;
}

function agentInquiryDetail(agent) {
  const facts = [["Focus", agent.focus], ["Brokerage", agent.brokerage]]
    .map(([label, value]) => `<div class="info-row info-row-line"><span class="trust-icon">${icon("check")}</span><strong>${escapeHtml(label)} · ${escapeHtml(value)}</strong></div>`).join("");
  const others = data.agents.filter((entry) => entry.id !== agent.id);
  return `<div class="page-top-row"><button class="back-button" data-action="close-board-item">${icon("chevron-left")} Back to Housing</button><div class="button-row"><button class="ghost-button" data-action="share" data-path="agent/${agent.id}">${icon("share")} Share</button></div></div>
    <div class="detail-layout"><div class="detail-gallery">${framedMedia("div", `detail-visual ${accentClass(agent.accent)}`, agent.name, "", { after: `<span class="agent-badge agent-badge-detail">${icon("home", 13)} Licensed agent</span>` })}</div>
      <div class="detail-copy"><div class="eyebrow">${escapeHtml(agent.brokerage)} · Agent</div><h1>${escapeHtml(agent.name)}</h1>
        <div class="detail-actions"><a class="primary-button" href="${escapeHtml(agent.website)}" target="_blank" rel="noopener noreferrer">Visit site ${icon("arrow")}</a></div>
        <div class="seller-card"><div class="seller-card-main">${personMark("div", "seller-avatar", agent.initials, agent.id)}<div><div class="small muted">Real estate agent</div><div class="seller-name">${escapeHtml(agent.name)}</div><div class="seller-sub">${escapeHtml(agent.brokerage)}</div></div></div></div>
        <div class="detail-block board-role"><div class="board-description"><h3>Description</h3><p>${escapeHtml(agent.summary)}</p></div><div class="board-facts"><h3>How they help</h3>${facts}<div class="trust-note">Agents are not students and are not on Campus Connect. You contact them through their own site.</div></div></div>
      </div>
    </div>
    ${realEstateAgentSection(others, "More agents")}`;
}

function housingView() {
  const homes = data.housing;
  const selected = homes.find((home) => home.id === state.selectedHousingId);
  if (selected && state.editingBoardPostId === selected.id) {
    return `<div class="page-top-row"><button class="back-button" data-action="cancel-board-edit">${icon("chevron-left")} Back to place</button></div>${housingPostForm(selected)}`;
  }
  if (selected) return boardInquiryDetail("housing", selected);
  const agent = data.agents.find((entry) => entry.id === state.selectedAgentId);
  if (agent) return agentInquiryDetail(agent);
  const building = data.apartments.find((entry) => entry.id === state.selectedApartmentId);
  if (building) return apartmentDetail(building);
  return `<div class="browse-header"><div><div class="eyebrow">Near SDSU</div><h1>Housing & subleases</h1></div><button class="primary-button" data-action="toggle-housing-form">${state.housingFormOpen ? "Close" : "Post a place"} ${state.housingFormOpen ? "" : icon("plus")}</button></div>
    ${state.housingFormOpen ? housingPostForm() : ""}
    ${realEstateAgentSection()}
    ${apartmentSection()}
    <section class="section section-home-shelf"><div class="section-header section-header-shelf"><h2>Posted by students</h2></div>${homes.length
      ? `<div class="board-grid">${homes.map((home) => contentBoardCard(home, "open-housing")).join("")}</div>`
      : `<div class="empty-state"><div class="empty-shape">${icon("search-sad", 30)}</div><h3>No rooms or subleases posted yet.</h3><p class="muted">Have a room to fill? Post it and other students can message you.</p></div>`}</section>`;
}

/* ---------- Tickets ---------- */

function ticketPostLine(post) {
  if (post.kind === "resell") return `Reselling a ${post.event} ticket for $${post.price}`;
  return `Looking for a ticket for ${post.event}`;
}

function ticketPostForm(kind) {
  if (kind === "resell") {
    return `<form class="ticket-post-form" data-form="post-ticket" data-kind="resell">
      <div class="field"><label for="ticket-event">Event</label><input id="ticket-event" name="event" required maxlength="60" placeholder="e.g. Boise State" /></div>
      <div class="field"><label for="ticket-price">Price</label><input id="ticket-price" name="price" required maxlength="8" inputmode="decimal" placeholder="25" /></div>
      <div class="button-row"><button class="primary-button" type="submit">Post</button><button class="ghost-button" type="button" data-action="close-ticket-post">Cancel</button></div>
    </form>`;
  }
  return `<form class="ticket-post-form" data-form="post-ticket" data-kind="request">
    <div class="field"><label for="ticket-event">Event</label><input id="ticket-event" name="event" required maxlength="60" placeholder="e.g. Open Air concert" /></div>
    <div class="button-row"><button class="primary-button" type="submit">Post</button><button class="ghost-button" type="button" data-action="close-ticket-post">Cancel</button></div>
  </form>`;
}

/** Someone else's post has a button that opens a private conversation in the Inbox. Your own has one that deletes it. */
function ticketBubble(post) {
  const button = post.mine
    ? `<button type="button" class="ticket-dm-button" data-action="delete-board-post" data-kind="ticket" data-id="${escapeHtml(post.id)}" aria-label="Delete your post">${icon("trash", 15)}</button>`
    : `<button type="button" class="ticket-dm-button" data-action="message-board-item" data-id="${escapeHtml(post.id)}" aria-label="Message ${escapeHtml(post.name)}">${icon("send", 15)}</button>`;
  return `<div class="message ${post.mine ? "me" : "them"} ticket-post">
    <span class="ticket-post-copy"><span class="ticket-post-name">${escapeHtml(post.name)}</span><span>${escapeHtml(ticketPostLine(post))}</span></span>
    ${button}
  </div>`;
}

function ticketChat() {
  const kind = state.ticketPostKind;
  const posts = data.ticketPosts.filter((post) => matchesSearch(state.ticketQuery, post.name, ticketPostLine(post)));
  const bubbles = posts.length ? posts.map(ticketBubble).join("") : `<p class="muted small">${state.ticketQuery.trim() ? "No posts match that." : "No posts yet."}</p>`;
  return `<section class="chat-panel ticket-chat">
    <div class="chat-header ticket-chat-header">
      <div class="ticket-chat-top">
        <div class="chat-person"><span class="ticket-chat-mark">${icon("ticket", 22)}</span><strong>Ticket chat</strong></div>
        <div class="button-row ticket-post-actions"><button type="button" class="ghost-button ticket-post-button ${kind === "resell" ? "is-open" : ""}" data-action="open-ticket-post" data-kind="resell">Resell</button><button type="button" class="ghost-button ticket-post-button ${kind === "request" ? "is-open" : ""}" data-action="open-ticket-post" data-kind="request">Request</button></div>
      </div>
      <form class="global-search ticket-chat-search">${icon("search")}<input id="ticket-search-input" data-live="ticketQuery" type="search" value="${escapeHtml(state.ticketQuery)}" placeholder="Search tickets" aria-label="Search tickets" autocomplete="off" /></form>
    </div>
    ${kind ? ticketPostForm(kind) : ""}
    <div class="chat-messages">${bubbles}</div>
  </section>`;
}

function ticketsView() {
  const storeTickets = allListings().filter((listing) => listing.kind === "ticket" && listing.quantityAvailable > 0);
  const cards = storeTickets.length ? storeTickets.map(listingCard).join("") : `<p class="muted">No tickets are on sale right now.</p>`;
  const mine = placedOrders().filter((order) => order.kind === "ticket");
  const owned = mine.length
    ? `<section class="section"><div class="section-header"><h2>Your tickets</h2></div><div class="activity-list">${mine.map((order) => {
      const listing = getListing(order.listingId);
      return `<button class="activity-row" data-action="open-order" data-id="${order.id}"><span class="activity-main"><span class="activity-thumb ${accentClass(listing?.accent, "coral")}">${emojiHtml(listing?.emoji, "🎟️")}</span><span><span class="activity-title">${escapeHtml(listing?.title || "Ticket")}</span><span class="activity-sub">${escapeHtml([ticketState(order) === "valid" ? "Show QR code" : TICKET_STATE[ticketState(order)].label, order.ticketCode].filter(Boolean).join(" · "))}</span></span></span>${icon("chevron-right")}</button>`;
    }).join("")}</div></section>`
    : "";
  return `<div class="tickets-layout">
    <div class="tickets-main">
      <div class="browse-header"><div><div class="eyebrow">On campus stores</div><h1>Tickets</h1></div></div>
      <div class="board-grid">${cards}</div>
      ${owned}
    </div>
    ${ticketChat()}
  </div>`;
}

/* ---------- Inbox ---------- */

function inboxView() {
  const header = `<div class="page-top-row"><div><div class="eyebrow">Keep it on-platform</div><h1 style="margin-bottom: 6px">Inbox</h1></div><div class="button-row"><button class="primary-button" data-action="open-new-message">New message</button><button class="ghost-button" data-action="open-help">${icon("chat")} Get help</button></div></div>`;
  const active = selectedConversation();
  if (!active) return `${header}<div class="empty-state"><div class="empty-shape">✉</div><h3>No messages yet.</h3><p class="muted">Start one with New message, or message a seller from any listing.</p><button class="primary-button" data-view="book">Find something to book ${icon("arrow")}</button></div>`;
  const rows = data.conversations.map((conversation) => `<button class="conversation-row ${conversation.id === active.id ? "active" : ""}" data-action="select-conversation" data-id="${conversation.id}">${personMark("span", "mini-avatar", conversation.initials, conversation.sellerId || conversation.name)}<span class="conversation-content"><span class="conversation-top"><span class="conversation-name">${escapeHtml(conversation.name)}</span><span class="conversation-time">${escapeHtml(conversationTime(conversation))}</span></span><span class="conversation-preview">${escapeHtml(conversationPreview(conversation))}</span></span>${conversation.unread ? `<span class="unread-dot" aria-label="Unread"></span>` : ""}</button>`).join("");
  return `${header}<div class="inbox-layout"><aside class="conversation-list"><div class="conversation-header"><h2>Messages</h2></div>${rows}</aside><section class="chat-panel"><div class="chat-header"><div class="chat-person">${personMark("span", "mini-avatar", active.initials, active.sellerId || active.name)}<div><strong>${escapeHtml(active.name)}</strong><span>${escapeHtml(active.context)}</span></div></div><div class="button-row"><button class="icon-button" data-action="open-report" aria-label="Report conversation">${icon("shield")}</button><button class="icon-button" data-action="open-help" aria-label="Get help">${icon("help")}</button></div></div><div class="chat-messages">${messageBubbles(active.messages, `This is the start of your conversation with ${active.name}.`)}</div><form class="chat-composer" data-form="send-message" data-id="${active.id}"><textarea name="message" placeholder="Write a message…" aria-label="Write a message" rows="1" maxlength="2000" required></textarea><button class="primary-button" type="submit" aria-label="Send message">${icon("arrow")}</button></form></section></div>`;
}

/* ---------- You and settings ---------- */

const SETTINGS_SECTIONS = [
  { id: "account", label: "Account", hint: "Name and campus", icon: "user" },
  { id: "notifications", label: "Notifications", hint: "Messages and orders", icon: "bell" },
  { id: "safety", label: "Safety", hint: "Help, reports and sign out", icon: "shield" }
];

const accountRow = (key, title, body) => settingsRow(data.account[key], title, body, "toggle-setting", key);

function settingsAccountPanel() {
  const name = data.account.displayName;
  return `<form class="settings-form" data-form="save-account">
    <div class="settings-identity">
      ${personMark("div", "seller-avatar", initialsOf(name), myId())}
      <div>
        <h2>${escapeHtml(name)}</h2>
        <p class="muted small">SDSU</p>
        ${studentVerifiedPill()}
      </div>
    </div>
    <div class="form-grid">
      <div class="field full"><label for="settings-name">Display name</label><input id="settings-name" name="displayName" required maxlength="48" value="${escapeHtml(name)}" /></div>
      <div class="field full"><label for="settings-email">Campus email</label><input id="settings-email" value="${escapeHtml(data.account.email)}" readonly /></div>
    </div>
    <p class="field-note">Your campus email comes from student verification.</p>
    <div class="button-row" style="margin-top: 16px"><button class="primary-button" type="submit">Save account ${icon("check")}</button></div>
  </form>`;
}

function settingsNotificationsPanel() {
  return `<div class="settings-group">
    <h2>What should reach you</h2>
    <p class="muted small">These switches are for the bell at the top of the page. Campus Connect always emails you about your orders, and about messages on a listing or an order, so nothing important is missed.</p>
    ${accountRow("notifyMessages", "Messages", "When someone writes to you or replies.")}
    ${accountRow("notifyOrders", "Orders and bookings", "Confirmations, pickup updates, cancellations and refunds.")}
  </div>`;
}

function settingsSafetyPanel() {
  return `<div class="settings-group">
    <div class="settings-safety">
      <h3>Safety</h3>
      <div class="button-row">
        <button type="button" class="ghost-button" data-action="open-help">${icon("help")} Get help</button>
        <button type="button" class="ghost-button" data-action="open-report">${icon("shield")} Report a concern</button>
      </div>
    </div>
    <div class="settings-signout">
      <div><strong>Sign out</strong><p class="muted small">You will go back to the sign-in screen.</p></div>
      <button type="button" class="danger-button" data-action="sign-out">${icon("logout")} Sign out</button>
    </div>
  </div>`;
}

function settingsView() {
  const section = SETTINGS_SECTIONS.find((item) => item.id === state.settingsSection) || SETTINGS_SECTIONS[0];
  const nav = SETTINGS_SECTIONS.map((item) => `<button type="button" class="settings-nav-item ${item.id === section.id ? "active" : ""}" data-action="set-settings-section" data-section="${item.id}"><span class="trust-icon">${icon(item.icon)}</span><span class="settings-nav-copy"><span class="settings-nav-label">${item.label}</span><span class="muted small">${item.hint}</span></span></button>`).join("");
  const panel = section.id === "notifications" ? settingsNotificationsPanel() : section.id === "safety" ? settingsSafetyPanel() : settingsAccountPanel();
  return `<div class="settings-page"><div class="page-top-row"><div><div class="eyebrow">Your account</div><h1 style="margin-bottom: 6px">Settings</h1></div><button class="ghost-button" data-view="you">${icon("chevron-left")} Back to You</button></div>
  <div class="settings-layout">
    <aside class="settings-nav" aria-label="Settings sections">${nav}</aside>
    <section class="settings-panel">${panel}</section>
  </div></div>`;
}

function youView() {
  const name = data.account.displayName;
  const unread = unreadCount(data.conversations);
  const orderRows = data.orders.map((order) => {
    const listing = getListing(order.listingId);
    return `<button class="activity-row" data-action="open-order" data-id="${order.id}"><span class="activity-main"><span class="activity-thumb ${accentClass(order.accent || listing?.accent, "lilac")}">${emojiHtml(order.emoji || listing?.emoji, "✦")}</span><span><span class="activity-title">${escapeHtml(order.title || listing?.title || "Campus Connect order")}</span><span class="activity-sub">${escapeHtml([buyerOrderStatus(order), buyerOrderWhen(order)].filter(Boolean).join(" · "))}</span></span></span>${icon("chevron-right")}</button>`;
  }).join("");
  return `<div class="page-top-row"><div><div class="eyebrow">Your campus activity</div><h1 style="margin-bottom: 6px">You</h1></div><button class="ghost-button" data-view="settings">${icon("settings")} Settings</button></div>
  <section class="seller-hero profile-hero"><div class="seller-hero-main">${personMark("div", "seller-avatar", initialsOf(name), myId())}<div>${studentVerifiedPill()}<h2>${escapeHtml(name)}</h2><p class="muted">SDSU</p><div class="seller-stats"><span><strong>${placedOrders().length}</strong> orders</span><span><strong>${data.conversations.length}</strong> messages</span></div></div></div></section>
  <section class="profile-layout">
    <div class="profile-orders-panel">
      <div class="section-header profile-orders-header"><div><div class="eyebrow">Your activity</div><h2>Orders & bookings</h2></div></div>
      <div class="activity-list">${orderRows || `<p class="muted small">Nothing yet. Bookings and purchases show up here.</p>`}</div>
    </div>
    <div class="quick-actions profile-help-grid">
      <button class="quick-action" data-view="inbox"><span class="trust-icon">${icon("chat")}</span><strong>Inbox</strong><span>${unread ? plural(unread, "unread message") : "No unread messages"}</span></button>
      <button class="quick-action" data-action="open-help"><span class="trust-icon">${icon("help")}</span><strong>Get help</strong><span>Support and safety</span></button>
    </div>
  </section>
  ${getSeller(myId())
    ? `<section class="section sell-hero profile-sell-hero"><div class="eyebrow">Seller Hub</div><h2>Manage your store, listings and orders.</h2><div class="button-row"><button class="primary-button" data-action="switch-mode">Open Seller Hub ${icon("arrow")}</button></div></section>`
    : `<section class="section sell-hero profile-sell-hero"><div class="eyebrow">Apply to sell</div><h2>Join campus sellers and start earning.</h2><div class="button-row">${sellerApplyLink("Apply to sell", "primary-button")}</div></section>`}`;
}

/* ---------- Selling ---------- */

function sellOption(kind, iconClass, emoji, title, detail) {
  const selected = state.sellKind === kind ? "selected" : "";
  return `<button type="button" class="sell-option ${selected}" data-action="choose-sell-kind" data-kind="${kind}"><span class="sell-option-icon ${iconClass}">${emoji}</span><span><strong>${title}</strong><span class="muted small">${detail}</span></span></button>`;
}

function sellView() {
  const hasType = Boolean(state.sellKind);
  const productTypeChosen = state.sellKind !== "product" || Boolean(state.sellMerchandiseType);
  const prompt = state.sellKind === "product" ? "Choose how this item is being sold." : "Start with the kind of listing.";
  const form = hasType && productTypeChosen
    ? sellForm(state.sellKind)
    : `<div class="empty-state sell-start-state"><div class="empty-shape">✦</div><h3>${prompt}</h3><p class="muted">We will keep the form focused on the details a buyer needs.</p></div>`;
  return `<section class="sell-hero"><div class="eyebrow">Seller tools</div><h1>What are you good at?</h1><button class="primary-button" data-action="open-verified">You are student verified ${icon("verified")}</button></section>
    <section class="section">
      <div class="eyebrow">Step 1 of ${state.sellKind === "product" ? "3" : "2"}</div>
      <h2>Choose what you are listing.</h2>
      <div class="sell-options">
        ${sellOption("service", "coral", "🗓️", "A service", "Something someone books time for")}
        ${sellOption("product", "butter", "📦", "A product", "Something someone buys for pickup")}
        ${sellOption("ticket", "lilac", "🎟️", "Tickets to an event", "For an event you are hosting. Buyers get a code you scan at the door")}
      </div>
      ${state.sellKind === "product" ? sellProductTypeChooser() : ""}
      ${form}
    </section>`;
}

function sellProductTypeChooser() {
  return `<div class="sell-product-type"><div class="eyebrow">Step 2 of 3</div><h3>How are you selling this item?</h3><p class="muted small">This helps buyers understand what they are browsing before they open a listing.</p><div class="sell-options sell-product-options">
    <button type="button" class="sell-option ${state.sellMerchandiseType === "new" ? "selected" : ""}" data-action="choose-merchandise-type" data-merchandise-type="new"><span class="sell-option-icon lilac">${icon("sparkles", 24)}</span><span><strong>New & student-made</strong><span class="muted small">Something you made, designed, stocked new or make to order</span></span></button>
    <button type="button" class="sell-option ${state.sellMerchandiseType === "resale" ? "selected" : ""}" data-action="choose-merchandise-type" data-merchandise-type="resale"><span class="sell-option-icon mint">${icon("bag", 24)}</span><span><strong>Pre-owned</strong><span class="muted small">Something previously owned that you are reselling</span></span></button>
  </div></div>`;
}

const optionTags = (values) => values.map((value) => `<option>${value}</option>`).join("");

/** Today on the campus calendar, as YYYY-MM-DD. */

function sellTicketForm() {
  const submitButtons = IS_SELLER
    ? `<button class="primary-button" type="submit" name="intent" value="publish">Put tickets on sale ${icon("arrow")}</button><button class="ghost-button" type="button" data-view="seller-listings">Cancel</button>`
    : `<button class="primary-button" type="submit">Put tickets on sale ${icon("arrow")}</button><button class="ghost-button" type="button" data-action="cancel-sell">Cancel</button>`;
  return `<form class="form-card" data-form="publish-listing">
    <div class="progress-steps"><span class="progress-step active"></span><span class="progress-step active"></span></div>
    <div class="eyebrow">Step 2 of 2 · Event details</div>
    <h3>Tell people what they are coming to.</h3>
    <p class="muted small">Each ticket is one order with its own code. You scan it at the door, and that is when you are paid. A ticket that is never scanned still pays you a few hours after the event starts.</p>
    <div class="form-grid">
      <div class="field full"><label for="listing-title">Event name</label><input id="listing-title" name="title" required maxlength="70" placeholder="e.g. Open studio night" /></div>
      <div class="field"><label for="listing-event-date">Date</label><input id="listing-event-date" name="eventDate" type="date" required min="${campusToday()}" /></div>
      <div class="field"><label for="listing-event-time">Start time</label><input id="listing-event-time" name="eventTime" type="time" required /><span class="field-note">San Diego time.</span></div>
      <div class="field"><label for="listing-venue">Where it is</label><input id="listing-venue" name="venue" required maxlength="80" placeholder="e.g. Art North studio" /></div>
      <div class="field"><label for="listing-host">Hosted by</label><input id="listing-host" name="host" maxlength="60" placeholder="Your club or organization" /><span class="field-note">Leave it empty to show your own name.</span></div>
      <div class="field"><label for="listing-price">Price per ticket</label><input id="listing-price" name="price" type="number" min="1" max="10000" step="0.01" required placeholder="10" /></div>
      <div class="field"><label for="listing-quantity">Tickets for sale</label><input id="listing-quantity" name="quantity" type="number" min="1" required value="50" /></div>
      <div class="field full"><label for="listing-description">Description</label><textarea id="listing-description" name="description" required placeholder="What is happening, who it is for and what to bring."></textarea></div>
      <div class="field full"><label class="check-row" for="listing-host-confirmed"><input id="listing-host-confirmed" name="hostConfirmed" type="checkbox" value="yes" required /> <span>I am hosting this event, or I sell its tickets for the host.</span></label><span class="field-note">Reselling a ticket you bought somewhere else is not allowed here. Use the ticket chat for that.</span></div>
    </div>
    <div class="button-row form-actions">${submitButtons}</div>
  </form>`;
}

function sellForm(kind) {
  if (kind === "ticket") return sellTicketForm();
  const service = kind === "service";
  const isNewProduct = !service && state.sellMerchandiseType === "new";
  const categories = service
    ? ["Learn", "Create", "Beauty", "Help", "Tech", "Events"]
    : isNewProduct
      ? ["Student-made", "Create", "Tech", "Beauty", "Clothing", "Other"]
      : ["Furniture", "Clothing", "Textbooks", "Tech", "Dorm", "Other"];
  const conditions = isNewProduct ? ["New", "Made to order", "Digital download"] : ["Like new", "Good condition", "Fair condition"];
  const stepLabel = service ? "Step 2 of 2" : "Step 3 of 3";
  const heading = service ? "Make the offer clear." : isNewProduct ? "Show buyers what makes it original." : "Give it a good second home.";
  const titlePlaceholder = service ? "e.g. Beginner guitar lesson" : isNewProduct ? "e.g. Hand-painted campus tote" : "e.g. White desk chair";
  const descriptionPlaceholder = isNewProduct ? "What did you make or source, and what should a buyer know?" : "What should another student know before they choose this?";
  const descriptionNote = isNewProduct
    ? "Explain materials, what is included and whether it is ready now or made to order."
    : "Use real details, clear expectations and an honest condition and handoff plan.";
  const kindFields = service
    ? `<div class="field"><label for="listing-duration">Duration</label><select id="listing-duration" name="duration">${optionTags(["30 min", "45 min", "60 min", "90 min"])}</select></div>`
    : `<div class="field"><label for="listing-quantity">Quantity</label><input id="listing-quantity" name="quantity" type="number" min="1" value="1" /></div><div class="field"><label for="listing-condition">${isNewProduct ? "Availability" : "Condition"}</label><select id="listing-condition" name="condition">${optionTags(conditions)}</select></div>`;
  const submitButtons = IS_SELLER
    ? `<button class="primary-button" type="submit" name="intent" value="publish">Publish listing ${icon("arrow")}</button><button class="ghost-button" type="submit" name="intent" value="draft">Save as draft</button><button class="ghost-button" type="button" data-view="seller-listings">Cancel</button>`
    : `<button class="primary-button" type="submit">Publish listing ${icon("arrow")}</button><button class="ghost-button" type="button" data-action="cancel-sell">Cancel</button>`;
  return `<form class="form-card" data-form="publish-listing">
    <div class="progress-steps"><span class="progress-step active"></span><span class="progress-step active"></span>${service ? "" : `<span class="progress-step active"></span>`}</div>
    <div class="eyebrow">${stepLabel} · ${service ? "Service details" : merchandiseTypeLabel(state.sellMerchandiseType)}</div>
    <h3>${heading}</h3>
    <div class="form-grid">
      <div class="field full"><label for="listing-title">Title</label><input id="listing-title" name="title" required maxlength="70" placeholder="${titlePlaceholder}" /></div>
      <div class="field"><label for="listing-category">Category</label><select id="listing-category" name="category">${optionTags(categories)}</select></div>
      <div class="field"><label for="listing-price">Price</label><input id="listing-price" name="price" type="number" min="1" max="10000" step="0.01" required placeholder="${service ? "35" : "20"}" /></div>
      ${kindFields}
      <div class="field full"><label for="listing-description">Description</label><textarea id="listing-description" name="description" required placeholder="${descriptionPlaceholder}"></textarea><span class="field-note">${descriptionNote}</span></div>
    </div>
    <div class="button-row form-actions">${submitButtons}</div>
  </form>`;
}

/* ---------- Views ---------- */

Object.assign(VIEWS, {
  home: homeView,
  book: () => browseView("service"),
  shop: () => browseView("product"),
  search: () => browseView("all"),
  listing: () => listingDetailView(getListing(state.selectedListingId)),
  checkout: () => checkoutView(getListing(state.selectedListingId)),
  order: () => orderView(data.orders.find((order) => order.id === state.selectedOrderId)),
  seller: () => sellerView(getSeller(state.selectedSellerId)),
  stores: storesView,
  store: () => storeView(getStore(state.selectedStoreId)),
  "school-service": () => schoolServiceDetailView(data.schoolServices.find((service) => service.id === state.selectedSchoolServiceId)),
  jobs: jobBoardView,
  housing: housingView,
  tickets: ticketsView,
  inbox: inboxView,
  you: youView,
  settings: settingsView
});

/** Views without a navigation button of their own highlight one of these instead. */
Object.assign(NAV_PARENTS, {
  search: () => "",
  settings: "you",
  "school-service": () => (["search", "home"].includes(state.schoolServiceReturn) ? "home" : "book")
});
