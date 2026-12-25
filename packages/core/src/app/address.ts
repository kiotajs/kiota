import type { ListenAddress } from '../engine/contract.js';

/** Where an application listens, as `app.start` resolves and `onReady` hooks get it. */
export interface ApplicationAddress extends ListenAddress {
  /**
   * The address as a URL, such as `http://127.0.0.1:3000` or
   * `http://[::]:3000` (IPv6 hosts in brackets): for logging, or for
   * sending the app requests.
   */
  readonly url: string;
}

/** `address` with its URL. */
export function withUrl(address: ListenAddress): ApplicationAddress {
  const { host, port, secure } = address;
  const shown = host.includes(':') ? `[${host}]` : host;
  const scheme = secure === true ? 'https' : 'http';
  return { ...address, url: `${scheme}://${shown}:${String(port)}` };
}
