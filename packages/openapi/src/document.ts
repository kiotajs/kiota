import { STATUS_CODES } from 'node:http';
import { type ResponseSpec, type RouteInfo, type Schema } from '@kiotajs/core';
import {
  isObject,
  SchemaRegistry,
  type JsonSchema,
  type JsonSchemaConverter,
} from './schemas.js';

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

/** The `400` kiota sends for a body, query or path parameter its schema refuses, extending `problem`. */
const validationProblem = (problem: JsonSchema): JsonSchema => ({
  allOf: [
    problem,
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
});

/**
 * One of kiota's own schemas in the document. The app's schemas may take its
 * name, so the references to it get theirs once every route is described.
 */
class OwnSchema {
  readonly #refs: JsonSchema[] = [];

  constructor(readonly name: string) {}

  /** A new reference to it. */
  ref(): JsonSchema {
    const ref: JsonSchema = {};
    this.#refs.push(ref);
    return ref;
  }

  /** Add it to `registry`, if anything refers to it. */
  addTo(registry: SchemaRegistry, schema: () => JsonSchema): void {
    if (this.#refs.length === 0) return;
    const { $ref } = registry.add(this.name, schema());
    for (const ref of this.#refs) ref.$ref = $ref;
  }
}

/** kiota's own schemas. */
interface OwnSchemas {
  readonly problem: OwnSchema;
  readonly validation: OwnSchema;
}

const PROBLEM = 'application/problem+json';
const JSON_TYPE = 'application/json';

/** A route's path as an OpenAPI path template: `/users/{id}` for `/users/:id`. */
function templateOf({ segments }: RouteInfo): string {
  return `/${segments
    .map((segment) =>
      segment.kind === 'literal' ? segment.text : `{${segment.name}}`,
    )
    .join('/')}`;
}

/**
 * The same for the paths that OpenAPI takes for one, whose parameters differ
 * only in their names. A wildcard isn't a parameter here: it matches more.
 */
function shapeOf({ segments }: RouteInfo): string {
  return segments
    .map((segment) =>
      segment.kind === 'literal'
        ? `/${segment.text}`
        : segment.kind === 'param'
          ? '/:'
          : '/*',
    )
    .join('');
}

/** Whether the route path `path` is `prefix` or under it, by whole segments. */
function isUnder(path: string, prefix: string | undefined): boolean {
  if (prefix === undefined) return true;
  return `${path}/`.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);
}

/**
 * An OpenAPI 3.1 document for `routes`, such as `app.routes()`: a path for each
 * route, its parameters, body and responses from the schemas and documentation
 * in its options, and Problem Details for errors. Schemas are converted with
 * Standard JSON Schema (`schema['~standard'].jsonSchema`), which Zod 4
 * implements; shared ones (Zod's `.meta({ id })`) become components. A problem
 * is reported to `options.onWarning` and that part left out or documented as
 * any value, never failing the whole document.
 */
export function buildOpenApi(
  routes: readonly RouteInfo[],
  options: OpenApiOptions,
): OpenApiDocument {
  return buildDocument(routes, options, undefined);
}

/**
 * `buildOpenApi`, describing only the routes under `prefix` (by whole
 * segments), as the `openapi` module does in a group.
 */
export function buildDocument(
  routes: readonly RouteInfo[],
  options: OpenApiOptions,
  prefix: string | undefined,
): OpenApiDocument {
  const warn = options.onWarning ?? ((): void => undefined);
  const registry = new SchemaRegistry(options.toJsonSchema, warn);
  const paths: Record<string, Record<string, unknown>> = {};
  const own: OwnSchemas = {
    problem: new OwnSchema('ProblemDetails'),
    validation: new OwnSchema('ValidationProblem'),
  };
  const operationIds = new Set<string>();
  /** The first route of each shape: its parameters name those of the others. */
  const first = new Map<string, RouteInfo>();

  for (const route of routes) {
    if (route.docs.hidden === true) continue;
    if (options.include !== undefined && !options.include(route)) continue;
    const where = `${route.method} ${route.path}`;
    if (!METHODS.has(route.method)) {
      warn(`${where}: OpenAPI has no ${route.method} operations; left out.`);
      continue;
    }
    if (!isUnder(route.path, prefix)) continue;
    const shape = shapeOf(route);
    const named = first.get(shape) ?? route;
    first.set(shape, named);
    const template = templateOf(named);
    const method = route.method.toLowerCase();
    const item = (paths[template] ??= {});
    if (method in item) {
      warn(
        `${where}: ${route.method} ${template} is already described by another route; left out.`,
      );
      continue;
    }
    const operation = new OperationBuilder(
      route,
      named.segments,
      registry,
      own,
      where,
      warn,
    ).build();
    const id = operation.operationId;
    if (typeof id === 'string') {
      if (operationIds.has(id)) {
        warn(`${where}: the operationId ${id} is used twice; left out here.`);
        delete operation.operationId;
      } else operationIds.add(id);
    }
    item[method] = operation;
  }

  own.validation.addTo(registry, () => {
    // Added first, so the schema it extends has its name.
    const problem = own.problem.ref();
    own.problem.addTo(registry, () => PROBLEM_DETAILS);
    return validationProblem(problem);
  });
  own.problem.addTo(registry, () => PROBLEM_DETAILS);
  const extra = options.document ?? {};
  const extraComponents = isObject(extra.components) ? extra.components : {};
  const components: Record<string, unknown> = { ...extraComponents };
  const allSchemas = {
    ...registry.components,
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

/** Builds the operation of one route. */
class OperationBuilder {
  readonly #route: RouteInfo;
  /** The segments of the path it is described under, which name its parameters. */
  readonly #named: RouteInfo['segments'];
  readonly #registry: SchemaRegistry;
  readonly #own: OwnSchemas;
  readonly #where: string;
  readonly #warn: (message: string) => void;

  constructor(
    route: RouteInfo,
    named: RouteInfo['segments'],
    registry: SchemaRegistry,
    own: OwnSchemas,
    where: string,
    warn: (message: string) => void,
  ) {
    this.#route = route;
    this.#named = named;
    this.#registry = registry;
    this.#own = own;
    this.#where = where;
    this.#warn = warn;
  }

  build(): Record<string, unknown> {
    const schemas = this.#paramSchemas();
    const pathParams = this.#route.segments.flatMap((segment, index) => {
      if (segment.kind === 'literal') return [];
      const schema = schemas[segment.name] ?? { type: 'string' };
      const named = this.#named[index];
      return [
        {
          name:
            named === undefined || named.kind === 'literal'
              ? segment.name
              : named.name,
          in: 'path',
          required: true,
          ...descriptionOf(schema, segment.kind === 'wildcard'),
          schema,
        },
      ];
    });
    const { query } = this.#route;
    const parameters = [
      ...pathParams,
      ...(query === undefined ? [] : this.#queryParams(query)),
    ];
    // In the usual order: what it is, then what it takes, then what it sends.
    const { tags, summary, description, ...rest } = this.#parts();
    return {
      ...(tags === undefined ? {} : { tags }),
      ...(summary === undefined ? {} : { summary }),
      ...(description === undefined ? {} : { description }),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...rest,
    };
  }

  /** All of the operation but its parameters. */
  #parts(): Record<string, unknown> {
    const route = this.#route;
    const { docs } = route;
    const operation: Record<string, unknown> = {};
    if (docs.tags !== undefined) operation.tags = [...docs.tags];
    if (docs.summary !== undefined) operation.summary = docs.summary;
    if (docs.description !== undefined)
      operation.description = docs.description;
    if (route.body !== undefined) {
      operation.requestBody = {
        ...(acceptsNothing(route.body) ? {} : { required: true }),
        content: {
          [JSON_TYPE]: {
            schema: this.#registry.toJsonSchema(
              route.body,
              'input',
              `${this.#where} body`,
            ),
          },
        },
      };
    }
    operation.responses = this.#responses();
    if (docs.operationId !== undefined)
      operation.operationId = docs.operationId;
    if (docs.deprecated === true) operation.deprecated = true;
    if (docs.security !== undefined) {
      operation.security = docs.security.map((requirement) =>
        Object.fromEntries(
          Object.entries(requirement).map(([name, scopes]) => [
            name,
            [...scopes],
          ]),
        ),
      );
    }
    for (const [key, value] of Object.entries(docs.extensions ?? {})) {
      if (key.startsWith('x-')) operation[key] = value;
    }
    const merged = docs.extensions?.openapi;
    if (isObject(merged)) Object.assign(operation, merged);
    return operation;
  }

  /** The JSON Schema of each path parameter the `params` schema describes. */
  #paramSchemas(): Record<string, JsonSchema> {
    const { params } = this.#route;
    if (params === undefined) return {};
    const object = this.#registry.objectOf(
      this.#registry.toJsonSchema(params, 'input', `${this.#where} params`),
    );
    if (object !== undefined) {
      return object.properties as Record<string, JsonSchema>;
    }
    this.#notObject('params');
    return {};
  }

  /** One query parameter for each property of the `query` schema. */
  #queryParams(query: Schema<unknown>): unknown[] {
    const schema = this.#registry.toJsonSchema(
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
      ResponseSpec | undefined,
    ][]) {
      if (doc === undefined) continue;
      responses[status] = this.#response(status, doc);
    }
    const hasInput =
      route.body !== undefined ||
      route.query !== undefined ||
      route.params !== undefined;
    if (hasInput && !('400' in responses)) {
      responses['400'] = {
        description: 'The request is invalid.',
        content: {
          [PROBLEM]: {
            schema: this.#own.validation.ref(),
          },
        },
      };
    }
    if (Object.keys(responses).length === 0) {
      responses.default = { description: 'The response.' };
    }
    return responses;
  }

  #response(status: string, doc: ResponseSpec): Record<string, unknown> {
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
      const schema = this.#registry.toJsonSchema(
        options.schema,
        'output',
        where,
      );
      // As the core sends it: a string as text, unless the route says a type.
      const type =
        this.#registry.resolve(schema).type === 'string'
          ? 'text/plain'
          : error
            ? PROBLEM
            : JSON_TYPE;
      response.content = { [options.contentType ?? type]: { schema } };
    } else if (error) {
      response.content = {
        [options.contentType ?? PROBLEM]: {
          schema: this.#own.problem.ref(),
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
                : this.#registry.toJsonSchema(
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
