---
'@kiotajs/core': patch
---

Fixes to the 0.3.0 checks:

- `validateScoped` no longer hides a real failure that comes together with one caused by a stand-in, such as two dispose hooks failing at once, and reports a declared scope value with multi registrations in the `ValidationError` instead of throwing a `RegistrationError`.
- `validateResponses` checks a handler's value inside the interceptor chain, so interceptors see a mismatch thrown from `next.handle`; skips a value returned after the handler answered through `call.response`; and in `'warn'` mode logs a body it can't check (such as one with a `BigInt`) instead of failing the request.
