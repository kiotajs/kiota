import type { HttpExchange } from '../../engine/contract.js';
import { FRAMING, assertHeader } from '../../http/headers.js';
import { Reply, type ResponseHeaders } from '../../http/reply.js';

/** What the calls so far made of one header. */
interface Entry {
  /** The name as last given. */
  name: string;
  /** From `setHeader`: used unless the response has the header itself. */
  set: string | undefined;
  /** From `appendHeader`: always sent, after any other value. */
  readonly added: string[];
}

/** The headers `call.setHeader` and `call.appendHeader` gave one response. */
export class CallHeaders {
  /** By lower-case name. */
  #entries: Map<string, Entry> | undefined;

  set(name: string, value: string): void {
    checkHeader(name, value, 'setHeader');
    this.#entries ??= new Map();
    this.#entries.set(name.toLowerCase(), { name, set: value, added: [] });
  }

  append(name: string, value: string): void {
    checkHeader(name, value, 'appendHeader');
    const lower = name.toLowerCase();
    this.#entries ??= new Map();
    const entry = this.#entries.get(lower);
    if (entry === undefined) {
      this.#entries.set(lower, { name, set: undefined, added: [value] });
    } else {
      entry.name = name;
      entry.added.push(value);
    }
  }

  /** The value `setHeader` gave the header `name`, in lower case, if it did. */
  get(name: string): string | undefined {
    return this.#entries?.get(name)?.set;
  }

  /** The headers as they would go out on a response with none of its own. */
  toHeaders(): ResponseHeaders {
    return Object.fromEntries(
      [...(this.#entries?.values() ?? [])].map(({ name, set, added }) => [
        name,
        oneOrMany([...list(set), ...added]),
      ]),
    );
  }

  /**
   * `reply` with these headers. For each name, the reply's own values come
   * first, else those already on the response, else the one from
   * `setHeader`; the appended ones follow. Cookies already on the response
   * are kept beside the reply's, since each `set-cookie` stands alone.
   */
  applyTo(reply: Reply, response: Pick<HttpExchange, 'header'>): Reply {
    // As most requests are answered.
    if (
      this.#entries === undefined &&
      Object.keys(reply.headers).length === 0
    ) {
      return reply;
    }
    const own = new Map(
      Object.entries(reply.headers).map(([name, value]) => [
        name.toLowerCase(),
        { name, values: list(value) },
      ]),
    );
    const cookies = own.get(COOKIE);
    if (this.#entries === undefined && cookies === undefined) return reply;
    if (cookies !== undefined) {
      cookies.values = [...list(response.header(COOKIE)), ...cookies.values];
    }
    for (const [lower, { name, set, added }] of this.#entries ?? []) {
      const mine = own.get(lower);
      const before = mine?.values ?? list(response.header(lower));
      if (added.length > 0) {
        const first = before.length > 0 ? before : list(set);
        own.set(lower, {
          name: mine?.name ?? name,
          values: [...first, ...added],
        });
      } else if (before.length === 0) {
        own.set(lower, { name, values: list(set) });
      }
    }
    return new Reply(
      reply.status,
      reply.body,
      Object.fromEntries(
        [...own.values()].map(({ name, values }) => [name, oneOrMany(values)]),
      ),
    );
  }
}

const COOKIE = 'set-cookie';

function list(
  value: string | readonly string[] | undefined,
): readonly string[] {
  if (value === undefined) return [];
  return typeof value === 'string' ? [value] : value;
}

function oneOrMany(values: readonly string[]): string | readonly string[] {
  const [first] = values;
  return values.length === 1 && first !== undefined ? first : values;
}

/**
 * Throw for a header HTTP can't carry, so it fails where it was set (and is
 * answered like any error there) rather than as the response goes out; and
 * for the framing headers, which `setHeader` would put on every response
 * whatever its body.
 */
function checkHeader(name: string, value: string, method: string): void {
  if (FRAMING.has(name.toLowerCase())) {
    throw new TypeError(
      `call.${method} can't set ${name}: it follows from each body.`,
    );
  }
  assertHeader(name, value);
}
