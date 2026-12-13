/**
 * The /api/cc error handler: what a failed request says to the person using the site.
 */

const http = require('http');
const express = require('express');
const { httpError } = require('../auth/httpError');
const router = require('./index');

const { describeError } = router;

const sdkError = status =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    status,
    code: 'ERR_BAD_REQUEST',
    isAxiosError: true,
    response: { status },
  });

describe('describeError', () => {
  it('keeps the message of an error from httpError, including a 5xx', () => {
    expect(describeError(httpError(404, 'post-not-found', 'That post is gone.'))).toEqual({
      status: 404,
      code: 'post-not-found',
      message: 'That post is gone.',
    });
    expect(describeError(httpError(503, 'sharetribe-not-configured', 'Keys missing.'))).toEqual({
      status: 503,
      code: 'sharetribe-not-configured',
      message: 'Keys missing.',
    });
  });

  it.each([
    [404, 'not-found'],
    [403, 'not-allowed'],
    [401, 'sign-in-required'],
    [409, 'conflict'],
    [429, 'slow-down'],
    [422, 'request-failed'],
  ])('gives a Sharetribe %i its own message, not the HTTP client one', (status, code) => {
    const described = describeError(sdkError(status));
    expect(described.code).toBe(code);
    expect(described.message).not.toMatch(/Request failed/);
  });

  it('treats a Sharetribe 5xx and an unknown error as a server error', () => {
    expect(describeError(sdkError(502))).toBeNull();
    expect(describeError(new Error('boom'))).toBeNull();
  });
});

describe('requests the body parser cannot read', () => {
  let server;
  let baseUrl;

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

  const post = body =>
    fetch(`${baseUrl}/board-posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });

  it('answers broken JSON with a 400', async () => {
    const response = await post('{"kind":');
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('bad-request');
  });

  it('answers a body over the limit with a 413', async () => {
    const response = await post(JSON.stringify({ text: 'x'.repeat(3 * 1024 * 1024) }));
    expect(response.status).toBe(413);
    expect((await response.json()).error.code).toBe('too-large');
  });
});
