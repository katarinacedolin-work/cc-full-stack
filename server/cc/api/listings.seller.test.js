jest.mock('../../api-util/sdk', () => ({ getSdk: jest.fn() }));
jest.mock('../auth/campusAccess', () => ({ assertCampusVerified: () => {} }));
const { getSdk } = require('../../api-util/sdk');
const listings = require('./listings');
const run = async metadata => {
  const createDraft = jest.fn(async () => {
    throw Object.assign(new Error('stop'), { status: 418 });
  });
  getSdk.mockReturnValue({
    currentUser: {
      show: async () => ({
        data: {
          data: {
            id: { uuid: 'u' + Math.random() },
            attributes: { profile: { metadata, publicData: {} } },
          },
        },
      }),
    },
    ownListings: { createDraft },
  });
  let err;
  try {
    await listings.create(
      {
        body: {
          draft: true,
          kind: 'product',
          title: 'Test item',
          description: 'A test item',
          price: 5,
        },
      },
      { status: () => ({ json: () => {} }), json: () => {} }
    );
  } catch (e) {
    err = e;
  }
  return {
    code: err && (err.code || err.message),
    status: err && err.status,
    called: createDraft.mock.calls.length,
  };
};
test('flagged seller with no store reaches createDraft', async () => {
  const r = await run({ seller: true });
  expect(r.called).toBe(1);
});
test('unflagged student with no store is still refused', async () => {
  const r = await run({});
  expect(r.status).toBe(403);
  expect(r.called).toBe(0);
});
