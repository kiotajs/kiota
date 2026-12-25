import {
  HttpError,
  Token,
  inject,
  type InterceptorFunction,
} from '@kiotajs/core';
import { Members, type Member } from './members.ts';

/** The member who sent the request. `signedIn` puts it in the request's scope. */
export const CurrentMember = new Token<Member>('CurrentMember');

/** Lets members in, by the token they send as `Authorization: Bearer <token>`. */
export const signedIn: InterceptorFunction = inject(
  [Members],
  (members, call, next) => {
    const header = call.headers.get('authorization') ?? '';
    const token = /^Bearer (\S+)$/i.exec(header)?.[1];
    const member = token === undefined ? undefined : members.byToken(token);
    if (member === undefined) {
      throw new HttpError(401, 'Send the token of a member', {
        headers: { 'www-authenticate': 'Bearer' },
      });
    }
    call.scope.value(CurrentMember, member);
    call.addLogFields({ member: member.id });
    return next.handle(call);
  },
);

/** Lets only librarians in, after `signedIn`. */
export const librarianOnly: InterceptorFunction = inject(
  [CurrentMember],
  (member, call, next) => {
    if (!member.librarian) {
      throw new HttpError(403, 'Only a librarian can do this');
    }
    return next.handle(call);
  },
);
