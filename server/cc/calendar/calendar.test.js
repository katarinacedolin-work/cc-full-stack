const google = require('./google');
const store = require('./store');
const calendar = require('./index');

jest.mock('./google');
jest.mock('./store');
jest.mock('../../log');

const booking = {
  sellerId: 'seller-1',
  transactionId: 'tx-1',
  start: '2027-01-05T18:00:00.000Z',
  end: '2027-01-05T19:00:00.000Z',
  title: 'Headshots',
  location: 'Student Union',
  buyerEmail: 'buyer@sdsu.edu',
  buyerName: 'Sam',
};

const connect = () => {
  google.isConfigured.mockReturnValue(true);
  store.find.mockResolvedValue({ refreshToken: 'refresh' });
  google.accessToken.mockResolvedValue('access');
};

beforeEach(() => jest.resetAllMocks());

describe('subtractBusy', () => {
  const windows = [{ start: '2027-01-05T17:00:00Z', end: '2027-01-05T22:00:00Z', seats: 1 }];
  const times = result =>
    result.map(w => [new Date(w.start).getUTCHours(), new Date(w.end).getUTCHours()]);

  it('cuts a busy period out of the middle of a window', () => {
    const busy = [{ start: '2027-01-05T19:00:00Z', end: '2027-01-05T20:00:00Z' }];
    expect(times(calendar.subtractBusy(windows, busy))).toEqual([
      [17, 19],
      [20, 22],
    ]);
  });

  it('drops a window that is busy throughout, and keeps one that is not touched', () => {
    const all = [{ start: '2027-01-05T16:00:00Z', end: '2027-01-05T23:00:00Z' }];
    expect(calendar.subtractBusy(windows, all)).toEqual([]);
    const later = [{ start: '2027-01-05T22:00:00Z', end: '2027-01-05T23:00:00Z' }];
    expect(calendar.subtractBusy(windows, later)).toEqual(windows);
  });
});

describe('inviteForBooking', () => {
  it('adds one event for the booking time and invites the buyer', async () => {
    connect();
    await expect(calendar.inviteForBooking(booking)).resolves.toBe('sent');
    const [, event] = google.insertEvent.mock.calls[0];
    expect(event.id).toMatch(/^[a-v0-9]{5,}$/);
    expect(event.start).toEqual({ dateTime: booking.start });
    expect(event.end).toEqual({ dateTime: booking.end });
    expect(event.attendees).toEqual([{ email: 'buyer@sdsu.edu', displayName: 'Sam' }]);
  });

  it('says so when the seller has not connected', async () => {
    google.isConfigured.mockReturnValue(true);
    store.find.mockResolvedValue(null);
    await expect(calendar.inviteForBooking(booking)).resolves.toBe('not-connected');
  });

  it('reports a Google failure without throwing', async () => {
    connect();
    google.insertEvent.mockRejectedValue(Object.assign(new Error('no'), { status: 500 }));
    await expect(calendar.inviteForBooking(booking)).resolves.toBe('failed');
  });

  it('forgets a connection the seller removed at Google', async () => {
    connect();
    google.accessToken.mockRejectedValue(
      Object.assign(new Error('gone'), { reason: 'invalid_grant' })
    );
    await expect(calendar.inviteForBooking(booking)).resolves.toBe('failed');
    expect(store.remove).toHaveBeenCalledWith('seller-1');
  });
});

describe('busyFor', () => {
  it('offers every time if Google cannot be reached', async () => {
    connect();
    google.busyTimes.mockRejectedValue(new Error('timeout'));
    await expect(calendar.busyFor('seller-1', new Date(), new Date())).resolves.toEqual([]);
  });
});
