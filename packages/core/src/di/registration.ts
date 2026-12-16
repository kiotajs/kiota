import type { Site } from './site.js';
import type { Key } from './token.js';
import type { Disposer, Factory, Lifetime } from './types.js';

/*
 * Every registration keeps `site`, where it was registered, for error
 * messages.
 */

/** Hands out an existing value, as is. */
export interface ValueProvider {
  readonly kind: 'value';
  readonly value: unknown;
  readonly site: Site;
}

/** Builds instances with a factory, cached according to its lifetime. */
export interface FactoryProvider {
  readonly kind: 'factory';
  /** The key it was registered under, for events and error messages. */
  readonly key: Key;
  readonly factory: Factory<unknown>;
  readonly lifetime: Lifetime;
  readonly dispose: Disposer<never> | undefined;
  /** The keys a `class(X, [deps])` registration builds `X` with: checked by `validate` without building. */
  readonly deps?: readonly Key[] | undefined;
  readonly site: Site;
}

/** Something that produces a service: a value or a factory. */
export type Provider = ValueProvider | FactoryProvider;

/** Makes a key resolve to whatever another key resolves to. */
export interface AliasRegistration {
  readonly kind: 'alias';
  readonly target: Key;
  readonly site: Site;
}

/** Every `multi` registration for one key, in registration order. */
export interface MultiRegistration {
  readonly kind: 'multi';
  readonly providers: Provider[];
}

/** What a key maps to in a container or a scope. */
export type Registration = Provider | AliasRegistration | MultiRegistration;

/** What a single `value`, `factory`, `class` or `alias` call registers. */
export type SingleRegistration = Provider | AliasRegistration;
