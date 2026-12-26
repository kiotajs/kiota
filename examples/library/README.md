# Library

A complete kiota application: a library that lends books. It runs on Node.js alone, keeps its data in SQLite, and is laid
out as a larger application would be, with a folder for each feature.

```sh
pnpm install && pnpm run build # in the repository's root
cd examples/library
LIBRARIAN_TOKEN=open-sesame pnpm start
```

It needs Node.js 22.18 or later, which runs TypeScript as it is. In another terminal:

```sh
# A librarian adds a book, and a member. The answer has the member's token.
curl localhost:3000/books -H 'authorization: Bearer open-sesame' \
  -H 'content-type: application/json' -d '{ "title": "Dune", "author": "Frank Herbert" }'
curl localhost:3000/members -H 'authorization: Bearer open-sesame' \
  -H 'content-type: application/json' -d '{ "name": "Ada" }'

# The member borrows the book.
curl -X POST localhost:3000/books/1/loans -H 'authorization: Bearer <token>'
```

`/openapi.json` describes every route. `pnpm test` runs the tests, which send real requests to the application with a
database in memory.

## Where to look

| File                                           | What it shows                                                                                                                                                                                                                                               |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`src/main.ts`](src/main.ts)                   | Starting, and stopping on a signal.                                                                                                                                                                                                                         |
| [`src/app.ts`](src/app.ts)                     | The application, made of [modules](../../docs/modules.md), with a line in the [log](../../docs/logging.md) for each request and an [OpenAPI](../../docs/openapi.md) document.                                                                               |
| [`src/database.ts`](src/database.ts)           | A service that takes its [configuration](../../docs/configuration.md), and is [closed](../../docs/di/disposal.md) as the application stops.                                                                                                                 |
| [`src/members/auth.ts`](src/members/auth.ts)   | [Interceptors](../../docs/interceptors.md) that find who sent a request, and put them in its [scope](../../docs/di/resolution.md#scopes).                                                                                                                   |
| [`src/books/module.ts`](src/books/module.ts)   | Routes with [schemas](../../docs/requests.md#declare-the-input) for what they take and send, a [`304`](../../docs/responses.md#answer-304-when-nothing-changed) when nothing changed, and an error of the feature's own as a [`404`](../../docs/errors.md). |
| [`src/loans/loans.ts`](src/loans/loans.ts)     | The rules, in a plain class that knows nothing of HTTP, in one transaction.                                                                                                                                                                                 |
| [`src/loans/module.ts`](src/loans/module.ts)   | A [group](../../docs/routing.md) with an interceptor and errors of its own, with [functions](../../docs/handlers.md#functions-with-inject) and [a class](src/loans/borrow-book.ts) as handlers.                                                             |
| [`test/library.test.ts`](test/library.test.ts) | [Tests](../../docs/testing.md) of the whole application, on a day of their choosing.                                                                                                                                                                        |
