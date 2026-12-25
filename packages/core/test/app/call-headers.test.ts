import {
  TestResponseKey,
  testCall,
  testLogger,
  type TestResponse,
} from '@kiotajs/testing';
import { describe, expect, it } from 'vitest';
import {
  inject,
  Application,
  HttpError,
  RequestLoggerKey,
  reply,
  withLogFields,
  type InterceptorFunction,
  type Logger,
} from '../../src/index.js';
import { FakeEngine } from './fake-engine.js';

describe('call.setHeader', () => {
  it('sends the header with every kind of answer', async () => {
    const engine = new FakeEngine();
    class Missing extends Error {}
    await using app = new Application(engine)
      .intercept((call, next) => {
        call.setHeader('X-Request-Id', 'abc');
        return next.handle(call);
      })
      .exception(Missing, () => reply(404, 'missing'))
      .get('/value', () => ({ ok: true }))
      .get('/empty', () => undefined)
      .get('/reply', () => reply(201, 'made', { location: '/x' }))
      .get('/http-error', () => {
        throw new HttpError(409);
      })
      .get('/mapped', () => {
        throw new Missing();
      });
    await app.start();

    for (const path of [
      '/value',
      '/empty',
      '/reply',
      '/http-error',
      '/mapped',
      '/nowhere',
    ]) {
      const response = await engine.send('GET', path);
      expect(response.headers['x-request-id'], path).toBe('abc');
    }
    const created = await engine.send('GET', '/reply');
    expect(created.headers.location).toBe('/x');
  });

  it('lets the response win, ignoring case, and replaces a value set again', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .intercept((call, next) => {
        call.setHeader('content-type', 'text/html');
        call.setHeader('x-a', '1');
        call.setHeader('X-A', '2');
        return next.handle(call);
      })
      .get('/', () => {
        throw new HttpError(400);
      });
    await app.start();

    const response = await engine.send('GET', '/');
    expect(response.headers['content-type']).toBe(
      'application/problem+json; charset=utf-8',
    );
    expect(response.headers['x-a']).toBe('2');
    expect(response.headers['X-A']).toBeUndefined();
  });

  it('works from a call passed on changed, and a handler', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .intercept((call, next) => next.handle({ ...call }))
      .get('/', ({ setHeader }) => {
        setHeader('x-from', 'handler');
        return 'ok';
      });
    await app.start();
    expect((await engine.send('GET', '/')).headers['x-from']).toBe('handler');
  });

  it('keeps a header the handler set on the engine response', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine)
      .intercept((call, next) => {
        call.setHeader('cache-control', 'no-store');
        call.setHeader('x-other', '1');
        return next.handle(call);
      })
      .get(
        '/',
        inject([TestResponseKey], (response) => {
          response.headers['Cache-Control'] = 'max-age=60';
          return 'ok';
        }),
      );
    await app.start();
    const sent = await engine.send('GET', '/');
    expect(sent.headers['Cache-Control']).toBe('max-age=60');
    expect(sent.headers['cache-control']).toBeUndefined();
    expect(sent.headers['x-other']).toBe('1');
  });

  it.each([
    ['x-user', 'Zoë €', 'Invalid value for the header x-user.'],
    ['x-bell', 'a\x07', 'Invalid value for the header x-bell.'],
    ['Content-Length', '3', "call.setHeader can't set Content-Length"],
    [
      'transfer-encoding',
      'chunked',
      "call.setHeader can't set transfer-encoding",
    ],
  ])('refuses %s: %j', (name, value, message) => {
    const call = testCall();
    expect(() => {
      call.setHeader(name, value);
    }).toThrow(message);
  });

  it('accepts Latin-1 and tabs, as Node.js does', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine).get('/', ({ setHeader }) => {
      setHeader('x-name', 'Zoë\tok');
      return 'ok';
    });
    await app.start();
    expect((await engine.send('GET', '/')).headers['x-name']).toBe('Zoë\tok');
  });

  it('refuses a header the engine could not send, where it is set', async () => {
    const engine = new FakeEngine();
    await using app = new Application(engine, { log: testLogger() })
      .get('/name', ({ setHeader }) => {
        setHeader('bad name', 'x');
      })
      .get('/value', ({ setHeader }) => {
        setHeader('x-ok', 'a\r\nset-cookie: b');
      });
    await app.start();
    await expect(engine.send('GET', '/name')).rejects.toThrow(
      'Invalid header name: "bad name".',
    );
    await expect(engine.send('GET', '/value')).rejects.toThrow(
      'Invalid value for the header x-ok.',
    );
  });
});

describe('call.log', () => {
  it('puts the fields on its lines and kiota’s own, and on the scope’s logger', async () => {
    const log = testLogger({ level: 'trace' });
    const engine = new FakeEngine();
    class Audit {
      constructor(readonly log: Logger) {}
    }
    await using app = new Application(engine, { log })
      .intercept((call, next) => {
        call.addLogFields({ requestId: 'r1' });
        return next.handle(call);
      })
      .exception(Error, 500)
      .get('/', ({ log: requestLog, scope }) => {
        requestLog.info('handling');
        scope.get(Audit).log.info('audited');
        throw new Error('boom');
      });
    app.container.class(Audit, [RequestLoggerKey], { lifetime: 'scoped' });
    await app.start();
    log.clear();

    await engine.send('GET', '/');
    const byMessage = (text: string) =>
      log.entries.find((entry) => entry.message.includes(text));
    expect(byMessage('handling')?.fields).toEqual({ requestId: 'r1' });
    expect(byMessage('audited')?.fields).toEqual({ requestId: 'r1' });
    expect(byMessage('A request failed')?.fields).toEqual({
      requestId: 'r1',
      err: new Error('boom'),
    });
    expect(byMessage('responded 500')?.fields).toEqual({ requestId: 'r1' });
    // The line before the fields were added has none.
    expect(byMessage('matched route')?.fields).toEqual({});
  });

  it('uses the logger’s child when it has one', () => {
    const made: unknown[] = [];
    const base: Logger = {
      trace: () => undefined,
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      child: (fields) => {
        made.push(fields);
        return base;
      },
    };
    withLogFields(base, { a: 1 });
    expect(made).toEqual([{ a: 1 }]);
  });

  it('merges fields added later, the newest winning', () => {
    const log = testLogger();
    const first = withLogFields(log, { a: 1, b: 1 });
    first.child?.({ b: 2 }).info('x');
    first.info({ b: 3 }, 'y');
    expect(log.entries.map(({ fields }) => fields)).toEqual([
      { a: 1, b: 2 },
      { a: 1, b: 3 },
    ]);
  });

  it('gives a child made early the fields added later', async () => {
    const log = testLogger();
    const engine = new FakeEngine();
    await using app = new Application(engine, { log })
      .intercept((call, next) => {
        const early = call.log.child?.({ part: 'early' });
        call.addLogFields({ requestId: 'r2' });
        early?.info('from the child');
        return next.handle(call);
      })
      .get('/', () => 'ok');
    await app.start();
    log.clear();
    await engine.send('GET', '/');
    expect(log.entries[0]?.fields).toEqual({ part: 'early', requestId: 'r2' });

    await using call = testCall({ log });
    log.clear();
    const early = call.log.child?.({ part: 'early' });
    call.addLogFields({ requestId: 't2' });
    early?.info('x');
    expect(log.entries[0]?.fields).toEqual({ part: 'early', requestId: 't2' });
  });

  it('is in testCall too', async () => {
    const log = testLogger();
    await using call = testCall({ log });
    const fromScope = call.scope.get(RequestLoggerKey);
    call.addLogFields({ requestId: 't' });
    call.setHeader('x-request-id', 't');
    fromScope.info('hello');
    expect(log.entries[0]?.fields).toEqual({ requestId: 't' });
    expect(call.responseHeaders).toEqual({ 'x-request-id': 't' });
  });
});

describe('call.appendHeader', () => {
  const answers = async (
    handler: (response: TestResponse) => unknown,
    interceptor: InterceptorFunction,
  ): Promise<TestResponse['headers']> => {
    const engine = new FakeEngine();
    await using app = new Application(engine).intercept(interceptor).get(
      '/',
      inject([TestResponseKey], (response) => handler(response)),
    );
    await app.start();
    return (await engine.send('GET', '/')).headers;
  };

  it("adds to what setHeader gave, or to the reply's own values", async () => {
    const vary: InterceptorFunction = (call, next) => {
      call.setHeader('Vary', 'Origin');
      call.appendHeader('vary', 'Accept');
      return next.handle(call);
    };
    expect((await answers(() => 'x', vary)).vary).toEqual(['Origin', 'Accept']);
    const both = await answers(() => reply(200, 'x', { VARY: 'Cookie' }), vary);
    expect(both.vary).toEqual(['Cookie', 'Accept']);
  });

  it("keeps what the engine's response already has", async () => {
    const headers = await answers(
      (response) => {
        response.headers['Set-Cookie'] = 'native=1';
        response.headers.link = '</a>';
        return reply(200, 'x', { 'set-cookie': 'reply=1' });
      },
      (call, next) => {
        call.appendHeader('set-cookie', 'call=1');
        call.appendHeader('link', '</b>');
        return next.handle(call);
      },
    );
    expect(headers).toMatchObject({
      'set-cookie': ['native=1', 'reply=1', 'call=1'],
      link: ['</a>', '</b>'],
    });
  });

  it('starts over when the header is set again', async () => {
    await using call = testCall();
    call.appendHeader('x-a', '1');
    call.appendHeader('x-a', '2');
    expect(call.responseHeaders).toEqual({ 'x-a': ['1', '2'] });
    call.setHeader('x-a', '3');
    expect(call.responseHeaders).toEqual({ 'x-a': '3' });
    expect(() => {
      call.appendHeader('content-length', '3');
    }).toThrow("call.appendHeader can't set content-length");
  });
});
