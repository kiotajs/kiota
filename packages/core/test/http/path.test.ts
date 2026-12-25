import { describe, expect, it } from 'vitest';
import { parsePath } from '../../src/http/path.js';

describe('parsePath', () => {
  it('reads literals, parameters and a last wildcard', () => {
    expect(parsePath('/files/:dir/*rest')).toEqual({
      text: '/files/:dir/*rest',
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
