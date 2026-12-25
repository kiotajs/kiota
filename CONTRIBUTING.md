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
    - `resolution.ts`: resolution (lookups, lifetimes, caching, building), with `tracking-resolver.ts` for what factories
      get
    - `registry.ts`: registrations and the conflict policy; `registration.ts` holds their internal shapes
    - `instance-store.ts`: one container's or scope's instances and its disposal; `disposal.ts` decides who disposes
      what
    - `build.ts`, `observers.ts`, `check-options.ts`, `guards.ts`: `build()`, `observe()`, option checks, helpers;
      `site.ts` finds where a registration was made
  - `src/app/`: the application layer, in folders that each depend only on those before them. ESLint enforces the order
    (`layers` in `eslint.config.js`).
    - `errors.ts`, `log.ts`: `ApplicationError`; `Logger`, `Log` and `consoleLogger`
    - `http/`: HTTP without the app: `path.ts` (the route path syntax, matching, and which paths hide others),
      `params.ts` (path parameter types), `reply.ts` (`Reply`, `HttpError`), `request.ts` (`RequestView`, reading the
      query), `schema.ts` (`Schema` and running one), `stream.ts`, `json-value.ts` (a body as its JSON)
    - `config.ts` (`ConfigKey`, `readConfig`) and `engine.ts` (the `HttpEngine` interface)
    - `node/`: what engines on a `node:http` server share, exported by `@kiotajs/core/engine`: `connections.ts` (stopping),
      `message.ts` (requests and responses), `body.ts` (bodies to send) and `errors.ts`
    - `request/`: answering one request: `call.ts` (`Call`) and `headers.ts` (the headers it adds), `contract.ts` (what a
      route promises), `handlers.ts` (the types of handlers, interceptors and hooks), `service.ts`, `inject.ts`,
      `exceptions.ts`, `responses.ts` (checking what is sent), and `pipeline.ts`, which runs them all
    - `routing/`: adding routes: `module.ts` (`Routes`, `ApplicationSetup`, `Module`), `route.ts` (route and group options),
      `check-return.ts` (response schemas checked at compile time), `check-options.ts` (checking and merging options),
      `route-builder.ts` (`RouteBuilder`, which the app extends and a group is), `table.ts` (the routes added)
    - `application.ts`: `Application`: configuration and the start/stop lifecycle; `application-options.ts`: its options
  - `test/di/` has one file per container feature, with shared fixtures; `test/app/` has one file per `Application`
    feature, run on `TestEngine` (`fake-engine.ts` records what the app does with it); `declarations.test.ts` keeps
    internal modules out of the published types and `entry-points.test.ts` keeps the core free of dependencies
- `packages/express/` (`@kiotajs/express`): `ExpressEngine` and the `ExpressRequest`/`ExpressResponse` tokens; its tests
  run over real HTTP, with `engineChecks` and `testClient`
- `packages/fastify/` (`@kiotajs/fastify`): `FastifyEngine` (`engine.ts`), with `router.ts` (kiota's routes on Fastify's
  router), `exchange.ts` (reading a request) and `send.ts` (sending a reply); tested the same way
- `packages/testing/` (`@kiotajs/testing`): `testClient`, `testCall`, `testLogger`, the in-memory `TestEngine` and `engineChecks`
  (`conformance.ts`), the behaviours every engine must have
- `packages/openapi/` (`@kiotajs/openapi`): `buildOpenApi` (`document.ts`), the `openapi` module (`module.ts`) and
  JSON Schema conversion and components (`schemas.ts`); its tests check each document with
  an OpenAPI 3.1 validator
- `docs/`: the documentation, one page per topic, with the container's pages in `docs/di/`; `test/docs.test.ts`
  type-checks and runs every example in it and in the README, and `test/docs-node.mjs` runs them on plain Node.js
  (both find them with `test/docs-examples.mjs`)
- `benchmarks/`: `pnpm run bench` times requests through `TestEngine` and lookups in the container; run it before and
  after a change to the request path. It isn't part of CI, whose machines are too noisy
- `.changeset/`: pending changelog entries, for [Changesets](https://github.com/changesets/changesets)
- `.github/workflows/ci.yml` runs on every pull request and push to `main`: typecheck, lint, format and package checks
  once, the tests and the docs examples on plain Node (`test:node`) on Node 22.13, 24 and 26, on Bun (`bun --bun run test` locally) and on Deno
  (`deno run -A ./node_modules/vitest/vitest.mjs run`); `release.yml` keeps a "Version packages" pull request open on
  `main` and publishes to npm when it is merged
- `renovate.json`: dependency updates with [Renovate](https://docs.renovatebot.com), weekly, holding back the versions
  the packages support on purpose (peer ranges, Node, `@types/node`)
- `SECURITY.md`: how to report a vulnerability privately
