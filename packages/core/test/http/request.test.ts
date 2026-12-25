import { describe, expect, it } from 'vitest';
import { readTarget } from '../../src/http/request.js';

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
