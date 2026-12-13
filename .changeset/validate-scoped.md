---
'@kiotajs/core': minor
---

`start` can check scoped services too. With `new Application(engine, { validateScoped: true })`, it builds each scoped service once in a throwaway scope, disposed right after, with stand-ins for the engine's request and response. Name the keys your interceptors put in each request's scope with `app.declareScopeValue(key)`, so that they get a stand-in too, and an alias to one counts as resolving. A service that reads a stand-in while it is built is skipped. The same check is `container.validate({ scoped: true, scopeValues })`.
