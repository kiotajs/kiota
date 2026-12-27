Build a service that receives webhooks and streams them to browsers. `createApp(options?: ApplicationOptions)`.

- The settings come from kiota's configuration (`process.env`, or the `config` option in tests). `WEBHOOK_SECRET` is required, with at least 8 characters: without it, the application must refuse to start.
- `POST /webhooks` takes a JSON body `{ id, type, data }`: two non-empty strings, and anything. The `x-signature` header must be the HMAC-SHA256 of the exact bytes of the body, with the secret, in hex. A missing or wrong signature answers `401`, whatever the body is. A body that is signed but wrong answers `400`. It answers `202` with `{ accepted: true }`, and `{ accepted: false }` for an `id` that it has already accepted, which is not sent to anyone again.
- Webhook bodies may be up to 5 MB. Every other route keeps kiota's default limit.
- `GET /events` is a stream of server-sent events (`text/event-stream`). It starts with a comment line, `: connected`, and then each webhook accepted from then on is an event: an `id:` line, an `event:` line with its type and a `data:` line with its data as JSON. `?type=a&type=b` keeps only those types. One `type` works too.
- `GET /stats` answers `{ accepted, listeners }`: how many webhooks were accepted, and how many clients are listening now. A client that goes away stops counting.
- `GET /ready` answers `200` with `{ ready: true }` while the application runs.
- When the application stops, open event streams end by themselves, at once: `stop` doesn't wait for its timeout, however many clients are listening, and the clients see the stream end normally, not a broken connection.
