/**
 * What a post on a board has to contain, by kind.
 */

const { httpError } = require('../auth/httpError');

const MAX_TICKET_PRICE = 10000;

// The fields of each form, with the longest answer each one takes. The pages use the same
// limits on their inputs.
const FIELDS = {
  job: { title: 60, where: 60, schedule: 60, pay: 24, summary: 240 },
  housing: { title: 60, place: 60, dates: 60, rent: 24, summary: 240 },
};

const INCOMPLETE = {
  job: 'Fill in the title, where, schedule, pay, and description.',
  housing: 'Fill in what’s available, the type, dates, rent, and details.',
};

// How long a post stays on its board.
const DAYS_ON_BOARD = { job: 60, housing: 60, ticket: 30 };

// Only typed text counts. An object or a list would be saved as "[object Object]" or "a,b".
const text = value =>
  (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * A price as someone types it: "25", "$25", "1,000.50". Anything else, like "1e3" or "-20",
 * is not a price, rather than a different number with some characters dropped.
 *
 * @returns {number} the price in dollars, rounded to cents, or NaN
 */
const priceOf = value => {
  const typed = text(value).replace(/^\$\s*/, '');
  if (!/^(\d{1,3}(,\d{3})+|\d+)?(\.\d*)?$/.test(typed) || !/\d/.test(typed)) return NaN;
  return Math.round(Number(typed.replace(/,/g, '')) * 100) / 100;
};

const incomplete = message => httpError(400, 'post-incomplete', message);

// A housing photo has to be a Sharetribe image link. Any other host would let a post send
// every viewer to a picture the poster chose.
const photoUrlOf = value => {
  const url = typeof value === 'string' ? value.trim() : '';
  if (!url) return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch (e) {
    throw httpError(400, 'photo-invalid', 'That photo could not be saved. Upload it again.');
  }
  const host = parsed.hostname.toLowerCase();
  const sharetribeImage = host === 'sharetribe.imgix.net' || host.endsWith('.imgix.net');
  if (url.length > 2000 || parsed.protocol !== 'https:' || !sharetribeImage) {
    throw httpError(400, 'photo-invalid', 'That photo could not be saved. Upload it again.');
  }
  return url;
};

const photoIdOf = value => {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) return '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw httpError(400, 'photo-invalid', 'That photo could not be saved. Upload it again.');
  }
  return id;
};

const readForm = (kind, body) => {
  const answers = {};
  for (const [field, max] of Object.entries(FIELDS[kind])) {
    const value = text(body[field]);
    if (!value) throw incomplete(INCOMPLETE[kind]);
    if (value.length > max) {
      throw httpError(400, 'post-too-long', `Keep each answer short: ${field} is too long.`);
    }
    answers[field] = value;
  }
  const { title, summary, ...details } = answers;
  if (kind === 'housing') {
    // The picture link is filled in from the upload this student made. A link in the
    // request is ignored, so a post cannot point the board at another site.
    const imageId = photoIdOf(body.imageId);
    if (imageId) details.imageId = imageId;
  }
  return { title, summary, details };
};

const readTicket = body => {
  const ticketKind = body.ticketKind === 'resell' ? 'resell' : 'request';
  const event = text(body.event);
  if (!event)
    throw incomplete(ticketKind === 'resell' ? 'Add the event and a price.' : 'Add the event.');
  if (event.length > 60) throw httpError(400, 'post-too-long', 'Keep the event name short.');
  if (ticketKind === 'request') return { title: event, summary: '', details: { ticketKind } };

  const amount = priceOf(body.price);
  // A price that rounds to $0.00 is not a price either.
  if (!(amount > 0)) throw incomplete('Add the event and a price.');
  if (amount > MAX_TICKET_PRICE) throw httpError(400, 'price-too-high', 'That price is too high.');
  return {
    title: event,
    summary: '',
    details: { ticketKind, price: amount },
  };
};

/**
 * Checks what someone typed into a post form.
 *
 * @param {Object} body the request body: kind plus that form's fields
 * @returns {{ kind: string, title: string, summary: string, details: Object, days: number }}
 * @throws a 400 that says what is missing
 */
exports.readPost = (body = {}) => {
  const kind = body.kind;
  if (!Object.prototype.hasOwnProperty.call(DAYS_ON_BOARD, kind)) {
    throw httpError(400, 'unknown-board', 'That board does not exist.');
  }
  const post = kind === 'ticket' ? readTicket(body) : readForm(kind, body);
  return { kind, ...post, days: DAYS_ON_BOARD[kind] };
};

exports.isBoard = kind => Object.prototype.hasOwnProperty.call(DAYS_ON_BOARD, kind);
exports.DAYS_ON_BOARD = DAYS_ON_BOARD;
exports.photoUrlOf = photoUrlOf;
