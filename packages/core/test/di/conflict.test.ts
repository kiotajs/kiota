import { describe, expect, it } from 'vitest';
import { Container } from '../../src/index.js';
import { Resource } from './fixtures.js';

describe('Conflict policy', () => {
  it('throws on a second registration by default', () => {
    const container = new Container().value('k', 1);
    expect(() => container.value('k', 2)).toThrow(/already registered/);
  });

  it('keeps the first registration with keep-first', () => {
    const container = new Container({ onConflict: 'keep-first' })
      .value('k', 'test double')
      .factory('k', () => 'real', { lifetime: 'singleton' });
    expect(container.get('k')).toBe('test double');
  });

  it('applies to scope values, never claims an ignored value, and leaves multi alone', async () => {
    const container = new Container({ onConflict: 'keep-first' })
      .value('list', 1, { multi: true })
      .value('list', 2, { multi: true });
    const ignored = new Resource();
    container.value('r', 'kept');
    container.value('r', ignored);
    container.factory('owner', () => ignored, { lifetime: 'singleton' });
    container.get('owner');
    const scope = container.createScope().value('id', 'a').value('id', 'b');
    expect(scope.get('id')).toBe('a');
    expect(container.getAll('list')).toEqual([1, 2]);
    expect(() => container.value('list', 3)).toThrow(/mixes multi and single/);
    await container.dispose();
    expect(ignored.disposed).toBe(true);
  });

  it('refuses an unknown conflict policy', () => {
    expect(
      () =>
        // @ts-expect-error not a conflict policy
        new Container({ onConflict: 'keep-last' }),
    ).toThrow(/Unknown conflict policy "keep-last"/);
  });
});
