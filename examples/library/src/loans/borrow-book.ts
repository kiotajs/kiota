import { reply, type Call } from '@kiotajs/core';
import type { Member } from '../members/members.ts';
import type { Loans } from './loans.ts';

/**
 * A handler as a class, built for each request with the member who sent it.
 * The others are functions, which suit a handler this short as well.
 */
export class BorrowBook {
  readonly #loans: Loans;
  readonly #member: Member;

  constructor(loans: Loans, member: Member) {
    this.#loans = loans;
    this.#member = member;
  }

  handle({ input }: Call<{ input: { params: { id: number } } }>) {
    return reply(201, this.#loans.borrow(this.#member, input.params.id));
  }
}
