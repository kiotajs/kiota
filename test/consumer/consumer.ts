// Uses each package's public API the way an app or an engine author would.
// Type-checked only, against the built declarations; never run.
import {
  Application,
  ConfigKey,
  Container,
  HttpError,
  Token,
  type Call,
  type ApplicationAddress,
  type Scope,
} from '@kiotajs/core';
import { NodeEngine, NodeRequestKey } from '@kiotajs/core/node';
import {
  ExpressEngine,
  ExpressRequest,
  type ExpressModule,
} from '@kiotajs/express';
import {
  FastifyEngine,
  FastifyRequestKey,
  type FastifyModule,
} from '@kiotajs/fastify';
import {
  testCall,
  testClient,
  TestEngine,
  type TestRequest,
} from '@kiotajs/testing';
import { engineChecks } from '@kiotajs/testing/engine';
import { buildOpenApi, openapi, type OpenApiDocument } from '@kiotajs/openapi';

const Name = new Token<string>('name');
class Greeter {
  constructor(readonly name: string) {}
}
const container = new Container()
  .value(Name, 'kiota')
  .class(Greeter, [Name], { lifetime: 'scoped' });
const scope: Scope = container.createScope();
scope.get(Name);
const greeter: Greeter = scope.get(Greeter);

const hello: ExpressModule = (app) => {
  app.get('/hello', ({ scope: requestScope }) => {
    const request = requestScope.get(ExpressRequest);
    if (request.path === '') throw new HttpError(400);
    return `Hello, ${requestScope.get(Name)} from ${greeter.name}!`;
  });
  app.exception(RangeError, 422).group('/users/:id', (users) =>
    users
      .exception(TypeError, 400)
      .get(
        '/posts/:post',
        ({ params, input }) => {
          const ids: { readonly id: string; readonly post: string } = params;
          const page: number = input.query.page;
          return { ...ids, page };
        },
        { query: (value: unknown) => ({ page: Number(value) }) },
      )
      .post(
        '/notes',
        ({ input }) => {
          const text: string = input.body.text;
          return text;
        },
        { body: (value: unknown) => ({ text: String(value) }) },
      ),
  );
  app.config(new ConfigKey('Port', (source) => Number(source.PORT)));
};
const app = new Application(new ExpressEngine()).install(hello);

const addresses: FastifyModule = (fastifyApp) => {
  fastifyApp.engine.fastify.addHook('onRequest', (request, reply, done) => {
    reply.header('x-ip', request.ip);
    done();
  });
  fastifyApp.get('/ip', ({ request, response, scope: requestScope }) => {
    response.code(202);
    return request.ip === requestScope.get(FastifyRequestKey).ip;
  });
};
export const onFastify = new Application(
  new FastifyEngine({ trustProxy: true }),
  { bodyLimit: '10mb' },
).install(addresses);

export const onNode = new Application(new NodeEngine()).get(
  '/ip',
  ({ request, scope: requestScope }) =>
    request.socket.remoteAddress ===
    requestScope.get(NodeRequestKey).socket.remoteAddress,
);

export async function run(): Promise<void> {
  await using client = await testClient(app);
  await client.get('/hello');
  await using call = testCall<TestEngine>();
  const request: TestRequest = call.request;
  request.headers.get('accept');
  call.scope.get(Name);
  const typed: Call<TestEngine> = call;
  const id: string | undefined = typed.params.id;
  console.log(id);
  for (const check of engineChecks({ create: () => new TestEngine() })) {
    await check.run();
  }
}

export function where(address: ApplicationAddress): string {
  return `${address.url} (${address.host}:${String(address.port)})`;
}

export function describeApp(app: Application): OpenApiDocument {
  app.install(openapi({ info: { title: 'App', version: '1.0.0' } }));
  return buildOpenApi(app.routes(), {
    info: { title: 'App', version: '1.0.0' },
    include: (route) => route.path !== '/openapi.json',
    toJsonSchema: () => ({ type: 'string' }),
  });
}
