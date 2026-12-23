// What kiota itself costs: requests through `TestEngine`, so no sockets, and
// resolving from the container. Compare two versions on the same machine;
// the absolute numbers say little. Run it with `pnpm run bench`.
import { performance } from 'node:perf_hooks';
import console from 'node:console';
import process from 'node:process';
import {
  Application,
  Container,
  Token,
  consoleLogger,
  service,
} from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';
import { z } from 'zod';

const ROUNDS = 7;
const ROUND_MS = 150;

/** The median time of one `run`, in microseconds, over a few rounds. */
async function measure(run) {
  const times = [];
  // The first round warms up.
  for (let round = 0; round <= ROUNDS; round += 1) {
    const start = performance.now();
    let count = 0;
    let elapsed = 0;
    while (elapsed < ROUND_MS) {
      for (let i = 0; i < 100; i += 1) await run();
      count += 100;
      elapsed = performance.now() - start;
    }
    if (round > 0) times.push((elapsed / count) * 1000);
  }
  return times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
}

const Item = z.object({ id: z.string(), price: z.number() });
const items = Array.from({ length: 100 }, (_, i) => ({
  id: String(i),
  price: i,
}));

class Session {
  user = 'ada';
}
class Handler {
  constructor(session) {
    this.session = session;
  }
  handle() {
    return 'ok';
  }
}

function routes(app) {
  app.container
    .class(Session, { lifetime: 'scoped' })
    .class(Handler, [Session], { lifetime: 'scoped' });
  const pass = (call, next) => next.handle(call);
  return app
    .get('/plain', () => 'ok')
    .get('/intercepted', () => 'ok', { intercept: [pass, pass, pass] })
    .get('/scoped', service(Handler))
    .post('/body', ({ input }) => input.body.id, { body: Item })
    .get('/list', () => items, { responses: { 200: z.array(Item) } });
}

const log = consoleLogger({ level: 'warn' });
const off = new TestEngine();
const checked = new TestEngine();
const apps = [
  routes(new Application(off, { log })),
  routes(new Application(checked, { log, responses: 'warn' })),
];

const Config = new Token('Config');
const container = new Container()
  .value(Config, {})
  .class(Session, { lifetime: 'transient' });

const body = { id: '1', price: 2 };
const cases = {
  'GET, nothing else': () => off.get('/plain'),
  'GET, 3 interceptors': () => off.get('/intercepted'),
  'GET, handler service with a scoped dependency': () => off.get('/scoped'),
  'POST, body schema': () => off.post('/body', { body }),
  'GET, 100 items': () => off.get('/list'),
  'GET, 100 items, checked against the schema': () => checked.get('/list'),
  'container.get of a value': () => container.get(Config),
  'container.get of a transient class': () => container.get(Session),
};

for (const app of apps) await app.start();

console.log(`Node.js ${process.version}, median of ${ROUNDS} rounds\n`);
for (const [name, run] of Object.entries(cases)) {
  const micros = await measure(run);
  console.log(`${micros.toFixed(2).padStart(9)} µs  ${name}`);
}
for (const app of apps) await app.stop();
