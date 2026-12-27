/** What is read and written, on the database itself or in a transaction. */
export interface Store {
  get<T>(table: string, id: string): Promise<T | undefined>;
  put(table: string, id: string, row: unknown): Promise<void>;
}

export interface Db extends Store {
  /** Runs `work` in a transaction: commits when it resolves, and rolls back when it rejects. */
  transaction<T>(work: (tx: Store) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

/** A database in memory. `log` says what it was asked to do. */
export class MemoryDb implements Db {
  readonly log: string[] = [];
  readonly #rows = new Map<string, string>();
  #last: Promise<unknown> = Promise.resolve();
  #closed = false;

  constructor(stock: Record<string, number>) {
    for (const [sku, quantity] of Object.entries(stock)) {
      this.#rows.set(`stock/${sku}`, JSON.stringify({ sku, quantity }));
    }
  }

  async get<T>(table: string, id: string): Promise<T | undefined> {
    this.#check();
    await tick();
    return parse<T>(this.#rows.get(`${table}/${id}`));
  }

  async put(table: string, id: string, row: unknown): Promise<void> {
    this.#check();
    await tick();
    this.log.push(`db put ${table}/${id}`);
    this.#rows.set(`${table}/${id}`, JSON.stringify(row));
  }

  /** One transaction runs at a time. */
  transaction<T>(work: (tx: Store) => Promise<T>): Promise<T> {
    this.#check();
    const run = this.#last.then(() => this.#run(work));
    this.#last = run.catch(() => undefined);
    return run;
  }

  async #run<T>(work: (tx: Store) => Promise<T>): Promise<T> {
    this.log.push('begin');
    const written = new Map<string, string>();
    let open = true;
    const check = () => {
      this.#check();
      if (!open) throw new Error('The transaction has ended');
    };
    const tx: Store = {
      get: async <R>(table: string, id: string) => {
        check();
        await tick();
        const key = `${table}/${id}`;
        return parse<R>(written.get(key) ?? this.#rows.get(key));
      },
      put: async (table, id, row) => {
        check();
        await tick();
        this.log.push(`tx put ${table}/${id}`);
        written.set(`${table}/${id}`, JSON.stringify(row));
      },
    };
    try {
      const result = await work(tx);
      for (const [key, row] of written) this.#rows.set(key, row);
      this.log.push('commit');
      return result;
    } catch (error) {
      this.log.push('rollback');
      throw error;
    } finally {
      open = false;
    }
  }

  async close(): Promise<void> {
    this.#check();
    this.#closed = true;
    this.log.push('close');
  }

  #check(): void {
    if (this.#closed) throw new Error('The database is closed');
  }
}

function parse<T>(row: string | undefined): T | undefined {
  return row === undefined ? undefined : (JSON.parse(row) as T);
}
