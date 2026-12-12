import { Token } from '../../src/index.js';

export class Counter {
  static created = 0;
  readonly id = ++Counter.created;
}

export abstract class Logger {
  abstract log(message: string): string;
}

export class ConsoleLogger extends Logger {
  readonly target = 'console';

  log(message: string): string {
    return `console: ${message}`;
  }
}

export class Resource implements AsyncDisposable {
  disposed = false;
  constructor(private readonly order: string[] = []) {}
  [Symbol.asyncDispose](): Promise<void> {
    this.disposed = true;
    this.order.push('resource');
    return Promise.resolve();
  }
}

export interface Config {
  readonly url: string;
}
export const ConfigToken = new Token<Config>('Config');
