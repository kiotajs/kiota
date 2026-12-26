---
'@kiotajs/core': patch
'@kiotajs/express': patch
'@kiotajs/fastify': patch
---

Fix what a review of kiota's performance found:

- A route with a `query` schema reads a query string of thousands of keys in one pass. One of 14 KB took some 50 ms of processor time.
- A `400` for an invalid request lists the first 100 problems at most, as does a `ResponseValidationError`. A 1 MB body of invalid items got an answer of 40 MB. A `ConfigError` still lists every problem.
- Clients that leave while many requests wait for their turn on their connections no longer hold up the server.
- Checking a response against its schema takes less time.
