import { Token, type Module } from '@kiotajs/core';

/** The time now. A service that asks for it can be tested on any day. */
export const Clock = new Token<() => Date>('Clock');

export const clock: Module = (app) => {
  app.container.value(Clock, () => new Date());
};
