import { ConfigKey, inject, reply, type Module } from '@kiotajs/core';
import { z } from 'zod';
import { Database } from '../database.ts';
import { CurrentMember, librarianOnly, signedIn } from './auth.ts';
import { Members } from './members.ts';

const MemberSettings = new ConfigKey(
  'MemberSettings',
  z.object({ LIBRARIAN_TOKEN: z.string().min(8) }),
);

const NewMember = z.object({ name: z.string().min(1) });
const AddedMember = z
  .object({ id: z.int(), name: z.string(), token: z.string() })
  .meta({ id: 'AddedMember' });

export const members: Module = (app) => {
  app.config(MemberSettings);
  app.container.class(Members, [Database]);
  app.declareScopeValue(CurrentMember);

  // The first librarian comes from the settings, and adds everyone else.
  app.onStart(() => {
    const { LIBRARIAN_TOKEN } = app.container.get(MemberSettings);
    app.container.get(Members).ensureLibrarian(LIBRARIAN_TOKEN);
  });

  app.post(
    '/members',
    {
      interceptors: [signedIn, librarianOnly],
      body: NewMember,
      responses: { 201: AddedMember },
      docs: { summary: 'Add a member', security: [{ member: [] }] },
    },
    inject([Members], (members, { input }) =>
      reply(201, members.add(input.body.name)),
    ),
  );
};
