/**
 * Reporting, blocking and deleting an account, run against a real Postgres.
 * Needs the migrations applied (npm run dev-cc-migrate). Removes what it adds.
 */

require('../../env').configureEnv();

jest.mock('./requireUser', () => ({
  requireUser: jest.fn(),
  requireApprovedUser: jest.fn(),
}));

const crypto = require('crypto');
const db = require('../db');
const { requireUser, requireApprovedUser } = require('./requireUser');
const account = require('./account');
const boards = require('./boards');
const conversations = require('./conversations');
const safety = require('./safety');

const hasDatabase = Boolean(process.env.DATABASE_URL);
const maybe = hasDatabase ? describe : describe.skip;

const uuid = () => crypto.randomUUID();
const POSTER = uuid();
const READER = uuid();
const LEAVER = uuid();
const LISTING = uuid();

const person = (id, displayName, email) => ({
  id: { uuid: id },
  type: 'currentUser',
  attributes: { state: 'active', email, profile: { displayName } },
});

const PEOPLE = {
  [POSTER]: person(POSTER, 'Alex Ruiz', 'aruiz@sdsu.edu'),
  [READER]: person(READER, 'Priya Shah', 'pshah@sdsu.edu'),
  [LEAVER]: person(LEAVER, 'Sam T', 'st@sdsu.edu'),
};

// A stand-in for the Sharetribe SDK: public profiles of the people above, one listing by
// POSTER, and whatever `extra` adds.
const sdkFor = (extra = {}) => ({
  users: {
    show: async ({ id }) => {
      const found = PEOPLE[id.uuid];
      if (!found) throw Object.assign(new Error('not found'), { status: 404 });
      return { data: { data: { ...found, type: 'user' } } };
    },
  },
  listings: {
    show: async ({ id }) => {
      if (id.uuid !== LISTING) throw Object.assign(new Error('not found'), { status: 404 });
      return {
        data: {
          data: {
            id: { uuid: LISTING },
            attributes: { title: 'Desk lamp' },
            relationships: { author: { data: { id: { uuid: POSTER } } } },
          },
        },
      };
    },
  },
  ...extra,
});

// Runs one route as one student and returns what it answered.
const call = async (
  handler,
  userId,
  { body = {}, params = {}, query = {}, sdk, tokenStore } = {}
) => {
  const signedIn = {
    sdk: sdk || sdkFor(),
    tokenStore: tokenStore || { removeToken: jest.fn() },
    user: PEOPLE[userId],
    userId,
  };
  requireUser.mockResolvedValue(signedIn);
  requireApprovedUser.mockResolvedValue(signedIn);
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  await handler({ body, params, query }, res);
  return { status: res.statusCode, ...res.body };
};

const failure = promise =>
  promise.then(
    () => {
      throw new Error('Expected the request to be refused');
    },
    e => ({ status: e.status, code: e.code })
  );

const reportsBy = async reporterId =>
  (await db.query('select * from content_reports where reporter_id = $1 order by id', [reporterId]))
    .rows;

const job = {
  kind: 'job',
  title: 'Move-in helper',
  where: 'Tenochca',
  schedule: 'Saturday morning',
  pay: '$20/hr',
  summary: 'Carry boxes up two floors.',
};

afterAll(async () => {
  if (!hasDatabase) return;
  const people = [POSTER, READER, LEAVER];
  await db.query('delete from threads where starter_id = any($1) or owner_id = any($1)', [people]);
  await db.query('delete from notifications where user_id = any($1)', [people]);
  await db.query('delete from user_activity where user_id = any($1)', [people]);
  await db.query('delete from board_posts where author_id = any($1)', [people]);
  await db.query('delete from content_reports where reporter_id = any($1)', [people]);
  await db.query('delete from user_blocks where blocker_id = any($1) or blocked_id = any($1)', [
    people,
  ]);
  await db.close();
});

maybe('reports', () => {
  let postId;
  let conversationId;

  beforeAll(async () => {
    postId = (await call(boards.create, POSTER, { body: job })).post.id;
    conversationId = (await call(conversations.open, READER, { body: { postId } })).conversation.id;
    await call(conversations.send, READER, {
      params: { id: conversationId },
      body: { text: 'Is Saturday at 9 okay?' },
    });
  });

  it('keeps a report of a board post with whose post it is', async () => {
    const answer = await call(safety.create, READER, {
      body: { kind: 'post', id: postId, reason: 'scam', details: 'Asked for Venmo up front' },
    });

    expect(answer.status).toBe(201);
    const [report] = await reportsBy(READER);
    expect(report).toMatchObject({
      target_kind: 'post',
      target_id: String(postId),
      target_user_id: POSTER,
      target_title: 'Move-in helper',
      reason: 'scam',
      details: 'Asked for Venmo up front',
      reporter_name: 'Priya Shah',
      reporter_email: 'pshah@sdsu.edu',
      status: 'open',
    });
  });

  it('keeps one open report when the same thing is reported twice', async () => {
    const again = await call(safety.create, READER, {
      body: { kind: 'post', id: postId, reason: 'spam' },
    });
    expect(again.status).toBe(201);
    expect((await reportsBy(READER)).filter(r => r.target_kind === 'post')).toHaveLength(1);
  });

  it('reports a listing, a conversation and a person, each with its owner', async () => {
    await call(safety.create, READER, {
      body: { kind: 'listing', id: LISTING, reason: 'prohibited' },
    });
    await call(safety.create, READER, {
      body: { kind: 'conversation', id: conversationId, reason: 'harassment' },
    });
    await call(safety.create, READER, { body: { kind: 'user', id: POSTER, reason: 'other' } });

    const byKind = Object.fromEntries((await reportsBy(READER)).map(r => [r.target_kind, r]));
    expect(byKind.listing).toMatchObject({ target_user_id: POSTER, target_title: 'Desk lamp' });
    expect(byKind.conversation).toMatchObject({ target_user_id: POSTER });
    expect(byKind.user).toMatchObject({ target_id: POSTER, target_title: 'Alex Ruiz' });
  });

  it('refuses a report with no reason, of something missing, or of your own post', async () => {
    expect(
      await failure(call(safety.create, READER, { body: { kind: 'post', id: postId } }))
    ).toEqual({ status: 400, code: 'reason-required' });
    expect(
      await failure(
        call(safety.create, READER, { body: { kind: 'listing', id: uuid(), reason: 'spam' } })
      )
    ).toEqual({ status: 404, code: 'not-found' });
    expect(
      await failure(
        call(safety.create, LEAVER, {
          body: { kind: 'conversation', id: conversationId, reason: 'spam' },
        })
      )
    ).toEqual({ status: 404, code: 'not-found' });
    expect(
      await failure(
        call(safety.create, POSTER, { body: { kind: 'post', id: postId, reason: 'spam' } })
      )
    ).toEqual({ status: 400, code: 'own-content' });
  });
});

maybe('blocks', () => {
  let postId;
  let conversationId;
  const send = (userId, text) =>
    call(conversations.send, userId, { params: { id: conversationId }, body: { text } });
  const inboxOf = async userId =>
    (await call(conversations.list, userId, { query: { side: 'buyer' } })).conversations.filter(
      c => c.id === conversationId
    );
  const boardOf = async userId =>
    (await call(boards.list, userId, { query: { kind: 'job' } })).posts.filter(
      p => p.id === postId
    );

  beforeAll(async () => {
    postId = (await call(boards.create, POSTER, { body: { ...job, title: 'Tutor wanted' } })).post
      .id;
    conversationId = (await call(conversations.open, READER, { body: { postId } })).conversation.id;
    await send(READER, 'I can help.');
  });

  it('blocks a student and lists them for the one who blocked', async () => {
    expect((await call(safety.add, POSTER, { body: { userId: READER } })).status).toBe(201);
    const { blocked } = await call(safety.list, POSTER);
    expect(blocked).toEqual([expect.objectContaining({ id: READER, name: 'Priya Shah' })]);
    expect((await call(safety.list, READER)).blocked).toEqual([]);
  });

  it('stops messages both ways and hides the conversation and posts from both', async () => {
    expect(await failure(send(READER, 'Hello?'))).toEqual({ status: 403, code: 'blocked' });
    expect(await failure(send(POSTER, 'Hi'))).toEqual({ status: 403, code: 'blocked' });
    expect(await failure(call(conversations.open, READER, { body: { postId } }))).toEqual({
      status: 403,
      code: 'blocked',
    });
    expect(await inboxOf(READER)).toEqual([]);
    expect(await inboxOf(POSTER)).toEqual([]);
    expect(await boardOf(READER)).toEqual([]);
    expect(await boardOf(LEAVER)).toHaveLength(1);
  });

  it('refuses blocking yourself or someone who does not exist', async () => {
    expect(await failure(call(safety.add, POSTER, { body: { userId: POSTER } }))).toEqual({
      status: 400,
      code: 'own-account',
    });
    expect(await failure(call(safety.add, POSTER, { body: { userId: uuid() } }))).toEqual({
      status: 404,
      code: 'not-found',
    });
  });

  it('lets them talk again after an unblock', async () => {
    await call(safety.remove, POSTER, { params: { userId: READER } });
    expect((await send(READER, 'Still need help?')).status).toBe(201);
    expect(await inboxOf(POSTER)).toHaveLength(1);
    expect(await boardOf(READER)).toHaveLength(1);
  });
});

maybe('deleting an account', () => {
  it('needs the password, and says so when it is wrong', async () => {
    expect(await failure(call(account.deleteAccount, LEAVER, { body: {} }))).toEqual({
      status: 400,
      code: 'password-required',
    });
    const sdk = sdkFor({
      currentUser: {
        delete: async () => {
          throw Object.assign(new Error('forbidden'), { status: 403 });
        },
      },
    });
    expect(
      await failure(call(account.deleteAccount, LEAVER, { body: { password: 'nope' }, sdk }))
    ).toEqual({ status: 403, code: 'wrong-password' });
  });

  it('asks to finish open orders first when Sharetribe refuses for that', async () => {
    const sdk = sdkFor({
      currentUser: {
        delete: async () => {
          throw Object.assign(new Error('conflict'), { status: 409 });
        },
      },
    });
    expect(
      await failure(call(account.deleteAccount, LEAVER, { body: { password: 'pw' }, sdk }))
    ).toEqual({ status: 409, code: 'orders-in-progress' });
  });

  it('deletes the account, forgets what Campus Connect kept, and signs out', async () => {
    const postId = (await call(boards.create, LEAVER, { body: { ...job, title: 'Sublease' } })).post
      .id;
    const conversationId = (await call(conversations.open, READER, { body: { postId } }))
      .conversation.id;
    await call(conversations.send, READER, {
      params: { id: conversationId },
      body: { text: 'Is it still free?' },
    });
    await call(safety.add, LEAVER, { body: { userId: POSTER } });

    const deleted = jest.fn().mockResolvedValue({});
    const tokenStore = { removeToken: jest.fn() };
    const answer = await call(account.deleteAccount, LEAVER, {
      body: { password: 'correct horse' },
      sdk: sdkFor({ currentUser: { delete: deleted } }),
      tokenStore,
    });

    expect(answer).toEqual({ status: 200, session: null });
    expect(deleted).toHaveBeenCalledWith({ currentPassword: 'correct horse' });
    expect(tokenStore.removeToken).toHaveBeenCalled();
    const left = async sql => (await db.query(sql, [LEAVER])).rows;
    expect(await left('select 1 from board_posts where author_id = $1')).toEqual([]);
    expect(await left('select 1 from user_blocks where blocker_id = $1')).toEqual([]);
    expect(await left('select 1 from notifications where user_id = $1')).toEqual([]);
    const [thread] = await left('select owner_name from threads where owner_id = $1');
    expect(thread.owner_name).toBe('Deleted account');
    // The other student keeps the conversation.
    const [forReader] = (await call(conversations.list, READER, {
      query: { side: 'buyer' },
    })).conversations.filter(c => c.id === conversationId);
    expect(forReader).toMatchObject({ name: 'Deleted account' });
  });
});
