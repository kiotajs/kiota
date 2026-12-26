/*
 * Response bodies as the client gets them, to check them against a schema
 * without building the JSON text.
 */

/**
 * `value` as `JSON.stringify` sends it, as a plain value: `toJSON` is
 * called (a `Date` becomes its ISO string), functions, symbols and
 * `undefined` are left out of objects and become `null` in arrays, as do
 * `NaN` and the infinities. `undefined` for a value JSON can't hold at
 * the top. Throws a `TypeError` for a `BigInt` or a cycle, as
 * `JSON.stringify` does.
 *
 * Always a copy: a schema that changes what it checks, as some do to drop
 * fields, must not change what the handler returned.
 */
export function toJsonValue(value: unknown): unknown {
  return jsonValue(value, '', []);
}

/** `within` are the objects around `value`, outermost first. */
function jsonValue(
  value: unknown,
  key: string | number,
  within: object[],
): unknown {
  // First, since most values are one of these.
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value;
    case 'number':
      // `-0` is sent as `0`.
      return Number.isFinite(value) ? value + 0 : null;
    case 'object':
      if (value === null) return null;
      break;
    case 'bigint':
      break;
    default:
      return undefined;
  }
  const { toJSON } = value as { toJSON?: unknown };
  const current: unknown =
    typeof toJSON === 'function'
      ? (toJSON as (key: string) => unknown).call(value, String(key))
      : value;
  if (typeof current === 'bigint' || current instanceof BigInt) {
    throw new TypeError('Do not know how to serialize a BigInt');
  }
  if (typeof current !== 'object' || current === null) {
    return jsonValue(current, key, within);
  }
  if (Array.isArray(current)) {
    enter(current, within);
    const list: unknown[] = [];
    // Not over its iterator: a hole is `null`, as `undefined` is.
    for (let index = 0; index < current.length; index += 1) {
      const json = jsonValue(current[index], index, within);
      list.push(json === undefined ? null : json);
    }
    within.pop();
    return list;
  }
  if (current instanceof Number) return jsonValue(Number(current), key, within);
  if (current instanceof String) return String(current);
  if (current instanceof Boolean) return current.valueOf();
  if (isRawJson(current)) {
    // `JSON.rawJSON(text)`, sent as `text`: checked as the value it holds.
    return JSON.parse(current.rawJSON) as unknown;
  }
  enter(current, within);
  const object: Record<string, unknown> = {};
  for (const name of Object.keys(current)) {
    const json = jsonValue(
      (current as Record<string, unknown>)[name],
      name,
      within,
    );
    if (json !== undefined) setField(object, name, json);
  }
  within.pop();
  return object;
}

/** Add `value` to `within`; throws when it is there, so holds itself. */
function enter(value: object, within: object[]): void {
  if (within.includes(value)) {
    throw new TypeError('Converting circular structure to JSON');
  }
  within.push(value);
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
