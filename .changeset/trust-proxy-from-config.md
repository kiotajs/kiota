---
'@kiotajs/core': minor
---

The `trustProxy` option also takes a function of the container, so that the list can come from `app.config`: `trustProxy: (container) => container.get(ProxySettings).TRUSTED_PROXIES`. It runs once as the app starts, after the settings are read and before the start hooks; a list that isn't valid fails `start`.
