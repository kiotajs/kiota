import type { IncomingMessage, ServerResponse } from 'node:http';
import type { HttpExchange } from '../engine/contract.js';
import type { BodySource } from '../http/body.js';
import type { HttpConnection } from '../http/client.js';
import type { EncodedResponse } from '../http/encode.js';
import { requestBody } from './body.js';
import {
  requestConnection,
  requestHeader,
  requestHeaders,
  responseFinished,
  responseSignal,
} from './message.js';
import { sendResponse } from './send.js';

/**
 * One request of a `node:http` server and its response, for an engine on
 * one: `NodeEngine` uses it as it is, and one whose framework adds to them
 * can extend it, as `ExpressEngine` does for the body its middleware parsed.
 */
export class NodeExchange<
  Req extends IncomingMessage = IncomingMessage,
  Res extends ServerResponse = ServerResponse,
> implements HttpExchange {
  readonly request: Req;
  readonly response: Res;
  readonly method: string;
  readonly url: string;

  constructor(request: Req, response: Res) {
    this.request = request;
    this.response = response;
    this.method = request.method ?? 'GET';
    this.url = request.url ?? '/';
  }

  get connection(): HttpConnection {
    return requestConnection(this.request);
  }

  get headers(): Headers {
    return requestHeaders(this.request);
  }

  requestHeader(name: string): string | undefined {
    return requestHeader(this.request, name);
  }

  get body(): BodySource | undefined {
    return requestBody(this.request);
  }

  get signal(): AbortSignal {
    return responseSignal(this.response);
  }

  get status(): number {
    return this.response.statusCode;
  }

  get headersSent(): boolean {
    return this.response.headersSent;
  }

  header(name: string): string | readonly string[] | undefined {
    const value = this.response.getHeader(name);
    return typeof value === 'number' ? String(value) : value;
  }

  send(response: EncodedResponse): Promise<void> {
    return sendResponse(this.response, response);
  }

  finished(): Promise<void> {
    return responseFinished(this.response);
  }

  cut(): boolean {
    // Ended means that all of it is on its way.
    if (this.response.writableEnded) return false;
    this.response.destroy();
    return true;
  }
}
