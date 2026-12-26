import { describe, expect, it } from 'vitest';
import { ApplicationError } from '../../src/errors.js';
import { TrustedProxies } from '../../src/http/client.js';

/** The client of a request from `address`, with what `for`, `proto` and `host` headers say of it. */
function clientOf(
  trusted: readonly string[] | undefined,
  address: string | undefined,
  forwarded: { for?: string; proto?: string; host?: string } = {},
  {
    host = 'app.internal:3000',
    secure = false,
  }: { host?: string | null; secure?: boolean } = {},
) {
  const headers = new Headers();
  if (host !== null) headers.set('host', host);
  for (const [name, value] of Object.entries(forwarded)) {
    headers.set(`x-forwarded-${name}`, value);
  }
  return new TrustedProxies(trusted).clientOf({ address, secure }, headers);
}

const PROXY = '10.0.0.1';
const SPOOFED = {
  for: '203.0.113.7',
  proto: 'https',
  host: 'evil.example.com',
};

describe('TrustedProxies', () => {
  it.each([
    ['nobody', undefined, PROXY],
    ['an empty list', [], PROXY],
    ['another address', ['10.0.0.2', '192.168.0.0/16'], PROXY],
    ['every address, over a Unix socket', ['0.0.0.0/0', '::/0'], undefined],
  ])('gives the connection when trusting %s', (_, trusted, address) => {
    expect(clientOf(trusted, address, SPOOFED)).toEqual({
      address,
      protocol: 'http',
      host: 'app.internal:3000',
    });
  });

  it.each([
    ['10.0.0.1', PROXY],
    ['10.0.0.0/8', PROXY],
    ['0.0.0.0/0', PROXY],
    ['uniquelocal', PROXY],
    ['uniquelocal', '172.31.0.1'],
    ['uniquelocal', 'fd12::1'],
    ['loopback', '127.0.0.1'],
    ['loopback', '::1'],
    ['loopback', '::ffff:127.0.0.1'],
    ['linklocal', '169.254.8.129'],
    ['linklocal', 'fe80::1%eth0'],
    ['2001:db8::/32', '2001:db8:1::1'],
    ['2001:db8::1', '2001:DB8:0::1'],
  ])('trusts %s for a connection from %s', (trusted, address) => {
    expect(clientOf([trusted], address, SPOOFED)).toEqual({
      address: '203.0.113.7',
      protocol: 'https',
      host: 'evil.example.com',
    });
  });

  it.each([
    ['the last one', '203.0.113.7', '203.0.113.7'],
    ['not what the client put first', '1.1.1.1, 203.0.113.7', '203.0.113.7'],
    [
      'the one before the trusted ones',
      '1.1.1.1, 203.0.113.7, 10.0.0.9,10.0.0.8',
      '203.0.113.7',
    ],
    ['the first when all are trusted', '10.0.0.3, 10.0.0.2', '10.0.0.3'],
    ['without its port', '203.0.113.7:4711', '203.0.113.7'],
    ['an IPv6 one', '2001:db8::7', '2001:db8::7'],
    ['an IPv6 one without its port', '[2001:db8::7]:4711', '2001:db8::7'],
    ['an IPv4 one as such', '::ffff:203.0.113.7', '203.0.113.7'],
    ['an IPv4 one written in hex', '::ffff:cb00:7107', '203.0.113.7'],
    ['one written in full', '0:0:0:0:0:FFFF:203.0.113.7', '203.0.113.7'],
    ['one before a hop in hex', '203.0.113.7, ::ffff:a00:2', '203.0.113.7'],
    ['an IPv6 one that maps none', '2001:db8::ffff:1:2', '2001:db8::ffff:1:2'],
    ['the proxy when it names nobody', 'unknown', PROXY],
    ['the last known one', '1.1.1.1, unknown, 10.0.0.2', '10.0.0.2'],
    ['the proxy without a header', undefined, PROXY],
    ['the proxy for an empty header', '', PROXY],
    ['the proxy for text', '203.0.113.7<script>', PROXY],
  ])('takes %s', (_, value, address) => {
    const forwarded = value === undefined ? {} : { for: value };
    expect(clientOf(['10.0.0.0/8'], PROXY, forwarded).address).toBe(address);
  });

  it.each([
    ['203.0.113.7', 'https', 'https'],
    ['203.0.113.7', 'HTTPS', 'https'],
    // What the client said of itself comes before what the proxy says.
    ['1.1.1.1, 203.0.113.7', 'https, http', 'http'],
    ['203.0.113.7, 10.0.0.2', 'https, http', 'https'],
    ['203.0.113.7, 10.0.0.2', 'https', 'https'],
    ['unknown', 'https', 'https'],
    ['203.0.113.7', 'gopher', 'http'],
    ['203.0.113.7', '', 'http'],
  ])('for %s, reads the protocol %s as %s', (chain, proto, protocol) => {
    const forwarded = { for: chain, proto };
    const client = clientOf(['10.0.0.0/8'], PROXY, forwarded);
    expect(client.protocol).toBe(protocol);
  });

  it('lets a proxy say that its own HTTPS connection carries HTTP', () => {
    const secure = { secure: true };
    expect(clientOf([PROXY], PROXY, {}, secure).protocol).toBe('https');
    expect(clientOf([PROXY], PROXY, { proto: 'http' }, secure).protocol).toBe(
      'http',
    );
  });

  it.each([
    ['shop.example.com', 'shop.example.com'],
    ['localhost:3000', 'localhost:3000'],
    ['[::1]:3000', '[::1]:3000'],
    ['evil.com/path', undefined],
    ['user@evil.com', undefined],
    ['a b', undefined],
    [null, undefined],
  ])('takes the host %s as %s', (host, expected) => {
    expect(clientOf([], PROXY, {}, { host }).host).toBe(expected);
    if (host === null) return;
    expect(clientOf([PROXY], PROXY, { host }).host).toBe(
      expected ?? 'app.internal:3000',
    );
  });

  it.each([
    'localhost',
    '',
    '10.0.0.0/',
    '10.0.0.0/33',
    '10.0.0.0/8/8',
    '::/129',
    '10.0.0',
    ' 10.0.0.1',
    'fe80::1%eth0',
    'constructor',
  ])('refuses to trust %j', (entry) => {
    expect(() => new TrustedProxies([entry])).toThrow(ApplicationError);
    expect(() => new TrustedProxies([entry])).toThrow(
      `trustProxy has ${JSON.stringify(entry)}`,
    );
  });

  it.each([true, 1, 'loopback'])('refuses %j in place of a list', (value) => {
    expect(() => new TrustedProxies(value as never)).toThrow(
      /trustProxy must be a list/,
    );
  });
});
