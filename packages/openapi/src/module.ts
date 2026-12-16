import type { HttpEngine, Module } from '@kiotajs/core';
import {
  buildDocument,
  type OpenApiDocument,
  type OpenApiOptions,
} from './document.js';

/** Options for the `openapi` module. */
export interface OpenApiModuleOptions extends OpenApiOptions {
  /**
   * The path the document is served at, as JSON. Defaults to
   * `/openapi.json`; `false` serves nothing (read it with `onBuild`). The
   * route is `hidden`, so the document doesn't describe itself. In a
   * group, the path is under the group's prefix.
   */
  readonly path?: string | false;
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
 * `include` and a `path` each, or in each group, to serve several.
 *
 * Installed in a group (`group.install(openapi(...))`), its route is the
 * group's: under the group's prefix, behind the group's interceptors (such
 * as authentication for an admin API's document), and it describes only
 * the routes under that prefix.
 */
export function openapi<E extends HttpEngine = HttpEngine>(
  options: OpenApiModuleOptions,
): Module<E> {
  return (app) => {
    let document: OpenApiDocument | undefined;
    const { path = '/openapi.json', onBuild, ...build } = options;
    // Installed in a group, only the group's routes.
    const prefix = app.prefix === '' ? undefined : app.prefix;
    const toJsonSchema = build.toJsonSchema ?? app.toJsonSchema;
    app.onStart(async () => {
      // Its own route is `hidden`, so it is left out.
      document = buildDocument(
        app.routes(),
        {
          ...build,
          ...(toJsonSchema === undefined ? {} : { toJsonSchema }),
          onWarning:
            build.onWarning ??
            ((message) => {
              app.log.warn(`OpenAPI: ${message}`);
            }),
        },
        prefix,
      );
      await onBuild?.(document);
    });
    if (path !== false) {
      app.get(path, () => document, {
        hidden: true,
        summary: 'This OpenAPI document',
      });
    }
  };
}
