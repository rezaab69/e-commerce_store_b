// Announcements (P7.9.5): what everybody reads in the admin, and what the staff write in the console.
import { Controller, Inject } from '@nestjs/common';
import {
  type ConsoleAnnouncement,
  endAnnouncement,
  listAnnouncements,
  listConsoleAnnouncements,
  publishAnnouncement,
  type RouteInput,
  type RouteReplyBody,
} from '@sb/contracts';
import {
  appError,
  type Clock,
  encodeTypeId,
  err,
  ID_PREFIXES,
  type IdGenerator,
  notFoundError,
  ok,
  type Uuid,
  validationError,
} from '@sb/core';
import type { z } from 'zod';

import { ContractInput, CurrentStaff, Endpoint } from '../../runtime/http/endpoint.ts';
import { AppErrorException } from '../../runtime/http/problem-filter.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import { CLOCK, ID_GENERATOR } from '../../runtime/tokens.ts';
import { type AnnouncementRecord, Announcements, announcementText } from '../announcements.ts';
import { ConsoleChanges } from './console-changes.ts';
import { moment, uuidOf } from './views.ts';

type AnnouncementBody = z.input<typeof ConsoleAnnouncement>;

/** Verified boundary: the column holds a UUID. */
const publicId = (id: string): string => encodeTypeId(ID_PREFIXES.announcement, id as Uuid);

const bodyOf = (announcement: AnnouncementRecord): AnnouncementBody => ({
  ...announcement,
  id: publicId(announcement.id),
  startsAt: announcement.startsAt.toISOString(),
  endsAt: moment(announcement.endsAt),
  createdAt: announcement.createdAt.toISOString(),
});

@Controller()
export class AnnouncementsController {
  readonly #announcements: Announcements;
  readonly #changes: ConsoleChanges;
  readonly #ids: IdGenerator;
  readonly #clock: Clock;

  constructor(
    @Inject(Announcements) announcements: Announcements,
    @Inject(ConsoleChanges) changes: ConsoleChanges,
    @Inject(ID_GENERATOR) ids: IdGenerator,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#announcements = announcements;
    this.#changes = changes;
    this.#ids = ids;
    this.#clock = clock;
  }

  @Endpoint(listAnnouncements)
  async current(
    @ContractInput() { query }: RouteInput<typeof listAnnouncements>,
  ): Promise<RouteReplyBody<typeof listAnnouncements, 200>> {
    const current = await this.#announcements.current(this.#clock.now());
    return {
      data: current.map(({ id, texts, tone, url }) => ({
        id: publicId(id),
        tone,
        url,
        ...announcementText(texts, query.locale),
      })),
    };
  }

  @Endpoint(listConsoleAnnouncements)
  async list(): Promise<RouteReplyBody<typeof listConsoleAnnouncements, 200>> {
    return { data: (await this.#announcements.list()).map(bodyOf) };
  }

  @Endpoint(publishAnnouncement)
  async publish(
    @ContractInput() { body }: RouteInput<typeof publishAnnouncement>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof publishAnnouncement, 201>> {
    const now = this.#clock.now();
    const startsAt = body.startsAt === null ? now : new Date(body.startsAt);
    const endsAt = body.endsAt === null ? null : new Date(body.endsAt);
    if (endsAt !== null && (endsAt <= startsAt || endsAt <= now)) {
      throw new AppErrorException(
        validationError([
          { path: 'endsAt', code: 'not_future', message: 'It has to end after it begins.' },
        ]),
      );
    }
    const id = this.#ids.next();
    await this.#changes.onPlatform(staff, async (tx) => {
      await this.#announcements.publish(tx, {
        id,
        tone: body.tone,
        texts: body.texts,
        url: body.url,
        startsAt,
        endsAt,
        createdBy: staff.userId,
        createdAt: now,
      });
      return ok({
        value: undefined,
        entry: {
          action: publishAnnouncement.audit,
          resourceId: id,
          summary: { tone: body.tone, title: body.texts.en.title },
        },
      });
    });
    return this.#body(id);
  }

  @Endpoint(endAnnouncement)
  async end(
    @ContractInput() { params }: RouteInput<typeof endAnnouncement>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof endAnnouncement, 200>> {
    const id = uuidOf('announcement', params.announcementId, 'Announcement');
    await this.#body(id);
    await this.#changes.onPlatform(staff, async (tx) =>
      (await this.#announcements.end(tx, id, this.#clock.now()))
        ? ok({ value: undefined, entry: { action: endAnnouncement.audit, resourceId: id } })
        : err(appError('conflict', 'The announcement has ended already.')),
    );
    return this.#body(id);
  }

  async #body(id: Uuid): Promise<AnnouncementBody> {
    const announcement = await this.#announcements.find(id);
    if (announcement === null) throw new AppErrorException(notFoundError('Announcement'));
    return bodyOf(announcement);
  }
}
