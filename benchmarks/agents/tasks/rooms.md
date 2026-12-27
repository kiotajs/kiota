Build a room booking API. `createApp(options?: ApplicationOptions)`.

- `POST /rooms` takes `{ name, capacity, tags?, accessCode }`: a non-empty name, a whole capacity of at least 1, a list of strings (default empty) and a non-empty string. Answers `201` with `{ id, name, capacity, tags }` (ids are numbers from 1) and a `Location` header such as `/rooms/1`. The access code is stored, but is never in any response. A name that is taken answers `409`.
- `GET /rooms` lists the rooms, each as above. `?minCapacity=10` keeps those with at least that capacity (a whole number, at least 1), and `?tag=a&tag=b` those that have every given tag. One `tag` works too.
- `GET /rooms/:id` answers one room, or `404`.
- `POST /rooms/:id/bookings` takes `{ from, to }`, ISO 8601 date-times in UTC, and answers `201` with `{ id, roomId, from, to }`. `to` must be after `from`, or it answers `400`. A booking that overlaps another of the same room answers `409`; one that begins exactly as another ends doesn't overlap. An unknown room is a `404`.
- `DELETE /rooms/:id/bookings/:bookingId` answers `204`, or `404`.
- Input that is wrong in any way, ids included, answers `400`, with an `errors` list that says what is wrong.
- `GET /openapi.json` serves an OpenAPI 3.1 document that describes all these routes, with their inputs and every status they answer, the `404`s and `409`s included.
