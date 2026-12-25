import type { EngineExchange } from '../../engine/contract.js';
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
  readonly #entries = new Map<string, Entry>();

  set(name: string, value: string): void {
    checkHeader(name, value, 'setHeader');
    this.#entries.set(name.toLowerCase(), { name, set: value, added: [] });
  }

  append(name: string, value: string): void {
    checkHeader(name, value, 'appendHeader');
    const lower = name.toLowerCase();
    const entry = this.#entries.get(lower);
    if (entry === undefined) {
      this.#entries.set(lower, { name, set: undefined, added: [value] });
    } else {
      entry.name = name;
      entry.added.push(value);
    }
  }

  /** The headers as they would go out on a response with none of its own. */
  toHeaders(): ResponseHeaders {
    return Object.fromEntries(
      [...this.#entries.values()].map(({ name, set, added }) => [
        name,
        oneOrMany([...list(set), ...added]),
      ]),
    );
  }

  /**
   * `reply` with these headers. For each name, the reply's own values come
   * first, else those already on the engine's response, else the one from
   * `setHeader`; the appended ones follow. Cookies on the engine's response
   * are kept beside the reply's, since each `set-cookie` stands alone.
   */
  applyTo<Req, Res>(reply: Reply, exchange: EngineExchange<Req, Res>): Reply {
    const own = new Map(
      Object.entries(reply.headers).map(([name, value]) => [
        name.toLowerCase(),
        { name, values: list(value) },
      ]),
    );
    const cookies = own.get(COOKIE);
    if (this.#entries.size === 0 && cookies === undefined) return reply;
    const sent = (name: string): readonly string[] =>
      list(exchange.getHeader?.(name));
    if (cookies !== undefined) {
      cookies.values = [...sent(COOKIE), ...cookies.values];
    }
    for (const [lower, { name, set, added }] of this.#entries) {
      const mine = own.get(lower);
      const before = mine?.values ?? sent(name);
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

/** A header name: an HTTP token (RFC 9110). */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** What a header value can't hold, as Node.js refuses it: controls (tab aside) and characters above U+00FF. */
const BAD_VALUE = /[^\t\x20-\x7e\x80-\xff]/;
/** Headers that describe the body's framing: only the engine sets them. */
const FRAMING = new Set(['content-length', 'transfer-encoding']);

/**
 * Throw for a header the engine would refuse, so it fails where it was set
 * (and is answered like any error there) rather than as the response goes
 * out; and for the framing headers, which `setHeader` would put on every
 * response whatever its body.
 */
function checkHeader(name: string, value: string, method: string): void {
  if (!HEADER_NAME.test(name)) {
    throw new TypeError(`Invalid header name: ${JSON.stringify(name)}.`);
  }
  if (FRAMING.has(name.toLowerCase())) {
    throw new TypeError(
      `call.${method} can't set ${name}: the engine sets it for each body.`,
    );
  }
  if (typeof value !== 'string' || BAD_VALUE.test(value)) {
    throw new TypeError(`Invalid value for the header ${name}.`);
  }
}
