---
'@kiotajs/core': patch
---

With `strictReturns`, a body whose only problem is fields its schema doesn't list now fails with an error that names them first, such as `kiota: the 200 response has a field its schema doesn't list: product.handle`, so it stays readable when TypeScript truncates the types. Other mismatches keep `kiota: the handler returns a body its responses do not document`. The docs mention `noErrorTruncation` for the full details.
