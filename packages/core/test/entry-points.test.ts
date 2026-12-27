import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as core from '../src/index.js';

const src = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src');

/** Every module specifier a file imports or re-exports. */
function imports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');
}

function coreFiles(): string[] {
  return readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .map((name) => join(src, name));
}

describe('The core package', () => {
  it('imports only Node built-ins and its own modules', () => {
    // Engines and the test tools depend on the core, never the reverse, and
    // the core has no runtime dependencies.
    const offending = coreFiles().flatMap((file) =>
      imports(file)
        .filter((spec) => !spec.startsWith('.') && !spec.startsWith('node:'))
        .map((spec) => `${file}: ${spec}`),
    );
    expect(offending).toEqual([]);
  });

  it('leaves engines and test tools to their own packages', () => {
    expect(Object.keys(core)).not.toContain('ExpressEngine');
    expect(Object.keys(core)).not.toContain('testClient');
    expect(Object.keys(core)).not.toContain('testCall');
    expect(Object.keys(core)).not.toContain('TestEngine');
  });
});

describe('The engine entry point', () => {
  it('holds what engines use, not the app API', async () => {
    const engine = await import('../src/engine/index.js');
    expect(Object.keys(engine)).toEqual(['toClientHttpError']);
  });
});

describe('The testing entry point', () => {
  it('holds what @kiotajs/testing takes from the core', async () => {
    const testing = await import('../src/testing/index.js');
    expect(Object.keys(testing).sort()).toEqual([
      'sentBytes',
      'sentValue',
      'testCall',
    ]);
  });
});

describe('The node entry point', () => {
  it('holds NodeEngine and what other node:http engines are made of', async () => {
    const node = await import('../src/node/index.js');
    expect(Object.keys(node).sort()).toEqual([
      'NodeEngine',
      'NodeExchange',
      'NodeRequestKey',
      'NodeResponseKey',
      'NodeServer',
      'ServerConnections',
      'asStream',
      'discardStream',
      'requestBody',
      'requestConnection',
      'requestHeader',
      'requestHeaders',
      'responseFinished',
      'responseSignal',
    ]);
  });
});
