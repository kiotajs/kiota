import { describe, expect, it } from 'vitest';
import {
  hides,
  matchPath,
  parsePath,
  samePath,
} from '../../src/app/http/path.js';

describe('parsePath', () => {
  it('takes text a URL encodes, written either way', () => {
    const plain = parsePath('/café menu/:id');
    const encoded = parsePath('/caf%c3%a9%20menu/:id');
    expect(plain.encoded).toBe('/caf%C3%A9%20menu/:id');
    expect(encoded.encoded).toBe('/caf%c3%a9%20menu/:id');
    expect(samePath(plain, encoded)).toBe(true);
    for (const path of [plain, encoded]) {
      expect(matchPath(path, '/caf%C3%A9%20menu/7')).toEqual({ id: '7' });
      expect(matchPath(path, '/café menu/7')).toEqual({ id: '7' });
      expect(matchPath(path, '/cafe menu/7')).toBeUndefined();
    }
  });

  it('reads literals, parameters and a last wildcard', () => {
    expect(parsePath('/files/:dir/*rest')).toEqual({
      text: '/files/:dir/*rest',
      encoded: '/files/:dir/*rest',
      segments: [
        { kind: 'literal', text: 'files' },
        { kind: 'param', name: 'dir' },
        { kind: 'wildcard', name: 'rest' },
      ],
    });
    expect(parsePath('/').segments).toEqual([]);
    expect(parsePath('/users/').segments).toEqual(parsePath('/users').segments);
  });
});

describe('matchPath', () => {
  const match = (route: string, path: string) =>
    matchPath(parsePath(route), path);

  it('ignores case in literals and one trailing slash', () => {
    expect(match('/Users/:id', '/users/A%20b/')).toEqual({ id: 'A b' });
    expect(match('/users', '/users//')).toBeUndefined();
    expect(match('/users/:id', '/users')).toBeUndefined();
  });

  it('gives a wildcard the rest of the path, which must not be empty', () => {
    expect(match('/files/*path', '/files/a/b.txt')).toEqual({
      path: 'a/b.txt',
    });
    expect(match('/files/*path', '/files')).toBeUndefined();
  });

  it('throws a URIError for a malformed escape', () => {
    expect(() => match('/users/:id', '/users/%E0%A4%A')).toThrow(URIError);
  });
});

describe('Comparing paths', () => {
  it.each([
    ['/users/:id', '/Users/:name/', true],
    ['/users/:id', '/users/me', false],
    ['/files/*a', '/files/*b', true],
    ['/files/*a', '/files/:b', false],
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
