---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/openapi': minor
'@kiotajs/testing': minor
---

What a route declares is now what it does, and the server and shutdown are yours to control.

**Breaking:**

- A body is always sent through the schema its route's `responses` give for the status, so fields a `z.object` doesn't list no longer go out. A mismatch fails the request with `ResponseValidationError` by default (`onResponseMismatch: 'throw'`, which replaces the app's `responses` option); `'warn'` logs it and sends the body as it is. `'off'` is gone: leave a status's schema out to skip the check. The type `ResponseValidation` is now `ResponseMismatch`.
- What an interceptor sends in place of the handler's value is checked too.
- The `contentType` a response declares is sent. A JSON body with a declared error status is sent as `application/problem+json`, as it was documented, and OpenAPI documents a string as `text/plain`, as it was sent.
- `stop` waits 10 seconds for requests in flight, not for ever. Set `stopTimeout`, or `Infinity` for no limit.
- A function schema refuses a value by throwing the new `ValidationError` (or an `HttpError`). Any other error it throws is a `500`, not a `400` that shows its message. Configuration schemas may still throw any error.
- A request body whose type isn't JSON, and that no middleware parsed, is answered with a `415`, not a `400`. Types that end in `+json` are parsed.
- `TestEngine` and `testCall` give handlers the JSON form of `body`, as a server would: a `Date` arrives as a string. `engineChecks` has two more checks.

**Added:**

- `app.stopSignal`, and `StopSignal` in the container: a signal that aborts as the app stops, to end streams and long polls.
- `ExpressEngine`: `createServer` (HTTPS, timeouts), `bodyLimit`, and `engine.server` while it listens. The address `start` gives says `https` for an HTTPS server.
- `toList`, for a query parameter that may be given once or more.
- `isJsonType` in `@kiotajs/core/engine`.
