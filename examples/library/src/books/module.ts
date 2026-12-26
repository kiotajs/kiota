import { etag, inject, reply, type Module } from '@kiotajs/core';
import { z } from 'zod';
import { Database } from '../database.ts';
import { librarianOnly, signedIn } from '../members/auth.ts';
import { BookNotFoundError, Books } from './books.ts';

const NewBook = z.object({
  title: z.string().min(1),
  author: z.string().min(1),
  copies: z.int().min(1).default(1),
});
const Book = NewBook.extend({
  id: z.int(),
  available: z.int().describe('How many copies are not lent'),
}).meta({ id: 'Book' });

/** The `:id` of a book's routes, as a number. */
export const BookId = z.object({ id: z.coerce.number().int() });

export const books: Module = (app) => {
  app.container.class(Books, [Database]);

  app
    // Wherever it is thrown, by the loans too.
    .exception(BookNotFoundError, 404)
    .group('/books', { docs: { tags: ['books'] } }, (group) => {
      group
        // A client that has the answer already gets a 304, until a book changes.
        .intercept(etag())
        .get(
          '/',
          {
            query: z.object({
              q: z.string().default(''),
              limit: z.coerce.number().int().min(1).max(100).default(20),
            }),
            responses: { 200: z.array(Book) },
            docs: { summary: 'Find books by title or author' },
          },
          inject([Books], (books, { input }) =>
            books.search(input.query.q, input.query.limit),
          ),
        )
        .get(
          '/:id',
          { params: BookId, responses: { 200: Book, 404: {} } },
          inject([Books], (books, { input }) => books.get(input.params.id)),
        )
        .post(
          '/',
          {
            interceptors: [signedIn, librarianOnly],
            body: NewBook,
            responses: { 201: Book },
            docs: { summary: 'Add a book', security: [{ member: [] }] },
          },
          inject([Books], (books, { input }) => {
            const book = books.add(input.body);
            return reply(201, book, { location: `/books/${String(book.id)}` });
          }),
        );
    });
};
