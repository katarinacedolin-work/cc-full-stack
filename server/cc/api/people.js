/**
 * Finding another student by name, to message them.
 *
 * GET /api/cc/people?q=<name>
 * Answers { people: [{ id, name, initials }] }, only verified students, and never an email.
 */

const { httpError } = require('../auth/httpError');
const { createRateLimiter } = require('../auth/rateLimit');
const { isCampusVerified } = require('../auth/campusAccess');
const { displayNameOf, initialsOf } = require('../people');
const { getIntegrationSdk } = require('../integrationSdk');
const { requireApprovedUser } = require('./requireUser');
const safety = require('./safety');

const MIN_QUERY = 2;
const MAX_RESULTS = 10;
const PAGE_SIZE = 100;
const MAX_PAGES = 50;
// Sharetribe can't search users by name, so the names are read once and kept for a while.
const KEEP_MS = 5 * 60 * 1000;

const searchLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 40 });

let kept = null;
let keptAt = 0;

const readStudents = async () => {
  const students = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await getIntegrationSdk().users.query({ page, perPage: PAGE_SIZE });
    response.data.data
      .filter(user => !user.attributes?.banned && !user.attributes?.deleted)
      .filter(isCampusVerified)
      .forEach(user => students.push({ id: user.id.uuid, name: displayNameOf(user) }));
    if (page >= (response.data.meta?.totalPages || 1)) break;
  }
  return students;
};

const allStudents = () => {
  if (!kept || Date.now() - keptAt > KEEP_MS) {
    keptAt = Date.now();
    kept = readStudents().catch(e => {
      kept = null;
      throw e;
    });
  }
  return kept;
};

const words = value =>
  String(value || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

// Every word typed has to start a word of the name, so "ma to" finds Maya Torres.
const matches = (name, typed) => {
  const parts = words(name);
  return typed.every(word => parts.some(part => part.startsWith(word)));
};

exports.search = async (req, res) => {
  const { userId } = await requireApprovedUser(req, res);
  const query = String(req.query.q || '').trim();
  if (query.length < MIN_QUERY) {
    res.json({ people: [] });
    return;
  }
  if (!searchLimiter.check(userId).ok) {
    throw httpError(429, 'slow-down', 'That was a lot of searching. Wait a moment.');
  }
  let students;
  try {
    students = await allStudents();
  } catch (e) {
    throw httpError(503, 'search-unavailable', 'Student search is not available right now.');
  }
  const typed = words(query);
  const found = students.filter(person => person.id !== userId && matches(person.name, typed));
  const visible = await safety.withoutBlocked(userId, found, person => person.id);
  res.json({
    people: visible
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, MAX_RESULTS)
      .map(({ id, name }) => ({ id, name, initials: initialsOf(name) })),
  });
};

// For tests.
exports.forgetStudents = () => {
  kept = null;
};
