/**
 * Pictures bundled with the app.
 *
 * Profile photos and store pictures are keyed by id. Card covers are keyed by
 * the card title, matching the files in photos/cards. A card without a photo
 * keeps its color block. A person without their own photo shows their initials.
 *
 *   PROFILE_PHOTOS["<seller id>"] = "photos/profiles/<seller id>.jpg";
 *   STORE_PHOTOS["<store id>"] = "photos/stores/<store id>.jpg";
 */
const PROFILE_PHOTOS = {};
const STORE_PHOTOS = {};

/* Card covers in photos/cards/, keyed by title (filename without extension). */
const CARD_PHOTO_FILES = [
  'free professional headshots.jpg',
  'sdsu safe ride.jpg',
  'math & science learning center.jpg',
  'writing center.jpg',
  'supplemental instruction.jpg',
  'career services.jpg',
  'a.s. food pantry.jpg',
  'basic needs center.jpg',
  'counseling & psychological services.jpg',
  'student health services.jpg',
  'paseo place.jpg',
  'college view.jpg',
  'stateside.jpg',
  '6nineteen.jpg',
  'iconic on alvarado.jpg',
  'the rive.jpg',
  'm@college.png',
  'prisma.png',
];

function cardPhotoKey(title) {
  return String(title || "").toLowerCase().replace(/×/g, "x").replace(/\s+/g, " ").trim();
}

const CARD_PHOTOS = Object.fromEntries(CARD_PHOTO_FILES.map((file) => [cardPhotoKey(file.replace(/\.(png|jpe?g)$/i, "")), `photos/cards/${file}`]));

function cardPhoto(title) {
  return CARD_PHOTOS[cardPhotoKey(title)] || "";
}

function photoSrc(path) {
  return path.split("/").map((part) => encodeURIComponent(part)).join("/");
}

/** Class tokens only, so a value cannot close the attribute. */
function safeClass(value) {
  return String(value ?? "")
    .split(/\s+/)
    .filter((token) => /^[A-Za-z][A-Za-z0-9_-]*$/.test(token))
    .join(" ");
}

function cardPhotoImg(title) {
  const src = cardPhoto(title);
  if (!src) return "";
  return `<img class="card-photo" src="${escapeHtml(photoSrc(src))}" alt="" />`;
}

/**
 * A colored media block. The card photo for `title` replaces `fallback`.
 * `image` is a picture link from the entry itself (school services), used instead of the card photo.
 * `before` and `after` always render (a badge or caption sitting on the block).
 */
function framedMedia(tag, className, title, fallback = "", { before = "", after = "", image = "" } = {}) {
  const photo = image ? `<img class="card-photo" src="${escapeHtml(image)}" alt="" />` : cardPhotoImg(title);
  const classes = safeClass(`${className}${photo ? " has-photo" : ""}`);
  return `<${tag} class="${classes}">${before}${photo || fallback}${after}</${tag}>`;
}

/** Initials, or the profile photo, inside `tag`. `attrs` is extra attributes such as aria-hidden. */
function personMark(tag, className, initials, personId, attrs = "") {
  const extra = attrs ? ` ${attrs}` : "";
  return `<${tag} class="${safeClass(avatarClass(className, personId))}"${extra}>${avatarContents(initials, personId)}</${tag}>`;
}

/** Small checkout and order thumb: the card photo, or the emoji when there isn't one. */
function cardThumb(title, accent, emoji) {
  return framedMedia("div", `summary-thumb ${accentClass(accent)}`, title, emojiHtml(emoji));
}

/** This person's own photo, or "" so their initials show. Nobody is ever given someone else's face. */
function profilePhoto(personId) {
  if (!personId) return "";
  const key = String(personId);
  if (PROFILE_PHOTOS[key]) return PROFILE_PHOTOS[key];
  const seller = typeof data !== "undefined" && data?.sellers?.find((person) => person.id === key || person.name === key);
  return (seller && (seller.photo || PROFILE_PHOTOS[seller.id])) || "";
}

/** The header photo the seller uploaded, or one bundled with the app. */
function storePhoto(storeId) {
  if (!storeId) return "";
  const store = typeof data !== "undefined" && data?.stores?.find((entry) => entry.id === storeId);
  return (store && store.headerUrl) || STORE_PHOTOS[storeId] || "";
}

function avatarClass(className, personId) {
  return `${className}${profilePhoto(personId) ? " has-photo" : ""}`;
}

/** Initials, or the profile photo when this person has one. */
function avatarContents(initials, personId) {
  const src = profilePhoto(personId);
  if (!src) return escapeHtml(initials);
  return `<img class="avatar-photo" src="${escapeHtml(src)}" alt="" />`;
}

function storeBannerClass(store, className = "store-card-banner") {
  return safeClass(`${className} ${accentClass(store?.accent)}${storePhoto(store.id) ? " has-photo" : ""}`);
}

/** The store picture, or the colored banner's usual contents when there isn't one. */
function storeBannerContents(store, fallback = "") {
  const src = storePhoto(store.id);
  if (!src) return fallback;
  return `<img class="store-photo" src="${escapeHtml(src)}" alt="" />`;
}

/** The small square beside a store is the seller's profile picture. */
function storeMarkClass(store) {
  return safeClass(`store-logo-small ${accentClass(store?.accent)}${profilePhoto(store.sellerId) ? " has-photo" : ""}`);
}

function storeMarkContents(store) {
  return avatarContents(getSeller(store.sellerId)?.initials || "", store.sellerId);
}
