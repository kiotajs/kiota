import { once } from 'node:events';
import { Agent, request as send } from 'node:http';
import { connect } from 'node:net';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { inject, HttpError } from '@kiotajs/core';
import { testClient } from '@kiotajs/testing';
import { ExpressRequestKey, middleware } from '../src/index.js';
import { make } from './make.js';

describe('Request bodies on Express', () => {
  it('uses what middleware of the app parsed', async () => {
    const { app } = make({
      express: express().use(express.json({ limit: '1mb' })),
    });
    app.post('/', ({ readBody }) =>
      readBody((body) => (body as { text: string }).text.length),
    );
    await using client = await testClient(app);
    const response = await client.post('/', {
      json: { text: 'x'.repeat(200_000) },
    });
    expect(await response.json()).toBe(200_000);
  });

  it('keeps the connection usable after middleware refuses half a body', async () => {
    const { app } = make();
    app.engine.express.use('/upload', (req, _res, next) => {
      const first = (): void => {
        req.off('data', first);
        req.pause();
        next(Object.assign(new Error('Too large'), { status: 413 }));
      };
      req.on('data', first);
    });
    app.get('/', () => 'home');
    await using client = await testClient(app);
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const status = (method: string, path: string, body?: string) =>
      new Promise((resolve, reject) => {
        send(`${client.url}${path}`, { method, agent }, (response) => {
          response.resume();
          response.once('end', () => {
            resolve(response.statusCode);
          });
        })
          .once('error', reject)
          .end(body);
      });
    try {
      expect(await status('POST', '/upload', 'x'.repeat(3_000_000))).toBe(413);
      expect(await status('GET', '/')).toBe(200);
    } finally {
      agent.destroy();
    }
  });

  /** Read the first chunk of `request` and leave the rest. */
  const readSome = async (request: express.Request): Promise<void> => {
    await once(request, 'data');
    request.pause();
  };

  it.each(['a middleware interceptor', 'the handler'])(
    'answers the next request after %s left part of an upload',
    async (where) => {
      const app = make()
        .app.post(
          '/upload',
          where === 'the handler'
            ? {}
            : {
                interceptors: [
                  middleware(async (request, _response, next) => {
                    await readSome(request);
                    next(new HttpError(413));
                  }),
                ],
              },
          inject([ExpressRequestKey], async (request) => {
            await readSome(request);
            throw new HttpError(413);
          }),
        )
        .get('/next', () => 'answered');
      await using client = await testClient(app);
      const socket = connect(Number(new URL(client.url).port), '127.0.0.1');
      let got = '';
      const done = new Promise<void>((resolve) => {
        socket.on('data', (chunk) => {
          got += String(chunk);
          if (got.includes('answered')) resolve();
        });
      });
      const size = 2_000_000;
      socket.write(
        `POST /upload HTTP/1.1\r\nhost: a\r\ncontent-length: ${String(size)}\r\n\r\n`,
      );
      socket.write(Buffer.alloc(size, 'a'));
      socket.write('GET /next HTTP/1.1\r\nhost: a\r\n\r\n');
      await done;
      socket.destroy();
      expect(got).toContain('413');
    },
  );
});
