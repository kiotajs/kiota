---
'@kiotajs/express': minor
---

The Express app `ExpressEngine` creates when given none no longer sends `X-Powered-By`. This changes a default: to send it again, pass your own app (`new ExpressEngine({ app: express().use(express.json()) })`), which is used as it is, or call `engine.app.enable('x-powered-by')`.
