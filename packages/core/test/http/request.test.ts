import { describe, expect, it, vi } from 'vitest';
import { readQuery, readTarget } from '../../src/http/request.js';

describe('readTarget', () => {
  it.each([
    ['/users/7?page=2&q=a?b', '/users/7', 'page=2&q=a?b'],
    ['/', '/', ''],
    ['/a%2Fb?', '/a%2Fb', ''],
    ['/a?x=1#top', '/a', 'x=1'],
    // As a client sends them to a proxy.
    ['http://example.com/users?page=2', '/users', 'page=2'],
    ['http://example.com', '/', ''],
    ['http://example.com?a=1', '/', 'a=1'],
    // `OPTIONS *`, and one of no use to anybody.
    ['*', '*', ''],
    ['', '/', ''],
  ])('reads %s', (url, path, search) => {
    expect(readTarget(url)).toEqual({ path, search });
  });
});

describe('readQuery', () => {
  const read = (search: string): Promise<unknown> =>
    readQuery(
      {
        method: 'GET',
        path: '/',
        params: {},
        query: new URLSearchParams(search),
        headers: new Headers(),
      },
      (value) => value,
    );

  it('gives a text for a key given once, and a list for more', async () => {
    const query = await read('tag=a&page=2&tag=b&empty=&tag=c&__proto__=x');
    expect(Object.entries(query as object)).toEqual([
      ['tag', ['a', 'b', 'c']],
      ['page', '2'],
      ['empty', ''],
      ['__proto__', 'x'],
    ]);
  });

  it('reads the query once, however many keys it has', async () => {
    const search = Array.from({ length: 4000 }, (_, i) => `k${String(i)}=`);
    // Each of these searches the whole query.
    const getAll = vi.spyOn(URLSearchParams.prototype, 'getAll');
    const get = vi.spyOn(URLSearchParams.prototype, 'get');
    try {
      const query = await read(search.join('&'));
      expect(Object.keys(query as object)).toHaveLength(4000);
      expect(getAll).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
    } finally {
      getAll.mockRestore();
      get.mockRestore();
    }
  });
});
