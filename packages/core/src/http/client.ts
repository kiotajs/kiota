/*
 * Who sent a request: the other end of its connection or, behind proxies the
 * application trusts, what their `X-Forwarded-*` headers say.
 */
import { BlockList, isIP } from 'node:net';
import { ApplicationError } from '../errors.js';

/** The connection a request came on, as its engine knows it. */
export interface HttpConnection {
  /** The IP address of its other end; `undefined` for a Unix socket, or once it closed. */
  readonly address: string | undefined;
  /** Whether it is encrypted, as HTTPS is. */
  readonly secure: boolean;
}

/**
 * The client that sent a request. Behind proxies named by the application's
 * `trustProxy` option, it is the one they say they had the request from.
 */
export interface Client {
  /**
   * Its IP address, such as `203.0.113.7` or `2001:db8::7`. An IPv4 one is
   * always written as such, not as `::ffff:203.0.113.7`. `undefined` over a
   * Unix socket, or when the client left before anything read it.
   */
  readonly address: string | undefined;
  /** What it reached the server, or the outermost trusted proxy, with. */
  readonly protocol: 'http' | 'https';
  /**
   * The host it asked for, with its port if it gave one, such as
   * `shop.example.com`. `undefined` when it gave none, or one that can't be a
   * host. The client chooses it: check it against the hosts you serve before
   * you trust it, such as in a link sent by email.
   */
  readonly host: string | undefined;
}

/** Names for the networks proxies are often on, as Express and Fastify have them. */
const NETWORKS: Readonly<Record<string, readonly string[]>> = {
  loopback: ['127.0.0.0/8', '::1'],
  linklocal: ['169.254.0.0/16', 'fe80::/10'],
  uniquelocal: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'],
};

/** The proxies whose `X-Forwarded-*` headers count. */
export class TrustedProxies {
  readonly #addresses: BlockList | undefined;

  /** Throws an `ApplicationError` for an entry that names no address or network. */
  constructor(trusted: readonly string[] = []) {
    // Unknown: plain JavaScript can pass anything, and `true` elsewhere.
    const given: unknown = trusted;
    if (!Array.isArray(given)) {
      throw new ApplicationError(
        `trustProxy must be a list of the proxies' addresses, such as ['10.0.0.0/8'], not ${JSON.stringify(given)}. Trusting every proxy would let a client choose its address.`,
      );
    }
    if (given.length === 0) return;
    const addresses = new BlockList();
    for (const entry of given as readonly unknown[]) {
      const name = String(entry);
      const networks = Object.hasOwn(NETWORKS, name)
        ? NETWORKS[name]
        : undefined;
      for (const network of networks ?? [name]) addNetwork(addresses, network);
    }
    this.#addresses = addresses;
  }

  /** The client of a request that came on `connection` with `headers`, which are read only if they matter. */
  clientOf(connection: HttpConnection, headers: Headers): Client {
    let address = parseAddress(connection.address);
    let protocol: Client['protocol'] = connection.secure ? 'https' : 'http';
    let host = parseHost(headers.get('host'));
    if (this.#trusts(address)) {
      // Each proxy adds the address it had the request from at the end: go
      // back through those that trusted ones wrote.
      const chain = listOf(headers, 'x-forwarded-for');
      let hops = 0;
      while (hops < chain.length && this.#trusts(address)) {
        const before = parseAddress(chain[chain.length - 1 - hops]);
        // Such as `unknown`: nobody trusted says who came before.
        if (before === undefined) break;
        address = before;
        hops += 1;
      }
      const proto = entryAt(headers, 'x-forwarded-proto', hops)?.toLowerCase();
      if (proto === 'http' || proto === 'https') protocol = proto;
      host = parseHost(entryAt(headers, 'x-forwarded-host', hops)) ?? host;
    }
    return Object.freeze({ address, protocol, host });
  }

  #trusts(address: string | undefined): boolean {
    if (this.#addresses === undefined || address === undefined) return false;
    // A zone, as in `fe80::1%eth0`, says which interface, not which address.
    const [bare = ''] = address.split('%');
    return this.#addresses.check(bare, isIP(bare) === 6 ? 'ipv6' : 'ipv4');
  }
}

/** Add `network`, an address or a subnet such as `10.0.0.0/8`, to `addresses`. */
function addNetwork(addresses: BlockList, network: string): void {
  const [, address = '', prefix] =
    /^([^/]*)(?:\/(\d{1,3}))?$/.exec(network) ?? [];
  const version = isIP(address);
  const bits = version === 6 ? 128 : 32;
  const length = prefix === undefined ? bits : Number(prefix);
  if (version === 0 || address.includes('%') || length > bits) {
    throw new ApplicationError(
      `trustProxy has ${JSON.stringify(network)}, which is no IP address, subnet such as '10.0.0.0/8', or one of ${Object.keys(NETWORKS).join(', ')}.`,
    );
  }
  addresses.addSubnet(address, length, version === 6 ? 'ipv6' : 'ipv4');
}

/** The entries of the header `name`, a list separated by commas. */
function listOf(headers: Headers, name: string): readonly string[] {
  const value = headers.get(name);
  return value === null ? [] : value.split(',').map((entry) => entry.trim());
}

/**
 * What the trusted proxy `hops` back said in the header `name`: the last one
 * wrote its last entry. A proxy may pass on the one it got instead of adding
 * its own, so the first stands for those missing before it.
 */
function entryAt(
  headers: Headers,
  name: string,
  hops: number,
): string | undefined {
  const list = listOf(headers, name);
  return list[Math.max(0, list.length - Math.max(1, hops))];
}

/** The IP address in `text`, without the port some proxies add, and as IPv4 when it is one; `undefined` for anything else. */
function parseAddress(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const [, bracketed, dotted] =
    /^(?:\[([^\]]+)\]|([\d.]+))(?::\d+)?$/.exec(text) ?? [];
  const address = bracketed ?? dotted ?? text;
  if (isIP(address) === 0) return undefined;
  return mappedAddress(address) ?? address;
}

/** The IPv4 address that the IP address `address` maps into IPv6, however it is written: `::ffff:203.0.113.7`, `::ffff:cb00:7107`. */
function mappedAddress(address: string): string | undefined {
  if (!/:ffff:/i.test(address) || address.includes('%')) return undefined;
  // A URL writes every form of an address the same way.
  const { hostname } = new URL(`http://[${address}]`);
  const [, high, low] =
    /^\[::ffff:([\da-f]{1,4}):([\da-f]{1,4})\]$/.exec(hostname) ?? [];
  if (high === undefined || low === undefined) return undefined;
  return [high, low]
    .map((part) => Number.parseInt(part, 16))
    .flatMap((part) => [part >> 8, part & 255])
    .join('.');
}

/** `text` when it can be a host, with or without a port. */
function parseHost(text: string | null | undefined): string | undefined {
  return text != null && /^(?:[\w.-]+|\[[\da-f:.]+\])(?::\d+)?$/i.test(text)
    ? text
    : undefined;
}
