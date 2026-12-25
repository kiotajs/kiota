import { describe, expect, it } from 'vitest';
import { ApplicationError, HttpError, Reply, reply } from '../../src/index.js';

describe('The status of a reply', () => {
  it('is refused where the reply is made, unless HTTP has it', () => {
    for (const status of [0, 99, 100, 199, 600, 999, 200.5, NaN, Infinity]) {
      expect(() => reply(status), String(status)).toThrow(ApplicationError);
      expect(() => new Reply(status, 'x')).toThrow(
        `A reply needs a status from 200 to 599, not ${String(status)}.`,
      );
    }
    expect(reply(200).status).toBe(200);
    expect(reply(599).status).toBe(599);
    // No status keeps the one already set.
    expect(new Reply(undefined, 'x').status).toBeUndefined();
  });

  it('is an error status for an HttpError', () => {
    for (const status of [200, 302, 399, 600, 404.5, NaN]) {
      expect(() => new HttpError(status), String(status)).toThrow(
        'An HttpError needs a status from 400 to 599',
      );
    }
    expect(new HttpError(400).status).toBe(400);
    expect(new HttpError(599).title).toBe('Error');
  });
});
