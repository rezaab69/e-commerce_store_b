// Partners' themes under review (P8.4.4; ADR-028). Accepting one changes no store: a person adds the
// source to the platform's repository (`pnpm themes:import`), and a release brings it to stores.
import { Controller, Inject } from '@nestjs/common';
import {
  decideThemeReview,
  getThemeReview,
  listThemeReviews,
  type RouteInput,
  type RouteReplyBody,
  takeThemeReview,
  type ThemeReview,
} from '@sb/contracts';
import {
  appError,
  type Clock,
  encodeTypeId,
  err,
  ID_PREFIXES,
  notFoundError,
  ok,
  type Uuid,
} from '@sb/core';
import type { Queue } from 'bullmq';
import type { z } from 'zod';

import { submissionBody } from '../../modules/themes/index.ts';
import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';
import { ContractInput, CurrentStaff, Endpoint } from '../../runtime/http/endpoint.ts';
import { pageOf } from '../../runtime/http/pagination.ts';
import { AppErrorException } from '../../runtime/http/problem-filter.ts';
import { enqueueJob } from '../../runtime/queue/job.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import { CLOCK } from '../../runtime/tokens.ts';
import { reviewDecisionJob } from '../review-emails.ts';
import { ConsoleChanges } from './console-changes.ts';
import { CONSOLE_EMAIL_QUEUE } from './console.tokens.ts';
import { type ReviewRecord, ThemeReviews } from './theme-reviews.ts';
import { positionOf, uuidOf } from './views.ts';

const OVER = appError('conflict', 'This theme has been decided, or a newer one replaced it.');

function reviewBody(review: ReviewRecord): z.input<typeof ThemeReview> {
  const { assignedTo, organizationId, partner } = review;
  return {
    ...submissionBody(review),
    partner: {
      ...partner,
      organizationId: encodeTypeId(ID_PREFIXES.organization, organizationId),
    },
    assignedTo,
  };
}

@Controller()
export class ThemeReviewsController {
  readonly #reviews: ThemeReviews;
  readonly #changes: ConsoleChanges;
  readonly #emails: Queue;
  readonly #clock: Clock;

  constructor(
    @Inject(ThemeReviews) reviews: ThemeReviews,
    @Inject(ConsoleChanges) changes: ConsoleChanges,
    @Inject(CONSOLE_EMAIL_QUEUE) emails: Queue,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#reviews = reviews;
    this.#changes = changes;
    this.#emails = emails;
    this.#clock = clock;
  }

  @Endpoint(listThemeReviews)
  async list(
    @ContractInput() { query }: RouteInput<typeof listThemeReviews>,
  ): Promise<RouteReplyBody<typeof listThemeReviews, 200>> {
    const { limit, status } = query;
    const sort = `createdAt:${status}`;
    const rows = await this.#reviews.list(status, positionOf(query.cursor, sort), limit + 1);
    const { data, page } = pageOf(rows, limit, sort, ({ createdAt, id }) => [
      createdAt.toISOString(),
      id,
    ]);
    return { data: data.map(reviewBody), page };
  }

  @Endpoint(getThemeReview)
  async get(
    @ContractInput() { params }: RouteInput<typeof getThemeReview>,
  ): Promise<RouteReplyBody<typeof getThemeReview, 200>> {
    const review = await this.#find(params.submissionId);
    const { files, previousVersion, removedFiles } = await this.#reviews.files(review);
    return {
      ...reviewBody(review),
      previousVersion,
      files: [...files],
      removedFiles: [...removedFiles],
    };
  }

  @Endpoint(takeThemeReview)
  async take(
    @ContractInput() { params }: RouteInput<typeof takeThemeReview>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof takeThemeReview, 200>> {
    const review = await this.#find(params.submissionId);
    return this.#change(staff, review, { action: takeThemeReview.audit }, (tx) =>
      this.#reviews.take(tx, review.id, staff.userId, this.#clock.now()),
    );
  }

  @Endpoint(decideThemeReview)
  async decide(
    @ContractInput() { body, params }: RouteInput<typeof decideThemeReview>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof decideThemeReview, 200>> {
    const review = await this.#find(params.submissionId);
    const { outcome, note } = body;
    const decided = await this.#change(
      staff,
      review,
      { action: decideThemeReview.audit, outcome, organizationId: review.organizationId },
      (tx) =>
        this.#reviews.decide(tx, review.id, {
          outcome,
          note,
          staffId: staff.userId,
          now: this.#clock.now(),
        }),
    );
    await enqueueJob(this.#emails, reviewDecisionJob, { kind: 'theme', submissionId: review.id });
    return decided;
  }

  async #find(id: string): Promise<ReviewRecord> {
    const review = await this.#reviews.find(uuidOf('themeSubmission', id, 'Theme'));
    if (review === null) throw new AppErrorException(notFoundError('Theme'));
    return review;
  }

  async #change(
    staff: StaffContext,
    { id, name, version }: ReviewRecord,
    entry: {
      readonly action: string;
      readonly outcome?: string;
      /** Whose audit log shows it too. */
      readonly organizationId?: Uuid;
    },
    work: (tx: ControlTransaction) => Promise<boolean>,
  ): Promise<z.input<typeof ThemeReview>> {
    const { action, organizationId, outcome } = entry;
    await this.#changes.onPlatform(staff, async (tx) =>
      (await work(tx))
        ? ok({
            value: undefined,
            entry: {
              action,
              resourceId: id,
              summary: { name, version, ...(outcome === undefined ? {} : { outcome }) },
              ...(organizationId === undefined ? {} : { organizationId }),
            },
          })
        : err(OVER),
    );
    return reviewBody(await this.#find(encodeTypeId(ID_PREFIXES.themeSubmission, id)));
  }
}
