// Opening the platform by steps (P7.10.2): while people sign up by invitation alone, everybody else
// leaves an address, and the platform's staff invite from the list, the longest waiting first.
import { z } from 'zod';

import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';

/** The feature flag that closes sign-up to everybody who was not invited. */
export const SIGN_UP_BY_INVITATION_FLAG = 'sign_up_by_invitation';

const moment = z.iso.datetime();

export const joinWaitlist = defineRoute({
  operationId: 'joinWaitlist',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/waitlist',
  summary: 'Ask to be invited',
  description:
    'While sign-up is by invitation (`403 forbidden` with the reason `by_invitation`). The answer is the same for an ' +
    'address that is on the list already.',
  tags: ['Sign-up'],
  body: z
    .strictObject({
      email: z.email().max(254),
      locale: z.string().max(35).optional(),
    })
    .meta({ id: 'JoinWaitlistRequest' }),
  responses: { 202: null, 422: Problem, 429: Problem },
});

export const WAITLIST_ROUTES = Object.freeze([joinWaitlist] as const);

const WaitlistEntry = z
  .object({
    email: z.string(),
    locale: z.string(),
    askedAt: moment,
    invitedAt: moment.nullable(),
  })
  .meta({ id: 'WaitlistEntry' });

const refusals = { 401: Problem, 403: Problem } as const;

export const listWaitlist = defineRoute({
  operationId: 'listWaitlist',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/waitlist',
  summary: 'Who waits for an invitation, the longest waiting first',
  tags: ['Waitlist'],
  staff: ['admin', 'support'],
  audit: 'waitlist.listed',
  responses: {
    200: z
      .object({
        /** Whether sign-up is by invitation now. */
        byInvitation: z.boolean(),
        waiting: z.int(),
        invited: z.int(),
        data: z.array(WaitlistEntry).meta({ description: 'The next 100 who wait.' }),
      })
      .meta({ id: 'Waitlist' }),
    ...refusals,
  },
});

export const inviteFromWaitlist = defineRoute({
  operationId: 'inviteFromWaitlist',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/waitlist/invitations',
  summary: 'Invite the next people of the list, or one address',
  description:
    'An address that never asked can be invited too; one that was invited gets the email again.',
  tags: ['Waitlist'],
  staff: ['admin', 'support'],
  audit: 'waitlist.invited',
  body: z
    .union([
      z.strictObject({ next: z.int().min(1).max(500) }),
      z.strictObject({ email: z.email().max(254), locale: z.string().max(35).default('en') }),
    ])
    .meta({ id: 'InviteFromWaitlistRequest' }),
  responses: {
    200: z.object({ invited: z.int() }).meta({ id: 'InviteFromWaitlistResult' }),
    ...refusals,
    422: Problem,
  },
});

export const CONSOLE_WAITLIST_ROUTES = Object.freeze([listWaitlist, inviteFromWaitlist] as const);
