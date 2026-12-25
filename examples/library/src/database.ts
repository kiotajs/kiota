import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { ConfigKey, type Module } from '@kiotajs/core';
import { z } from 'zod';

const DatabaseSettings = new ConfigKey(
  'DatabaseSettings',
  z.object({ DATABASE: z.string().default('library.db') }),
);

export type Row = Record<string, unknown>;

/** A SQLite database. Its calls don't wait, so nothing else runs during a `transaction`. */
export class Database {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS members (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        librarian INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS books (
        id INTEGER PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        copies INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS loans (
        id INTEGER PRIMARY KEY,
        book INTEGER NOT NULL REFERENCES books (id),
        member INTEGER NOT NULL REFERENCES members (id),
        due TEXT NOT NULL,
        returned INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  all(sql: string, ...values: SQLInputValue[]): Row[] {
    return this.#db.prepare(sql).all(...values);
  }

  get(sql: string, ...values: SQLInputValue[]): Row | undefined {
    return this.#db.prepare(sql).get(...values);
  }

  /** Runs an `INSERT`, and returns the new row's id. */
  insert(sql: string, ...values: SQLInputValue[]): number {
    return Number(this.#db.prepare(sql).run(...values).lastInsertRowid);
  }

  /** Runs an `UPDATE`, and returns how many rows it changed. */
  update(sql: string, ...values: SQLInputValue[]): number {
    return Number(this.#db.prepare(sql).run(...values).changes);
  }

  /** Runs `work`, and undoes what it wrote if it throws. */
  transaction<T>(work: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }
}

export const database: Module = (app) => {
  app.config(DatabaseSettings);
  app.container.factory(
    Database,
    [DatabaseSettings],
    ({ DATABASE }) => new Database(DATABASE),
    {
      dispose: (db) => {
        db.close();
      },
    },
  );
};
