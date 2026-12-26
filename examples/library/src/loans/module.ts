import { inject, service, type Module } from '@kiotajs/core';
import { z } from 'zod';
import { BookId } from '../books/module.ts';
import { Books } from '../books/books.ts';
import { Clock } from '../clock.ts';
import { Database } from '../database.ts';
import { CurrentMember, signedIn } from '../members/auth.ts';
import { BorrowBook } from './borrow-book.ts';
import { LoanNotFoundError, LoanRefusedError, Loans } from './loans.ts';

const Loan = z
  .object({ id: z.int(), book: z.int(), due: z.iso.datetime() })
  .meta({ id: 'Loan' });

export const loans: Module = (app) => {
  app.container
    .class(Loans, [Database, Books, Clock])
    .class(BorrowBook, [Loans, CurrentMember], { lifetime: 'scoped' });

  app.group(
    '/',
    {
      docs: { tags: ['loans'], security: [{ member: [] }] },
      responses: { 401: {} },
    },
    (group) => {
      group
        .intercept(signedIn)
        .exception(LoanRefusedError, 409)
        .exception(LoanNotFoundError, 404)
        .post(
          '/books/:id/loans',
          {
            params: BookId,
            responses: { 201: Loan, 404: {}, 409: {} },
            docs: { summary: 'Borrow a book for three weeks' },
          },
          service(BorrowBook),
        )
        .get(
          '/loans',
          {
            responses: { 200: z.array(Loan) },
            docs: { summary: 'The books you have' },
          },
          inject([Loans, CurrentMember], (loans, member) => loans.of(member)),
        )
        .delete(
          '/loans/:id',
          {
            params: z.object({ id: z.coerce.number().int() }),
            responses: { 204: {}, 404: {} },
            docs: { summary: 'Return a book' },
          },
          inject([Loans, CurrentMember], (loans, member, { input }) => {
            loans.giveBack(member, input.params.id);
          }),
        );
    },
  );
};
