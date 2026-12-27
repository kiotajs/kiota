import { setImmediate } from 'node:timers/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { ApplicationError } from '../../src/errors.js';
import {
  BODY_LIMIT,
  RequestBody,
  parseBodyLimit,
  type BodySource,
} from '../../src/http/body.js';
import { HttpError } from '../../src/http/problem.js';

const JSON_TYPE = { 'content-type': 'application/json' };

/** A body of `source`, text or bytes, that comes in `chunks`. */
function body(
  source: string | Uint8Array | Partial<BodySource> | undefined,
  headers: Record<string, string> = JSON_TYPE,
  limit = BODY_LIMIT,
): RequestBody {
  const bytes =
    typeof source === 'string' ? new TextEncoder().encode(source) : source;
  const given: BodySource | undefined =
    bytes === undefined
      ? undefined
      : {
          parsed: undefined,
          decoded: false,
          bytes: undefined,
          ...(bytes instanceof Uint8Array ? { bytes: [bytes] } : bytes),
        };
  const all = new Headers(headers);
  return new RequestBody(
    { requestHeader: (name) => all.get(name) ?? undefined, body: given },
    limit,
  );
}

/** The status and message that reading rejects with. */
async function refusal(reading: Promise<unknown>): Promise<unknown> {
  const error: unknown = await reading.catch((thrown: unknown) => thrown);
  if (!(error instanceof HttpError)) throw error;
  return [error.status, error.message];
}

describe('RequestBody', () => {
  it('gives the value of JSON, or none', async () => {
    expect(await body('{"a":[1,null]}').value()).toEqual({ a: [1, null] });
    expect(await body('').value()).toBeUndefined();
    expect(await body(undefined, {}).value()).toBeUndefined();
  });

  it("gives what the server's middleware parsed, whatever its type", async () => {
    const form = { 'content-type': 'application/x-www-form-urlencoded' };
    expect(await body({ parsed: { a: '1' } }, form).value()).toEqual({
      a: '1',
    });
  });

  it('reads the bytes once, for both', async () => {
    let reads = 0;
    const source = body({
      get bytes() {
        reads += 1;
        return [Buffer.from('{"a"'), Buffer.from(':1}')];
      },
    });
    const raw = await source.raw();
    expect(raw.toString()).toBe('{"a":1}');
    expect(await source.value()).toEqual({ a: 1 });
    expect(await source.value()).toBe(await source.value());
    expect(await source.raw()).toBe(raw);
    expect(reads).toBe(1);
  });

  it.each([
    ['text/plain', 'JSON, with a JSON content type'],
    ['application/jsonp', 'JSON, with a JSON content type'],
    ['application/json; charset=latin1', 'in UTF-8, not latin1'],
    ['application/json; charset="UTF-16"', 'in UTF-8, not utf-16'],
  ])('refuses %s', async (type, why) => {
    expect(await refusal(body('{}', { 'content-type': type }).value())).toEqual(
      [415, `The request body must be ${why}.`],
    );
  });

  it.each([
    'application/json',
    'Application/JSON; charset="UTF-8"',
    'application/json;charset=utf8',
    'text/json',
    'application/merge-patch+json',
  ])('reads %s', async (type) => {
    const value = await body('{"a":"é"}', { 'content-type': type }).value();
    expect(value).toEqual({ a: 'é' });
  });

  it('refuses a body still encoded, but gives its bytes', async () => {
    const headers = { ...JSON_TYPE, 'content-encoding': 'gzip' };
    const encoded = body('{}', headers);
    expect(await refusal(encoded.value())).toEqual([
      415,
      'The request body must not be encoded, as gzip.',
    ]);
    expect((await encoded.raw()).toString()).toBe('{}');
    const identity = { ...JSON_TYPE, 'content-encoding': 'identity' };
    expect(await body('{}', identity).value()).toEqual({});
  });

  it('reads one the server decoded, whose own bytes are gone', async () => {
    const headers = { ...JSON_TYPE, 'content-encoding': 'gzip' };
    const decoded = body(
      { bytes: [Buffer.from('{}')], decoded: true },
      headers,
    );
    expect(await decoded.value()).toEqual({});
    await expect(decoded.raw()).rejects.toThrow(ApplicationError);
  });

  it('stops reading once there are too many bytes', async () => {
    let given = 0;
    function* endless(): Generator<Uint8Array> {
      for (;;) {
        given += 1;
        yield new Uint8Array(10);
      }
    }
    const large = body({ bytes: endless() }, JSON_TYPE, 25);
    const refused = [413, 'The request body is larger than 25 bytes.'];
    expect(await refusal(large.value())).toEqual(refused);
    expect(await refusal(large.raw())).toEqual(refused);
    expect(given).toBe(3);
    expect(await body('[1,2]', JSON_TYPE, 5).value()).toEqual([1, 2]);
  });

  it('puts a body together from chunks of any size', async () => {
    const text = JSON.stringify({ a: 'é'.repeat(300_000) });
    const bytes = Buffer.from(text);
    for (const size of [1, 700, 5_000]) {
      const chunks = function* (): Generator<Uint8Array> {
        for (let at = 0; at < bytes.length; at += size) {
          yield bytes.subarray(at, at + size);
        }
      };
      const raw = await body({ bytes: chunks() }).raw();
      expect(raw.equals(bytes)).toBe(true);
    }
  });

  // Bun and Deno don't give the collector this way.
  it.skipIf('Bun' in globalThis || 'Deno' in globalThis)(
    'lets go of small chunks as they come',
    async () => {
      setFlagsFromString('--expose-gc');
      const collectGarbage = runInNewContext('gc') as () => void;
      let alive = 0;
      let most = 0;
      const freed = new FinalizationRegistry(() => (alive -= 1));
      async function* small(): AsyncGenerator<Uint8Array> {
        for (let sent = 1; sent <= 5_000; sent += 1) {
          const chunk = Buffer.from(' ');
          freed.register(chunk, undefined);
          alive += 1;
          yield chunk;
          if (sent % 1_000 !== 0) continue;
          collectGarbage();
          // Finalizers run in a task of their own.
          await setImmediate();
          await setImmediate();
          most = Math.max(most, alive);
        }
      }
      expect((await body({ bytes: small() }).raw()).length).toBe(5_000);
      expect(most).toBeLessThan(1_000);
    },
  );

  it('refuses what is not JSON in UTF-8, or not an object or an array', async () => {
    const malformed = [400, 'The request body is not valid JSON.'];
    expect(await refusal(body('{"a":').value())).toEqual(malformed);
    const latin = new Uint8Array(Buffer.from('{"a":"é"}', 'latin1'));
    expect(await refusal(body(latin).value())).toEqual([
      400,
      'The request body is not valid UTF-8.',
    ]);
    for (const value of ['7', '"a"', 'null', 'true']) {
      expect(await refusal(body(value).value())).toEqual([
        400,
        'The JSON body must be an object or an array.',
      ]);
    }
  });

  it.each([
    '{"__proto__":{}}',
    '[{"a":{"__proto__":1}}]',
    '{"\\u005f_proto__":{}}',
    '{"constructor":{"prototype":{}}}',
    '{"a":[{"constructor":{"prototype":1}}]}',
  ])("refuses %s, which could change an object's prototype", async (text) => {
    expect(await refusal(body(text).value())).toEqual([
      400,
      'The JSON body must not have a "__proto__" or "constructor.prototype" key.',
    ]);
  });

  it.each(['{"constructor":"Acme"}', '{"a":"__proto__"}', '{"prototype":1}'])(
    'reads %s, which could not',
    async (text) => {
      expect(await body(text).value()).toEqual(JSON.parse(text));
    },
  );

  it('looks through a body nested very deep', async () => {
    const depth = 100_000;
    const inner = '{"__proto__":1}';
    const deep = '['.repeat(depth) + inner + ']'.repeat(depth);
    expect(await refusal(body(deep).value())).toMatchObject({ 0: 400 });
  });

  it('answers bytes that fail as they are read with a 400, or their own status', async () => {
    const failing = (error: Error) =>
      body({
        // eslint-disable-next-line require-yield
        bytes: (function* (): Generator<Uint8Array> {
          throw error;
        })(),
      });
    expect(await refusal(failing(new Error('gone')).value())).toEqual([
      400,
      'The request body could not be read.',
    ]);
    const bad = Object.assign(new Error('no'), { statusCode: 415 });
    expect(await refusal(failing(bad).value())).toEqual([
      415,
      'Unsupported Media Type',
    ]);
  });

  it('says so when something else read the bytes', async () => {
    const gone = body({});
    await expect(gone.value()).rejects.toThrow(/readBody: the body's bytes/);
    await expect(gone.raw()).rejects.toThrow(/readRawBody: the body's bytes/);
  });
});

describe('parseBodyLimit', () => {
  it.each([
    [0, 0],
    [1_000, 1_000],
    ['100kb', 102_400],
    ['1.5 MB', 1_572_864],
    ['2gb', 2_147_483_648],
    ['12', 12],
    [Infinity, Infinity],
  ])('takes %s', (limit, bytes) => {
    expect(parseBodyLimit(limit)).toBe(bytes);
  });

  it.each([-1, NaN, '', 'large', '1tb', '-1kb'])('refuses %s', (limit) => {
    expect(() => parseBodyLimit(limit)).toThrow(ApplicationError);
  });
});
