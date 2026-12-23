# Contributing to kiota

Thanks for helping. This page covers setting up the repository, the scripts CI runs, and where the code lives. To report
a vulnerability, follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Setting up

This repository is a pnpm workspace. With Node.js 22 (see `.nvmrc`) and Corepack (`corepack enable`), or pnpm 12:

```sh
pnpm install
pnpm run check
```

| Script                    | What it does                                                                      |
| ------------------------- | --------------------------------------------------------------------------------- |
| `pnpm run build`          | Build every package's `dist/` with `tsc -b`                                       |
| `pnpm run typecheck`      | Type-check sources, tests and config                                              |
| `pnpm run lint`           | Lint with ESLint and typescript-eslint                                            |
| `pnpm run format`         | Format with Prettier                                                              |
| `pnpm run format:check`   | Check formatting without writing                                                  |
| `pnpm test`               | Run every package's tests once with Vitest                                        |
| `pnpm run test:watch`     | Run tests in watch mode                                                           |
| `pnpm run test:node`      | Build, then run the docs examples on plain Node.js, without Vitest                |
| `pnpm run check:packages` | Build, then check each package as it would be published (publint and attw)        |
| `pnpm run check`          | Everything above, as CI runs it                                                   |
| `pnpm changeset`          | Describe your change for the changelog (see [`.changeset`](.changeset/README.md)) |

Tests and the type check read the packages' source through the `@kiotajs/source` export condition, so they need no
build. Only `check:packages` and publishing use `dist/`.

Every pull request that changes a published package adds a changeset: see [`.changeset`](.changeset/README.md).
Examples in `docs/` and the README are type-checked, and run unless marked `no-run`, by `test/docs.test.ts`, so update
them with the code they show. `test/docs-node.mjs` (`pnpm run test:node`) runs them again on plain Node.js, since
Vitest compiles what it runs: an example must run on Node.js 22 as it is, so it disposes in a `finally` rather than
with `await using`.

## Layout

- `packages/core/` (`@kiotajs/core`):
  - `src/di/` is the DI container:
    - `container.ts`, `scope.ts`: the public `Container` and `Scope`, sharing `base-resolver.ts`
    - `types.ts`, `token.ts`, `errors.ts`: the public types, keys and errors
    - `resolution.ts`: resolution (lookups, lifetimes, caching, building), with `path-resolver.ts` for what factories
      get
    - `registry.ts`: registrations and the conflict policy; `registration.ts` holds their internal shapes
    - `instance-store.ts`: one container's or scope's instances and its disposal; `disposal.ts` decides who disposes
      what
    - `validation.ts`, `observers.ts`, `options.ts`, `guards.ts`: `validate()`, `observe()`, option checks, helpers;
      `site.ts` finds where a registration was made
  - `src/app/`: one module per concern, like `src/di`
    - `application.ts`: `Application`, its configuration methods and the start/stop lifecycle
    - `types.ts`: the public types (`Call`, handlers, interceptors, modules, options)
    - `routing.ts`: routes, groups, and the check that service handlers are registered; `service.ts`: `service()`
    - `pipeline.ts`: running one request (scope, interceptor chain, error recovery)
    - `exceptions.ts`: `exception()` handlers; `errors.ts`: `ApplicationError`
    - `call.ts`: building the `Call` for one request; `headers.ts`: the headers it adds to the response; `inject.ts`: `inject()`
    - `path-syntax.ts`: the path syntax the core understands and `matchPath`; `paths.ts`: the duplicate and
      hidden-route checks; `params.ts`: path parameter types
    - `responses.ts`: checking what is sent against `responses`, with `project.ts` trimming it for `'strip'`;
      `returns.ts`: the same check at compile time (`CheckReturn`, `JsonOf`); `json-schema.ts`: schemas as JSON Schema
    - `http.ts` (`Reply`, `HttpError`), `schema.ts` (`Schema` and the checks for bodies, params and config),
      `request.ts` (`RequestView`, reading the query), `config.ts` (`app.config`, `readConfig`), `log.ts` (`Logger`, `Log`), `engine.ts` (the `HttpEngine` interface)
  - `test/di/` has one file per container feature, with shared fixtures; `test/app/` has one file per `Application`
    feature, run on `TestEngine` (`fake-engine.ts` records what the app does with it); `declarations.test.ts` keeps
    internal modules out of the published types and `entry-points.test.ts` keeps the core free of dependencies
- `packages/express/` (`@kiotajs/express`): `ExpressEngine` and the `ExpressRequest`/`ExpressResponse` tokens; its tests
  run over real HTTP, with `engineChecks` and `testClient`
- `packages/testing/` (`@kiotajs/testing`): `testClient`, `testCall`, `testLogger`, the in-memory `TestEngine` and `engineChecks`
  (`conformance.ts`), the behaviours every engine must have
- `packages/openapi/` (`@kiotajs/openapi`): `buildOpenApi` (`document.ts`), the `openapi` module (`module.ts`), path
  conversion (`paths.ts`) and JSON Schema conversion and components (`schemas.ts`); its tests check each document with
  an OpenAPI 3.1 validator
- `docs/`: the documentation, one page per topic, with the container's pages in `docs/di/`; `test/docs.test.ts`
  type-checks and runs every example in it and in the README, and `test/docs-node.mjs` runs them on plain Node.js
  (both find them with `test/docs-examples.mjs`)
- `.changeset/`: pending changelog entries, for [Changesets](https://github.com/changesets/changesets)
- `.github/workflows/ci.yml` runs on every pull request and push to `main`: typecheck, lint, format and package checks
  once, the tests and the docs examples on plain Node (`test:node`) on Node 22.13, 24 and 26, on Bun (`bun --bun run test` locally) and on Deno
  (`deno run -A ./node_modules/vitest/vitest.mjs run`); `release.yml` keeps a "Version packages" pull request open on
  `main` and publishes to npm when it is merged
- `renovate.json`: dependency updates with [Renovate](https://docs.renovatebot.com), weekly, holding back the versions
  the packages support on purpose (peer ranges, Node, `@types/node`)
- `SECURITY.md`: how to report a vulnerability privately
