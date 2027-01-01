jest.mock('./requireUser', () => ({
  requireApprovedUser: jest.fn(async () => ({ userId: 'me' })),
}));
jest.mock('./safety', () => ({
  withoutBlocked: jest.fn(async (userId, rows) => rows.filter(row => row.id !== 'blocked')),
}));
const mockQuery = jest.fn();
jest.mock('../integrationSdk', () => ({
  getIntegrationSdk: () => ({ users: { query: mockQuery } }),
}));

const { requireApprovedUser } = require('./requireUser');
const safety = require('./safety');
const people = require('./people');

const student = (id, displayName, extra = {}) => ({
  id: { uuid: id },
  attributes: {
    state: 'active',
    emailVerified: true,
    email: `${id}@sdsu.edu`,
    profile: { displayName },
    ...extra,
  },
});

const search = async q => {
  const res = { json: jest.fn() };
  await people.search({ query: { q } }, res);
  return res.json.mock.calls[0][0].people;
};

describe('student search', () => {
  beforeEach(() => {
    people.forgetStudents();
    mockQuery.mockReset();
    // The project's Jest settings wipe mock implementations before every test.
    requireApprovedUser.mockImplementation(async () => ({ userId: 'me' }));
    safety.withoutBlocked.mockImplementation(async (userId, rows) =>
      rows.filter(row => row.id !== 'blocked')
    );
    mockQuery.mockResolvedValue({
      data: {
        meta: { totalPages: 1 },
        data: [
          student('me', 'Maya Self'),
          student('a', 'Maya Torres'),
          student('blocked', 'Maya Blocked'),
          student('b', 'Maya Banned', { banned: true }),
          student('c', 'Maya Unverified', { emailVerified: false }),
        ],
      },
    });
  });

  it('finds verified students, without yourself, blocked or banned people, or emails', async () => {
    expect(await search('may')).toEqual([{ id: 'a', name: 'Maya Torres', initials: 'MT' }]);
    expect(await search('ma to')).toHaveLength(1);
    expect(await search('orres')).toEqual([]);
  });

  it('needs two letters', async () => {
    expect(await search('m')).toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('says search is unavailable when Sharetribe cannot be read', async () => {
    mockQuery.mockRejectedValue(new Error('no keys'));
    await expect(search('may')).rejects.toMatchObject({ status: 503 });
  });
});
