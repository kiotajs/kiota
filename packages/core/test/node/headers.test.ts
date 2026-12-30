import { IncomingMessage, type IncomingHttpHeaders } from 'node:http';
import { Socket } from 'node:net';
import { inspect } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { testLogger } from '@kiotajs/testing';
import { Application } from '../../src/index.js';
import { NodeEngine, requestHeaders } from '../../src/node/index.js';

/** Bun and Deno copy them all at once. */
const COPIES_AT_ONCE = 'Bun' in globalThis || 'Deno' in globalThis;

function headersOf(headers: IncomingHttpHeaders): Headers {
  const request = new IncomingMessage(new Socket());
  request.headers = headers;
  return requestHeaders(request);
}

/** Text under names in lower case, as nearly all are: Node.js copies those late. */
const given = {
  host: 'localhost',
  accept: '*/*',
  authorization: 'Bearer token',
  cookie: 'a=1; b=2',
  'x-many': '1, 2',
  'x-empty': '',
};

/** The same headers, all in a `Headers` from the start. */
function copied(): Headers {
  return new Headers(given);
}

/** What may have been done with a request's headers before. */
const states: Record<string, (headers: Headers) => unknown> = {
  'when none is read': () => undefined,
  'once one is read': (headers) => headers.get('accept'),
  'once they are copied': (headers) => headers.keys(),
};

describe('requestHeaders', () => {
  const names = ['accept', 'Cookie', 'X-MANY', 'x-empty', 'x-none'];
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
      for (const [state, read] of Object.entries(states)) {
        const headers = headersOf(given);
        read(headers);
        expect(use(headers), state).toEqual(use(copied()));
      }
    },
  );

  it('gives a Headers, equal to one that has the same', () => {
    expect(headersOf(given)).toBeInstanceOf(Headers);
    expect(headersOf(given)).toEqual(copied());
    expect(headersOf(given)).not.toEqual(new Headers({ accept: '*/*' }));
    // With which Node.js passes them on faster.
    expect(headersOf(given)[Symbol.iterator]).toBe(Headers.prototype.entries);
  });

  it('keeps them as they were, whatever changes in the request', () => {
    for (const [state, read] of Object.entries(states)) {
      const inRequest: IncomingHttpHeaders = { ...given };
      const headers = headersOf(inRequest);
      read(headers);
      delete inRequest.authorization;
      inRequest.accept = 'text/html';
      inRequest['x-later'] = '1';
      expect(headers.get('accept'), state).toBe('*/*');
      expect(headers.has('x-later'), state).toBe(false);
      expect(headers.get('authorization'), state).toBe('Bearer token');
      expect([...headers], state).toEqual([...copied()]);
    }
  });

  it.each(['get', 'has'] as const)(
    '%s refuses what is no name, as that of a Headers does',
    (read) => {
      const ask = (headers: Headers, ...args: string[]): unknown =>
        Reflect.apply(headers[read], headers, args);
      expect(() => ask(headersOf(given), 'no name')).toThrow(TypeError);
      expect(() => ask(headersOf(given), '')).toThrow(TypeError);
      expect(() => ask(headersOf(given))).toThrow(TypeError);
      // The sign for kelvin, which is a `k` in lower case.
      expect(() => ask(headersOf({ k: '1' }), '\u212A')).toThrow(TypeError);
    },
  );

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

  it.each([
    ['a list', ['c=3', 'd=4'], ['c=3', 'd=4']],
    ['text', 'c=3' as unknown as string[], ['c=3']],
  ])('has the cookies to set from %s', (_, cookies, each) => {
    const headers = headersOf({ ...given, 'set-cookie': cookies });
    expect(headers.getSetCookie()).toEqual(each);
    expect(headers.get('set-cookie')).toBe(each.join(', '));
  });

  it('takes, trims and refuses each character as Headers does', () => {
    /** What it reads, or that it refuses to. */
    const answer = (name: string, value: string, make: typeof headersOf) => {
      try {
        const headers = make({ [name]: value });
        return [headers.get(name), headers.has(name)].join();
      } catch (error) {
        return (error as Error).name;
      }
    };
    const plain = (headers: IncomingHttpHeaders) =>
      new Headers(headers as Record<string, string>);
    const different: string[] = [];
    // Those of a byte, and some that a header can't have.
    for (let code = 0; code < 0x180; code += 1) {
      const character = String.fromCharCode(code);
      for (const [name, value] of [
        ['x-id', character],
        ['x-id', `${character}a`],
        ['x-id', `a${character}`],
        ['x-id', `a${character}a`],
        [`x${character}`, '1'],
      ] as const) {
        if (answer(name, value, headersOf) === answer(name, value, plain)) {
          continue;
        }
        different.push(`${code.toString(16)}: ${inspect({ [name]: value })}`);
      }
    }
    expect(different).toEqual([]);
  });

  it.skipIf(COPIES_AT_ONCE)(
    'reads the others when Headers refuses one, however often all are asked for',
    () => {
      // As middleware may set it: Node.js takes none from a client.
      const refused = { 'x-name': 'Łukasz', 'x-last': '1' };
      const headers = headersOf({ ...given, ...refused });
      for (let time = 0; time < 2; time += 1) {
        expect(headers.get('authorization')).toBe('Bearer token');
        expect(headers.get('x-last')).toBe('1');
        expect(headers.has('x-none')).toBe(false);
        expect(() => headers.get('x-name')).toThrow(TypeError);
        expect(() => headers.has('x-name')).toThrow(TypeError);
        expect(() => [...headers]).toThrow(TypeError);
        expect(() => new Headers(headers)).toThrow(TypeError);
      }
    },
  );

  const methods = [
    ...['get', 'has', 'set', 'append', 'delete', 'getSetCookie'],
    ...['entries', 'keys', 'values', 'forEach'],
  ].map((name): [PropertyKey, string] => [name, name]);
  it.each([...methods, [Symbol.iterator, 'for...of'] as const])(
    'lets a test replace %s, and watch it',
    (name, use) => {
      const replaced = headersOf(given);
      const replacement = () => 'replaced';
      expect(Reflect.set(replaced, name, replacement)).toBe(true);
      expect(Reflect.get(replaced, name)).toBe(replacement);

      const watched = headersOf(given);
      const spy = vi.spyOn(watched, name as 'get');
      expect(uses[use]?.(watched)).toEqual(uses[use]?.(copied()));
      expect(spy).toHaveBeenCalled();
    },
  );

  it('has every member that a Headers has', () => {
    const prototype = Object.getPrototypeOf(headersOf(given)) as object;
    // Its own, even one that a later Node.js adds: before they are copied, an
    // inherited one would see no headers.
    const inherited = Object.getOwnPropertyNames(Headers.prototype).filter(
      (name) => !Object.hasOwn(prototype, name),
    );
    expect(inherited).toEqual([]);
    expect(Reflect.get(prototype, 'constructor')).toBe(Headers);
    expect(Reflect.get(prototype, Symbol.iterator)).toBeTypeOf('function');
  });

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
