---
'@kiotajs/core': minor
'@kiotajs/openapi': minor
---

`group.install(module)`: a module installed in a group puts its routes and interceptors in the group (its prefix, documentation and interceptors), while its services, configuration, hooks and exception handlers stay the app's. `RoutesOf` takes the engine as a fourth type parameter, for `install`.

**Breaking (@kiotajs/openapi):** the `intercept` option is removed. Install the module in a group instead, `admin.intercept(requireStaff).install(openapi({ info }))`: its route then sits under the group's prefix and behind its interceptors, and the document describes the group's routes unless `prefix` says otherwise.
