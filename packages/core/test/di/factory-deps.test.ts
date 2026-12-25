import { describe, expect, expectTypeOf, it } from 'vitest';
import { Container, RegistrationError, Token } from '../../src/index.js';
import { key } from '../keys.js';

class Pool {
  closed = false;
  constructor(readonly url: string) {}
}
const Url = new Token<string>('Url');
const Size = new Token<number>('Size');

describe('factory with dependencies', () => {
  it('gives the factory the services its keys name, in order, with options', async () => {
    const container = new Container()
      .value(Url, 'db://main')
      .value(Size, 4)
      .factory(
        Pool,
        [Url, Size],
        (url, size) => {
          expectTypeOf(url).toBeString();
          expectTypeOf(size).toBeNumber();
          return new Pool(`${url}?size=${String(size)}`);
        },
        {
          dispose: (pool) => {
            pool.closed = true;
          },
        },
      );
    const pool = container.get(Pool);
    expect(pool.url).toBe('db://main?size=4');
    expect(container.get(Pool)).toBe(pool);
    await container.dispose();
    expect(pool.closed).toBe(true);
  });

  it('takes an async factory, and an empty list', async () => {
    const Ready = new Token<Promise<number>>('Ready');
    const container = new Container()
      .factory(Size, [], () => 2)
      .factory(Ready, [Size], async (size) => Promise.resolve(size * 2));
    await container.build();
    expect(await container.get(Ready)).toBe(4);
  });

  it('types what the factory takes and returns', () => {
    // Type checks only: never run.
    const check = (container: Container): void => {
      // @ts-expect-error a Pool is not what the Url key stands for
      container.factory(Url, [Pool], (pool) => pool);
      // @ts-expect-error Size is a number
      container.factory(Pool, [Size], (url: string) => new Pool(url));
      // @ts-expect-error a string is not a key
      container.factory(Pool, ['url'], () => new Pool(''));
    };
    expectTypeOf(check).toBeFunction();
  });

  it('refuses keys that are not keys, and a missing factory', () => {
    const container = new Container();
    expect(() => container.factory(key('a'), [42] as never, () => 1)).toThrow(
      new RegistrationError(
        'The dependencies of Token(a) must be an array of keys (classes or tokens).',
      ),
    );
    expect(() =>
      container.factory(key('a'), [Url], undefined as never),
    ).toThrow(
      new RegistrationError('The factory for Token(a) must be a function.'),
    );
  });
});
