import {
  Token,
  type AbstractConstructor,
  type Container,
  type Key,
} from '../di/index.js';
import { describeKey } from '../di/token.js';
import type { HttpEngine, HttpMethod } from './engine.js';
import { ApplicationError } from './errors.js';
import { ExceptionHandlers, answerWith } from './exceptions.js';
import { HttpError } from './http.js';
import { injectedKeys } from './inject.js';
import { parsePath, type RoutePath } from './path.js';
import { ServiceRef } from './service.js';
import type {
  ExceptionHandler,
  GroupDoc,
  GroupOptions,
  HandlerLike,
  InterceptorLike,
  Module,
  RouteDoc,
  RouteInfo,
  RouteInput,
  RouteHandler,
  RouteOptions,
  Routes,
} from './types.js';

type Engine<Req, Res> = HttpEngine<Req, Res>;

/** A route as the application keeps it until `start`. */
export interface Route<Req, Res> {
  readonly method: HttpMethod;
  /** The full path, group prefixes included. */
  readonly path: RoutePath;
  readonly handler: HandlerLike<Engine<Req, Res>>;
  /** What `app.routes()` lists for it. */
  readonly info: RouteInfo;
  /** The interceptor lists that apply, outermost first: the app's, each group's, the route's own. */
  readonly interceptors: readonly (readonly InterceptorLike<
    Engine<Req, Res>
  >[])[];
  /** The exception handlers that apply, nearest first: the innermost group's, ..., the app's. */
  readonly exceptions: readonly ExceptionHandlers<Req, Res>[];
}

/**
 * Throw unless `value` is something a route can run: a function, an object
 * with `method`, or `service(key)`. A key alone is refused, so it isn't
 * mistaken for a function to call.
 */
function assertTarget(value: unknown, method: 'handle' | 'intercept'): void {
  if (typeof value === 'function' || value instanceof ServiceRef) return;
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>)[method] === 'function'
  ) {
    return;
  }
  const [what, member] =
    method === 'handle'
      ? ['A handler', 'a handle()']
      : ['An interceptor', 'an intercept()'];
  const keyHint =
    typeof value === 'string' ||
    typeof value === 'symbol' ||
    value instanceof Token
      ? ` To route to the service ${describeKey(value)}, pass service(key).`
      : '';
  throw new ApplicationError(
    `${what} must be a function, an object with ${member} method, or service(key).${keyHint}`,
  );
}

const INPUTS = ['body', 'query', 'params'] as const;

/** Every option of a route's `docs`. The type makes a missing or extra name an error. */
const DOC_OPTIONS = Object.keys({
  summary: true,
  description: true,
  tags: true,
  operationId: true,
  deprecated: true,
  hidden: true,
  security: true,
  extensions: true,
} satisfies Record<keyof RouteDoc, true>);

/** Every option of a group's `docs`. */
const GROUP_DOC_OPTIONS = Object.keys({
  tags: true,
  deprecated: true,
  hidden: true,
  security: true,
  extensions: true,
} satisfies Record<keyof GroupDoc, true>);

/** Every group option. */
const GROUP_OPTIONS = Object.keys({
  responses: true,
  docs: true,
} satisfies Record<keyof GroupOptions, true>);

/** Every route option. */
const ROUTE_OPTIONS = Object.keys({
  intercept: true,
  body: true,
  query: true,
  params: true,
  responses: true,
  docs: true,
} satisfies Record<keyof RouteOptions, true>);

/**
 * Throw if `options` has a key that isn't `known`. TypeScript misses a
 * misspelled one next to a valid one, and ignoring `intercepts` would serve
 * the route without its authentication.
 */
function assertKnown(
  options: object,
  known: readonly string[],
  of: string,
): void {
  for (const name of Object.keys(options)) {
    if (known.includes(name)) continue;
    const nested = known.includes('docs')
      ? DOC_OPTIONS.map((option) => `docs.${option}`)
      : [];
    const close =
      known.find((other) => isClose(name, other)) ??
      nested.find((other) => isClose(`docs.${name}`, other));
    throw new ApplicationError(
      `${of} has no option ${JSON.stringify(name)}. ${
        known.includes('docs') && DOC_OPTIONS.includes(name)
          ? `It describes the route: put it under docs, { docs: { ${name}: ... } }.`
          : close === undefined
            ? `The options are ${known.join(', ')}.`
            : `Did you mean ${close}?`
      }`,
    );
  }
}

/**
 * Whether `a` looks like a misspelling of `b`: at most two letters added,
 * dropped or changed (Levenshtein distance), whatever their case.
 */
function isClose(a: string, b: string): boolean {
  const from = a.toLowerCase();
  const to = b.toLowerCase();
  let row = Array.from({ length: to.length + 1 }, (_, i) => i);
  for (let i = 0; i < from.length; i += 1) {
    const next = [i + 1];
    for (let j = 0; j < to.length; j += 1) {
      next.push(
        Math.min(
          (next[j] ?? 0) + 1,
          (row[j + 1] ?? 0) + 1,
          (row[j] ?? 0) + (from[i] === to[j] ? 0 : 1),
        ),
      );
    }
    row = next;
  }
  return (row[to.length] ?? Infinity) <= 2;
}

/** Throw unless each input schema in `options` is a Standard Schema or a function. */
function assertInput(options: RouteInput): void {
  for (const name of INPUTS) {
    // Unknown: plain JavaScript can pass anything.
    const schema: unknown = options[name];
    if (schema === undefined) continue;
    if (
      typeof schema === 'function' ||
      (typeof schema === 'object' && schema !== null && '~standard' in schema)
    ) {
      continue;
    }
    throw new ApplicationError(
      `A route's ${name} schema must be a Standard Schema (such as a Zod schema) or a function.`,
    );
  }
}

/** Throw unless `responses` is an object, or left out. */
function assertResponses(responses: unknown, of: string): void {
  if (responses === undefined) return;
  if (typeof responses === 'object' && responses !== null) return;
  throw new ApplicationError(`${of} responses must be an object.`);
}

/** Throw unless `docs` has the shapes it should, and only options in `known`. */
function assertDocs(docs: unknown, known: readonly string[], of: string): void {
  if (docs === undefined) return;
  if (typeof docs !== 'object' || docs === null) {
    throw new ApplicationError(`${of} docs must be an object.`);
  }
  assertKnown(docs, known, `${of} docs`);
  const { tags, security, extensions } = docs as Record<string, unknown>;
  if (
    security !== undefined &&
    !(Array.isArray(security) && security.every(isRequirement))
  ) {
    throw new ApplicationError(
      `${of} security must be an array of objects whose values are arrays of strings, such as [{ bearerAuth: [] }].`,
    );
  }
  if (
    tags !== undefined &&
    !(
      Array.isArray(tags) &&
      tags.every((tag: unknown) => typeof tag === 'string')
    )
  ) {
    throw new ApplicationError(`${of} tags must be an array of strings.`);
  }
  if (
    extensions !== undefined &&
    (typeof extensions !== 'object' || extensions === null)
  ) {
    throw new ApplicationError(`${of} extensions must be an object.`);
  }
}

/** A security requirement: an object of arrays of strings. */
function isRequirement(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (scopes: unknown) =>
        Array.isArray(scopes) &&
        scopes.every((scope: unknown) => typeof scope === 'string'),
    )
  );
}

/** `group`'s responses passed on to its routes, with `own` on top, as an option to spread. */
function mergeResponses(
  group: GroupOptions,
  own: GroupOptions,
): Pick<GroupOptions, 'responses'> {
  if (group.responses === undefined && own.responses === undefined) return {};
  return {
    responses: Object.freeze({ ...group.responses, ...own.responses }),
  };
}

/** `group`'s documentation passed on to its routes, then `own` on top. */
function mergeDocs(group: GroupDoc = {}, own: RouteDoc = {}): RouteDoc {
  const tags = [...new Set([...(group.tags ?? []), ...(own.tags ?? [])])];
  const doc: Record<string, unknown> = {
    ...pick(own, ['summary', 'description', 'operationId']),
    ...(tags.length > 0 ? { tags: Object.freeze(tags) } : {}),
    ...pick({ ...group, ...defined(own) }, ['deprecated', 'hidden']),
  };
  const security = own.security ?? group.security;
  if (security !== undefined) {
    doc.security = Object.freeze(
      security.map((requirement) =>
        Object.freeze(
          Object.fromEntries(
            Object.entries(requirement).map(([name, scopes]) => [
              name,
              Object.freeze([...scopes]),
            ]),
          ),
        ),
      ),
    );
  }
  if (group.extensions !== undefined || own.extensions !== undefined) {
    doc.extensions = Object.freeze({ ...group.extensions, ...own.extensions });
  }
  return Object.freeze(doc);
}

/** The entries of `value` named in `keys` that are set. */
function pick<T extends object>(
  value: T,
  keys: readonly (keyof T)[],
): Partial<T> {
  const picked: Partial<T> = {};
  for (const key of keys) {
    if (value[key] !== undefined) picked[key] = value[key];
  }
  return picked;
}

/** `value` without its `undefined` entries, so they don't hide a group's. */
function defined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as Partial<T>;
}

/** Runs a module installed in `group`, with the group's routes. */
export type Installer<Req, Res> = (
  module: (setup: never) => void,
  group: RouteGroup<Req, Res>,
) => void;

function joinPath(prefix: string, path: string): string {
  const head = prefix.replace(/\/+$/, '');
  if (path === '/' || path === '') return head === '' ? '/' : head;
  return `${head}${path.startsWith('/') ? '' : '/'}${path}`;
}

/** The app's routes, or a group's. */
export class RouteGroup<Req, Res> implements Routes<string, Engine<Req, Res>> {
  readonly prefix: string;
  readonly #interceptors: InterceptorLike<Engine<Req, Res>>[] = [];
  readonly #outer: readonly (readonly InterceptorLike<Engine<Req, Res>>[])[];
  readonly #exceptions = new ExceptionHandlers<Req, Res>();
  /** The enclosing groups' exception handlers, nearest first. */
  readonly #outerExceptions: readonly ExceptionHandlers<Req, Res>[];
  /** What it passes on to its routes, its outer groups' included. */
  readonly #options: GroupOptions;
  readonly #add: (route: Route<Req, Res>) => void;
  readonly #assertConfiguring: (action: string) => void;
  readonly #install: Installer<Req, Res>;

  constructor(
    prefix: string,
    outer: readonly (readonly InterceptorLike<Engine<Req, Res>>[])[],
    outerExceptions: readonly ExceptionHandlers<Req, Res>[],
    options: GroupOptions,
    add: (route: Route<Req, Res>) => void,
    assertConfiguring: (action: string) => void,
    install: Installer<Req, Res>,
  ) {
    this.prefix = prefix;
    this.#outer = outer;
    this.#outerExceptions = outerExceptions;
    this.#options = options;
    this.#add = add;
    this.#assertConfiguring = assertConfiguring;
    this.#install = install;
  }

  install(module: Module<Engine<Req, Res>>): this {
    this.#assertConfiguring('install a module');
    if (typeof module !== 'function') {
      throw new ApplicationError('install needs a module: a function.');
    }
    this.#install(module, this);
    return this;
  }

  /**
   * The interceptors added to `group` itself: for the app's root group, the
   * app's own. Static, so the group object a `define` callback receives
   * shows nothing beyond `Routes`.
   */
  static ownInterceptors<Req, Res>(
    group: RouteGroup<Req, Res>,
  ): readonly InterceptorLike<Engine<Req, Res>>[] {
    return [...group.#interceptors];
  }

  /** The exception handlers of `group`, nearest first: for the app's root group, the app's own. */
  static exceptionChain<Req, Res>(
    group: RouteGroup<Req, Res>,
  ): readonly ExceptionHandlers<Req, Res>[] {
    return group.#exceptionChain();
  }

  /** The interceptor lists for this group's routes. */
  #chain(): readonly (readonly InterceptorLike<Engine<Req, Res>>[])[] {
    return [...this.#outer, this.#interceptors];
  }

  #exceptionChain(): readonly ExceptionHandlers<Req, Res>[] {
    return [this.#exceptions, ...this.#outerExceptions];
  }

  exception<Err>(
    type: AbstractConstructor<Err>,
    handler: ExceptionHandler<Err, Engine<Req, Res>> | number,
  ): this {
    this.#assertConfiguring('add an exception handler');
    this.#exceptions.add(
      type,
      typeof handler === 'number' ? answerWith(handler) : handler,
    );
    return this;
  }

  intercept(interceptor: InterceptorLike<Engine<Req, Res>>): this {
    this.#assertConfiguring('add an interceptor');
    assertTarget(interceptor, 'intercept');
    this.#interceptors.push(interceptor);
    return this;
  }

  route<
    Path extends string,
    const O extends RouteOptions<Engine<Req, Res>> = RouteOptions<
      Engine<Req, Res>
    >,
    R = unknown,
  >(
    method: HttpMethod,
    path: Path,
    handler: RouteHandler<Engine<Req, Res>, string, Path, O, R>,
    given?: O,
  ): this {
    const options: RouteOptions<Engine<Req, Res>> = given ?? {};
    this.#assertConfiguring('add a route');
    assertTarget(handler, 'handle');
    assertKnown(options, ROUTE_OPTIONS, 'A route');
    const own = [...(options.intercept ?? [])];
    for (const interceptor of own) assertTarget(interceptor, 'intercept');
    assertInput(options);
    assertResponses(options.responses, "A route's");
    assertDocs(options.docs, DOC_OPTIONS, "A route's");
    const full = parsePath(joinPath(this.prefix, path));
    const info: RouteInfo = Object.freeze({
      method,
      path: full.text,
      ...pick(options, INPUTS),
      ...mergeResponses(this.#options, options),
      docs: mergeDocs(this.#options.docs, options.docs),
    });
    this.#add({
      method,
      path: full,
      handler: handler as HandlerLike<Engine<Req, Res>>,
      info,
      interceptors: [...this.#chain(), own],
      exceptions: this.#exceptionChain(),
    });
    return this;
  }

  get<
    Path extends string,
    const O extends RouteOptions<Engine<Req, Res>> = RouteOptions<
      Engine<Req, Res>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Engine<Req, Res>, string, Path, O, R>,
    options?: O,
  ): this {
    return this.route('GET', path, handler, options);
  }

  post<
    Path extends string,
    const O extends RouteOptions<Engine<Req, Res>> = RouteOptions<
      Engine<Req, Res>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Engine<Req, Res>, string, Path, O, R>,
    options?: O,
  ): this {
    return this.route('POST', path, handler, options);
  }

  put<
    Path extends string,
    const O extends RouteOptions<Engine<Req, Res>> = RouteOptions<
      Engine<Req, Res>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Engine<Req, Res>, string, Path, O, R>,
    options?: O,
  ): this {
    return this.route('PUT', path, handler, options);
  }

  patch<
    Path extends string,
    const O extends RouteOptions<Engine<Req, Res>> = RouteOptions<
      Engine<Req, Res>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Engine<Req, Res>, string, Path, O, R>,
    options?: O,
  ): this {
    return this.route('PATCH', path, handler, options);
  }

  delete<
    Path extends string,
    const O extends RouteOptions<Engine<Req, Res>> = RouteOptions<
      Engine<Req, Res>
    >,
    R = unknown,
  >(
    path: Path,
    handler: RouteHandler<Engine<Req, Res>, string, Path, O, R>,
    options?: O,
  ): this {
    return this.route('DELETE', path, handler, options);
  }

  group(
    prefix: string,
    optionsOrDefine:
      GroupOptions | ((group: Routes<string, Engine<Req, Res>>) => void),
    maybeDefine?: (group: Routes<string, Engine<Req, Res>>) => void,
  ): this {
    this.#assertConfiguring('add a group');
    const [options, define] =
      typeof optionsOrDefine === 'function'
        ? [{}, optionsOrDefine]
        : [optionsOrDefine, maybeDefine];
    if (typeof define !== 'function') {
      throw new ApplicationError(
        'A group needs a function to define its routes.',
      );
    }
    assertKnown(options, GROUP_OPTIONS, 'A group');
    assertResponses(options.responses, "A group's");
    assertDocs(options.docs, GROUP_DOC_OPTIONS, "A group's");
    const group = new RouteGroup(
      joinPath(this.prefix, prefix),
      this.#chain(),
      this.#exceptionChain(),
      {
        ...mergeResponses(this.#options, options),
        docs: mergeDocs(this.#options.docs, options.docs),
      },
      this.#add,
      this.#assertConfiguring,
      this.#install,
    );
    define(group);
    return this;
  }
}

/** The handler for requests no route matched. */
export function notFound(): never {
  throw new HttpError(404);
}

/**
 * Throw if a route, or the app's own interceptors (which also run for
 * unmatched requests), name a key that `container` doesn't have and that
 * isn't one of `scopeValues`: a handler or interceptor with `service`, or
 * a service a function takes with `inject`.
 */
export function assertKeysRegistered<Req, Res>(
  routes: readonly Route<Req, Res>[],
  appInterceptors: readonly InterceptorLike<Engine<Req, Res>>[],
  container: Container,
  scopeValues: readonly Key[] = [],
): void {
  const missing = new Set<string>();
  const present = new Set<Key>(scopeValues);
  const need = (key: Key): void => {
    if (!present.has(key) && !container.has(key)) {
      missing.add(describeKey(key));
    }
  };
  const check = (value: unknown): void => {
    if (value instanceof ServiceRef) need(value.key);
    else injectedKeys(value).forEach(need);
  };
  appInterceptors.forEach(check);
  for (const route of routes) {
    check(route.handler);
    route.interceptors.flat().forEach(check);
  }
  if (missing.size > 0) {
    throw new ApplicationError(
      `Routes use services that are not registered: ${[...missing].join(', ')}.`,
    );
  }
}
