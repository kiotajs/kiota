import { Token } from '../../di/index.js';
import { describeKey } from '../../di/token.js';
import { ApplicationError } from '../errors.js';
import type { ProblemOptions } from '../http/reply.js';
import type { RouteInputSchemas } from '../request/contract.js';
import { ServiceRef } from '../request/service.js';
import type {
  GroupDoc,
  GroupOptions,
  RouteDoc,
  RouteOptions,
} from './route.js';

/*
 * Checks what routes and groups are given, as they are added, and passes a
 * group's options on to its routes.
 */

/**
 * Throw unless `value` is something a route can run: a function, an object
 * with `method`, or `service(key)`. A key alone is refused, so it isn't
 * mistaken for a function to call.
 */
export function assertTarget(
  value: unknown,
  method: 'handle' | 'intercept',
): void {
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
    value instanceof Token
      ? ` To route to the service ${describeKey(value)}, pass service(key).`
      : '';
  throw new ApplicationError(
    `${what} must be a function, an object with ${member} method, or service(key).${keyHint}`,
  );
}

/** The options that check a request's input. */
export const INPUTS = ['body', 'query', 'params'] as const;

/** Every option of a route's `docs`. The type makes a missing or extra name an error. */
export const DOC_OPTIONS = Object.keys({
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
export const GROUP_DOC_OPTIONS = Object.keys({
  tags: true,
  deprecated: true,
  hidden: true,
  security: true,
  extensions: true,
} satisfies Record<keyof GroupDoc, true>);

/** Every group option. */
export const GROUP_OPTIONS = Object.keys({
  responses: true,
  docs: true,
} satisfies Record<keyof GroupOptions, true>);

/** Every route option. */
export const ROUTE_OPTIONS = Object.keys({
  interceptors: true,
  body: true,
  query: true,
  params: true,
  responses: true,
  docs: true,
  engine: true,
} satisfies Record<keyof RouteOptions, true>);

/**
 * Throw if `options` has a key that isn't `known`. TypeScript misses a
 * misspelled one next to a valid one, and ignoring `intercepts` would serve
 * the route without its authentication.
 */
export function assertKnown(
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
export function assertInput(options: RouteInputSchemas): void {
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

/** Every option of `exception(type, status, options)`. */
const PROBLEM_OPTIONS = Object.keys({
  type: true,
  title: true,
} satisfies Record<keyof ProblemOptions, true>);

/** Throw unless `options` describes a problem, for a status (a number) rather than a handler. */
export function assertProblem(options: unknown, handler: string): void {
  if (handler !== 'number') {
    throw new ApplicationError(
      'exception takes options only with a status: a handler sets them on the HttpError it throws.',
    );
  }
  if (typeof options !== 'object' || options === null) {
    throw new ApplicationError("An exception's options must be an object.");
  }
  assertKnown(options, PROBLEM_OPTIONS, 'An exception');
  for (const [name, value] of Object.entries(options)) {
    if (value === undefined || typeof value === 'string') continue;
    throw new ApplicationError(`An exception's ${name} must be a string.`);
  }
}

/** Throw unless `responses` is an object, or left out. */
export function assertResponses(responses: unknown, of: string): void {
  if (responses === undefined) return;
  if (typeof responses === 'object' && responses !== null) return;
  throw new ApplicationError(`${of} responses must be an object.`);
}

/** Throw unless `docs` has the shapes it should, and only options in `known`. */
export function assertDocs(
  docs: unknown,
  known: readonly string[],
  of: string,
): void {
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

/** Throw unless `options`, a route's `engine` option, has only names the engine `known`s. */
export function assertEngineOptions(
  options: unknown,
  known: readonly string[] = [],
): void {
  if (options === undefined) return;
  if (typeof options !== 'object' || options === null) {
    throw new ApplicationError("A route's engine options must be an object.");
  }
  if (known.length === 0) {
    throw new ApplicationError(
      'A route has engine options, but this engine takes none.',
    );
  }
  assertKnown(options, known, "A route's engine");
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
export function mergeResponses(
  group: GroupOptions,
  own: GroupOptions,
): Pick<GroupOptions, 'responses'> {
  if (group.responses === undefined && own.responses === undefined) return {};
  return {
    responses: Object.freeze({ ...group.responses, ...own.responses }),
  };
}

/** `group`'s documentation passed on to its routes, then `own` on top. */
export function mergeDocs(group: GroupDoc = {}, own: RouteDoc = {}): RouteDoc {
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
export function pick<T extends object>(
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
