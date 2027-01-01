const google = require('../calendar/google');
const store = require('../calendar/store');
const { requireApprovedUser } = require('./requireUser');
const calendar = require('./calendar');

jest.mock('../calendar/google');
jest.mock('../calendar/store');
jest.mock('./requireUser');
jest.mock('../../log');

const SCOPES = ['events', 'freebusy'];

const response = () => ({ redirect: jest.fn(), clearCookie: jest.fn() });
const request = (cookie, state) => ({
  cookies: { 'cc-calendar-state': cookie },
  query: { code: 'code', state },
});

beforeEach(() => {
  jest.resetAllMocks();
  google.CALENDAR_SCOPES = SCOPES;
  requireApprovedUser.mockResolvedValue({ userId: 'seller-1' });
  google.exchangeCode.mockResolvedValue({ refresh_token: 'r', scope: SCOPES.join(' ') });
});

const result = res => res.redirect.mock.calls[0][0].split('calendar=')[1];

describe('Google Calendar callback', () => {
  it('saves the connection for the student who started it', async () => {
    const res = response();
    await calendar.callback(request('abc.seller-1', 'abc'), res);
    expect(result(res)).toBe('connected');
    expect(store.save).toHaveBeenCalledWith('seller-1', '', 'r');
  });

  it.each([
    ['no cookie', '', 'abc'],
    ['another state', 'abc.seller-1', 'zzz'],
    ['another account', 'abc.seller-2', 'abc'],
  ])('refuses %s', async (name, cookie, state) => {
    const res = response();
    await calendar.callback(request(cookie, state), res);
    expect(result(res)).toBe('cancelled');
    expect(store.save).not.toHaveBeenCalled();
  });

  it('asks again if a permission was left unticked', async () => {
    google.exchangeCode.mockResolvedValue({ refresh_token: 'r', scope: 'events' });
    const res = response();
    await calendar.callback(request('abc.seller-1', 'abc'), res);
    expect(result(res)).toBe('permissions');
    expect(store.save).not.toHaveBeenCalled();
  });
});
