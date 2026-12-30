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
| `pnpm run build`          | Build every package's `dist/`                                                     |
| `pnpm run typecheck`      | Type-check sources, tests and config                                              |
| `pnpm run lint`           | Lint with ESLint and typescript-eslint                                            |
| `pnpm run format`         | Format with Prettier                                                              |
| `pnpm run format:check`   | Check formatting without writing                                                  |
| `pnpm test`               | Run every package's tests once with Vitest                                        |
| `pnpm run test:watch`     | Run tests in watch mode                                                           |
| `pnpm run test:node`      | Build, then run the docs examples on plain Node.js, and test the example app      |
| `pnpm run check:packages` | Build, then check each package as it would be published, and its public API       |
| `pnpm run api`            | Build, then record the public API in `test/api/`, after a change that you meant   |
| `pnpm run website`        | Serve the documentation website locally, reloading as you edit `docs/`            |
| `pnpm run build:website`  | Build the website into `website/dist/`, failing on a link to a page that is gone  |
| `pnpm run check`          | Everything above, as CI runs it                                                   |
| `pnpm changeset`          | Describe your change for the changelog (see [`.changeset`](.changeset/README.md)) |

Tests and the type check read the packages' source through the `@kiotajs/source` export condition, so they need no
build. Only `check:packages`, `test:node`, `api` and publishing use `dist/`.

`test/api/` records what each entry exports, with its types. A change to it fails `check:packages` until you run
`pnpm run api` and commit the new record, so a reviewer sees each change to the public API, and a breaking one isn't made
by accident. CI also runs the tests with coverage (`pnpm test --coverage`), which fails under the floors in
`vitest.config.ts`.

Every pull request that changes a published package adds a changeset: see [`.changeset`](.changeset/README.md).
Examples in `docs/` and the README are type-checked and run by `test/docs.test.ts`, except those marked `no-run` (only
type-checked) or `no-check` (skipped, since they need files that aren't here), so update them with the code they show.
`test/docs-node.mjs` (`pnpm run test:node`) runs them again on plain Node.js, since Vitest compiles what it runs: an
example must run on Node.js 22 as it is, so it disposes in a `finally` rather than with `await using`. The type check
also refuses what Node.js can't strip, such as `constructor(private readonly db: Db)`, as the project in the
[getting-started guide](docs/getting-started.md) does.

## Layout

- `packages/core/` (`@kiotajs/core`):
  - `src/di/` is the DI container:
    - `container.ts`, `scope.ts`: the public `Container` and `Scope`, sharing `base-resolver.ts`
    - `types.ts`, `token.ts`, `errors.ts`: the public types, keys and errors
    - `resolution.ts`: resolution (lookups, lifetimes, caching, building), with `tracking-resolver.ts` for what factories
      get
    - `registry.ts`: registrations and the conflict policy; `registration.ts` holds their internal shapes
    - `instance-store.ts`: one container's or scope's instances and its disposal; `disposal.ts` decides who disposes
      what; `dependency-path.ts` is the chain of services being built, for errors and cycles
    - `build.ts` (`build()`) and `graph.ts` (what it checks before it builds anything); `observers.ts` (`observe()`),
      `check-options.ts`, `guards.ts`
    - `site.ts` finds where a registration was made
  - Around the container, the code is in layers that each use only those before them. ESLint enforces it (`layers` in
    `eslint.config.js`).
    - `src/roster.ts`: `Roster`, a set for what each request joins and leaves, which a `Set` makes slow to free
    - `src/errors.ts` and `src/http/`, what HTTP says, without the app: `path.ts` (the route path syntax, and which
      paths hide others), `router.ts` (finding a request's route), `request.ts` (`RequestView`, reading the URL and the
      query), `body.ts` (reading a request's body and its rules), `reply.ts` (`Reply`), `problem.ts` (`HttpError`),
      `encode.ts` (a reply as the status, headers and body to send), `headers.ts`, `stream.ts`, `schema.ts` (`Schema`
      and running one), `params.ts` (path parameter types), `json-value.ts` (a body as its JSON), `client.ts` (`Client`:
      who sent a request, behind trusted proxies too)
    - `src/engine/contract.ts`: `HttpEngine`, `HttpExchange` and `HttpApp`, between the app and a server
    - `src/node/`, the entry `@kiotajs/core/node`: `engine.ts` (`NodeEngine`) and the parts of any engine on a `node:http`
      server: `exchange.ts`, `server.ts` (listening), `connections.ts` (stopping), `send.ts`, `headers.ts`, `body.ts`,
      `message.ts` and `stream.ts`
    - `src/app/`: `log.ts` (`Logger`, `consoleLogger`), `config.ts` (`ConfigKey`, `readConfig`), `address.ts`,
      `stop-signal.ts`, and then:
    - `src/app/request/`, answering one request: `dispatcher.ts` (what an engine calls: finds the route), `source.ts`
      (what a call reads), `call.ts` (`Call`), `headers.ts` (the headers it adds), `chain.ts` (a route's interceptors
      around its handler), `run.ts` (the steps of one request), `exceptions.ts`, `responses.ts` (checking what is sent),
      `etag.ts` (the `etag()` interceptor), `handlers.ts` (the types of handlers, interceptors and hooks), `contract.ts`
      (what a route promises: `RouteInfo`), `service.ts`, `inject.ts`
    - `src/app/routing/`, adding routes: `route-group.ts` (`RouteGroup`, the types of adding a route), `module.ts`
      (`ApplicationSetup`, `Module`), `route.ts` (route and group options), `check-return.ts` (response schemas checked
      at compile time) and `body-problem.ts` (how its error names what is wrong), `check-options.ts` (checking and merging options), `route-builder.ts` (`RouteBuilder`, which the
      app extends and a group is), `table.ts` (the routes added)
    - `src/app/application.ts`: `Application`, a facade over the container, the routes and `lifecycle.ts`, which starts and
      stops it; `application-options.ts`: its options
    - `src/testing/`, the entry `@kiotajs/core/testing`: `testCall`, which needs the core's internals and which
      `@kiotajs/testing` exports. Apps import it from there
    - `src/index.ts` and `src/engine/index.ts`: the entries `@kiotajs/core` and `@kiotajs/core/engine`
  - `test/di/` has one file per container feature, with shared fixtures; `test/app/` has one file per `Application`
    feature, run on `TestEngine` (`fake-engine.ts` records what the app does with it); `test/http/` tests its parts alone,
    and `test/node/` runs `NodeEngine` over real HTTP; `declarations.test.ts` keeps
    internal modules out of the published types and `entry-points.test.ts` keeps the core free of dependencies
- `packages/express/` (`@kiotajs/express`): `ExpressEngine` and the keys of its request and response (`engine.ts`), and
  `middleware()`, which makes Express middleware an interceptor (`middleware.ts`); its tests run over real HTTP, with
  `testClient`. `engineChecks` cover what every engine does, so its own tests cover only what is Express's: errors
  (`errors.test.ts`), the app beside the routes (`express-app.test.ts`), stopping (`server.test.ts`) and so on
- `packages/fastify/` (`@kiotajs/fastify`): `FastifyEngine` (`engine.ts`), with `exchange.ts` (one request and reply) and
  `body.ts` (a body that a plugin decodes); tested the same way
- `packages/testing/` (`@kiotajs/testing`): `testClient`, `testCall`, `testLogger` and the in-memory `TestEngine`; and in
  `engine-checks/`, the entry `@kiotajs/testing/engine`, `engineChecks`: the behaviours every engine must have
- `packages/openapi/` (`@kiotajs/openapi`): `buildOpenApi` (`document.ts`), the `openapi` module (`module.ts`) and
  JSON Schema conversion and components (`schemas.ts`); its tests check each document with
  an OpenAPI 3.1 validator
- `examples/library/`: a complete application, which `docs/` points to. Its tests run against the built packages, as an
  app has them, and it is type-checked and linted with the rest
- `docs/`: the documentation, one page per topic, with the container's pages in `docs/di/`; `test/docs-links.test.ts`
  checks its links, and `test/docs.test.ts` type-checks and runs every example in it and in the README, and
  `test/docs-node.mjs` runs them on plain Node.js (both find them with `test/docs-examples.mjs`);
  `test/recipes.test.ts` checks, on each engine, what the OpenTelemetry recipe needs, since its example isn't run
- `website/`: the documentation website, made by [VitePress](https://vitepress.dev) from the same files in `docs/`.
  `index.md` is its home page. Its sidebar is read from `docs/README.md`, so a new page goes there. Links stay as GitHub
  needs them: `.vitepress/pages.ts` turns them into the website's, and links to code into links to GitHub. It also writes
  each page as Markdown (`/routing.md`) and `llms.txt`, for coding agents. `docs/agents.md` is the guide that they read
  first: update it when a change to the API makes it wrong. `public/` has the logo, which the READMEs show too,
  and the pictures made from it: `social.png`, for a link to the website, and the icon for phones
- `benchmarks/`: `pnpm run bench` times requests through `TestEngine` and lookups in the container, and
  `pnpm run bench:server` measures what a request over HTTP costs each engine, beside its framework alone. Run them
  before and after a change to the request path. They aren't part of CI, whose machines are too noisy.
  `benchmarks/agents/` has the tasks and tests that measure how coding agents do with kiota, and the results
- `.changeset/`: pending changelog entries, for [Changesets](https://github.com/changesets/changesets)
- `.github/workflows/ci.yml` runs on every pull request and push to `main`: typecheck, lint, format and package checks
  once, the tests and the docs examples on plain Node (`test:node`) on Node 22.13, 24 and 26, on Bun
  (`bun --bun run test` locally) and on Deno (`deno run -A ./node_modules/vitest/vitest.mjs run`)
- `.github/workflows/release.yml` keeps a "Version packages" pull request open on `main` and publishes to npm when it is
  merged. The checks and the build run in jobs that can only read; the job that may publish only sends the tarballs they
  made
- `.github/workflows/website.yml` publishes the website to GitHub Pages with each release, so that it describes the
  version on npm. Run it by hand to publish a fix to the docs sooner
- `renovate.json`: dependency updates with [Renovate](https://docs.renovatebot.com), weekly, holding back the versions
  the packages support on purpose (peer ranges, Node, `@types/node`)
- `SECURITY.md`: how to report a vulnerability privately
