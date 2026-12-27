// The waitlist (P7.10.2): anybody asks to be invited, the platform's staff invite. It also tells
// identity who may make an account, while sign-up is by invitation.
import { createHash } from 'node:crypto';

import { Controller, Inject, Ip, type OnModuleInit } from '@nestjs/common';
import {
  inviteFromWaitlist,
  joinWaitlist,
  listWaitlist,
  type RouteInput,
  type RouteReplyBody,
  SIGN_UP_BY_INVITATION_FLAG,
} from '@sb/contracts';
import { appError, type Clock, type IdGenerator, ok } from '@sb/core';
import { supportedLocale } from '@sb/i18n';
import type { Queue } from 'bullmq';

import { SignUpAdmission } from '../../modules/identity/index.ts';
import { FEATURE_FLAGS, type FeatureFlags } from '../../modules/platform/index.ts';
import { StoreDirectory } from '../../modules/tenancy/index.ts';
import { ContractInput, CurrentStaff, Endpoint } from '../../runtime/http/endpoint.ts';
import { AppErrorException } from '../../runtime/http/problem-filter.ts';
import type { RateLimiter } from '../../runtime/http/rate-limit.ts';
import { enqueueJob } from '../../runtime/queue/job.ts';
import type { StaffContext } from '../../runtime/tenant/staff-context.ts';
import { CLOCK, ID_GENERATOR, RATE_LIMITER } from '../../runtime/tokens.ts';
import { waitlistInvitationJob } from '../waitlist-emails.ts';
import { Waitlist } from '../waitlist.ts';
import { ConsoleChanges } from './console-changes.ts';
import { CONSOLE_EMAIL_QUEUE } from './console.tokens.ts';
import { moment } from './views.ts';

/** A family shares an address; a script that fills the list does not get far. */
const PER_ADDRESS = Object.freeze({ burst: 5, ratePerSecond: 10 / 3_600 });

@Controller()
export class WaitlistController implements OnModuleInit {
  readonly #waitlist: Waitlist;
  readonly #flags: FeatureFlags;
  readonly #admission: SignUpAdmission;
  readonly #changes: ConsoleChanges;
  readonly #emails: Queue;
  readonly #limiter: RateLimiter;
  readonly #stores: StoreDirectory;
  readonly #ids: IdGenerator;
  readonly #clock: Clock;

  constructor(
    @Inject(Waitlist) waitlist: Waitlist,
    @Inject(FEATURE_FLAGS) flags: FeatureFlags,
    @Inject(SignUpAdmission) admission: SignUpAdmission,
    @Inject(ConsoleChanges) changes: ConsoleChanges,
    @Inject(CONSOLE_EMAIL_QUEUE) emails: Queue,
    @Inject(RATE_LIMITER) limiter: RateLimiter,
    @Inject(StoreDirectory) stores: StoreDirectory,
    @Inject(ID_GENERATOR) ids: IdGenerator,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#waitlist = waitlist;
    this.#flags = flags;
    this.#admission = admission;
    this.#changes = changes;
    this.#emails = emails;
    this.#limiter = limiter;
    this.#stores = stores;
    this.#ids = ids;
    this.#clock = clock;
  }

  onModuleInit(): void {
    // Whom a merchant invites to a store comes in too: the platform has let that merchant in.
    this.#admission.use(
      async (email) =>
        !(await this.#byInvitation()) ||
        (await this.#waitlist.isInvited(email)) ||
        (await this.#stores.invitesStaff(email, this.#clock.now())),
    );
  }

  @Endpoint(joinWaitlist)
  async join(
    @ContractInput() { body }: RouteInput<typeof joinWaitlist>,
    @Ip() ip: string,
  ): Promise<void> {
    const from = createHash('sha256').update(ip).digest('hex');
    const { allowed, retryAfterSeconds } = await this.#limiter.take(
      `ratelimit:waitlist:${from}`,
      PER_ADDRESS,
    );
    if (!allowed) {
      throw new AppErrorException(
        appError('rate_limited', 'Too many addresses from here.', { meta: { retryAfterSeconds } }),
      );
    }
    await this.#waitlist.join({
      id: this.#ids.next(),
      email: body.email,
      locale: supportedLocale(body.locale),
      now: this.#clock.now(),
    });
  }

  @Endpoint(listWaitlist)
  async list(): Promise<RouteReplyBody<typeof listWaitlist, 200>> {
    const [byInvitation, counts, waiting] = await Promise.all([
      this.#byInvitation(),
      this.#waitlist.counts(),
      this.#waitlist.waiting(),
    ]);
    return {
      byInvitation,
      ...counts,
      data: waiting.map((entry) => ({
        ...entry,
        askedAt: entry.askedAt.toISOString(),
        invitedAt: moment(entry.invitedAt),
      })),
    };
  }

  @Endpoint(inviteFromWaitlist)
  async invite(
    @ContractInput() { body }: RouteInput<typeof inviteFromWaitlist>,
    @CurrentStaff() staff: StaffContext,
  ): Promise<RouteReplyBody<typeof inviteFromWaitlist, 200>> {
    const now = this.#clock.now();
    const invited = await this.#changes.onPlatform(staff, async (tx) => {
      const ids =
        'next' in body
          ? await this.#waitlist.inviteNext(tx, body.next, now)
          : [
              await this.#waitlist.invite(tx, {
                id: this.#ids.next(),
                email: body.email,
                locale: supportedLocale(body.locale),
                now,
              }),
            ];
      return ok({
        value: ids,
        entry:
          ids.length === 0
            ? null
            : {
                action: inviteFromWaitlist.audit,
                resourceId: null,
                summary: { invited: ids.length },
              },
      });
    });
    // After the change is kept: who is invited may sign up, whether or not the email arrives.
    for (const entryId of invited) {
      await enqueueJob(this.#emails, waitlistInvitationJob, { entryId });
    }
    return { invited: invited.length };
  }

  #byInvitation(): Promise<boolean> {
    return this.#flags.isEnabled(SIGN_UP_BY_INVITATION_FLAG, {});
  }
}
