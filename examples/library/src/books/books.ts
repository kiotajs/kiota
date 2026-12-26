import type { Database, Row } from '../database.ts';

export interface NewBook {
  readonly title: string;
  readonly author: string;
  readonly copies: number;
}

export interface Book extends NewBook {
  readonly id: number;
  /** How many of its copies are not lent. */
  readonly available: number;
}

export class BookNotFoundError extends Error {
  constructor(id: number) {
    super(`There is no book ${String(id)}`);
  }
}

const select = `
  SELECT *, copies - (
    SELECT COUNT(*) FROM loans WHERE book = books.id AND NOT returned
  ) AS available
  FROM books`;

export class Books {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  add(book: NewBook): Book {
    const id = this.#db.insert(
      'INSERT INTO books (title, author, copies) VALUES (?, ?, ?)',
      book.title,
      book.author,
      book.copies,
    );
    return { ...book, id, available: book.copies };
  }

  get(id: number): Book {
    const row = this.#db.get(`${select} WHERE id = ?`, id);
    if (row === undefined) throw new BookNotFoundError(id);
    return toBook(row);
  }

  /** The books whose title or author has `text` in it, by title. */
  search(text: string, limit: number): Book[] {
    return this.#db
      .all(
        `${select} WHERE instr(lower(title || ' ' || author), lower(?))
         ORDER BY title LIMIT ?`,
        text,
        limit,
      )
      .map(toBook);
  }
}

function toBook(row: Row): Book {
  return {
    id: Number(row.id),
    title: String(row.title),
    author: String(row.author),
    copies: Number(row.copies),
    available: Number(row.available),
  };
}
