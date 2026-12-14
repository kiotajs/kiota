/*
 * Response bodies as the client gets them: `toJsonValue` turns a value
 * into the plain JSON value `JSON.stringify` would send, without building
 * the string; `projector` builds, from a schema's JSON Schema, a function
 * that keeps only the fields the schema lists.
 */

/** A JSON Schema, as plain data. */
type JsonSchema = Readonly<Record<string, unknown>>;

/** Keeps the fields of a value that its schema lists. */
export type Projector = (value: unknown) => unknown;

/**
 * `value` as `JSON.stringify` sends it, as a plain value: `toJSON` is
 * called (a `Date` becomes its ISO string), functions, symbols and
 * `undefined` are left out of objects and become `null` in arrays, as do
 * `NaN` and the infinities. `undefined` for a value JSON can't hold at
 * the top. Throws a `TypeError` for a `BigInt` or a cycle, as
 * `JSON.stringify` does.
 */
export function toJsonValue(value: unknown): unknown {
  return jsonValue(value, '', new Set());
}

function jsonValue(value: unknown, key: string, seen: Set<object>): unknown {
  let current = value;
  if (
    (typeof current === 'object' && current !== null) ||
    typeof current === 'bigint'
  ) {
    const toJSON = (current as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') {
      current = (toJSON as (key: string) => unknown).call(current, key);
    }
  }
  if (current instanceof Number) current = Number(current);
  else if (current instanceof String) current = String(current);
  else if (current instanceof Boolean) current = current.valueOf();
  else if (current instanceof BigInt) current = current.valueOf();
  else if (isRawJson(current)) {
    // `JSON.rawJSON(text)`, sent as `text`: checked as the value it holds.
    return JSON.parse(current.rawJSON) as unknown;
  }
  switch (typeof current) {
    case 'string':
    case 'boolean':
      return current;
    case 'number':
      // `-0` is sent as `0`.
      return Number.isFinite(current) ? current + 0 : null;
    case 'bigint':
      throw new TypeError('Do not know how to serialize a BigInt');
    case 'object':
      break;
    default:
      return undefined;
  }
  if (current === null) return null;
  if (seen.has(current)) {
    throw new TypeError('Converting circular structure to JSON');
  }
  seen.add(current);
  let result: unknown;
  if (Array.isArray(current)) {
    result = Array.from(current as unknown[], (item, index) => {
      const json = jsonValue(item, String(index), seen);
      return json === undefined ? null : json;
    });
  } else {
    const object: Record<string, unknown> = {};
    for (const name of Object.keys(current)) {
      const json = jsonValue(
        (current as Record<string, unknown>)[name],
        name,
        seen,
      );
      if (json !== undefined) setField(object, name, json);
    }
    result = object;
  }
  seen.delete(current);
  return result;
}

/**
 * A function that keeps, of a value, only what `schema` (a JSON Schema,
 * such as Zod's) lists: an object keeps its `properties`, and other keys
 * only when `additionalProperties` is a schema or `true` (as for
 * `z.looseObject` or `z.record`); arrays, unions (`anyOf`, `oneOf`, an
 * object keeps the fields any branch lists), `allOf` and `$ref`s into
 * `$defs` are followed. Anything else (strings, numbers, a `Date`) is kept
 * as it is. It never fails: it doesn't check the value, only trims it.
 */
export function projector(schema: JsonSchema): Projector {
  const compiled = new Map<JsonSchema, Projector>();
  const compile = (node: unknown): Projector => {
    if (!isObject(node)) return keep;
    const known = compiled.get(node);
    if (known !== undefined) return known;
    // Filled in below; a `$ref` back to a schema being compiled gets this.
    let built: Projector = keep;
    const late: Projector = (value) => built(value);
    compiled.set(node, late);
    built = build(node, compile, schema);
    return built;
  };
  return compile(schema);
}

const keep: Projector = (value) => value;

function build(
  node: JsonSchema,
  compile: (node: unknown) => Projector,
  root: JsonSchema,
): Projector {
  const ref = node.$ref;
  if (typeof ref === 'string') return compile(resolve(ref, root));
  if (
    node.anyOf !== undefined ||
    node.oneOf !== undefined ||
    node.allOf !== undefined
  ) {
    return union(node, compile, root);
  }
  const objectNode = objectProjector(node, compile);
  const arrayNode = arrayProjector(node, compile);
  if (objectNode === undefined && arrayNode === undefined) return keep;
  return (value) => {
    const json = jsonOf(value);
    if (Array.isArray(json))
      return arrayNode === undefined ? json : arrayNode(json);
    if (isObject(json))
      return objectNode === undefined ? json : objectNode(json);
    return json;
  };
}

/**
 * A union (`anyOf`, `oneOf`) or intersection (`allOf`) as one schema: an
 * object keeps every field a member lists, each trimmed by the first
 * member that lists it, and every field when a member accepts any object.
 */
function union(
  node: JsonSchema,
  compile: (node: unknown) => Projector,
  root: JsonSchema,
): Projector {
  const properties: Record<string, unknown> = {};
  let listed = false;
  let open: unknown = undefined;
  const items: unknown[] = [];
  for (const member of flatten(node, root, new Set())) {
    if (isObject(member.properties)) {
      listed = true;
      for (const [name, field] of Object.entries(member.properties)) {
        if (!(name in properties)) properties[name] = field;
      }
    }
    const extra = member.additionalProperties;
    if (extra === true || isObject(extra)) open ??= extra;
    else if (acceptsAnyObject(member)) open = true;
    if (member.items !== undefined) items.push(member.items);
  }
  if (!listed && open === undefined && items.length === 0) return keep;
  return compile({
    ...(listed ? { properties } : {}),
    ...(open === undefined ? {} : { additionalProperties: open }),
    // An array keeps its items when its members disagree on them.
    ...(items.length === 1 ? { items: items[0] } : {}),
  });
}

/** The members of `node`'s unions and intersections, `$ref`s followed. */
function flatten(
  node: JsonSchema,
  root: JsonSchema,
  seen: Set<JsonSchema>,
): JsonSchema[] {
  if (seen.has(node)) return [];
  seen.add(node);
  const ref =
    typeof node.$ref === 'string' ? resolve(node.$ref, root) : undefined;
  if (isObject(ref)) return flatten(ref, root, seen);
  const own: Record<string, unknown> = { ...node };
  delete own.anyOf;
  delete own.oneOf;
  delete own.allOf;
  const members = [
    ...asArray(node.anyOf),
    ...asArray(node.oneOf),
    ...asArray(node.allOf),
  ].filter(isObject);
  return [
    ...(isObject(own.properties) || own.items !== undefined ? [own] : []),
    ...members.flatMap((member) => flatten(member, root, seen)),
  ];
}

/**
 * Whether `member` lets any object through: it lists no fields and isn't
 * of another type, such as `{}` or `{ type: 'object' }`.
 */
function acceptsAnyObject(member: JsonSchema): boolean {
  if (isObject(member.properties) || member.items !== undefined) return false;
  if (member.additionalProperties === false) return false;
  const { type } = member;
  if (type === undefined)
    return member.const === undefined && member.enum === undefined;
  return type === 'object' || (Array.isArray(type) && type.includes('object'));
}

function objectProjector(
  node: JsonSchema,
  compile: (node: unknown) => Projector,
): ((value: Readonly<Record<string, unknown>>) => unknown) | undefined {
  const listed = isObject(node.properties) ? node.properties : undefined;
  const extra = node.additionalProperties;
  if (listed === undefined && !isObject(extra)) return undefined;
  const fields = new Map<string, Projector>();
  for (const [name, field] of Object.entries(listed ?? {})) {
    fields.set(name, compile(field));
  }
  const rest =
    extra === true ? keep : isObject(extra) ? compile(extra) : undefined;
  return (value) => {
    const kept: Record<string, unknown> = {};
    for (const [name, field] of Object.entries(value)) {
      const project = fields.get(name) ?? rest;
      if (project !== undefined && field !== undefined) {
        setField(kept, name, project(field));
      }
    }
    return kept;
  };
}

function arrayProjector(
  node: JsonSchema,
  compile: (node: unknown) => Projector,
): ((value: readonly unknown[]) => unknown) | undefined {
  const prefix = asArray(node.prefixItems).map((item) => compile(item));
  const items = node.items === undefined ? undefined : compile(node.items);
  if (prefix.length === 0 && items === undefined) return undefined;
  return (value) =>
    value.map((item, index) => (prefix[index] ?? items ?? keep)(item));
}

/** A value with `toJSON` (such as a class instance) as JSON sends it. */
function jsonOf(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const toJSON = (value as { toJSON?: unknown }).toJSON;
  return typeof toJSON === 'function'
    ? (toJSON as () => unknown).call(value)
    : value;
}

/** What `ref` (`#`, or `#/$defs/Name`) points at in `root`. */
function resolve(ref: string, root: JsonSchema): unknown {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let node: unknown = root;
  for (const part of ref.slice(2).split('/')) {
    if (!isObject(node)) return undefined;
    node = node[part.replaceAll('~1', '/').replaceAll('~0', '~')];
  }
  return node;
}

/**
 * Set `object[name]` as an own field, `__proto__` included (assigning
 * that one would change the object's prototype instead).
 */
function setField(
  object: Record<string, unknown>,
  name: string,
  value: unknown,
): void {
  if (name === '__proto__') {
    Object.defineProperty(object, name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else object[name] = value;
}

/** Whether `value` was made by `JSON.rawJSON`, where the runtime has it. */
function isRawJson(value: unknown): value is { readonly rawJSON: string } {
  const { isRawJSON } = JSON as { isRawJSON?: (value: unknown) => boolean };
  return isRawJSON?.(value) === true;
}

function isObject(value: unknown): value is JsonSchema {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}
