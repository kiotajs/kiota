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
import { Application, consoleLogger, reply, service } from '@kiotajs/core';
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

/** Starts each server, and resolves to its port. */
const servers = {
  'node:http': async () => {
    const server = createServer((request, response) => {
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify(find(request.url.slice('/users/'.length))));
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    return server.address().port;
  },
  Fastify: async () => {
    const app = fastify();
    app.get('/users/:id', async ({ params }) => find(params.id));
    app.post('/users', async ({ body }) => User.parse(body));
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

async function startKiota(engine) {
  const log = consoleLogger({ level: 'warn' });
  const app = new Application(engine, { log });
  app.container.class(FindUser);
  app
    .get('/users/:id', service(FindUser))
    .post('/users', { body: User }, ({ input }) => reply(200, input.body));
  return (await app.start({ host: '127.0.0.1' })).port;
}

const json = JSON.stringify({ name: 'Ada', email: 'ada@example.com' });
const requests = {
  GET: 'GET /users/7 HTTP/1.1\r\nHost: localhost\r\n\r\n',
  POST: `POST /users HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: ${json.length}\r\n\r\n${json}`,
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
      if (name === 'node:http' && method === 'POST') continue;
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
