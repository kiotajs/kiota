Build the checkout of a shop. `src/db.ts` is given: don't change it. `createApp(db: Db, options?: ApplicationOptions)`.

- `CartService`, `StockService` and `OrderService`, each a class in a file of its own, do the reading and writing, and get what they read and write through in their constructor. No method of theirs takes a transaction or a database as an argument, and they know nothing of HTTP.
- `POST /carts/:cart/lines` takes `{ sku, quantity }` (a whole number, at least 1), adds the line to the cart, which begins with its first line, and answers `201` with `{ cart, lines: [{ sku, quantity }] }`. An unknown sku is a `404`, and a cart that is checked out a `409`.
- `POST /carts/:cart/checkout` closes the cart, takes each line from the stock and creates the order, and answers `201` with `{ order, cart, lines }`, where `order` is a string id. All of it happens in one database transaction, which uses all three services. If the stock doesn't have enough of any line, it answers `409`, and nothing is changed. An unknown cart is a `404`, and one already checked out a `409`.
- `GET /orders/:order` answers the order as checkout did, or `404`.
- `GET /stock/:sku` answers `{ sku, quantity }`, or `404`.
- Every write of a request happens in a transaction. A request that only reads doesn't open one.
- The application closes the database with `db.close()` when it stops, after the last request.
