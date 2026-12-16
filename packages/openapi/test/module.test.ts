import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Application, HttpError, type Logger } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';
import { openapi, type OpenApiDocument } from '../src/index.js';
import { buildDocument } from '../src/document.js';

const info = { title: 'Shop', version: '1.0.0' };

function quietLog(warnings: string[]): Logger {
  const nothing = (): void => undefined;
  return {
    trace: nothing,
    debug: nothing,
    info: nothing,
    error: nothing,
    warn: (message: string) => warnings.push(message),
  };
}

describe('openapi()', () => {
  it('serves the document, built from every route as the app starts', async () => {
    const engine = new TestEngine();
    await using app = new Application(engine)
      .install(openapi({ info }))
      .get('/items/:id', () => 'item', { summary: 'An item' });
    await app.start();

    const response = await engine.get('/openapi.json');
    expect(response.status).toBe(200);
    const document = response.body as OpenApiDocument;
    expect(document.info).toEqual(info);
    expect(Object.keys(document.paths)).toEqual(['/items/{id}']);
    expect(document.paths['/items/{id}']).toMatchObject({
      get: { summary: 'An item' },
    });
  });

  it("describes only the group's routes in a group, by whole segments", async () => {
    const paths: string[][] = [];
    const engine = new TestEngine();
    await using app = new Application(engine)
      .group('/admin/', (admin) => {
        admin
          .install(
            openapi({
              info,
              path: false,
              onBuild: (document) => paths.push(Object.keys(document.paths)),
            }),
          )
          .install(
            openapi({
              info,
              include: (route) => route.method === 'GET',
              path: false,
              onBuild: (document) => paths.push(Object.keys(document.paths)),
            }),
          )
          .get('/', () => 'home')
          .post('/orders', () => 'created');
      })
      .get('/administrators', () => [])
      .get('/store', () => 'store');
    await app.start();

    expect(paths).toEqual([['/admin', '/admin/orders'], ['/admin']]);
  });

  it('matches a prefix against expanded paths, in Express syntax', () => {
    const app = new Application(new TestEngine())
      .get('/admin{/:id}', () => 'admin')
      .get('/shops/:shopId/orders', () => [])
      .get('/shops', () => []);
    const paths = (prefix: string): string[] =>
      Object.keys(buildDocument(app.routes(), { info }, prefix).paths);

    expect(paths('/admin')).toEqual(['/admin/{id}', '/admin']);
    expect(paths('admin/')).toEqual(['/admin/{id}', '/admin']);
    expect(paths('/admin/:id')).toEqual(['/admin/{id}']);
    expect(paths('/shops/:shopId')).toEqual(['/shops/{shopId}/orders']);
    expect(paths('/')).toHaveLength(4);
  });

  it("converts schemas with the app's toJsonSchema unless given one", async () => {
    const bare = (value: unknown): { id: string } => value as { id: string };
    const documents: OpenApiDocument[] = [];
    const engine = new TestEngine();
    await using app = new Application(engine, {
      toJsonSchema: (schema) =>
        schema === bare ? { type: 'object', title: 'app' } : undefined,
    })
      .install(
        openapi({ info, path: false, onBuild: (d) => documents.push(d) }),
      )
      .install(
        openapi({
          info,
          path: false,
          toJsonSchema: () => ({ type: 'object', title: 'own' }),
          onBuild: (d) => documents.push(d),
        }),
      )
      .post('/items', () => 'ok', { body: bare });
    await app.start();

    const titles = documents.map(
      (document) =>
        (
          document.paths['/items'] as {
            post: {
              requestBody: {
                content: Record<string, { schema: { title: string } }>;
              };
            };
          }
        ).post.requestBody.content['application/json']?.schema.title,
    );
    expect(titles).toEqual(['app', 'own']);
  });

  it('serves a document installed in a group behind its interceptors', async () => {
    const seen: string[] = [];
    const engine = new TestEngine();
    await using app = new Application(engine)
      .group('/admin', (admin) => {
        admin
          .intercept((call, next) => {
            seen.push(call.path);
            if (call.headers.get('authorization') !== 'Bearer staff') {
              throw new HttpError(401);
            }
            return next.handle(call);
          })
          .install(openapi({ info }))
          .get('/orders', () => []);
      })
      .get('/items', () => []);
    await app.start();

    expect((await engine.get('/openapi.json')).status).toBe(404);
    expect((await engine.get('/admin/openapi.json')).status).toBe(401);
    const allowed = await engine.get('/admin/openapi.json', {
      headers: { authorization: 'Bearer staff' },
    });
    expect(allowed.status).toBe(200);
    // It describes the group's routes by default.
    expect(Object.keys((allowed.body as OpenApiDocument).paths)).toEqual([
      '/admin/orders',
    ]);
    expect((await engine.get('/items')).status).toBe(200);
    expect(seen).toEqual(['/admin/openapi.json', '/admin/openapi.json']);
  });

  it('serves several documents, each at its own path', async () => {
    const engine = new TestEngine();
    await using app = new Application(engine)
      .install(
        openapi({
          info: { ...info, title: 'Admin' },
          path: '/admin/openapi.json',
          include: (route) => route.path.startsWith('/admin'),
        }),
      )
      .install(
        openapi({
          info: { ...info, title: 'Store' },
          path: '/store/openapi.json',
          include: (route) => route.path.startsWith('/store'),
        }),
      )
      .get('/admin/orders', () => [])
      .get('/store/products', () => []);
    await app.start();

    const admin = (await engine.get('/admin/openapi.json'))
      .body as OpenApiDocument;
    const store = (await engine.get('/store/openapi.json'))
      .body as OpenApiDocument;
    expect(Object.keys(admin.paths)).toEqual(['/admin/orders']);
    expect(Object.keys(store.paths)).toEqual(['/store/products']);
  });

  it('serves nothing with path false, and hands the document to onBuild', async () => {
    const engine = new TestEngine();
    let built: OpenApiDocument | undefined;
    await using app = new Application(engine)
      .install(
        openapi({
          info,
          path: false,
          onBuild: (document) => {
            built = document;
          },
        }),
      )
      .get('/a', () => 'a');
    await app.start();

    expect((await engine.get('/openapi.json')).status).toBe(404);
    expect(Object.keys(built?.paths ?? {})).toEqual(['/a']);
  });

  it('logs warnings with the app log', async () => {
    const warnings: string[] = [];
    await using app = new Application(new TestEngine(), {
      log: quietLog(warnings),
    })
      .install(openapi({ info }))
      .post('/dates', () => 'x', { body: z.object({ at: z.date() }) });
    await app.start();

    expect(warnings).toEqual([
      'OpenAPI: POST /dates body: the schema could not be converted to JSON Schema (Date cannot be represented in JSON Schema), so it is documented as any value.',
    ]);
  });
});
