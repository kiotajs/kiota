import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer, type Server } from 'node:http';
import { expect, it } from 'vitest';
import { Application } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';
import { ExpressEngine } from '@kiotajs/express';
import { FastifyEngine } from '@kiotajs/fastify';
import { testClient, testLogger } from '@kiotajs/testing';

/**
 * What docs/recipes.md says of traces and metrics by route, whose example is
 * only type-checked: running it takes all of OpenTelemetry. This does what
 * OpenTelemetry does on the server, and what the example's interceptor does.
 */

/** What a monitoring tool knows of a request. */
interface Span {
  route?: string;
}
const active = new AsyncLocalStorage<Span>();

/** Has `server` handle each request in an async context that holds its span. */
function measure(server: Server, spans: Span[]): Server {
  const emit = server.emit.bind(server) as (...args: unknown[]) => boolean;
  server.emit = (...args: unknown[]) => {
    if (args[0] !== 'request') return emit(...args);
    const span: Span = {};
    spans.push(span);
    return active.run(span, emit, ...args);
  };
  return server;
}

const engines = {
  NodeEngine: (spans: Span[]) =>
    new NodeEngine({
      createServer: (listener) => measure(createServer(listener), spans),
    }),
  ExpressEngine: (spans: Span[]) =>
    new ExpressEngine({
      createServer: (listener) => measure(createServer(listener), spans),
    }),
  FastifyEngine: (spans: Span[]) => {
    const engine = new FastifyEngine();
    measure(engine.fastify.server, spans);
    return engine;
  },
};

it.each(Object.entries(engines))(
  'An interceptor on %s can tell a monitoring tool the route of its request',
  async (_name, make) => {
    const spans: Span[] = [];
    const app = new Application(make(spans), { log: testLogger() })
      .intercept((call, next) => {
        const span = active.getStore();
        if (span !== undefined && call.route !== undefined) {
          span.route = call.route.path;
        }
        return next.handle(call);
      })
      .get('/users/:id', ({ params }) => params)
      .post('/users', ({ readBody }) => readBody((body) => body));
    const client = await testClient(app);
    try {
      await client.get('/users/7');
      await client.post('/users', { json: { name: 'Ada' } });
      await client.get('/none');
    } finally {
      await client.close();
    }
    expect(spans).toEqual([{ route: '/users/:id' }, { route: '/users' }, {}]);
  },
);
