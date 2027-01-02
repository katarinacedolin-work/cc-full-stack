const { clientIp } = require('./clientIp');

describe('clientIp', () => {
  const before = process.env.RENDER;
  afterEach(() => {
    if (before === undefined) delete process.env.RENDER;
    else process.env.RENDER = before;
  });

  const request = header => ({ ip: '10.0.0.1', headers: { 'cf-connecting-ip': header } });

  it('uses the address Cloudflare saw when running on Render', () => {
    process.env.RENDER = 'true';
    expect(clientIp(request('203.0.113.7'))).toBe('203.0.113.7');
    expect(clientIp(request('2001:db8::1'))).toBe('2001:db8::1');
  });

  it('ignores the header away from Render, where anyone can send it', () => {
    delete process.env.RENDER;
    expect(clientIp(request('203.0.113.7'))).toBe('10.0.0.1');
  });

  it('falls back when the header is missing or is not an address', () => {
    process.env.RENDER = 'true';
    expect(clientIp(request(undefined))).toBe('10.0.0.1');
    expect(clientIp(request('203.0.113.7, 10.1.1.1'))).toBe('10.0.0.1');
  });
});
