---
'@kiotajs/core': minor
---

`app.onConfigured(hook)` runs as the app starts, once the configuration is read and the container validated, before the routes go to the engine. Use it to set the engine up from configuration, such as Express middleware that must come before the routes: CORS origins from `app.config`, for example, can now be set up inside a module instead of in `main.ts`.
