---
'@kiotajs/core': minor
---

`declareScopeValue` is on groups too, and counts only where it is called. Declared in a group, or by a module installed in one, a value is provided for that group's routes. `start` now refuses a route or an interceptor elsewhere that needs it, itself or through the services it names, instead of letting it fail on every request. An app that declares a value inside a group and uses it outside must declare it on the app, or move the route into the group.
