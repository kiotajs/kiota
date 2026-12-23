---
'@kiotajs/core': minor
'@kiotajs/express': minor
'@kiotajs/openapi': minor
'@kiotajs/testing': minor
---

**Breaking:** clearer names. What they do is unchanged, and the old names are gone.

| Before                                                          | Now                                                             |
| --------------------------------------------------------------- | --------------------------------------------------------------- |
| `new Application(engine, { checks: { scoped } })`               | `new Application(engine, { buildScoped })`                      |
| `container.build({ scoped, scopeValues })`                      | `container.build({ buildScoped, scopeKeys })`                   |
| `app.onStop`                                                    | `app.onStopped`                                                 |
| a route's `intercept` option                                    | `interceptors`                                                  |
| `call.rawBody()`                                                | `call.readRawBody()`                                            |
| `responded`                                                     | `respondsItself`                                                |
| `ContainerEvent.ms`                                             | `ContainerEvent.duration`                                       |
| `RequestHandler`                                                | `Handler`                                                       |
| `ResponseDoc`                                                   | `ResponseSpec`                                                  |
| `RouteInput`                                                    | `RouteInputSchemas`                                             |
| `ConfigOptions`                                                 | `ConfigKeyOptions`                                              |
| `EngineAddress`                                                 | `ApplicationAddress`                                            |
| `HttpEngine.request`, `HttpEngine.response`                     | `requestKey`, `responseKey`                                     |
| `ConformanceRequest`, `ConformanceResponse`, `ConformanceError` | `EngineCheckRequest`, `EngineCheckResponse`, `EngineCheckError` |
| `TestRequestInit`                                               | `TestClientRequestInit`                                         |

The type `ApplicationChecks` is gone with `checks`. The `intercept` methods of apps, groups and interceptors keep their name.
