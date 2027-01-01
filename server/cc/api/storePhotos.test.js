jest.mock('../db', () => ({ query: jest.fn() }));

const db = require('../db');
const photos = require('./storePhotos');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
const seller = { attributes: { profile: { metadata: { seller: true } } } };
const student = { attributes: { profile: {} } };
const mockRes = () => ({
  status: jest.fn().mockReturnThis(),
  set: jest.fn(),
  send: jest.fn(),
  end: jest.fn(),
});
const upload = (user, body) =>
  photos.uploadHeader({ approvedUser: { user, userId: 'u1' }, body }, mockRes());

beforeEach(() => db.query.mockReset().mockResolvedValue({ rows: [] }));

describe('store header photos', () => {
  it("saves a seller's photo under their own id", async () => {
    await upload(seller, JPEG);
    expect(db.query.mock.calls[0][1]).toEqual(['u1', 'image/jpeg', JPEG]);
  });

  it('refuses a student who is not a seller', async () => {
    await expect(upload(student, JPEG)).rejects.toMatchObject({ status: 403 });
    expect(db.query).not.toHaveBeenCalled();
  });

  it('refuses a file that is not a photo, and one that is too large', async () => {
    await expect(upload(seller, Buffer.from('<svg onload=x>'))).rejects.toMatchObject({
      code: 'image-invalid',
    });
    const large = Buffer.concat([JPEG, Buffer.alloc(photos.MAX_HEADER_BYTES)]);
    await expect(upload(seller, large)).rejects.toMatchObject({ status: 413 });
    expect(db.query).not.toHaveBeenCalled();
  });

  it('answers 404 when the seller has no photo', async () => {
    await expect(photos.showHeader({ params: { userId: 'u1' } }, mockRes())).rejects.toMatchObject({
      status: 404,
    });
  });
});
