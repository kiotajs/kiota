import { createHash, randomBytes } from 'node:crypto';
import type { Database } from '../database.ts';

export interface Member {
  readonly id: number;
  readonly name: string;
  readonly librarian: boolean;
}

/** The library's members. Each has a token, of which only the hash is kept. */
export class Members {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Adds a member, and returns the token to give them: it can't be read again. */
  add(name: string): Member & { readonly token: string } {
    const token = randomBytes(24).toString('base64url');
    return { ...this.#insert(name, token, false), token };
  }

  /** Makes sure that the librarian signs in with `token`, and no longer with an earlier one. */
  setLibrarian(token: string): void {
    const changed = this.#db.update(
      'UPDATE members SET token_hash = ? WHERE librarian = 1',
      hash(token),
    );
    if (changed === 0) this.#insert('Librarian', token, true);
  }

  byToken(token: string): Member | undefined {
    const row = this.#db.get(
      'SELECT id, name, librarian FROM members WHERE token_hash = ?',
      hash(token),
    );
    if (row === undefined) return undefined;
    return {
      id: Number(row.id),
      name: String(row.name),
      librarian: row.librarian === 1,
    };
  }

  #insert(name: string, token: string, librarian: boolean): Member {
    const id = this.#db.insert(
      'INSERT INTO members (name, token_hash, librarian) VALUES (?, ?, ?)',
      name,
      hash(token),
      librarian ? 1 : 0,
    );
    return { id, name, librarian };
  }
}

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
