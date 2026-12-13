import { Validator } from '@seriousme/openapi-schema-validator';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Application, type RouteInfo } from '@kiotajs/core';
import {
  TestEngine,
  type TestRequest,
  type TestResponse,
} from '@kiotajs/testing';
import { buildOpenApi, type OpenApiDocument } from '../src/index.js';

const info = { title: 'Shop', version: '1.0.0' };

/** Throw unless `document` is a valid OpenAPI 3.1 document. */
async function assertValid(document: OpenApiDocument): Promise<void> {
  const validator = new Validator();
  const result = await validator.validate(structuredClone(document));
  expect(result.errors ?? []).toEqual([]);
  expect(result.valid).toBe(true);
}

function build(
  define: (app: Application<TestRequest, TestResponse>) => void,
  options: Partial<Parameters<typeof buildOpenApi>[1]> = {},
): { document: OpenApiDocument; warnings: string[] } {
  const app = new Application(new TestEngine());
  define(app);
  const warnings: string[] = [];
  const document = buildOpenApi(app.routes(), {
    info,
    onWarning: (message) => warnings.push(message),
    ...options,
  });
  return { document, warnings };
}

const Money = z.object({ amount: z.number(), currency: z.string() }).meta({
  id: 'Money',
});
const Order = z
  .object({ id: z.string(), total: Money, lines: z.array(Money) })
  .meta({ id: 'Order' });

describe('buildOpenApi', () => {
  it('describes a route from its schemas and documentation', async () => {
    const { document, warnings } = build((app) =>
      app.group(
        '/admin',
        { tags: ['admin'], responses: { 401: { description: 'Signed out' } } },
        (admin) => {
          admin.post('/shops/:shopId/orders', () => 'x', {
            summary: 'Create an order',
            description: 'Creates an order from a cart.',
            operationId: 'createOrder',
            tags: ['orders'],
            params: z.object({ shopId: z.string().describe('The shop') }),
            query: z.object({
              dryRun: z.coerce.boolean().optional(),
              source: z.string(),
            }),
            body: z.object({ cartId: z.string() }),
            responses: {
              201: {
                description: 'Created',
                schema: Order,
                headers: { Location: { description: 'The order' } },
              },
              409: { description: 'Cart already completed' },
            },
            extensions: { 'x-audience': 'staff', ignored: true },
          });
        },
      ),
    );

    expect(warnings).toEqual([]);
    expect(document.paths).toEqual({
      '/admin/shops/{shopId}/orders': {
        post: {
          tags: ['admin', 'orders'],
          summary: 'Create an order',
          description: 'Creates an order from a cart.',
          parameters: [
            {
              name: 'shopId',
              in: 'path',
              required: true,
              description: 'The shop',
              schema: { type: 'string', description: 'The shop' },
            },
            { name: 'dryRun', in: 'query', schema: { type: 'boolean' } },
            {
              name: 'source',
              in: 'query',
              required: true,
              schema: { type: 'string' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { cartId: { type: 'string' } },
                  required: ['cartId'],
                },
              },
            },
          },
          responses: {
            201: {
              description: 'Created',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Order' },
                },
              },
              headers: {
                Location: {
                  description: 'The order',
                  schema: { type: 'string' },
                },
              },
            },
            400: {
              description: 'The request is invalid.',
              content: {
                'application/problem+json': {
                  schema: { $ref: '#/components/schemas/ValidationProblem' },
                },
              },
            },
            401: {
              description: 'Signed out',
              content: {
                'application/problem+json': {
                  schema: { $ref: '#/components/schemas/ProblemDetails' },
                },
              },
            },
            409: {
              description: 'Cart already completed',
              content: {
                'application/problem+json': {
                  schema: { $ref: '#/components/schemas/ProblemDetails' },
                },
              },
            },
          },
          'x-audience': 'staff',
          operationId: 'createOrder',
        },
      },
    });
    const schemas = (
      document.components as { schemas: Record<string, unknown> }
    ).schemas;
    expect(Object.keys(schemas).sort()).toEqual([
      'Money',
      'Order',
      'ProblemDetails',
      'ValidationProblem',
    ]);
    expect(schemas.Order).toMatchObject({
      properties: {
        total: { $ref: '#/components/schemas/Money' },
        lines: { items: { $ref: '#/components/schemas/Money' } },
      },
    });
    await assertValid(document);
  });

  it('describes routes with no documentation, and leaves hidden ones out', async () => {
    const { document } = build((app) =>
      app
        .get('/health', () => 'ok', { hidden: true })
        .get('/users/:id', () => 'user')
        .delete('/users/:id', () => undefined, {
          responses: { 204: { description: 'Deleted' } },
        }),
    );

    expect(document.paths).toEqual({
      '/users/{id}': {
        get: {
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: { default: { description: 'The response.' } },
        },
        delete: {
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: { 204: { description: 'Deleted' } },
        },
      },
    });
    expect(document).not.toHaveProperty('components');
    await assertValid(document);
  });

  it('expands optional parts and wildcards into OpenAPI paths', async () => {
    const { document } = build((app) =>
      app
        .get('/files/*path', () => 'file')
        .get('/users{/:id}', () => 'users', { operationId: 'users' }),
    );

    expect(Object.keys(document.paths)).toEqual([
      '/files/{path}',
      '/users/{id}',
      '/users',
    ]);
    expect(document.paths['/files/{path}']).toMatchObject({
      get: {
        parameters: [
          {
            name: 'path',
            description: 'Matches the rest of the path, slashes included.',
          },
        ],
      },
    });
    expect(document.paths['/users/{id}']).toMatchObject({
      get: { operationId: 'users' },
    });
    expect(document.paths['/users']).toMatchObject({
      get: { operationId: 'users2' },
    });
    expect(document.paths['/users']?.get).not.toHaveProperty('parameters');
    await assertValid(document);
  });

  it('documents numbers in params and schemas as JSON Schema says', async () => {
    const { document } = build((app) =>
      app.get('/orders/:id', () => 'order', {
        params: z.object({ id: z.coerce.number().int() }),
        responses: { 200: Order },
      }),
    );

    expect(document.paths['/orders/{id}']).toMatchObject({
      get: {
        parameters: [{ name: 'id', schema: { type: 'integer' } }],
        responses: {
          200: {
            description: 'OK',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Order' },
              },
            },
          },
        },
      },
    });
    await assertValid(document);
  });

  it('warns and documents any value for a schema it cannot convert', async () => {
    const parse = (body: unknown): { text: string } => body as { text: string };
    const { document, warnings } = build((app) =>
      app
        .post('/notes', () => 'note', { body: parse })
        .post('/dates', () => 'date', { body: z.object({ at: z.date() }) }),
    );

    expect(warnings).toEqual([
      'POST /notes body: the schema has no JSON Schema (Standard JSON Schema), so it is documented as any value. Pass toJsonSchema to convert it.',
      'POST /dates body: the schema could not be converted to JSON Schema (Date cannot be represented in JSON Schema), so it is documented as any value.',
    ]);
    expect(document.paths['/notes']).toMatchObject({
      post: {
        requestBody: { content: { 'application/json': { schema: {} } } },
      },
    });
    await assertValid(document);
  });

  it('converts other schemas with toJsonSchema', () => {
    const parse = (body: unknown): string => String(body);
    const { document, warnings } = build(
      (app) => app.post('/text', () => 'x', { body: parse }),
      {
        toJsonSchema: (schema, io) =>
          schema === parse && io === 'input' ? { type: 'string' } : undefined,
      },
    );

    expect(warnings).toEqual([]);
    expect(document.paths['/text']).toMatchObject({
      post: {
        requestBody: {
          content: { 'application/json': { schema: { type: 'string' } } },
        },
      },
    });
  });

  it('keeps two schemas that share a name apart', () => {
    const Item = z.object({ name: z.string() }).meta({ id: 'Item' });
    const OtherItem = z.object({ sku: z.string() }).meta({ id: 'Item' });
    const { document } = build((app) =>
      app
        .get('/a', () => 'a', { responses: { 200: Item } })
        .get('/b', () => 'b', { responses: { 200: OtherItem } }),
    );

    const schemas = (
      document.components as { schemas: Record<string, unknown> }
    ).schemas;
    expect(schemas).toMatchObject({
      Item: { properties: { name: { type: 'string' } } },
      Item2: { properties: { sku: { type: 'string' } } },
    });
    expect(document.paths['/b']).toMatchObject({
      get: {
        responses: {
          200: {
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Item2' },
              },
            },
          },
        },
      },
    });
  });

  it('filters routes with include, and merges the extra document', async () => {
    const { document } = build(
      (app) =>
        app
          .get('/store/products', () => [])
          .get('/admin/products', () => [], {
            extensions: { openapi: { security: [{ staff: [] }] } },
          }),
      {
        include: (route: RouteInfo) => route.path.startsWith('/admin'),
        servers: [{ url: 'https://api.example.com' }],
        document: {
          components: {
            securitySchemes: { staff: { type: 'http', scheme: 'bearer' } },
          },
          tags: [{ name: 'admin' }],
        },
      },
    );

    expect(Object.keys(document.paths)).toEqual(['/admin/products']);
    expect(document).toMatchObject({
      openapi: '3.1.1',
      info,
      servers: [{ url: 'https://api.example.com' }],
      tags: [{ name: 'admin' }],
      components: {
        securitySchemes: { staff: { type: 'http', scheme: 'bearer' } },
      },
      paths: { '/admin/products': { get: { security: [{ staff: [] }] } } },
    });
    await assertValid(document);
  });

  it('warns and leaves out what OpenAPI cannot express', () => {
    const { document, warnings } = build((app) =>
      app
        .route('PROPFIND' as never, '/dav', () => 'x')
        .get('/a{b', () => 'x')
        .get('/c', () => 'c', { operationId: 'same' })
        .get('/d', () => 'd', { operationId: 'same' }),
    );

    expect(warnings).toEqual([
      'PROPFIND /dav: OpenAPI has no PROPFIND operations; left out.',
      'GET /a{b: the path can\'t be written in OpenAPI (unclosed "{" in /a{b); left out.',
      'GET /d: the operationId same is used twice; left out here.',
    ]);
    expect(Object.keys(document.paths)).toEqual(['/c', '/d']);
  });
});
