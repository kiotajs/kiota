import type { Schema } from './schema.js';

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
 * `schema` as a JSON Schema: from `convert` first, then from the schema's
 * own Standard JSON Schema; `undefined` when neither gives one. What they
 * throw is thrown.
 */
export function toJsonSchema(
  schema: Schema<unknown>,
  io: 'input' | 'output',
  convert: JsonSchemaConverter | undefined,
): JsonSchema | undefined {
  const custom = convert?.(schema, io);
  if (custom !== undefined) return custom;
  const converters =
    '~standard' in schema
      ? (schema as StandardJsonSchema)['~standard'].jsonSchema
      : undefined;
  // Called on its object, for implementations that use `this`.
  return converters?.[io]?.({ target: 'draft-2020-12' });
}
