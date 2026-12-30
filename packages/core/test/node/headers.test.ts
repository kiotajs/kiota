import { IncomingMessage, type IncomingHttpHeaders } from 'node:http';
import { Socket } from 'node:net';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { testLogger } from '@kiotajs/testing';
import { Application } from '../../src/index.js';
import { NodeEngine, requestHeaders } from '../../src/node/index.js';

function headersOf(headers: IncomingHttpHeaders): Headers {
  const request = new IncomingMessage(new Socket());
  request.headers = headers;
  return requestHeaders(request);
}

const given = {
  host: 'localhost',
  accept: '*/*',
  authorization: 'Bearer token',
  cookie: 'a=1; b=2',
  'set-cookie': ['c=3', 'd=4'],
  'x-many': '1, 2',
  'x-empty': '',
};

/** The same headers, all in a `Headers` from the start. */
function copied(): Headers {
  return new Headers([
    ...Object.entries({ ...given, 'set-cookie': 'c=3' }),
    ['set-cookie', 'd=4'],
  ]);
}

describe('requestHeaders', () => {
  const names = ['accept', 'Cookie', 'SET-COOKIE', 'x-empty', 'x-none'];
  const uses: Record<string, (headers: Headers) => unknown> = {
    get: (headers) => names.map((name) => headers.get(name)),
    has: (headers) => names.map((name) => headers.has(name)),
    'get and has of what every object inherits': (headers) => [
      headers.get('constructor'),
      headers.has('__proto__'),
    ],
    'for...of': (headers) => [...headers],
    entries: (headers) => [...headers.entries()],
    keys: (headers) => [...headers.keys()],
    values: (headers) => [...headers.values()],
    forEach: (headers) => {
      const seen: unknown[] = [];
      headers.forEach((value, name, all) => {
        seen.push([name, value, all === headers]);
      });
      return seen;
    },
    getSetCookie: (headers) => headers.getSetCookie(),
    set: (headers) => {
      headers.set('Accept', 'text/html');
      return [...headers];
    },
    append: (headers) => {
      headers.append('x-many', '3');
      return [...headers];
    },
    delete: (headers) => {
      headers.delete('cookie');
      return [headers.get('cookie'), headers.has('host'), [...headers]];
    },
    'new Headers': (headers) => [...new Headers(headers)],
    'new Request': (headers) => [
      ...new Request('http://localhost', { headers }).headers,
    ],
    'new Response': (headers) => [...new Response(null, { headers }).headers],
    inspect: (headers) => inspect(headers),
  };

  it.each(Object.entries(uses))(
    '%s sees what it would of a Headers that has them all',
    (_, use) => {
      expect(use(headersOf(given))).toEqual(use(copied()));
      const read = headersOf(given);
      read.get('accept');
      expect(use(read)).toEqual(use(copied()));
    },
  );

  it('gives a Headers, equal to one that has the same', () => {
    expect(headersOf(given)).toBeInstanceOf(Headers);
    expect(headersOf(given)).toEqual(copied());
    expect(headersOf(given)).not.toEqual(new Headers({ accept: '*/*' }));
  });

  it('refuses a name that is none, as Headers does', () => {
    expect(() => headersOf(given).get('no name')).toThrow(TypeError);
    expect(() => headersOf(given).has('')).toThrow(TypeError);
  });

  it.each([
    // Both, so that an app doesn't take the client's for its own.
    [
      'a name in capitals beside the same',
      { 'x-id': '1', 'X-Id': '2' },
      '1, 2',
    ],
    ['a name in capitals', { 'X-Id': '1' }, '1'],
    ['a number', { 'x-id': 7 as unknown as string }, '7'],
    ['space around a value', { 'x-id': '1\n' }, '1'],
    ['a repeated one, empty the last time', { 'x-id': '1, ' }, '1,'],
    ['a list', { 'x-id': ['1', '2'] }, '1, 2'],
    ['nothing', { 'x-id': undefined }, null],
  ])('reads as a copy has it: %s', (_, added: IncomingHttpHeaders, value) => {
    expect(headersOf({ ...given, ...added }).get('x-id')).toBe(value);
    expect(headersOf({ ...given, ...added }).has('x-id')).toBe(value !== null);
  });

  it.skipIf('Bun' in globalThis || 'Deno' in globalThis)(
    'reads one header without copying the others',
    () => {
      const read: unknown[] = [];
      const headers = headersOf(
        new Proxy(given, {
          get(target, name) {
            read.push(name);
            return Reflect.get(target, name) as unknown;
          },
        }),
      );
      expect(headers.get('authorization')).toBe('Bearer token');
      expect(headers.has('x-none')).toBe(false);
      expect(read).toEqual(['authorization', 'x-none']);
    },
  );

  it('passes them all on to another server with fetch', async () => {
    const app = new Application(new NodeEngine(), {
      config: {},
      log: testLogger(),
    });
    app
      .get('/user', ({ headers }) => [
        headers.get('x-user'),
        headers.get('cookie'),
      ])
      .get('/front', async ({ headers, client }) => {
        const response = await fetch(`http://${String(client.host)}/user`, {
          headers,
        });
        return response.json();
      });
    const { port } = await app.start({ host: '127.0.0.1' });
    try {
      const response = await fetch(`http://127.0.0.1:${String(port)}/front`, {
        headers: { 'x-user': 'ada', cookie: 'a=1; b=2' },
      });
      expect(await response.json()).toEqual(['ada', 'a=1; b=2']);
    } finally {
      await app.stop();
    }
  });
});
