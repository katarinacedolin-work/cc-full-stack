/**
 * POST /api/cc/images: the session is checked before the raw body parser buffers an upload.
 * Mounts the real /api/cc router, so moving the body parser in front of the check fails here.
 */

jest.mock('./requireUser', () => ({
  requireUser: jest.fn(),
  requireApprovedUser: jest.fn(),
}));
jest.mock('../db', () => ({ query: jest.fn().mockResolvedValue({ rows: [] }) }));

const http = require('http');
const express = require('express');
const { httpError } = require('../auth/httpError');
const { requireApprovedUser } = require('./requireUser');
const images = require('./images');
const db = require('../db');
const router = require('./index');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

const uploadResponse = (
  variants = { 'listing-card': { url: 'https://sharetribe.imgix.net/card.jpg' } }
) => ({
  data: { data: { id: { uuid: 'image-1' }, attributes: { variants } } },
});

describe('POST /api/cc/images', () => {
  let server;
  let baseUrl;
  let sdk;

  beforeAll(async () => {
    const app = express();
    app.use('/api/cc', router);
    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/cc`;
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  beforeEach(() => {
    sdk = { images: { upload: jest.fn().mockResolvedValue(uploadResponse()) } };
    requireApprovedUser.mockReset();
    requireApprovedUser.mockResolvedValue({ sdk, user: {}, userId: 'user-1' });
  });

  const post = (body, { query = '', headers = {} } = {}) =>
    fetch(`${baseUrl}/images${query}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', ...headers },
      body,
    });

  describe('when the caller is not signed in', () => {
    beforeEach(() => {
      requireApprovedUser.mockRejectedValue(
        httpError(401, 'sign-in-required', 'Sign in to continue.')
      );
    });

    it('answers 401 and never reaches the upload handler', async () => {
      const uploadSpy = jest.spyOn(images, 'upload');
      const res = await post(JPEG);

      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe('sign-in-required');
      expect(sdk.images.upload).not.toHaveBeenCalled();
      uploadSpy.mockRestore();
    });

    it('answers before the body has been sent: the check runs before the body parser', async () => {
      // Declare a 1 MB body, send a few bytes and never finish. If the raw parser ran first it
      // would sit waiting for the rest of the body and no answer would come back.
      const req = http.request(`${baseUrl}/images`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(1024 * 1024) },
      });
      const status = await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('No answer while the body was still unsent')),
          3000
        );
        req.on('response', res => {
          clearTimeout(timer);
          res.resume();
          resolve(res.statusCode);
        });
        req.on('error', err => {
          if (err.code !== 'ECONNRESET' && err.code !== 'EPIPE') {
            clearTimeout(timer);
            reject(err);
          }
        });
        req.write(Buffer.alloc(16));
      });
      req.destroy();

      expect(status).toBe(401);
      expect(sdk.images.upload).not.toHaveBeenCalled();
    });
  });

  describe('when the student is not approved', () => {
    it('answers with the campus-access error', async () => {
      requireApprovedUser.mockRejectedValue(
        httpError(403, 'campus-email-required', 'Verify your SDSU email to continue.')
      );

      const res = await post(JPEG);

      expect(res.status).toBe(403);
      expect((await res.json()).error.code).toBe('campus-email-required');
      expect(sdk.images.upload).not.toHaveBeenCalled();
    });
  });

  describe('Content-Length over the limit', () => {
    it('is refused with 413 before the user lookup or any buffering', async () => {
      // fetch cannot send a lying Content-Length, so use a raw request.
      const status = await new Promise((resolve, reject) => {
        const req = http.request(
          `${baseUrl}/images`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'image/jpeg',
              'Content-Length': String(images.MAX_IMAGE_BYTES + 1),
            },
          },
          res => {
            res.resume();
            resolve(res.statusCode);
          }
        );
        req.on('error', err => {
          // The server may close the socket after answering; the status is what matters.
          if (err.code !== 'ECONNRESET' && err.code !== 'EPIPE') {
            reject(err);
          }
        });
        req.end(Buffer.alloc(16));
      });

      expect(status).toBe(413);
      expect(requireApprovedUser).not.toHaveBeenCalled();
      expect(sdk.images.upload).not.toHaveBeenCalled();
    });
  });

  describe('when the student is approved', () => {
    it('uploads the bytes and answers 201 with the preview url', async () => {
      const res = await post(JPEG, { query: '?filename=my%20photo.jpg' });

      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({
        image: { id: 'image-1', url: 'https://sharetribe.imgix.net/card.jpg', filename: 'my_photo.jpg' },
      });
      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('uploaded_images'), [
        'image-1',
        'user-1',
        'https://sharetribe.imgix.net/card.jpg',
      ]);
      expect(sdk.images.upload).toHaveBeenCalledTimes(1);
      const [params, options] = sdk.images.upload.mock.calls[0];
      // A bare Buffer would be sent as text and arrive damaged.
      expect(params.image).toBeInstanceOf(Blob);
      expect(Buffer.from(await params.image.arrayBuffer()).equals(JPEG)).toBe(true);
      expect(options).toEqual({ expand: true });
    });

    it('looks the user up once per upload', async () => {
      await post(JPEG);

      expect(requireApprovedUser).toHaveBeenCalledTimes(1);
    });

    it('falls back to the first variant when no preferred one exists', async () => {
      sdk.images.upload.mockResolvedValue(
        uploadResponse({ other: { url: 'https://sharetribe.imgix.net/other.jpg' } })
      );

      const res = await post(JPEG);

      expect((await res.json()).image.url).toBe('https://sharetribe.imgix.net/other.jpg');
    });

    it('answers 400 when the body is empty', async () => {
      const res = await post(Buffer.alloc(0));

      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe('image-required');
      expect(sdk.images.upload).not.toHaveBeenCalled();
    });

    it('answers 401 when Sharetribe rejects the session during upload', async () => {
      sdk.images.upload.mockRejectedValue({ status: 401 });

      const res = await post(JPEG);

      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe('sign-in-required');
    });

    it('passes Sharetribe validation messages through', async () => {
      sdk.images.upload.mockRejectedValue({
        status: 400,
        data: { errors: [{ title: 'Unsupported image format' }] },
      });

      const res = await post(JPEG);

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: { code: 'upload-failed', message: 'Unsupported image format' },
      });
    });
  });
});
