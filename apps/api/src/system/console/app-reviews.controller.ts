// Partners' apps under review (P8.5.2; ADR-029). Accepting one lists it at once; the partner hears
// of each decision by email, after it is kept.
import { Controller, Inject } from '@nestjs/common';
import {
  type AppReview,
  decideAppReview,
  getAppReview,
  listAppReviews,
  type RouteInput,
  type RouteReplyBody,
  takeAppReview,
  takeDownApp,
} from '@sb/contracts';
import { appError, type Clock, encodeTypeId, err, ID_PREFIXES, notFoundError, ok } from '@sb/core';
import type { Queue } from 'bullmq';
import type { z } from 'zod';

import { listingBody } from '../../modules/apps/index.ts';
import type { ControlTransaction } from '../../runtime/database/control-transaction.ts';
import { ContractInput, CurrentStaff, Endpoint } from '../../runtime/http/endpoint.ts';
import { pageOf } from '../../runtime/http/pagination.ts';
import { AppErrorException } from '../../runtime/http/problem-filter.ts';
import { enqueueJob } from '../../runtime/queue/job.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import { CLOCK } from '../../runtime/tokens.ts';
import { reviewDecisionJob } from '../review-emails.ts';
import { type AppReviewRecord, AppReviews } from './app-reviews.ts';
import { ConsoleChanges } from './console-changes.ts';
import { CONSOLE_EMAIL_QUEUE } from './console.tokens.ts';
import { positionOf, uuidOf } from './views.ts';

const OVER = appError('conflict', 'This app has been decided, replaced or taken back.');
const NOT_LISTED = appError('conflict', 'This is not what the marketplace shows.');

const reviewBody = ({
  assignedTo,
  listing,
  partner,
}: AppReviewRecord): z.input<typeof AppReview> => ({
  ...listingBody(listing),
  partner: {
    ...partner,
    organizationId: encodeTypeId(ID_PREFIXES.organization, listing.organizationId),
  },
  assignedTo,
});

@Controller()
export class AppReviewsController {
  readonly #reviews: AppReviews;
  readonly #changes: ConsoleChanges;
  readonly #emails: Queue;
  readonly #clock: Clock;

  constructor(
    @Inject(AppReviews) reviews: AppReviews,
    @Inject(ConsoleChanges) changes: ConsoleChanges,
    @Inject(CONSOLE_EMAIL_QUEUE) emails: Queue,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#reviews = reviews;
    this.#changes = changes;
    this.#emails = emails;
    this.#clock = clock;
  }

  @Endpoint(listAppReviews)
  async list(
    @ContractInput() { query }: RouteInput<typeof listAppReviews>,
  ): Promise<RouteReplyBody<typeof listAppReviews, 200>> {
    const { limit, status } = query;
    const sort = `createdAt:${status}`;
    const rows = await this.#reviews.list(status, positionOf(query.cursor, sort), limit + 1);
    const { data, page } = pageOf(rows, limit, sort, ({ listing }) => [
      listing.createdAt.toISOString(),
      listing.id,
    ]);
    return { data: data.map(reviewBody), page };
  }

  @Endpoint(getAppReview)
  async get(
    @ContractInput() { params }: RouteInput<typeof getAppReview>,
  ): Promise<RouteReplyBody<typeof getAppReview, 200>> {
    const review = await this.#find(params.submissionId);
    const listed = await this.#reviews.listed(review.listing.appId);
    return {
      ...reviewBody(review),
      listed: listed === null || listed.id === review.listing.id ? null : listingBody(listed),
    };
  }

  @Endpoint(takeAppReview)
  async take(
    @ContractInput() { params }: RouteInput<typeof takeAppReview>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof takeAppReview, 200>> {
    const review = await this.#find(params.submissionId);
    return this.#change(staff, review, { action: takeAppReview.audit, refusal: OVER }, (tx) =>
      this.#reviews.take(tx, review.listing.id, staff.userId, this.#clock.now()),
    );
  }

  @Endpoint(decideAppReview)
  async decide(
    @ContractInput() { body, params }: RouteInput<typeof decideAppReview>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof decideAppReview, 200>> {
    const review = await this.#find(params.submissionId);
    const { note, outcome } = body;
    const decided = await this.#change(
      staff,
      review,
      { action: decideAppReview.audit, refusal: OVER, summary: { outcome } },
      (tx) =>
        this.#reviews.decide(tx, review, {
          outcome,
          note,
          staffId: staff.userId,
          now: this.#clock.now(),
        }),
    );
    await this.#tell(review);
    return decided;
  }

  @Endpoint(takeDownApp)
  async takeDown(
    @ContractInput() { body, params }: RouteInput<typeof takeDownApp>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof takeDownApp, 200>> {
    const review = await this.#find(params.submissionId);
    const { note, stop } = body;
    const down = await this.#change(
      staff,
      review,
      { action: takeDownApp.audit, refusal: NOT_LISTED, summary: { stopped: stop } },
      (tx) => this.#reviews.takeDown(tx, review, { note, stop, now: this.#clock.now() }),
    );
    await this.#tell(review);
    return down;
  }

  #tell({ listing: { id } }: AppReviewRecord): Promise<unknown> {
    return enqueueJob(this.#emails, reviewDecisionJob, { kind: 'app', submissionId: id });
  }

  async #find(id: string): Promise<AppReviewRecord> {
    const review = await this.#reviews.find(uuidOf('appSubmission', id, 'App'));
    if (review === null) throw new AppErrorException(notFoundError('App'));
    return review;
  }

  async #change(
    staff: StaffContext,
    { listing: { id, name, organizationId } }: AppReviewRecord,
    entry: {
      readonly action: string;
      readonly refusal: typeof OVER;
      /** What changed for the partner, whose audit log then shows it too. */
      readonly summary?: Readonly<Record<string, string | boolean>>;
    },
    work: (tx: ControlTransaction) => Promise<boolean>,
  ): Promise<z.input<typeof AppReview>> {
    const { action, refusal, summary } = entry;
    await this.#changes.onPlatform(staff, async (tx) =>
      (await work(tx))
        ? ok({
            value: undefined,
            entry: {
              action,
              resourceId: id,
              summary: { name, ...summary },
              ...(summary === undefined ? {} : { organizationId }),
            },
          })
        : err(refusal),
    );
    return reviewBody(await this.#find(encodeTypeId(ID_PREFIXES.appSubmission, id)));
  }
}
