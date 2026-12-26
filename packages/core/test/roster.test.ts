import { describe, expect, it } from 'vitest';
import { Roster } from '../src/roster.js';

describe('Roster', () => {
  it('holds its items in the order they were added, wherever others leave', () => {
    const roster = new Roster<string>();
    expect(roster.isEmpty).toBe(true);
    const [first, , third, , last] = ['a', 'b', 'c', 'd', 'e'].map((item) =>
      roster.add(item),
    );
    if (!first || !third || !last) throw new Error('unreachable');
    roster.remove(third);
    expect(roster.toArray()).toEqual(['a', 'b', 'd', 'e']);
    roster.remove(first);
    roster.remove(last);
    expect(roster.toArray()).toEqual(['b', 'd']);
    roster.add('f');
    expect(roster.toArray()).toEqual(['b', 'd', 'f']);
  });

  it('is empty once they all left, each once however often it is removed', () => {
    const roster = new Roster<string>();
    const place = roster.add('a');
    roster.remove(place);
    roster.remove(place);
    expect(roster.isEmpty).toBe(true);
    const next = roster.add('b');
    roster.remove(place);
    expect(roster.toArray()).toEqual(['b']);
    roster.remove(next);
    expect(roster.toArray()).toEqual([]);
  });

  // Or a removed one that V8 keeps would keep all that came after it.
  it('leaves a removed place pointing to nothing', () => {
    const roster = new Roster<string>();
    const [, middle] = ['a', 'b', 'c'].map((item) => roster.add(item));
    if (!middle) throw new Error('unreachable');
    roster.remove(middle);
    expect(middle).toEqual({ item: 'b', before: undefined, after: undefined });
  });
});
