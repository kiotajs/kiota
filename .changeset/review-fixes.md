---
'@kiotajs/core': patch
'@kiotajs/express': patch
---

Review fixes for 0.7.0. `ExpressEngine` adds the routes straight to the Express app as it starts listening (not in a router of its own), so middleware added after start sees `OPTIONS` requests again; a path Express can't read still fails before the start hooks run. The docs say where Express error handlers go (`onReady`, or once `start` resolved), and what `checks.responses: 'warn'` costs in production. `prefix` is typed `string` on the app and in modules, since a module installed in a group reads the group's prefix there.
