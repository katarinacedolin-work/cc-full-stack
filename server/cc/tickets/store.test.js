/**
 * These tests need a running Postgres with the migrations applied (npm run dev-cc-migrate).
 * They use the database named in DATABASE_URL and remove what they add.
 */

require('../../env').configureEnv();

const crypto = require('crypto');
const db = require('../db');
const store = require('./store');

const hasDatabase = Boolean(process.env.DATABASE_URL);
const maybe = hasDatabase ? describe : describe.skip;

// Every run gets its own ids, so a run that was stopped halfway can't break the next one.
const run = crypto.randomBytes(6).toString('hex');
const id = name => `test-${run}-${name}`;

const order = (name, overrides = {}) => ({
  transactionId: id(name),
  listingId: id('event'),
  sellerId: id('host'),
  buyerId: id('buyer'),
  buyerName: 'Jordan P',
  listingTitle: 'Open studio night',
  eventStartsAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  ...overrides,
});

maybe('ticket store', () => {
  afterAll(async () => {
    await db.query('delete from tickets where transaction_id like $1', [`test-${run}-%`]);
    await db.query('delete from event_door_helpers where listing_id like $1', [`test-${run}-%`]);
    await db.close();
  });

  it('issues one ticket for an order, however often it is asked', async () => {
    const first = await store.issue(order('issue'));
    const second = await store.issue(order('issue'));
    expect(first.status).toBe('issued');
    expect(first.code).toMatch(/^[2-9A-HJ-NP-Z]{10}$/);
    expect(second.code).toBe(first.code);
  });

  it('a ticket written as void stays void when issuance is asked for again', async () => {
    const voided = await store.issue({ ...order('void-first'), voided: true });
    const later = await store.issue(order('void-first'));
    expect(voided.status).toBe('void');
    expect(voided.voided_at).not.toBeNull();
    expect(later.status).toBe('void');
    expect(later.code).toBe(voided.code);
  });

  it('lets the host scan a ticket once', async () => {
    const ticket = await store.issue(order('scan-once'));
    const first = await store.scan({ code: ticket.code, scannerId: id('host') });
    const second = await store.scan({ code: ticket.code, scannerId: id('host') });
    expect(first.result).toBe('ok');
    expect(first.ticket.used_by).toBe(id('host'));
    expect(second.result).toBe('used');
  });

  it('lets only one of two scans at the same moment win', async () => {
    const ticket = await store.issue(order('scan-race'));
    const results = await Promise.all(
      Array.from({ length: 8 }, () => store.scan({ code: ticket.code, scannerId: id('host') }))
    );
    expect(results.filter(scan => scan.result === 'ok')).toHaveLength(1);
    expect(results.filter(scan => scan.result === 'used')).toHaveLength(7);
  });

  it('hides a ticket from someone who does not run the event', async () => {
    const ticket = await store.issue(order('scan-stranger'));
    const scan = await store.scan({ code: ticket.code, scannerId: id('stranger') });
    expect(scan).toEqual({ result: 'unknown', ticket: null });
    expect((await store.findByTransaction(id('scan-stranger'))).status).toBe('issued');
  });

  it('lets a door helper scan until the host removes them', async () => {
    const helper = {
      listingId: id('event'),
      hostId: id('host'),
      helperEmail: 'sam@sdsu.edu',
    };
    // The invite needs no account. It does nothing until its owner claims it.
    expect(await store.addHelper(helper)).toBe('added');
    expect(await store.addHelper(helper)).toBe('added');
    expect(await store.eventsHelpedBy(id('helper'))).toEqual([]);
    expect(await store.helpersOfHost(id('host'))).toEqual([
      { listing_id: id('event'), helper_email: 'sam@sdsu.edu' },
    ]);
    const early = await store.issue(order('helper-0'));
    expect((await store.scan({ code: early.code, scannerId: id('helper') })).result).toBe(
      'unknown'
    );

    // Another student's claim doesn't touch it.
    await store.claimHelperInvites({ userId: id('other'), email: 'someone@sdsu.edu' });
    expect(await store.eventsHelpedBy(id('other'))).toEqual([]);

    await store.claimHelperInvites({ userId: id('helper'), email: 'sam@sdsu.edu' });
    expect(await store.eventsHelpedBy(id('helper'))).toEqual([id('event')]);

    const first = await store.issue(order('helper-1'));
    expect((await store.scan({ code: first.code, scannerId: id('helper') })).result).toBe('ok');

    // Someone else can't remove the host's helper.
    await store.removeHelper({ ...helper, hostId: id('stranger') });
    expect(await store.eventsHelpedBy(id('helper'))).toEqual([id('event')]);

    await store.removeHelper(helper);
    const second = await store.issue(order('helper-2'));
    expect((await store.scan({ code: second.code, scannerId: id('helper') })).result).toBe(
      'unknown'
    );
  });

  it('never lets concurrent adds push an event past the helper cap', async () => {
    const listingId = id('helper-cap');
    const results = await Promise.all(
      Array.from({ length: store.MAX_HELPERS + 10 }, (_, i) =>
        store.addHelper({
          listingId,
          hostId: id('host'),
          helperEmail: `helper${i}@sdsu.edu`,
        })
      )
    );
    expect(results.filter(r => r === 'added')).toHaveLength(store.MAX_HELPERS);
    expect(results.filter(r => r === 'full')).toHaveLength(10);
    const { rows } = await db.query(
      'select count(*)::int as n from event_door_helpers where listing_id = $1',
      [listingId]
    );
    expect(rows[0].n).toBe(store.MAX_HELPERS);
  });

  it('still lets an existing helper be re-added when the event is at the cap', async () => {
    const listingId = id('helper-cap-upsert');
    const helper = i => ({
      listingId,
      hostId: id('host'),
      helperEmail: `helper${i}@sdsu.edu`,
    });
    for (let i = 0; i < store.MAX_HELPERS; i += 1) {
      expect(await store.addHelper(helper(i))).toBe('added');
    }
    // A retry for someone already on the list succeeds.
    expect(await store.addHelper(helper(0))).toBe('added');
    // A new helper is still turned away.
    expect(await store.addHelper(helper(store.MAX_HELPERS))).toBe('full');
  });

  it('cancels a ticket that has not been scanned, and can undo that', async () => {
    const ticket = await store.issue(order('void'));
    expect(await store.voidUnused(id('void'))).toBe('voided');
    expect((await store.scan({ code: ticket.code, scannerId: id('host') })).result).toBe('void');
    expect(await store.voidUnused(id('void'))).toBe('void');

    await store.restore(id('void'));
    expect((await store.scan({ code: ticket.code, scannerId: id('host') })).result).toBe('ok');
  });

  it('leaves a scanned ticket alone when asked to cancel it', async () => {
    const ticket = await store.issue(order('void-used'));
    await store.scan({ code: ticket.code, scannerId: id('host') });
    expect(await store.voidUnused(id('void-used'))).toBe('used');
    expect(await store.voidUnused(id('no-such-order'))).toBe('none');
  });

  it('finds the orders that are due to be completed', async () => {
    const hoursAgo = hours => new Date(Date.now() - hours * 60 * 60 * 1000);
    const scanned = await store.issue(order('due-scanned'));
    await store.scan({ code: scanned.code, scannerId: id('host') });
    await store.issue(order('due-no-show', { eventStartsAt: hoursAgo(7) }));
    await store.issue(order('not-due-recent', { eventStartsAt: hoursAgo(2) }));
    await store.issue(order('not-due-upcoming'));
    await store.issue(order('not-due-void', { eventStartsAt: hoursAgo(7) }));
    await store.voidUnused(id('not-due-void'));
    await store.issue(order('not-due-done', { eventStartsAt: hoursAgo(7) }));
    await store.markCompleted(id('not-due-done'));
    await store.issue(order('not-due-just-failed', { eventStartsAt: hoursAgo(7) }));
    await store.markCompletionChecked(id('not-due-just-failed'));

    const due = (await store.dueForCompletion(1000))
      .map(ticket => ticket.transaction_id)
      // Leave out what the other tests in this file, and other runs, left to be completed.
      .filter(transactionId => transactionId.startsWith(`test-${run}-`))
      .filter(transactionId => transactionId.includes('due-'));
    expect(due.sort()).toEqual([id('due-no-show'), id('due-scanned')]);
  });

  it('counts the tickets sold and used for each event', async () => {
    const listingId = id('counted-event');
    const a = await store.issue(order('count-a', { listingId }));
    await store.issue(order('count-b', { listingId }));
    await store.issue(order('count-c', { listingId }));
    await store.scan({ code: a.code, scannerId: id('host') });
    await store.voidUnused(id('count-c'));

    const counts = await store.countsByListing([listingId, id('empty-event')]);
    expect(counts.get(listingId)).toEqual({ sold: 2, used: 1 });
    expect(counts.has(id('empty-event'))).toBe(false);
  });

  it('follows the event when its title or time changes', async () => {
    const listingId = id('moved-event');
    await store.issue(order('moved', { listingId }));
    const startsAt = new Date('2027-01-15T03:00:00Z');
    await store.updateEvent({
      listingId,
      listingTitle: 'Winter showcase',
      eventStartsAt: startsAt,
    });

    const ticket = await store.findByTransaction(id('moved'));
    expect(ticket.listing_title).toBe('Winter showcase');
    expect(ticket.event_starts_at).toEqual(startsAt);
  });

  it('never moves the event earlier, so a seller cannot bring the payout forward', async () => {
    const listingId = id('pulled-forward');
    const startsAt = new Date('2027-03-01T03:00:00Z');
    await store.issue(order('pulled-forward', { listingId, eventStartsAt: startsAt }));
    await store.updateEvent({
      listingId,
      listingTitle: 'Spring showcase',
      eventStartsAt: new Date('2020-01-01T00:00:00Z'),
    });

    const ticket = await store.findByTransaction(id('pulled-forward'));
    expect(ticket.listing_title).toBe('Spring showcase');
    expect(ticket.event_starts_at).toEqual(startsAt);
  });
});
