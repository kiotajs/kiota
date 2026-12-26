import { Application, type ApplicationOptions } from '@kiotajs/core';
import { NodeEngine } from '@kiotajs/core/node';
import { openapi } from '@kiotajs/openapi';
import { books } from './books/module.ts';
import { clock } from './clock.ts';
import { database } from './database.ts';
import { loans } from './loans/module.ts';
import { members } from './members/module.ts';

/** The application, not started, so that `main.ts` and the tests each start it their own way. */
export function createApp(
  options?: ApplicationOptions,
): Application<NodeEngine> {
  return (
    new Application(new NodeEngine(), options)
      // One line for each request, by the path of its route, so that every
      // book's requests count as one.
      .onResponse(({ method, route, log }, { status, duration }) => {
        log.info({ status, duration }, `${method} ${route?.path ?? '(none)'}`);
      })
      .install(clock)
      .install(database)
      .install(members)
      .install(books)
      .install(loans)
      .install(
        openapi({
          info: { title: 'Library', version: '1.0.0' },
          document: {
            components: {
              securitySchemes: { member: { type: 'http', scheme: 'bearer' } },
            },
          },
        }),
      )
  );
}
