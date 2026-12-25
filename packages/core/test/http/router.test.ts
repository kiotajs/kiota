import { describe, expect, it } from 'vitest';
import {
  compareKey,
  hides,
  isWellFormed,
  parsePath,
  samePath,
  type RoutePath,
} from '../../src/http/path.js';
import type { HttpMethod } from '../../src/http/request.js';
import { Router } from '../../src/http/router.js';

/** A router of `routes`, such as `GET /users/:id`, that finds them as given. */
function table(...routes: readonly string[]): Router<string> {
  const router = new Router<string>();
  for (const route of routes) {
    const [method = '', path = ''] = route.split(' ');
    router.add(method as HttpMethod, parsePath(path), route);
  }
  return router;
}

describe('Router', () => {
  it('ignores case in literals and one trailing slash', () => {
    const router = table('GET /Users/:id', 'GET /');
    expect(router.find('GET', '/users/A%20b/')).toEqual({
      route: 'GET /Users/:id',
      params: { id: 'A b' },
    });
    expect(router.find('GET', '/users/7//')).toBeUndefined();
    expect(router.find('GET', '/users')).toBeUndefined();
    expect(router.find('GET', '/users/')).toBeUndefined();
    expect(router.find('GET', '/')?.route).toBe('GET /');
  });

  it('gives a wildcard the rest of the path, which must not be empty', () => {
    const router = table('GET /files/*path');
    expect(router.find('GET', '/files/a/b.txt')?.params).toEqual({
      path: 'a/b.txt',
    });
    expect(router.find('GET', '/files')).toBeUndefined();
    expect(router.find('GET', '/files//')).toBeUndefined();
  });

  it('matches text a URL encodes, written either way', () => {
    for (const path of ['/café menu/:id', '/caf%c3%a9%20menu/:id']) {
      const router = table(`GET ${encodeURI(decodeURI(path))}`);
      for (const request of ['/caf%C3%A9%20menu/7', '/café menu/7']) {
        expect(router.find('GET', request)?.params).toEqual({ id: '7' });
      }
      expect(router.find('GET', '/cafe menu/7')).toBeUndefined();
    }
  });

  it('answers with the first route added, not the most specific', () => {
    const router = table('GET /:a/list', 'GET /users/:id', 'GET /*rest');
    expect(router.find('GET', '/users/list')?.params).toEqual({ a: 'users' });
    expect(router.find('GET', '/users/7')?.params).toEqual({ id: '7' });
    expect(router.find('GET', '/other/7')?.params).toEqual({ rest: 'other/7' });
  });

  it('answers HEAD with a GET route, and lists the methods of a path in order', () => {
    const router = table('DELETE /a', 'POST /:any', 'GET /a', 'HEAD /b');
    expect(router.find('HEAD', '/a')?.route).toBe('GET /a');
    expect(router.methodsFor('/a')).toEqual(['GET', 'HEAD', 'POST', 'DELETE']);
    expect(router.methodsFor('/b')).toEqual(['HEAD', 'POST']);
    expect(router.methodsFor('/a/b')).toEqual([]);
  });

  it('agrees with a plain look through the routes, on many tables', () => {
    const pick = random(7);
    const inRoutes = ['a', 'B', 'x.y', 'x-y', 'é', '%61', 'a%2Fb', ':p', ':q'];
    const inPaths = ['a', 'b', 'x.y', 'X-Y', '%C3%A9', '%61', 'a%2fb', '', 'z'];
    const methods = ['GET', 'HEAD', 'POST'] as const;
    const path = (parts: readonly string[], length: number): string[] =>
      Array.from({ length }, () => parts[pick(parts.length)] ?? '');
    for (let round = 0; round < 500; round += 1) {
      const routes = Array.from({ length: 1 + pick(6) }, () => {
        // Each parameter needs a name of its own.
        const parts = path(inRoutes, pick(4)).map((part, index) =>
          part.startsWith(':') ? part + String(index) : part,
        );
        if (pick(4) === 0) parts.push('*rest');
        return `${methods[pick(3)] ?? 'GET'} /${parts.join('/')}`;
      });
      const router = table(...routes);
      for (let request = 0; request < 20; request += 1) {
        const method = methods[pick(3)] ?? 'GET';
        const url = `/${path(inPaths, pick(4)).join('/')}`;
        expect(
          router.find(method, url),
          `${method} ${url} on ${routes.join(', ')}`,
        ).toEqual(firstMatch(routes, method, url));
      }
    }
  });
});

describe('Comparing paths', () => {
  it.each([
    ['/users/:id', '/Users/:name/', true],
    ['/users/:id', '/users/me', false],
    ['/files/*a', '/files/*b', true],
    ['/files/*a', '/files/:b', false],
    ['/café menu', '/caf%c3%a9%20menu', true],
  ])('%s and %s match the same requests: %s', (a, b, same) => {
    expect(samePath(parsePath(a), parsePath(b))).toBe(same);
  });

  it.each([
    ['/users/:id', '/users/me', true],
    ['/users/me', '/users/:id', false],
    ['/files/*path', '/files/:a/b', true],
    ['/files/:a', '/files/*path', false],
  ])('%s leaves %s nothing to match: %s', (first, second, hidden) => {
    expect(hides(parsePath(first), parsePath(second))).toBe(hidden);
  });
});

describe('isWellFormed', () => {
  it.each([
    ['/users/7', true],
    ['/caf%C3%A9', true],
    ['/%E0%A4%A', false],
    ['/%C3/%A9', false],
    ['/100%', false],
  ])('%s: %s', (path, expected) => {
    expect(isWellFormed(path)).toBe(expected);
  });
});

/** What kiota's rules say, one route after the other: the reference for the router. */
function firstMatch(routes: readonly string[], method: string, path: string) {
  for (const route of routes) {
    const [own = '', text = ''] = route.split(' ');
    if (own !== method && !(method === 'HEAD' && own === 'GET')) continue;
    const params = matchPath(parsePath(text), path);
    if (params !== undefined) return { route, params };
  }
  return undefined;
}

function matchPath(route: RoutePath, path: string) {
  const trimmed = path.length > 1 ? path.replace(/\/$/, '') : path;
  const got = trimmed === '/' ? [] : trimmed.slice(1).split('/');
  const params: Record<string, string> = {};
  for (const [index, segment] of route.segments.entries()) {
    if (segment.kind === 'wildcard') {
      const rest = got.slice(index);
      if (rest.join('') === '') return undefined;
      params[segment.name] = rest.map(decodeURIComponent).join('/');
      return params;
    }
    const value = got[index];
    if (value === undefined || value === '') return undefined;
    if (segment.kind === 'param') {
      params[segment.name] = decodeURIComponent(value);
    } else if (compareKey(segment.text) !== compareKey(value)) {
      return undefined;
    }
  }
  return route.segments.length === got.length ? params : undefined;
}

/** Numbers below what it is asked for, the same ones each run (mulberry32). */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * below);
  };
}
