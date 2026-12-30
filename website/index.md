---
layout: home
hero:
  name: kiota
  text: A typed, agent-ready HTTP framework for Node.js
  tagline: Your services, wired together and scoped to each request. No decorators, no code generation, and no dependencies in the core.
  image:
    src: /logo.svg
    alt: An egg in a nest, for which kiota is the Swahili word
  actions:
    - theme: brand
      text: Create a project
      link: /getting-started
    - theme: alt
      text: How it works
      link: /concepts
    - theme: alt
      text: GitHub
      link: https://github.com/kiotajs/kiota
features:
  - title: A scope for every request
    details: Kiota is Swahili for nest, and each request gets its own. It holds what belongs to that request, such as a transaction or the current user.
    link: /di/resolution
    linkText: Lifetimes and scopes
  - title: Input typed from your schemas
    details: Use Zod, Valibot, ArkType or any Standard Schema library. Handlers get checked, typed values.
    link: /requests
    linkText: Requests
  - title: OpenAPI that can't drift
    details: The OpenAPI 3.1 document is built from the same schemas that check your requests and responses.
    link: /openapi
    linkText: OpenAPI
  - title: Mistakes found at start
    details: The configuration, the container and the routes are checked before the server listens.
    link: /lifecycle
    linkText: Lifecycle
  - title: Express, Fastify or Node.js alone
    details: Pick the server under your application, and keep its middleware and plugins. Your code behaves the same.
    link: /application
    linkText: Creating a server
  - title: Tests without a server
    details: Run the whole application in memory, and swap any service for a fake.
    link: /testing
    linkText: Testing
  - title: Works with coding agents
    details: The docs have a guide for agents, and the types and start checks catch mistakes. In our tests, Claude built 16 working apps out of 16.
    link: /agents
    linkText: Coding agents
  - title: Recipes for common needs
    details: One transaction across services, CORS, file uploads, access logs, monitoring by route, readiness checks and webhooks, ready to copy.
    link: /recipes
    linkText: Recipes
---

## A service, a route and its schema

```ts no-run
import { Application, inject, reply } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';
import { z } from 'zod';

class Books {
  readonly #titles: string[] = [];
  add(title: string): number {
    return this.#titles.push(title);
  }
}

const NewBook = z.object({ title: z.string().min(1) });

const app = new Application(new NodeEngine());
app.container.class(Books);
app.post(
  '/books',
  { body: NewBook },
  inject([Books], (books, { input }) =>
    reply(201, { id: books.add(input.body.title) }),
  ),
);

await app.start({ port: 3000 });
```

A request without a `title` is answered with a `400` that says what is wrong, before the handler runs.

## Install

```sh
npm install @kiotajs/core zod
```

kiota needs Node.js 22.13 or later. It is before 1.0, so a minor release may still change the API: each one says how in
its [changelog](../packages/core/CHANGELOG.md).
