---
'@kiotajs/core': minor
---

**Breaking:** a route that documents a success status must answer with one it documents. A handler that returned a plain value (a `200`) where the route documents only `201` used to send every field unchecked. It no longer compiles, and at run time it is a response mismatch, which `onResponseMismatch` handles. Return `reply(201, body)`, or add the status to `responses`. A route with a `default` response is checked against that instead, and sent with its `contentType`. `ResponseValidationError` has the documented statuses as `documented`.

The type error of a handler whose body doesn't fit now names each wrong field, such as `"cart.total: is missing"`, and a body whose fields are all optional is checked too.
