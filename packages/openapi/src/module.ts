import type {
  HttpEngine,
  InterceptorLike,
  Module,
  RequestOf,
  ResponseOf,
} from '@kiotajs/core';
import {
  buildOpenApi,
  type OpenApiDocument,
  type OpenApiOptions,
} from './document.js';

/** Options for the `openapi` module. */
export interface OpenApiModuleOptions<
  E extends HttpEngine = HttpEngine,
> extends OpenApiOptions {
  /**
   * The path the document is served at, as JSON. Defaults to
   * `/openapi.json`; `false` serves nothing (read it with `onBuild`). The
   * route is `hidden`, so the document doesn't describe itself.
   */
  readonly path?: string | false;
  /**
   * Interceptors for the document's route only, such as one that requires
   * a staff token for an admin API's document. They run inside the app's
   * own interceptors (and those of groups, which the route is not in).
   */
  readonly intercept?: readonly InterceptorLike<RequestOf<E>, ResponseOf<E>>[];
  /** Called with the document once it is built, as the app starts. */
  readonly onBuild?: (document: OpenApiDocument) => unknown;
}

/**
 * A module that describes the app in an OpenAPI 3.1 document and serves it:
 * `app.install(openapi({ info: { title: 'Store API', version: '1.0.0' } }))`.
 * The document is built once, as the app starts, from every route then
 * added (`app.routes()`), so routes added after it are described too.
 * Install it before a catch-all route (such as `/*path`), which would
 * otherwise hide the document's own route. Problems, such as a
 * schema that can't be converted, are logged as warnings with `app.log`
 * unless `onWarning` is given. Install it once per document, with
 * `prefix` (or `include`) and a `path` each, to serve several, and
 * `intercept` to put a document behind authentication.
 */
export function openapi<E extends HttpEngine = HttpEngine>(
  options: OpenApiModuleOptions<E>,
): Module<E> {
  return (app) => {
    let document: OpenApiDocument | undefined;
    const { path = '/openapi.json', onBuild, intercept, ...build } = options;
    const own = path === false ? undefined : path;
    app.onStart(async () => {
      document = buildOpenApi(
        app.routes().filter((route) => route.path !== own),
        {
          ...build,
          onWarning:
            build.onWarning ??
            ((message) => {
              app.log.warn(`OpenAPI: ${message}`);
            }),
        },
      );
      await onBuild?.(document);
    });
    if (own !== undefined) {
      app.get(own, () => document, {
        hidden: true,
        summary: 'This OpenAPI document',
        ...(intercept === undefined ? {} : { intercept }),
      });
    }
  };
}
