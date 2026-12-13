import type { Schema } from '@kiotajs/core';

/** A JSON Schema (draft 2020-12, as OpenAPI 3.1 uses), as plain data. */
export type JsonSchema = Record<string, unknown>;

/**
 * Turns a schema the Standard JSON Schema way doesn't cover (a function
 * schema, or a library without it) into a JSON Schema: return one, or
 * `undefined` to leave the schema empty. `io` says whether the schema
 * checks input (a request) or describes output (a response).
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
   * `where` names the route and part, for warnings.
   */
  toJson(
    schema: Schema<unknown>,
    io: 'input' | 'output',
    where: string,
  ): JsonSchema {
    const converted = this.#toRaw(schema, io, where);
    if (converted === undefined) return {};
    const root: Record<string, unknown> = { ...converted };
    const $defs = root.$defs;
    delete root.$schema;
    delete root.$defs;
    const names = new Map<string, string>();
    const defs = isObject($defs) ? $defs : {};
    for (const [name, def] of Object.entries(defs)) {
      names.set(name, this.#nameFor(name, def, io));
    }
    for (const [name, def] of Object.entries(defs)) {
      const final = names.get(name) ?? name;
      if (!(final in this.components)) {
        this.components[final] = rewriteRefs(def, names) as JsonSchema;
      }
    }
    return rewriteRefs(root, names) as JsonSchema;
  }

  /**
   * The object schema behind `schema` (following a top-level reference to
   * a component), for splitting into parameters; `undefined` if it isn't
   * one with `properties`.
   */
  objectOf(schema: JsonSchema): JsonSchema | undefined {
    let target: JsonSchema | undefined = schema;
    const ref = schema.$ref;
    if (typeof ref === 'string' && ref.startsWith('#/components/schemas/')) {
      target = this.components[ref.slice('#/components/schemas/'.length)];
    }
    return target !== undefined && isObject(target.properties)
      ? target
      : undefined;
  }

  #toRaw(
    schema: Schema<unknown>,
    io: 'input' | 'output',
    where: string,
  ): JsonSchema | undefined {
    try {
      const custom = this.#convert?.(schema, io);
      if (custom !== undefined) return custom;
      const converter =
        '~standard' in schema
          ? (schema as StandardJsonSchema)['~standard'].jsonSchema?.[io]
          : undefined;
      if (converter !== undefined) {
        return converter({ target: 'draft-2020-12' });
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

  /**
   * The component name for the definition `name`: its own, unless another
   * definition already has it; then `<name>Input` for input, or a number.
   */
  #nameFor(name: string, def: unknown, io: 'input' | 'output'): string {
    const raw = JSON.stringify(def);
    const candidates = [name, ...(io === 'input' ? [`${name}Input`] : [])];
    for (let n = 2; candidates.length < 20; n += 1) {
      candidates.push(`${name}${String(n)}`);
    }
    for (const candidate of candidates) {
      const existing = this.#raw.get(candidate);
      if (existing === undefined) {
        this.#raw.set(candidate, raw);
        return candidate;
      }
      if (existing === raw) return candidate;
    }
    return name;
  }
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
    if (
      key === '$ref' &&
      typeof entry === 'string' &&
      entry.startsWith('#/$defs/')
    ) {
      const name = decodeURIComponent(entry.slice('#/$defs/'.length));
      result[key] =
        `#/components/schemas/${encodeURIComponent(names.get(name) ?? name)}`;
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
