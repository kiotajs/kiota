---
'@kiotajs/core': minor
---

`inject(keys, fn)`: a function handler or interceptor that names the services it takes, so `start` checks them as it checks `service()` keys. Each request resolves them from its scope, in order, and passes them before the call (and `next`): `app.get('/products', inject([ProductService], (products, call) => ...))`. Classes and tokens type their argument; the call is typed from the route and the typed return check still applies. A key that is neither registered nor a scope value (the engine's request and response, or one named with `app.declareScopeValue`) fails `start` with "Routes use services that are not registered". A function handler on a route without options also gets its call typed now when it is made by a call such as `inject(...)`.
