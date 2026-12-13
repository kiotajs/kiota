// Uses each package's public API the way an app or an engine author would.
// Type-checked only, against the built declarations; never run.
import {
  addressUrl,
  Application,
  Container,
  HttpError,
  readParam,
  readQuery,
  Token,
  validateBody,
  type RequestView,
  type Scope,
} from '@kiotajs/core';
import {
  ExpressEngine,
  ExpressRequest,
  type ExpressModule,
} from '@kiotajs/express';
import {
  engineChecks,
  testCall,
  testClient,
  TestEngine,
  type TestRequest,
} from '@kiotajs/testing';
import { buildOpenApi, openapi, type OpenApiDocument } from '@kiotajs/openapi';

const Name = new Token<string>('name');
const container = new Container().value(Name, 'kiota');
const scope: Scope = container.createScope();
scope.get(Name);

const hello: ExpressModule = (app) => {
  app.get('/hello', ({ scope: requestScope }) => {
    const request = requestScope.get(ExpressRequest);
    if (request.path === '') throw new HttpError(400);
    return `Hello, ${requestScope.get(Name)}!`;
  });
  app.exception(RangeError, 422).group('/users/:id', (users) =>
    users.get('/posts/:post', ({ params, parseQuery }) => {
      const ids: { readonly id: string; readonly post: string } = params;
      return parseQuery((value) => ({ ...ids, value }));
    }),
  );
};
const app = new Application(new ExpressEngine()).install(hello);

export async function run(): Promise<void> {
  await using client = await testClient(app);
  await client.get('/hello');
  await using call = testCall<TestRequest>();
  call.scope.get(Name);
  for (const check of engineChecks({ create: () => new TestEngine() })) {
    await check.run();
  }
}

export async function helpers(view: RequestView): Promise<string> {
  const id: number = await readParam(view, 'id', (value) => Number(value));
  const name: string = readParam(view, 'name');
  const query: { page: string } = await readQuery(view, (value) => ({
    page: String((value as { page?: unknown }).page),
  }));
  const body: { ok: boolean } = await validateBody(view, (value) => ({
    ok: value !== undefined,
  }));
  return `${addressUrl({ host: '::1', port: 3000 })}/${String(id)}/${name}/${String(body.ok)}?page=${query.page}`;
}

export function describeApp(app: Application): OpenApiDocument {
  app.install(openapi({ info: { title: 'App', version: '1.0.0' } }));
  return buildOpenApi(app.routes(), {
    info: { title: 'App', version: '1.0.0' },
    include: (route) => route.path !== '/openapi.json',
    toJsonSchema: () => ({ type: 'string' }),
  });
}
