import type { OpenApiDocument } from '@kiotajs/openapi';
import { testClient, testLogger, type TestClient } from '@kiotajs/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { Clock } from '../src/clock.ts';
import { Database } from '../src/database.ts';
import { Members } from '../src/members/members.ts';

interface Body {
  readonly id: number;
  readonly token: string;
  readonly detail: string;
}

/** Everyone's client uses the same app, each with a token of their own. */
let anyone: TestClient;
let librarian: TestClient;
let ada: TestClient;
let grace: TestClient;
let today: Date;
const log = testLogger();

const as = (token: string) =>
  anyone.with({ headers: { authorization: `Bearer ${token}` } });

async function join(name: string): Promise<TestClient> {
  const response = await librarian.post('/members', { json: { name } });
  return as((await response.json<Body>()).token);
}

beforeEach(async () => {
  log.clear();
  today = new Date('2026-12-01T09:00:00Z');
  const app = createApp({
    config: { DATABASE: ':memory:', LIBRARIAN_TOKEN: 'open-sesame' },
    log,
  });
  app.container.value(Clock, () => new Date(today), { override: true });
  anyone = await testClient(app);
  librarian = as('open-sesame');
  ada = await join('Ada');
  grace = await join('Grace');
  await librarian.post('/books', {
    json: { title: 'Dune', author: 'Frank Herbert' },
  });
  await librarian.post('/books', {
    json: { title: 'Kindred', author: 'Octavia Butler', copies: 2 },
  });
});

afterEach(() => anyone.close());

describe('books', () => {
  it('are found by title or author, by anyone', async () => {
    const found = await anyone.get('/books?q=butler');
    expect(await found.json()).toEqual([
      {
        id: 2,
        title: 'Kindred',
        author: 'Octavia Butler',
        copies: 2,
        available: 2,
      },
    ]);
    expect((await anyone.get('/books?limit=0')).status).toBe(400);
    expect((await anyone.get('/books/9')).status).toBe(404);
  });

  it('are added by a librarian only', async () => {
    const json = { title: 'Emma', author: 'Jane Austen' };
    expect((await anyone.post('/books', { json })).status).toBe(401);
    expect((await ada.post('/books', { json })).status).toBe(403);
    const added = await librarian.post('/books', { json });
    expect(added.status).toBe(201);
    expect(added.headers.get('location')).toBe('/books/3');
  });

  it('are not sent again to a client that has them, until one is lent', async () => {
    const first = await anyone.get('/books/1');
    const tag = first.headers.get('etag') ?? '';
    const again = () =>
      anyone.get('/books/1', { headers: { 'if-none-match': tag } });
    expect((await again()).status).toBe(304);

    await ada.post('/books/1/loans');
    const lent = await again();
    expect(lent.status).toBe(200);
    expect(await lent.json()).toMatchObject({ id: 1, available: 0 });
  });
});

describe('loans', () => {
  it('last three weeks, and end when the book is returned', async () => {
    const borrowed = await ada.post('/books/1/loans');
    expect(borrowed.status).toBe(201);
    const loan = await borrowed.json<Body>();
    expect(loan).toEqual({ id: 1, book: 1, due: '2026-12-22T09:00:00.000Z' });
    expect(await (await ada.get('/loans')).json()).toEqual([loan]);

    // It isn't Grace's to return.
    expect((await grace.delete('/loans/1')).status).toBe(404);
    expect((await ada.delete('/loans/1')).status).toBe(204);
    expect(await (await ada.get('/loans')).json()).toEqual([]);
  });

  it.each([
    ['every copy is lent', '/books/1/loans', 'Every copy of Dune is lent'],
    ['they have the book', '/books/2/loans', 'You already have Kindred'],
  ])('are refused when %s', async (_when, path, detail) => {
    await ada.post('/books/1/loans');
    await grace.post('/books/2/loans');
    const refused = await grace.post(path);
    expect(refused.status).toBe(409);
    expect((await refused.json<Body>()).detail).toBe(detail);
  });

  it('are refused to a member with an overdue book', async () => {
    await ada.post('/books/1/loans');
    today = new Date('2027-01-01T09:00:00Z');
    const refused = await ada.post('/books/2/loans');
    expect((await refused.json<Body>()).detail).toBe(
      'Return your overdue books first',
    );
  });
});

it('describes itself at /openapi.json', async () => {
  const response = await anyone.get('/openapi.json');
  const document = await response.json<OpenApiDocument>();
  expect(Object.keys(document.paths).sort()).toEqual([
    '/books',
    '/books/{id}',
    '/books/{id}/loans',
    '/loans',
    '/loans/{id}',
    '/members',
  ]);
  expect(log.lines('warn')).toEqual([]);
});

it('logs each request with its route and member', async () => {
  await ada.get('/loans');
  const line = log.entries.at(-1);
  expect(line?.message).toBe('GET /loans');
  expect(line?.fields).toMatchObject({ status: 200, member: 2 });
});

describe('the librarian', () => {
  it('no longer signs in with an earlier token', () => {
    const db = new Database(':memory:');
    const members = new Members(db);
    members.setLibrarian('old-secret');
    members.setLibrarian('new-secret');
    expect(members.byToken('old-secret')).toBeUndefined();
    expect(members.byToken('new-secret')?.librarian).toBe(true);
    db.close();
  });
});
