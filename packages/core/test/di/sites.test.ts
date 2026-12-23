import { execFile } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  CircularDependencyError,
  Container,
  ContainerError,
  NotRegisteredError,
  RegistrationError,
  ScopeError,
  ServiceNotCreatedError,
  ContainerValidationError,
} from '../../src/index.js';

const run = promisify(execFile);

/** This file as sites name it: relative to the working directory. */
const file = relative(process.cwd(), fileURLToPath(import.meta.url));

/** `file:line:` of the line after the call, to match a registration site. */
function nextLine(): string {
  const frame = new Error().stack?.split('\n')[2] ?? '';
  const line = Number(/:(\d+):\d+\)?$/.exec(frame)?.[1]);
  return `${file}:${String(line + 1)}:`;
}

function caught(run: () => unknown): ContainerError {
  try {
    run();
  } catch (error) {
    if (error instanceof ContainerError) return error;
    throw error;
  }
  throw new Error('expected an error');
}

describe('Registration sites in errors', () => {
  it('names where the first registration of a duplicate key was made', () => {
    const container = new Container();
    const first = nextLine();
    container.value('k', 1);
    const error = caught(() => container.value('k', 2));
    expect(error).toBeInstanceOf(RegistrationError);
    expect(error.sites.get('k')).toMatch(first);
    expect(error.message).toMatch(
      new RegExp(
        `^"k" is already registered\\. To replace it, such as with a test double, pass \\{ override: true \\}\\.\\n  "k": registered at ${first}\\d+$`,
      ),
    );
  });

  it('records the caller of class, not the container itself', () => {
    class Service {
      readonly name = 'service';
    }
    const container = new Container();
    const site = nextLine();
    container.class(Service);
    expect(caught(() => container.class(Service)).sites.get(Service)).toMatch(
      site,
    );
  });

  it('names a multi list and an alias where they were registered, but not a scope value', () => {
    const container = new Container();
    const list = nextLine();
    container.value('list', 1, { multi: true });
    const alias = nextLine();
    container.alias('a', 'list');
    const scope = container.createScope();
    // A scope value is set on every request: capturing a stack each time is too slow.
    scope.value('v', 1);
    expect(caught(() => scope.value('v', 2)).sites.size).toBe(0);
    expect(caught(() => scope.value('list', 2)).sites.get('list')).toMatch(
      list,
    );
    expect(caught(() => container.value('list', 2)).sites.get('list')).toMatch(
      list,
    );
    expect(caught(() => container.value('a', 2)).sites.get('a')).toMatch(alias);
  });

  it('names every service on the path to a missing one, but not the missing key', () => {
    const container = new Container();
    const service = nextLine();
    container.factory('service', (r) => r.get('repo'));
    const repo = nextLine();
    container.factory('repo', (r) => r.get('db'));
    const error = caught(() => container.get('service'));
    expect(error).toBeInstanceOf(NotRegisteredError);
    expect([...error.sites.keys()]).toEqual(['service', 'repo']);
    expect(error.sites.get('service')).toMatch(service);
    expect(error.sites.get('repo')).toMatch(repo);
  });

  it('names the failing multi entry rather than the first one', () => {
    const container = new Container();
    container.factory('plugin', () => 1, { multi: true });
    const failing = nextLine();
    container.factory('plugin', () => { throw new Error('boom'); }, { multi: true }); // prettier-ignore
    const error = caught(() => container.getAll('plugin'));
    expect(error).toBeInstanceOf(ServiceNotCreatedError);
    expect(error.sites.get('plugin')).toMatch(failing);
  });

  it('names the scoped service and the singleton that needs it', () => {
    const container = new Container();
    const scoped = nextLine();
    container.factory('user', () => 'ada', { lifetime: 'scoped' });
    const singleton = nextLine();
    container.factory('audit', (r) => r.get('user'), { lifetime: 'singleton' });
    const error = caught(() => container.createScope().get('audit'));
    expect(error).toBeInstanceOf(ScopeError);
    expect(error.sites.get('audit')).toMatch(singleton);
    expect(error.sites.get('user')).toMatch(scoped);
  });

  it('names each service on a cycle', () => {
    const container = new Container();
    const a = nextLine();
    container.factory('a', (r) => r.get('b'));
    const b = nextLine();
    container.factory('b', (r) => r.get('a'));
    const error = caught(() => container.get('a'));
    expect(error).toBeInstanceOf(CircularDependencyError);
    expect(error.sites.get('a')).toMatch(a);
    expect(error.sites.get('b')).toMatch(b);
  });

  it('indents the sites under each failure of a ContainerValidationError', async () => {
    const container = new Container();
    const site = nextLine();
    container.factory('db', () => { throw new Error('offline'); }, { lifetime: 'singleton' }); // prettier-ignore
    const error = await container.validate().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ContainerValidationError);
    expect((error as ContainerValidationError).message).toMatch(
      new RegExp(
        `- "db": Could not create "db": offline\\n      "db": registered at ${site}`,
      ),
    );
  });

  it('names the exact multi entry on the path to a failure', () => {
    const container = new Container();
    container.factory('plugin', () => 1, { multi: true });
    const second = nextLine();
    container.factory('plugin', (r) => r.get('missing'), { multi: true });
    const error = caught(() => container.getAll('plugin'));
    expect(error.sites.get('plugin')).toMatch(second);
  });

  it('formats a registration stack only when an error needs it', () => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- put back as is
    const original = Error.prepareStackTrace as
      ((error: Error, frames: NodeJS.CallSite[]) => unknown) | undefined;
    let formatted = 0;
    Error.prepareStackTrace = (error, frames): unknown => {
      formatted += 1;
      return original === undefined
        ? [
            String(error),
            ...frames.map(
              (f) =>
                `    at ${f.getFileName() ?? '?'}:${String(f.getLineNumber())}:${String(f.getColumnNumber())}`,
            ),
          ].join('\n')
        : original(error, frames);
    };
    try {
      const container = new Container();
      const scope = container.createScope();
      for (let i = 0; i < 10; i += 1) {
        container.value(`k${String(i)}`, i);
        scope.value(`s${String(i)}`, i);
      }
      expect(formatted).toBe(0);
      const site = nextLine();
      container.value('dup', 1);
      expect(caught(() => container.value('dup', 2)).sites.get('dup')).toMatch(
        site,
      );
    } finally {
      (Error as { prepareStackTrace?: unknown }).prepareStackTrace = original;
    }
  });
});

describe('Registration sites under source maps', () => {
  // Deno always maps stack traces through source maps, Node does with
  // `--enable-source-maps`: frames of the built `dist/di/site.js` then name
  // `src/di/site.ts`, which Site must still recognise as its own.
  it('names the caller, not the source of the built module', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kiota-sites-'));
    try {
      const source = fileURLToPath(
        new URL('../../src/di/site.ts', import.meta.url),
      );
      await mkdir(join(dir, 'src', 'di'), { recursive: true });
      await mkdir(join(dir, 'dist', 'di'), { recursive: true });
      await copyFile(source, join(dir, 'src', 'di', 'site.ts'));
      const built = ts.transpileModule(await readFile(source, 'utf8'), {
        fileName: 'site.ts',
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          sourceMap: true,
        },
      });
      const map = JSON.parse(built.sourceMapText ?? '{}') as Record<
        string,
        unknown
      >;
      map.sources = ['../../src/di/site.ts'];
      await writeFile(
        join(dir, 'dist', 'di', 'site.js'),
        built.outputText.replace(
          /\/\/# sourceMappingURL=.*$/m,
          '//# sourceMappingURL=site.js.map',
        ),
      );
      await writeFile(
        join(dir, 'dist', 'di', 'site.js.map'),
        JSON.stringify(map),
      );
      await writeFile(
        join(dir, 'main.mjs'),
        "import { Site } from './dist/di/site.js';\n" +
          'console.log(new Site().location);\n',
      );

      const runtime = process.versions as { deno?: string; bun?: string };
      const args =
        runtime.deno !== undefined
          ? ['run', '-A', 'main.mjs']
          : runtime.bun !== undefined
            ? ['main.mjs']
            : ['--enable-source-maps', 'main.mjs'];
      const { stdout } = await run(process.execPath, args, { cwd: dir });
      expect(stdout.trim()).toMatch(/^main\.mjs:2:\d+$/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
