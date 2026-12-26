import type { Schema } from '@kiotajs/core';

/** A JSON Schema (draft 2020-12, as OpenAPI 3.1 uses), as plain data. */
export type JsonSchema = Record<string, unknown>;

/**
 * Turns a schema the Standard JSON Schema way doesn't cover (a function
 * schema, or a library without it) into a JSON Schema: return one, or
 * `undefined` to leave the schema to the default conversion. `io` says
 * whether the JSON Schema should describe what the schema takes (`input`)
 * or what it returns (`output`).
 */
export type JsonSchemaConverter = (
  schema: Schema<unknown>,
  io: 'input' | 'output',
) => JsonSchema | undefined;

/** The Standard JSON Schema members, which kiota's `StandardSchema` type leaves out. */
interface StandardJsonSchema {
  readonly '~standard': {
    readonly jsonSchema?: {
      readonly input?: (options: { target: string }) => JsonSchema;
      readonly output?: (options: { target: string }) => JsonSchema;
    };
  };
}

/**
 * Turns the schemas of a document's routes into JSON Schemas, moving the
 * definitions they share (such as Zod schemas with `.meta({ id })`) into
 * `components.schemas`, under their names.
 */
export class SchemaRegistry {
  /** The shared definitions, by name: `components.schemas`. */
  readonly components: Record<string, JsonSchema> = {};
  /** What each shared definition looked like as converted, to tell two apart. */
  readonly #raw = new Map<string, string>();
  readonly #convert: JsonSchemaConverter | undefined;
  readonly #warn: (message: string) => void;

  constructor(
    convert: JsonSchemaConverter | undefined,
    warn: (message: string) => void,
  ) {
    this.#convert = convert;
    this.#warn = warn;
  }

  /**
   * `schema` as a JSON Schema, its definitions moved to the components and
   * referenced from there; `{}` (any value) when it can't be converted.
   * `where` names the route and part, for warnings, and for the component
   * of a schema that refers to itself without an id.
   */
  toJsonSchema(
    schema: Schema<unknown>,
    io: 'input' | 'output',
    where: string,
  ): JsonSchema {
    const converted = this.#toRaw(schema, io, where);
    if (converted === undefined) return {};
    const root: Record<string, unknown> = { ...converted };
    const defs: Record<string, unknown> = isObject(root.$defs)
      ? { ...root.$defs }
      : {};
    delete root.$schema;
    delete root.$defs;
    // A schema that refers to itself (`$ref: '#'`) becomes a component, so
    // the reference doesn't point at the whole document.
    let self: string | undefined;
    if (
      refersTo(root, '#') ||
      Object.values(defs).some((def) => refersTo(def, '#'))
    ) {
      self = '#';
      defs[self] = root;
    }
    const names = this.#names(defs, io, where);
    for (const [name, def] of Object.entries(defs)) {
      const final = names.get(name) ?? name;
      const rewritten = rewriteRefs(def, names) as JsonSchema;
      this.#raw.set(final, JSON.stringify(rewritten));
      this.components[final] ??= rewritten;
    }
    if (self !== undefined) {
      return { $ref: componentRef(names.get(self) ?? self) };
    }
    return rewriteRefs(root, names) as JsonSchema;
  }

  /**
   * Add `schema` to the components under `name`, or a numbered one when
   * another schema has it, and return a reference to it.
   */
  add(name: string, schema: JsonSchema): JsonSchema {
    const json = JSON.stringify(schema);
    const final = pick(name, 'output', json, this.#raw);
    this.#raw.set(final, json);
    this.components[final] ??= schema;
    return { $ref: componentRef(final) };
  }

  /**
   * The component name for each definition in `defs`: its own (made a valid
   * component name), unless a different definition already has it; then
   * `<name>Input` for input, or a number. Two definitions are the same when
   * they are once their references use these names, so the names are
   * worked out again until none changes.
   */
  #names(
    defs: Readonly<Record<string, unknown>>,
    io: 'input' | 'output',
    where: string,
  ): Map<string, string> {
    const base = (name: string): string =>
      name === '#' ? pascal(where) : validName(name);
    let names = new Map(Object.keys(defs).map((name) => [name, base(name)]));
    for (let round = 0; round <= Object.keys(defs).length; round += 1) {
      const next = new Map<string, string>();
      const taken = new Map(this.#raw);
      for (const [name, def] of Object.entries(defs)) {
        const json = JSON.stringify(rewriteRefs(def, names));
        const final = pick(base(name), io, json, taken);
        taken.set(final, json);
        next.set(name, final);
      }
      const stable = [...next].every(
        ([name, final]) => names.get(name) === final,
      );
      names = next;
      if (stable) break;
    }
    return names;
  }

  /**
   * The object schema behind `schema` (following a top-level reference to
   * a component), for splitting into parameters; `undefined` if it isn't
   * one with `properties`.
   */
  objectOf(schema: JsonSchema): JsonSchema | undefined {
    const target = this.resolve(schema);
    return isObject(target.properties) ? target : undefined;
  }

  /** The schema that `schema` stands for: what its top-level references to components lead to. */
  resolve(schema: JsonSchema): JsonSchema {
    const seen = new Set<JsonSchema>();
    let target = schema;
    while (!seen.has(target)) {
      seen.add(target);
      const { $ref } = target;
      if (typeof $ref !== 'string' || !$ref.startsWith(COMPONENTS)) break;
      target = this.components[$ref.slice(COMPONENTS.length)] ?? target;
    }
    return target;
  }

  #toRaw(
    schema: Schema<unknown>,
    io: 'input' | 'output',
    where: string,
  ): JsonSchema | undefined {
    try {
      const custom = this.#convert?.(schema, io);
      if (custom !== undefined) return custom;
      const converters =
        '~standard' in schema
          ? (schema as StandardJsonSchema)['~standard'].jsonSchema
          : undefined;
      // Called on its object, for implementations that use `this`.
      if (converters?.[io] !== undefined) {
        return converters[io]({ target: 'draft-2020-12' });
      }
      this.#warn(
        `${where}: the schema has no JSON Schema (Standard JSON Schema), so it is documented as any value. Pass toJsonSchema to convert it.`,
      );
    } catch (error) {
      this.#warn(
        `${where}: the schema could not be converted to JSON Schema (${error instanceof Error ? error.message : String(error)}), so it is documented as any value.`,
      );
    }
    return undefined;
  }
}

/**
 * The first name for a definition whose JSON is `json` that `taken` gives
 * to no other: `name`, `<name>Input` for input, then `<name>2`, `<name>3`...
 */
function pick(
  name: string,
  io: 'input' | 'output',
  json: string,
  taken: ReadonlyMap<string, string>,
): string {
  const fits = (candidate: string): boolean => {
    const existing = taken.get(candidate);
    return existing === undefined || existing === json;
  };
  if (fits(name)) return name;
  if (io === 'input' && fits(`${name}Input`)) return `${name}Input`;
  for (let n = 2; ; n += 1) {
    if (fits(`${name}${String(n)}`)) return `${name}${String(n)}`;
  }
}

/** `name` as a valid component name: letters, digits, `.`, `-` and `_`. */
function validName(name: string): string {
  const valid = name.replace(/[^A-Za-z0-9._-]/gu, '_');
  return valid === '' ? 'Schema' : valid;
}

/** `where`, such as `POST /orders/:id body`, as a component name: `PostOrdersIdBody`. */
function pascal(where: string): string {
  const words = where.split(/[^A-Za-z0-9]+/u).filter((word) => word !== '');
  const name = words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join('');
  return name === '' ? 'Schema' : name;
}

const COMPONENTS = '#/components/schemas/';

/** The reference to the component `name`. */
function componentRef(name: string): string {
  return `${COMPONENTS}${name}`;
}

/** Whether `value` holds a `$ref` to `target`. */
function refersTo(value: unknown, target: string): boolean {
  if (Array.isArray(value)) return value.some((item) => refersTo(item, target));
  if (!isObject(value)) return false;
  return Object.entries(value).some(([key, entry]) =>
    key === '$ref' ? entry === target : refersTo(entry, target),
  );
}

/** The definition name in a `#/$defs/<name>` reference: a JSON Pointer token, maybe URI-encoded. */
function defName(ref: string): string {
  const token = ref.slice('#/$defs/'.length);
  let decoded = token;
  try {
    decoded = decodeURIComponent(token);
  } catch {
    // Not URI-encoded, such as a lone `%`: the token as written.
  }
  return decoded.replaceAll('~1', '/').replaceAll('~0', '~');
}

/** `value` with `#/$defs/<name>` references pointing at the components instead. */
function rewriteRefs(
  value: unknown,
  names: ReadonlyMap<string, string>,
): unknown {
  if (Array.isArray(value))
    return value.map((item) => rewriteRefs(item, names));
  if (!isObject(value)) return value;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === '$ref' && entry === '#' && names.has('#')) {
      result[key] = componentRef(names.get('#') ?? '#');
    } else if (
      key === '$ref' &&
      typeof entry === 'string' &&
      entry.startsWith('#/$defs/')
    ) {
      const raw = entry.slice('#/$defs/'.length);
      const name = names.has(raw) ? raw : defName(entry);
      result[key] = componentRef(names.get(name) ?? validName(name));
    } else {
      result[key] = rewriteRefs(entry, names);
    }
  }
  return result;
}

/** Whether `value` is a plain object (not an array or null). */
export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
