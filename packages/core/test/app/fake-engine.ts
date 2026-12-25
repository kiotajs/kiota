import type {
  HttpApp,
  HttpExchange,
  HttpMethod,
  ListenAddress,
  ListenOptions,
  StopOptions,
} from '../../src/engine/index.js';
import {
  TestEngine,
  type TestRequest,
  type TestResponse,
} from '@kiotajs/testing';

/**
 * The public `TestEngine`, recording what the application does with it and
 * able to fail on start or stop, for the application's own tests.
 */
export class FakeEngine extends TestEngine {
  readonly events: string[] = [];
  failStart: Error | undefined;
  failStop: Error | undefined;
  stopOptions: StopOptions | undefined;
  startOptions: ListenOptions | undefined;
  listening = false;
  /** How often the application asked an exchange for the headers. */
  headerReads = 0;
  /** How often it asked one for the body. */
  bodyReads = 0;

  protected override exchange(
    request: TestRequest,
    response: TestResponse,
  ): HttpExchange<TestRequest, TestResponse> {
    const exchange = super.exchange(request, response);
    return Object.create(exchange, {
      headers: {
        get: () => {
          this.headerReads += 1;
          return exchange.headers;
        },
      },
      body: {
        get: () => {
          this.bodyReads += 1;
          return exchange.body;
        },
      },
    }) as typeof exchange;
  }

  override async start(
    app: HttpApp<TestRequest, TestResponse>,
    options: ListenOptions,
  ): Promise<ListenAddress> {
    this.startOptions = options;
    this.events.push('engine start');
    if (this.failStart !== undefined) throw this.failStart;
    await super.start(app, options);
    this.listening = true;
    return { host: '::', port: options.port ?? 1234 };
  }

  override async stop(options?: StopOptions): Promise<void> {
    this.stopOptions = options;
    this.events.push('engine stop');
    if (this.failStop !== undefined) throw this.failStop;
    await super.stop();
    this.listening = false;
  }

  /** `call` with the body and headers as arguments, as the tests use it. */
  send(
    method: HttpMethod,
    path: string,
    body?: unknown,
    headers?: Readonly<Record<string, string>>,
  ): Promise<TestResponse> {
    return this.call(method, path, { body, headers });
  }
}
