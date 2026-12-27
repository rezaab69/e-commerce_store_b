// What the platform tells everybody who runs a store (P7.9.5; PLT-008): written by its staff in the
// console, shown at the top of the admin for as long as it holds.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';

const AnnouncementId = typeIdSchema('announcement');

export const ANNOUNCEMENT_TONES = ['info', 'warning'] as const;

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u);

const Text = z.strictObject({ title: line(120), body: line(500) });

/** In English, which everybody gets who reads no other language that it is written in. */
export const AnnouncementTexts = z
  .strictObject({ en: Text, fa: Text.nullable().default(null) })
  .meta({ id: 'AnnouncementTexts' });

export type AnnouncementTexts = z.output<typeof AnnouncementTexts>;

const link = z
  .url({ protocol: /^https$/ })
  .max(500)
  .nullable();
const moment = z.iso.datetime();

export const listAnnouncements = defineRoute({
  operationId: 'listAnnouncements',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/announcements',
  summary: 'List the platform’s announcements that hold now',
  description: 'The newest first, warnings before the rest.',
  tags: ['Announcements'],
  permission: 'account',
  query: z.object({ locale: z.string().trim().min(2).max(35).optional() }),
  responses: {
    200: z
      .object({
        data: z.array(
          z.object({
            id: AnnouncementId,
            tone: z.enum(ANNOUNCEMENT_TONES),
            title: z.string(),
            body: z.string(),
            /** BCP 47: of the text, which may not be the reader's language. */
            locale: z.string(),
            url: z.string().nullable(),
          }),
        ),
      })
      .meta({ id: 'AnnouncementList' }),
    401: Problem,
    422: Problem,
  },
});

export const ANNOUNCEMENT_ROUTES = Object.freeze([listAnnouncements] as const);

export const ConsoleAnnouncement = z
  .object({
    id: AnnouncementId,
    tone: z.enum(ANNOUNCEMENT_TONES),
    texts: AnnouncementTexts,
    url: z.string().nullable(),
    startsAt: moment,
    endsAt: moment.nullable().meta({ description: '`null`: until somebody ends it.' }),
    createdBy: z.string().nullable(),
    createdAt: moment,
  })
  .meta({ id: 'ConsoleAnnouncement' });

const announcementParams = z.object({ announcementId: AnnouncementId });
const refusals = { 401: Problem, 403: Problem } as const;

export const listConsoleAnnouncements = defineRoute({
  operationId: 'listConsoleAnnouncements',
  surface: 'platform',
  method: 'GET',
  path: '/platform/v1/announcements',
  summary: 'List the last 50 announcements, the newest first',
  tags: ['Announcements'],
  staff: ['admin', 'support'],
  audit: 'announcement.listed',
  responses: {
    200: z.object({ data: z.array(ConsoleAnnouncement) }).meta({ id: 'ConsoleAnnouncementList' }),
    ...refusals,
  },
});

export const publishAnnouncement = defineRoute({
  operationId: 'publishAnnouncement',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/announcements',
  summary: 'Announce something to everybody who runs a store',
  tags: ['Announcements'],
  staff: ['admin', 'support'],
  audit: 'announcement.published',
  body: z
    .strictObject({
      tone: z.enum(ANNOUNCEMENT_TONES),
      texts: AnnouncementTexts,
      url: link.default(null),
      startsAt: moment.nullable().default(null).meta({ description: '`null`: now.' }),
      endsAt: moment.nullable().default(null),
    })
    .meta({ id: 'PublishAnnouncementRequest' }),
  responses: { 201: ConsoleAnnouncement, ...refusals, 422: Problem },
});

export const endAnnouncement = defineRoute({
  operationId: 'endAnnouncement',
  surface: 'platform',
  method: 'POST',
  path: '/platform/v1/announcements/{announcementId}/end',
  summary: 'End an announcement now',
  tags: ['Announcements'],
  staff: ['admin', 'support'],
  audit: 'announcement.ended',
  params: announcementParams,
  responses: { 200: ConsoleAnnouncement, ...refusals, 404: Problem, 409: Problem },
});

export const CONSOLE_ANNOUNCEMENT_ROUTES = Object.freeze([
  listConsoleAnnouncements,
  publishAnnouncement,
  endAnnouncement,
] as const);
