// What a request costs a real server, on each engine and on the frameworks
// alone: the processor time of the server's process for each request, garbage
// collection included, which `requests.mjs` can't see. Clients send ten
// requests at a time on each connection, so that most of the time goes to
// the server and not to waiting. Compare two versions on the same machine,
// a few times each: the numbers vary by a few percent.
import { fork } from 'node:child_process';
import console from 'node:console';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import process from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';
import {
  Application,
  HttpError,
  consoleLogger,
  reply,
  service,
} from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';
import { ExpressEngine } from '@kiotajs/express';
import { FastifyEngine } from '@kiotajs/fastify';
import express from 'express';
import { fastify } from 'fastify';
import { z } from 'zod';

const CONNECTIONS = 50;
const AT_ONCE = 10;
const WARM_UP_MS = 1500;
const ROUND_MS = 2000;

const User = z.object({ name: z.string(), email: z.email() });
const find = (id) => ({ id, name: 'Ada', email: 'ada@example.com' });
const isAllowed = (token) => token?.startsWith('Bearer ') === true;

/** Starts each server, and resolves to its port. */
const servers = {
  'node:http': async () => {
    const server = createServer(({ url, headers }, response) => {
      if (url.startsWith('/account/') && !isAllowed(headers.authorization)) {
        response.statusCode = 401;
      }
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify(find(url.slice(url.lastIndexOf('/') + 1))));
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    return server.address().port;
  },
  Fastify: async () => {
    const app = fastify();
    app.get('/users/:id', async ({ params }) => find(params.id));
    app.post('/users', async ({ body }) => User.parse(body));
    app.get(
      '/account/:id',
      {
        onRequest: async ({ headers }, reply) => {
          if (!isAllowed(headers.authorization)) return reply.code(401).send();
        },
      },
      async ({ params }) => find(params.id),
    );
    return Number(
      (await app.listen({ port: 0, host: '127.0.0.1' })).split(':').at(-1),
    );
  },
  Express: async () => {
    const app = express().use(express.json());
    app.get('/users/:id', ({ params }, response) => {
      response.json(find(params.id));
    });
    app.post('/users', ({ body }, response) => {
      response.json(User.parse(body));
    });
    app.get(
      '/account/:id',
      ({ headers }, response, next) => {
        if (isAllowed(headers.authorization)) next();
        else response.sendStatus(401);
      },
      ({ params }, response) => {
        response.json(find(params.id));
      },
    );
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
  },
  'kiota on NodeEngine': () => startKiota(new NodeEngine()),
  'kiota on FastifyEngine': () => startKiota(new FastifyEngine()),
  'kiota on ExpressEngine': () => startKiota(new ExpressEngine()),
};

class FindUser {
  handle({ params }) {
    return find(params.id);
  }
}

function checkToken(call, next) {
  if (!isAllowed(call.headers.get('authorization'))) throw new HttpError(401);
  return next.handle(call);
}

async function startKiota(engine) {
  const log = consoleLogger({ level: 'warn' });
  const app = new Application(engine, { log });
  app.container.class(FindUser);
  app
    .get('/users/:id', service(FindUser))
    .post('/users', { body: User }, ({ input }) => reply(200, input.body))
    .get('/account/:id', { interceptors: [checkToken] }, service(FindUser));
  return (await app.start({ host: '127.0.0.1' })).port;
}

const json = JSON.stringify({ name: 'Ada', email: 'ada@example.com' });
/** What a browser sends with a request that a page makes. */
const browserHeaders = [
  'Host: localhost',
  'Connection: keep-alive',
  'sec-ch-ua-platform: "macOS"',
  `Authorization: Bearer ${'0'.repeat(60)}`,
  'User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
  'sec-ch-ua: "Chromium";v="150", "Not)A;Brand";v="8"',
  'sec-ch-ua-mobile: ?0',
  'Accept: application/json, text/plain, */*',
  'Origin: http://localhost:5173',
  'Sec-Fetch-Site: same-site',
  'Sec-Fetch-Mode: cors',
  'Sec-Fetch-Dest: empty',
  'Referer: http://localhost:5173/',
  'Accept-Encoding: gzip, deflate, br, zstd',
  'Accept-Language: en-GB,en;q=0.9',
  `Cookie: theme=dark; session=${'0'.repeat(32)}`,
].join('\r\n');
const requests = {
  GET: 'GET /users/7 HTTP/1.1\r\nHost: localhost\r\n\r\n',
  POST: `POST /users HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: ${json.length}\r\n\r\n${json}`,
  // To a route that reads one of its headers, as nearly every app has.
  'GET from a browser': `GET /account/7 HTTP/1.1\r\n${browserHeaders}\r\n\r\n`,
};

/** Send `request` over and over until `stop`, which resolves to how many were answered. */
async function load(port, request) {
  // Every answer has as many bytes as the first.
  const probe = connect(port, '127.0.0.1');
  probe.write(request);
  const [answer] = await once(probe, 'data');
  probe.destroy();
  if (!answer.toString('latin1').startsWith('HTTP/1.1 200')) {
    throw new Error(answer.toString('latin1'));
  }
  const batch = request.repeat(AT_ONCE);
  let answered = 0;
  const sockets = Array.from({ length: CONNECTIONS }, () => {
    const socket = connect(port, '127.0.0.1');
    let left = 0;
    const send = () => {
      left = answer.length * AT_ONCE;
      socket.write(batch);
    };
    socket.on('data', ({ length }) => {
      answered += length / answer.length;
      left -= length;
      if (left === 0) send();
    });
    send();
    return socket;
  });
  return {
    answered: () => answered,
    stop: () => sockets.forEach((socket) => socket.destroy()),
  };
}

/** The processor time of the server's process so far, in microseconds. */
async function cpuOf(server) {
  server.send('cpu');
  const [{ user, system }] = await once(server, 'message');
  return user + system;
}

const [, file, name] = process.argv;
if (name !== undefined) {
  process.send(await servers[name]());
  process.on('message', () => process.send(process.cpuUsage()));
} else {
  console.log(`Node.js ${process.version}, processor time for each request\n`);
  for (const name of Object.keys(servers)) {
    const server = fork(file, [name]);
    const [port] = await once(server, 'message');
    const results = [];
    for (const [method, request] of Object.entries(requests)) {
      if (name === 'node:http' && method === 'POST') {
        results.push(' '.repeat('POST 1234.5 µs'.length));
        continue;
      }
      const clients = await load(port, request);
      await wait(WARM_UP_MS);
      const before = clients.answered();
      const cpu = await cpuOf(server);
      await wait(ROUND_MS);
      const micros =
        ((await cpuOf(server)) - cpu) / (clients.answered() - before);
      clients.stop();
      results.push(`${method} ${micros.toFixed(1).padStart(6)} µs`);
    }
    console.log(`${name.padEnd(24)}${results.join('   ')}`);
    server.kill();
  }
}
