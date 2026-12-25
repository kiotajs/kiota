import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { encode, type EncodeOptions } from '../../src/http/encode.js';
import { Reply, reply } from '../../src/http/reply.js';

const send = (value: Reply, options: Partial<EncodeOptions> = {}) =>
  encode(value, { status: 200, head: false, type: undefined, ...options });
const body = (value: unknown) => new Reply(undefined, value);

describe('encode', () => {
  it('sends each kind of value with its type', () => {
    const type = (value: unknown) => send(body(value)).headers['content-type'];
    expect(type('text')).toBe('text/plain; charset=utf-8');
    expect(type({ a: 1 })).toBe('application/json; charset=utf-8');
    expect(type(null)).toBe('application/json; charset=utf-8');
    expect(type(Buffer.from('x'))).toBe('application/octet-stream');
    expect(type(new Uint16Array(1))).toBe('application/octet-stream');
    expect(type(new ArrayBuffer(1))).toBe('application/octet-stream');
    expect(type(Readable.from(['x']))).toBe('application/octet-stream');
    expect(type(new Blob(['x']))).toBe('application/octet-stream');
    expect(type(new Blob(['x'], { type: 'text/csv' }))).toBe('text/csv');
    expect(type(undefined)).toBeUndefined();
  });

  it('keeps the status there is when the reply has none', () => {
    expect(send(body('x'), { status: 202 }).status).toBe(202);
    expect(send(reply(201, 'x'), { status: 202 }).status).toBe(201);
  });

  it("prefers the reply's type, then the response's, and says text is UTF-8", () => {
    const own = reply(200, 'a', { 'Content-Type': 'text/csv; charset=latin1' });
    expect(send(own, { type: 'text/html' }).headers).toEqual({
      'content-type': 'text/csv; charset=utf-8',
    });
    expect(send(body('a'), { type: 'text/html' }).headers).toEqual({
      'content-type': 'text/html; charset=utf-8',
    });
    const bytes = send(body(Buffer.from('a')), { type: 'image/png' });
    expect(bytes.headers).toEqual({ 'content-type': 'image/png' });
    const quoted = { 'content-type': 'text/x; charset="UTF-8"; a=b' };
    expect(send(reply(200, 'a', quoted)).headers).toEqual(quoted);
  });

  it('gives a view its own bytes, not all of its buffer', () => {
    const view = new Uint8Array([1, 2, 3, 4]).subarray(1, 3);
    const data = new DataView(view.buffer, 1, 2);
    expect(send(body(view)).body).toEqual(new Uint8Array([2, 3]));
    expect(send(body(data)).body).toEqual(new Uint8Array([2, 3]));
  });

  it.each([204, 205, 304])(
    'sends no body, nor its type, with a %i',
    (status) => {
      const sent = send(reply(status, { a: 1 }, { ETag: '"1"' }));
      expect(sent).toEqual({
        status,
        headers: { etag: '"1"' },
        body: undefined,
      });
    },
  );

  it('answers HEAD with the headers of the body, and its length when known', () => {
    const head = (value: unknown) => send(body(value), { head: true });
    expect(head('é')).toEqual({
      status: 200,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'content-length': '2',
      },
      body: undefined,
    });
    expect(head(Readable.from(['x'])).headers).toEqual({
      'content-type': 'application/octet-stream',
    });
    // What a HEAD route says itself.
    const own = reply(200, undefined, { 'Content-Length': '7' });
    expect(send(own, { head: true }).headers).toEqual({
      'content-length': '7',
    });
  });

  it("leaves out a reply's own framing where the length is known", () => {
    const framing = { 'Content-Length': '99', 'Transfer-Encoding': 'chunked' };
    expect(send(reply(200, 'x', framing)).headers).toEqual({
      'content-type': 'text/plain; charset=utf-8',
    });
    expect(send(reply(200, undefined, framing)).headers).toEqual({});
    // The handler may know how long its stream is.
    const stream = reply(200, Readable.from(['x']), { 'Content-Length': '1' });
    expect(send(stream).headers['content-length']).toBe('1');
    expect(send(body(new Blob(['abc']))).headers['content-length']).toBe('3');
  });

  it("refuses what JSON or HTTP can't hold", () => {
    expect(() => send(body(1n))).toThrow(TypeError);
    expect(() => send(body(() => 1))).toThrow(/A function was returned/);
    expect(() => send(body(Symbol('x')))).toThrow(/A symbol was returned/);
    expect(() => send(reply(200, 'x', { 'x-a': 'a\nb' }))).toThrow(
      'Invalid value for the header x-a.',
    );
    expect(() => send(reply(200, 'x', { 'x a': 'b' }))).toThrow(
      'Invalid header name: "x a".',
    );
    const mixed = { link: ['a', 'b\0'] };
    expect(() => send(reply(200, 'x', mixed))).toThrow(/Invalid value/);
  });
});
