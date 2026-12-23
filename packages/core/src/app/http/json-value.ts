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
