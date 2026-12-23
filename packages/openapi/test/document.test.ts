import { Validator } from '@seriousme/openapi-schema-validator';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Application, toList, type RouteInfo } from '@kiotajs/core';
import { TestEngine } from '@kiotajs/testing';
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
  define: (app: Application<TestEngine>) => void,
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
        {
          responses: { 401: { description: 'Signed out' } },
          docs: { tags: ['admin'] },
        },
        (admin) => {
          admin.post('/shops/:shopId/orders', () => 'x', {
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
            docs: {
              summary: 'Create an order',
              description: 'Creates an order from a cart.',
              operationId: 'createOrder',
              tags: ['orders'],
              extensions: { 'x-audience': 'staff', ignored: true },
            },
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
        .get('/health', () => 'ok', { docs: { hidden: true } })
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

  it('writes a wildcard as a parameter', async () => {
    const { document } = build((app) => app.get('/files/*path', () => 'file'));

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
    await assertValid(document);
  });

  it('documents numbers in params and schemas as JSON Schema says', async () => {
    const { document } = build((app) =>
      app.get('/orders/:id', (): unknown => 'order', {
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
        .get('/a', (): unknown => 'a', { responses: { 200: Item } })
        .get('/b', (): unknown => 'b', { responses: { 200: OtherItem } }),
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
            docs: { extensions: { openapi: { security: [{ staff: [] }] } } },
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
        .get('/c', () => 'c', { docs: { operationId: 'same' } })
        .get('/d', () => 'd', { docs: { operationId: 'same' } }),
    );

    expect(warnings).toEqual([
      'PROPFIND /dav: OpenAPI has no PROPFIND operations; left out.',
      'GET /d: the operationId same is used twice; left out here.',
    ]);
    expect(Object.keys(document.paths)).toEqual(['/c', '/d']);
  });

  it('warns about a path that is not from app.routes()', () => {
    const warnings: string[] = [];
    const document = buildOpenApi(
      [{ method: 'GET', path: '/users{/:id}', docs: {} }],
      { info, onWarning: (message) => warnings.push(message) },
    );
    expect(document.paths).toEqual({});
    expect(warnings).toEqual([
      expect.stringMatching(
        /^The route path "\/users\{\/:id\}" .* Left out\.$/,
      ),
    ]);
  });

  it('makes a schema that refers to itself a component', async () => {
    interface Category {
      name: string;
      children: Category[];
    }
    const Category: z.ZodType<Category> = z.object({
      name: z.string(),
      get children() {
        return z.array(Category);
      },
    });
    const { document, warnings } = build((app) =>
      app.get('/categories', () => [], { responses: { 200: Category } }),
    );

    expect(warnings).toEqual([]);
    expect(document.paths['/categories']).toMatchObject({
      get: {
        responses: {
          200: {
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/GetCategoriesResponse200',
                },
              },
            },
          },
        },
      },
    });
    expect(
      document.components?.schemas?.GetCategoriesResponse200,
    ).toMatchObject({
      properties: {
        children: {
          items: { $ref: '#/components/schemas/GetCategoriesResponse200' },
        },
      },
    });
    expect(JSON.stringify(document)).not.toContain('"$ref":"#"');
    await assertValid(document);
  });

  it('points a shared wrapper at the input or output form of what it holds', async () => {
    const Price = z
      .object({ amount: z.number(), currency: z.string().default('EUR') })
      .meta({ id: 'Price' });
    const Prices = z.array(Price).meta({ id: 'Prices' });
    const { document } = build((app) =>
      app
        .get('/prices', () => [], { responses: { 200: Prices } })
        .put('/prices', () => [], { body: Prices }),
    );

    const schemas = document.components?.schemas ?? {};
    expect(schemas.Prices).toEqual({
      type: 'array',
      items: { $ref: '#/components/schemas/Price' },
    });
    expect(schemas.PricesInput).toEqual({
      type: 'array',
      items: { $ref: '#/components/schemas/PriceInput' },
    });
    expect(schemas.Price).toMatchObject({ required: ['amount', 'currency'] });
    expect(schemas.PriceInput).toMatchObject({ required: ['amount'] });
    expect(document.paths['/prices']).toMatchObject({
      put: {
        requestBody: {
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/PricesInput' },
            },
          },
        },
      },
    });
    await assertValid(document);
  });

  it('makes valid component names of any id, and never reuses a taken one', async () => {
    const odd = z.object({ a: z.string() }).meta({ id: '100%Off item' });
    const many = Array.from({ length: 25 }, (_, n) =>
      z.object({ [`field${String(n)}`]: z.string() }).meta({ id: 'Same' }),
    );
    const { document, warnings } = build((app) => {
      app.get('/odd', (): unknown => 'x', { responses: { 200: odd } });
      for (const [n, schema] of many.entries()) {
        app.get(`/many/${String(n)}`, (): unknown => 'x', {
          responses: { 200: schema },
        });
      }
    });

    expect(warnings).toEqual([]);
    const schemas = document.components?.schemas ?? {};
    expect(schemas['100_Off_item']).toMatchObject({ properties: { a: {} } });
    expect(
      Object.keys(schemas).filter((name) => name.startsWith('Same')),
    ).toHaveLength(25);
    expect(schemas.Same25).toMatchObject({ properties: { field24: {} } });
    expect(document.paths['/many/24']).toMatchObject({
      get: {
        responses: {
          200: {
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Same25' },
              },
            },
          },
        },
      },
    });
    await assertValid(document);
  });

  it('checks an operationId from extensions.openapi like the route option', async () => {
    const { document, warnings } = build((app) =>
      app
        .get('/users/:id', () => 'x', {
          docs: { extensions: { openapi: { operationId: 'getUsers' } } },
        })
        .get('/people', () => 'x', {
          docs: { extensions: { openapi: { operationId: 'getUsers' } } },
        }),
    );

    expect(document.paths['/users/{id}']).toMatchObject({
      get: { operationId: 'getUsers' },
    });
    expect(document.paths['/people']?.get).not.toHaveProperty('operationId');
    expect(warnings).toEqual([
      'GET /people: the operationId getUsers is used twice; left out here.',
    ]);
    await assertValid(document);
  });

  it('merges paths from the extra document', async () => {
    const legacy = { get: { responses: { 200: { description: 'Legacy' } } } };
    const { document } = build((app) => app.get('/items', () => []), {
      document: {
        paths: {
          '/legacy': legacy,
          '/items': { post: { responses: { 201: { description: 'Made' } } } },
        },
      },
    });

    expect(document.paths['/legacy']).toEqual(legacy);
    expect(Object.keys(document.paths['/items'] ?? {})).toEqual([
      'get',
      'post',
    ]);
    await assertValid(document);
  });

  it('documents security from groups and routes, the route winning', async () => {
    const { document } = build(
      (app) =>
        app.group('/admin', (admin) => {
          admin.post('/login', () => 'x', { docs: { security: [] } });
          admin.group(
            '',
            { docs: { security: [{ adminKey: [] }, { oauth: ['admin'] }] } },
            (signedIn) => {
              signedIn.get('/orders', () => 'x');
              signedIn.get('/me', () => 'x', {
                docs: { security: [{ session: [] }] },
              });
            },
          );
        }),
      {
        document: {
          components: {
            securitySchemes: {
              adminKey: { type: 'http', scheme: 'bearer' },
              session: { type: 'http', scheme: 'bearer' },
              oauth: {
                type: 'oauth2',
                flows: {
                  clientCredentials: {
                    tokenUrl: 'https://auth.example.com/token',
                    scopes: { admin: 'Admin' },
                  },
                },
              },
            },
          },
          security: [{ adminKey: [] }],
        },
      },
    );
    const paths = document.paths as Record<
      string,
      Record<string, { security?: unknown }>
    >;
    expect(paths['/admin/login']?.post?.security).toEqual([]);
    expect(paths['/admin/orders']?.get?.security).toEqual([
      { adminKey: [] },
      { oauth: ['admin'] },
    ]);
    expect(paths['/admin/me']?.get?.security).toEqual([{ session: [] }]);
    await assertValid(document);
  });

  it('refuses security that is not a list of requirements', () => {
    const app = new Application(new TestEngine());
    expect(() =>
      app.get('/', () => 'x', { docs: { security: [{ key: 'x' }] as never } }),
    ).toThrow(/security must be an array of objects/);
    expect(() =>
      app.group('/g', { docs: { security: {} as never } }, () => undefined),
    ).toThrow(/security must be an array/);
  });

  it('marks the body required unless the schema accepts none', () => {
    const Note = z.object({ text: z.string() });
    const { document } = build((app) =>
      app
        .post('/required', () => 'x', { body: Note })
        .post('/optional', () => 'x', { body: Note.optional() }),
    );

    expect(document.paths['/required']).toMatchObject({
      post: { requestBody: { required: true } },
    });
    expect(document.paths['/optional']?.post).toMatchObject({
      requestBody: { content: {} },
    });
    expect(
      (document.paths['/optional']?.post as { requestBody: object })
        .requestBody,
    ).not.toHaveProperty('required');
  });

  it("keeps an app's own schema named as one of kiota's", async () => {
    const Mine = z.object({ code: z.string() }).meta({ id: 'ProblemDetails' });
    const { document } = build((app) =>
      app.get('/a', () => 'x', {
        query: z.object({ q: z.string() }),
        responses: { 404: {}, 409: Mine },
      }),
    );
    const schemas = document.components?.schemas;
    expect(schemas?.ProblemDetails?.properties).toHaveProperty('code');
    expect(schemas?.ProblemDetails2?.properties).toHaveProperty('title');
    expect(schemas?.ValidationProblem?.allOf).toContainEqual({
      $ref: '#/components/schemas/ProblemDetails2',
    });
    const content = (name: string) => ({
      content: {
        'application/problem+json': {
          schema: { $ref: `#/components/schemas/${name}` },
        },
      },
    });
    expect(document.paths['/a']?.get).toMatchObject({
      responses: {
        400: content('ValidationProblem'),
        404: content('ProblemDetails2'),
        409: content('ProblemDetails'),
      },
    });
    await assertValid(document);
  });

  it('documents a string as the text it is sent as, unless a type is given', () => {
    const { document } = build((app) =>
      app.get('/a', () => 'x', {
        responses: {
          200: z.string(),
          202: { schema: z.string(), contentType: 'application/json' },
          409: z.string(),
        },
      }),
    );
    const content = (type: string) => ({
      content: { [type]: { schema: { type: 'string' } } },
    });
    expect(document.paths['/a']?.get).toMatchObject({
      responses: {
        200: content('text/plain'),
        202: content('application/json'),
        409: content('text/plain'),
      },
    });
  });

  it('documents a query list read with toList as a list', () => {
    const { document, warnings } = build((app) =>
      app.get('/a', () => 'x', {
        query: z.object({ tag: z.preprocess(toList, z.array(z.string())) }),
      }),
    );
    expect(warnings).toEqual([]);
    expect(document.paths['/a']?.get).toMatchObject({
      parameters: [
        {
          name: 'tag',
          in: 'query',
          required: true,
          schema: { type: 'array', items: { type: 'string' } },
        },
      ],
    });
  });
});
