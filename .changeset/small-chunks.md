---
'@kiotajs/core': patch
---

A request body that comes in very small chunks takes memory for its size only: one of 1 MiB, sent a byte at a time, held about 190 MB while it was read. Reading a body on `NodeEngine`, and on the other engines when no parser of theirs did, takes a little less processor time too.
