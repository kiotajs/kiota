/** Where an item stands in a `Roster`, to `remove` it by. */
export interface Place<T> {
  readonly item: T;
  before: Place<T> | undefined;
  after: Place<T> | undefined;
}

/**
 * Items that come and go with each request, in the order they were added: a
 * linked list, in place of a `Set`. A `Set` moves its items to a new table
 * as they come and go, and each table it leaves points to the next one. Once
 * V8 has moved one of those to its old space, all that the later ones held,
 * such as whole requests, stays in memory until the next full garbage
 * collection. A place that was removed points to nothing.
 */
export class Roster<T> {
  #first: Place<T> | undefined;
  #last: Place<T> | undefined;

  get isEmpty(): boolean {
    return this.#first === undefined;
  }

  add(item: T): Place<T> {
    const place: Place<T> = { item, before: this.#last, after: undefined };
    if (this.#last === undefined) this.#first = place;
    else this.#last.after = place;
    this.#last = place;
    return place;
  }

  /** Take the item at `place`, one that `add` returned, off the roster. Safe to call more than once. */
  remove(place: Place<T>): void {
    const { before, after } = place;
    if (before === undefined && this.#first !== place) return;
    if (before === undefined) this.#first = after;
    else before.after = after;
    if (after === undefined) this.#last = before;
    else after.before = before;
    place.before = undefined;
    place.after = undefined;
  }

  /** The items there are now, oldest first. */
  toArray(): T[] {
    const items: T[] = [];
    for (let place = this.#first; place; place = place.after) {
      items.push(place.item);
    }
    return items;
  }
}
