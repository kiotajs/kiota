import type { Books } from '../books/books.ts';
import type { Database, Row } from '../database.ts';
import type { Member } from '../members/members.ts';

const loanDays = 21;

export interface Loan {
  readonly id: number;
  readonly book: number;
  readonly due: Date;
}

/** A loan that the library's rules don't allow now. */
export class LoanRefusedError extends Error {}

export class LoanNotFoundError extends Error {
  constructor(id: number) {
    super(`You have no loan ${String(id)}`);
  }
}

/** Lends books, and takes them back. It knows nothing of HTTP. */
export class Loans {
  readonly #db: Database;
  readonly #books: Books;
  readonly #now: () => Date;

  constructor(db: Database, books: Books, now: () => Date) {
    this.#db = db;
    this.#books = books;
    this.#now = now;
  }

  borrow(member: Member, bookId: number): Loan {
    return this.#db.transaction(() => {
      const book = this.#books.get(bookId);
      const loans = this.of(member);
      if (loans.some(({ due }) => due < this.#now())) {
        throw new LoanRefusedError('Return your overdue books first');
      }
      if (loans.some((loan) => loan.book === book.id)) {
        throw new LoanRefusedError(`You already have ${book.title}`);
      }
      if (book.available === 0) {
        throw new LoanRefusedError(`Every copy of ${book.title} is lent`);
      }
      const due = this.#now();
      due.setUTCDate(due.getUTCDate() + loanDays);
      const id = this.#db.insert(
        'INSERT INTO loans (book, member, due) VALUES (?, ?, ?)',
        book.id,
        member.id,
        due.toISOString(),
      );
      return { id, book: book.id, due };
    });
  }

  giveBack(member: Member, id: number): void {
    const changed = this.#db.update(
      'UPDATE loans SET returned = 1 WHERE id = ? AND member = ? AND NOT returned',
      id,
      member.id,
    );
    if (changed === 0) throw new LoanNotFoundError(id);
  }

  /** What a member has to return, the first due first. */
  of(member: Member): Loan[] {
    return this.#db
      .all(
        'SELECT id, book, due FROM loans WHERE member = ? AND NOT returned ORDER BY due',
        member.id,
      )
      .map(toLoan);
  }
}

function toLoan(row: Row): Loan {
  return {
    id: Number(row.id),
    book: Number(row.book),
    due: new Date(String(row.due)),
  };
}
