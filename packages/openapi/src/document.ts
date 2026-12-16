import { STATUS_CODES } from 'node:http';
import type {
  JsonSchema,
  JsonSchemaConverter,
  ResponseDoc,
  RouteInfo,
  Schema,
} from '@kiotajs/core';
import { PathError, toOpenApiPaths, type OpenApiPath } from './paths.js';
import { isObject, SchemaRegistry } from './schemas.js';

/** An OpenAPI 3.1 document, as plain data ready to send as JSON. */
export type OpenApiDocument = Record<string, unknown> & {
  readonly openapi: string;
  readonly info: OpenApiInfo;
  readonly paths: Record<string, Record<string, unknown>>;
  /** The shared schemas (`schemas`), and what `options.document` added. */
  readonly components?: Record<string, unknown> & {
    readonly schemas?: Record<string, JsonSchema>;
  };
};

/** The document's `info`: its title and version, at least. */
export interface OpenApiInfo {
  readonly title: string;
  readonly version: string;
  readonly description?: string;
  readonly [field: string]: unknown;
}

/** Options for `buildOpenApi`. */
export interface OpenApiOptions {
  /** The API's title, version and more. */
  readonly info: OpenApiInfo;
  /** Where the API is served, such as `[{ url: 'https://api.example.com' }]`. */
  readonly servers?: readonly Readonly<Record<string, unknown>>[];
  /**
   * Which routes to describe, such as those under `/store`, to make one
   * document per API. Routes marked `hidden` are always left out.
   */
  readonly include?: (route: RouteInfo) => boolean;
  /**
   * Converts schemas that don't implement Standard JSON Schema (function
   * schemas, or libraries without it) to JSON Schema. Zod 4 implements it.
   * The `openapi` module defaults to the app's (`app.toJsonSchema`).
   */
  readonly toJsonSchema?: JsonSchemaConverter;
  /**
   * More of the document, merged over what is generated, such as
   * `{ components: { securitySchemes }, security, tags }`. Its
   * `components` are merged with the generated ones.
   */
  readonly document?: Readonly<Record<string, unknown>>;
  /** Called with each problem found, such as a schema that couldn't be converted. Defaults to none. */
  readonly onWarning?: (message: string) => void;
}

const METHODS = new Set([
  'GET',
  'PUT',
  'POST',
  'DELETE',
  'OPTIONS',
  'HEAD',
  'PATCH',
  'TRACE',
]);

/** Problem Details (RFC 9457), as kiota's `HttpError` sends them. */
const PROBLEM_DETAILS: JsonSchema = {
  type: 'object',
  description: 'Problem Details (RFC 9457).',
  properties: {
    type: { type: 'string' },
    title: { type: 'string' },
    status: { type: 'integer' },
    detail: { type: 'string' },
    instance: { type: 'string' },
  },
  required: ['type', 'title', 'status'],
};

/** The `400` kiota sends for a body, query or path parameter its schema refuses. */
const VALIDATION_PROBLEM: JsonSchema = {
  allOf: [
    { $ref: '#/components/schemas/ProblemDetails' },
    {
      type: 'object',
      properties: {
        errors: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              path: {
                type: 'array',
                items: { type: ['string', 'integer'] },
              },
            },
            required: ['message', 'path'],
          },
        },
      },
      required: ['errors'],
    },
  ],
};

const PROBLEM = 'application/problem+json';
const JSON_TYPE = 'application/json';

/**
 * Whether an OpenAPI path (after optional parts are expanded) is `prefix`
 * or under it, by whole segments. The prefix is in Express syntax, like
 * the routes, so `/shops/:shopId` matches `/shops/{shopId}/orders`.
 */
function underPrefix(prefix: string | undefined): (path: string) => boolean {
  const trimmed = (prefix ?? '').replace(/^\/*/u, '/').replace(/\/+$/u, '');
  if (trimmed === '') return () => true;
  let template = trimmed;
  try {
    const [first] = toOpenApiPaths(trimmed);
    if (first !== undefined) template = first.template;
  } catch (error) {
    if (!(error instanceof PathError)) throw error;
  }
  return (path) => path === template || path.startsWith(`${template}/`);
}

/**
 * An OpenAPI 3.1 document for `routes`, such as `app.routes()`: a path for
 * each route (Express syntax converted, optional parts expanded), its
 * parameters, body and responses from the schemas and documentation in
 * its options, and Problem Details for errors. Schemas are converted with
 * Standard JSON Schema (`schema['~standard'].jsonSchema`), which Zod 4
 * implements; shared ones (Zod's `.meta({ id })`) become components. A
 * problem is reported to `options.onWarning` and that part left out or
 * documented as any value, never failing the whole document.
 */
export function buildOpenApi(
  routes: readonly RouteInfo[],
  options: OpenApiOptions,
): OpenApiDocument {
  return buildDocument(routes, options, undefined);
}

/**
 * `buildOpenApi`, describing only the routes under `prefix` (by whole
 * segments, optional parts expanded), as the `openapi` module does in a
 * group.
 */
export function buildDocument(
  routes: readonly RouteInfo[],
  options: OpenApiOptions,
  prefix: string | undefined,
): OpenApiDocument {
  const warn = options.onWarning ?? ((): void => undefined);
  const registry = new SchemaRegistry(options.toJsonSchema, warn);
  const paths: Record<string, Record<string, unknown>> = {};
  const used = { problem: false, validation: false };
  const operationIds = new Set<string>();
  const under = underPrefix(prefix);

  for (const route of routes) {
    if (route.hidden === true) continue;
    if (options.include !== undefined && !options.include(route)) continue;
    const where = `${route.method} ${route.path}`;
    if (!METHODS.has(route.method)) {
      warn(`${where}: OpenAPI has no ${route.method} operations; left out.`);
      continue;
    }
    let variants: OpenApiPath[];
    try {
      // By expanded path, so `/admin{/:id}` is under `/admin` as both
      // `/admin` and `/admin/{id}`.
      variants = toOpenApiPaths(route.path).filter((variant) =>
        under(variant.template),
      );
    } catch (error) {
      if (!(error instanceof PathError)) throw error;
      warn(
        `${where}: the path can't be written in OpenAPI (${error.message}); left out.`,
      );
      continue;
    }
    if (variants.length === 0) continue;
    const builder = new OperationBuilder(route, registry, used, where, warn);
    for (const [index, variant] of variants.entries()) {
      const method = route.method.toLowerCase();
      const item = (paths[variant.template] ??= {});
      if (method in item) {
        warn(
          `${where}: ${route.method} ${variant.template} is already described by another route; left out.`,
        );
        continue;
      }
      const operation = builder.build(variant);
      const operationId = builder.operationId;
      if (operationId !== undefined) {
        // Each expanded path is an operation of its own, with its own id.
        const id =
          index === 0 ? operationId : `${operationId}${String(index + 1)}`;
        if (operationIds.has(id)) {
          warn(`${where}: the operationId ${id} is used twice; left out here.`);
        } else {
          operationIds.add(id);
          operation.operationId = id;
        }
      }
      item[method] = operation;
    }
  }

  const schemas: Record<string, JsonSchema> = { ...registry.components };
  if (used.problem || used.validation) schemas.ProblemDetails = PROBLEM_DETAILS;
  if (used.validation) schemas.ValidationProblem = VALIDATION_PROBLEM;
  const extra = options.document ?? {};
  const extraComponents = isObject(extra.components) ? extra.components : {};
  const components: Record<string, unknown> = { ...extraComponents };
  const allSchemas = {
    ...schemas,
    ...(isObject(extraComponents.schemas) ? extraComponents.schemas : {}),
  };
  if (Object.keys(allSchemas).length > 0) components.schemas = allSchemas;

  return {
    openapi: '3.1.1',
    info: options.info,
    ...(options.servers === undefined ? {} : { servers: options.servers }),
    ...extra,
    paths: mergePaths(paths, isObject(extra.paths) ? extra.paths : {}),
    ...(Object.keys(components).length > 0 ? { components } : {}),
  };
}

/** Builds the operations of one route, one per OpenAPI path it expands to. */
class OperationBuilder {
  readonly #route: RouteInfo;
  readonly #registry: SchemaRegistry;
  readonly #used: { problem: boolean; validation: boolean };
  readonly #where: string;
  readonly #warn: (message: string) => void;
  #params: Record<string, JsonSchema> | undefined;
  #operationId: string | undefined;
  #common: Record<string, unknown> | undefined;

  constructor(
    route: RouteInfo,
    registry: SchemaRegistry,
    used: { problem: boolean; validation: boolean },
    where: string,
    warn: (message: string) => void,
  ) {
    this.#route = route;
    this.#registry = registry;
    this.#used = used;
    this.#where = where;
    this.#warn = warn;
  }

  /**
   * The route's `operationId`, from its options or from
   * `extensions.openapi`, for the caller to number for each path.
   */
  get operationId(): string | undefined {
    this.#common ??= this.#commonParts();
    return this.#operationId ?? this.#route.operationId;
  }

  /** The operation for `path`. */
  build(path: OpenApiPath): Record<string, unknown> {
    const common = (this.#common ??= this.#commonParts());
    const pathParams = path.params.map((param) => {
      const schema = this.#paramSchemas()[param.name] ?? { type: 'string' };
      return {
        name: param.name,
        in: 'path',
        required: true,
        ...descriptionOf(schema, param.wildcard),
        schema,
      };
    });
    const query = (common.query ?? []) as unknown[];
    const parameters = [...pathParams, ...query];
    // In the usual order: what it is, then what it takes, then what it sends.
    const { tags, summary, description, ...rest } = common;
    delete rest.query;
    return {
      ...(tags === undefined ? {} : { tags }),
      ...(summary === undefined ? {} : { summary }),
      ...(description === undefined ? {} : { description }),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...rest,
    };
  }

  /** What every operation of the route shares: all but its path parameters. */
  #commonParts(): Record<string, unknown> {
    const route = this.#route;
    const operation: Record<string, unknown> = {};
    if (route.tags !== undefined) operation.tags = [...route.tags];
    if (route.summary !== undefined) operation.summary = route.summary;
    if (route.description !== undefined)
      operation.description = route.description;
    if (route.query !== undefined)
      operation.query = this.#queryParams(route.query);
    if (route.body !== undefined) {
      operation.requestBody = {
        ...(acceptsNothing(route.body) ? {} : { required: true }),
        content: {
          [JSON_TYPE]: {
            schema: this.#registry.toJson(
              route.body,
              'input',
              `${this.#where} body`,
            ),
          },
        },
      };
    }
    operation.responses = this.#responses();
    if (route.deprecated === true) operation.deprecated = true;
    if (route.security !== undefined) {
      operation.security = route.security.map((requirement) =>
        Object.fromEntries(
          Object.entries(requirement).map(([name, scopes]) => [
            name,
            [...scopes],
          ]),
        ),
      );
    }
    for (const [key, value] of Object.entries(route.extensions ?? {})) {
      if (key.startsWith('x-')) operation[key] = value;
    }
    const merged = route.extensions?.openapi;
    if (isObject(merged)) Object.assign(operation, merged);
    // Numbered and checked for each expanded path, like the route's own.
    if (typeof operation.operationId === 'string') {
      this.#operationId = operation.operationId;
    }
    delete operation.operationId;
    return operation;
  }

  /** The JSON Schema of each path parameter the `params` schema describes. */
  #paramSchemas(): Record<string, JsonSchema> {
    if (this.#params !== undefined) return this.#params;
    this.#params = {};
    if (this.#route.params !== undefined) {
      const schema = this.#registry.toJson(
        this.#route.params,
        'input',
        `${this.#where} params`,
      );
      const object = this.#registry.objectOf(schema);
      if (object === undefined) {
        this.#notObject('params');
      } else {
        this.#params = object.properties as Record<string, JsonSchema>;
      }
    }
    return this.#params;
  }

  /** One query parameter for each property of the `query` schema. */
  #queryParams(query: Schema<unknown>): unknown[] {
    const schema = this.#registry.toJson(
      query,
      'input',
      `${this.#where} query`,
    );
    const object = this.#registry.objectOf(schema);
    if (object === undefined) {
      this.#notObject('query');
      return [];
    }
    const required = new Set(
      Array.isArray(object.required) ? object.required : [],
    );
    return Object.entries(object.properties as Record<string, JsonSchema>).map(
      ([name, property]) => ({
        name,
        in: 'query',
        ...(required.has(name) ? { required: true } : {}),
        ...descriptionOf(property, false),
        schema: property,
      }),
    );
  }

  /** The route's documented responses, with the `400` its input can cause. */
  #responses(): Record<string, unknown> {
    const route = this.#route;
    const responses: Record<string, unknown> = {};
    for (const [status, doc] of Object.entries(route.responses ?? {}) as [
      string,
      ResponseDoc | undefined,
    ][]) {
      if (doc === undefined) continue;
      responses[status] = this.#response(status, doc);
    }
    const hasInput =
      route.body !== undefined ||
      route.query !== undefined ||
      route.params !== undefined;
    if (hasInput && !('400' in responses)) {
      this.#used.validation = true;
      responses['400'] = {
        description: 'The request is invalid.',
        content: {
          [PROBLEM]: {
            schema: { $ref: '#/components/schemas/ValidationProblem' },
          },
        },
      };
    }
    if (Object.keys(responses).length === 0) {
      responses.default = { description: 'The response.' };
    }
    return responses;
  }

  #response(status: string, doc: ResponseDoc): Record<string, unknown> {
    const options = '~standard' in doc ? { schema: doc } : doc;
    const code = Number(status);
    const error = Number.isInteger(code) && code >= 400;
    const where = `${this.#where} response ${status}`;
    const response: Record<string, unknown> = {
      description:
        options.description ??
        (Number.isInteger(code) ? STATUS_CODES[code] : undefined) ??
        'The response.',
    };
    if (options.schema !== undefined) {
      response.content = {
        [options.contentType ?? (error ? PROBLEM : JSON_TYPE)]: {
          schema: this.#registry.toJson(options.schema, 'output', where),
        },
      };
    } else if (error) {
      this.#used.problem = true;
      response.content = {
        [options.contentType ?? PROBLEM]: {
          schema: { $ref: '#/components/schemas/ProblemDetails' },
        },
      };
    }
    if (options.headers !== undefined) {
      response.headers = Object.fromEntries(
        Object.entries(options.headers).map(([name, header]) => [
          name,
          {
            ...(header.description === undefined
              ? {}
              : { description: header.description }),
            schema:
              header.schema === undefined
                ? { type: 'string' }
                : this.#registry.toJson(
                    header.schema,
                    'output',
                    `${where} header ${name}`,
                  ),
          },
        ]),
      );
    }
    return response;
  }

  /** Report that the route's `part` schema isn't an object schema. */
  #notObject(part: string): void {
    this.#warn(
      `${this.#where}: the ${part} schema is not an object with properties, so its parameters are not described.`,
    );
  }
}

/**
 * The generated `paths` with `extra`'s merged over them, path by path and
 * operation by operation.
 */
function mergePaths(
  paths: Record<string, Record<string, unknown>>,
  extra: Record<string, unknown>,
): Record<string, Record<string, unknown>> {
  const merged = { ...paths };
  for (const [path, item] of Object.entries(extra)) {
    if (isObject(item)) merged[path] = { ...merged[path], ...item };
  }
  return merged;
}

/**
 * Whether `schema` accepts a request with no body, as far as can be told
 * without side effects: a Standard Schema that accepts `undefined` at once.
 * A function schema, or one that checks asynchronously, counts as not.
 */
function acceptsNothing(schema: Schema<unknown>): boolean {
  if (!('~standard' in schema)) return false;
  try {
    const result = schema['~standard'].validate(undefined);
    if (result instanceof Promise) {
      result.catch(() => undefined);
      return false;
    }
    return result.issues === undefined;
  } catch {
    return false;
  }
}

/** A parameter's description, from its schema's, and a note for a wildcard. */
function descriptionOf(
  schema: JsonSchema,
  wildcard: boolean,
): { description?: string } {
  const own =
    typeof schema.description === 'string' ? schema.description : undefined;
  const note = wildcard
    ? 'Matches the rest of the path, slashes included.'
    : undefined;
  const description = [own, note]
    .filter((part) => part !== undefined)
    .join(' ');
  return description === '' ? {} : { description };
}
