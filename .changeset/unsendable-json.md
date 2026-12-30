---
'@kiotajs/testing': patch
---

`testClient` and `TestEngine` reject a request whose `json` is a value JSON can't hold, such as a function passed by mistake. It was sent with no body, so a test could pass for the wrong reason.
