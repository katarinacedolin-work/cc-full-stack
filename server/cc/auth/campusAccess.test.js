const { isCampusVerified, assertCampusVerified } = require('./campusAccess');

const user = attributes => ({ id: { uuid: 'u1' }, attributes });

describe('campusAccess', () => {
  it('allows an active user with a verified @sdsu.edu email', () => {
    expect(
      isCampusVerified(user({ state: 'active', email: 'a@sdsu.edu', emailVerified: true }))
    ).toBe(true);
  });

  it('blocks an active user who has not verified their email', () => {
    const unverified = user({ state: 'active', email: 'a@sdsu.edu', emailVerified: false });
    expect(isCampusVerified(unverified)).toBe(false);
    expect(() => assertCampusVerified(unverified)).toThrow(
      expect.objectContaining({ status: 403, code: 'not-verified' })
    );
  });

  it('blocks a user who is not active yet', () => {
    expect(
      isCampusVerified(
        user({ state: 'pending-approval', email: 'a@sdsu.edu', emailVerified: true })
      )
    ).toBe(false);
  });

  it('blocks a verified email outside @sdsu.edu', () => {
    expect(
      isCampusVerified(user({ state: 'active', email: 'a@gmail.com', emailVerified: true }))
    ).toBe(false);
  });

  it('blocks a missing user', () => {
    expect(isCampusVerified(null)).toBe(false);
  });
});
