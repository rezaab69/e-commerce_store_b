// Who a member of the platform's staff is (P7-WP4; security §13): the platform console signs people
// in with their account here, and always with its second factor. What a session of the console is,
// and who is staff, is the platform module's business. There is no way around the second factor:
// an account without one is answered like a wrong password.
import { type AppError, ok, type Result, type Uuid } from '@sb/core';

import { redeemed, type ExternalVisit, startAt, vouchedFor } from './external-sign-in.ts';
import { admitAttempt, admitCode, INCORRECT_CODE, INVALID_CREDENTIALS } from './outcomes.ts';
import type { ExternalSignInRequest, IdentityDependencies, User } from './ports.ts';
import { useCode } from './second-factor.ts';
import { provePassword } from './sessions.ts';

export class StaffIdentity {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  get providerName(): string | null {
    return this.#deps.staffExternal?.name ?? null;
  }

  /** An active account with a second factor, for every request of the console; null otherwise. */
  async find(userId: Uuid): Promise<User | null> {
    const user = await this.#deps.store.transaction(({ users }) => users.findById(userId));
    return user?.status === 'active' && user.hasSecondFactor ? user : null;
  }

  async checkPassword(input: {
    readonly email: string;
    readonly password: string;
    readonly ip: string;
    readonly userAgent: string | null;
  }): Promise<Result<User, AppError>> {
    // Nobody solves a challenge in the console: after too many failures, one waits.
    const proven = await provePassword(this.#deps, { ...input, challengeToken: undefined });
    if (!proven.ok) return proven;
    return proven.value.hasSecondFactor ? proven : { ok: false, error: INVALID_CREDENTIALS };
  }

  /** A code of the authenticator app, or a recovery code; it counts once. */
  async checkCode(userId: Uuid, code: string): Promise<Result<void, AppError>> {
    const admitted = await admitCode(this.#deps.limiter, userId);
    if (!admitted.ok) return admitted;
    return (await useCode(this.#deps, userId, code)) === null
      ? { ok: false, error: INCORRECT_CODE }
      : ok(undefined);
  }

  startExternal(): Promise<Result<ExternalVisit, AppError>> {
    return startAt(this.#deps.staffExternal, this.#deps.tokens);
  }

  /** The account linked to the one there. The provider alone makes nobody an account, nor staff. */
  async completeExternal(input: {
    readonly code: string;
    readonly state: string;
    readonly request: ExternalSignInRequest | null;
    readonly ip: string;
  }): Promise<Result<User, AppError>> {
    const { limiter, staffExternal, store } = this.#deps;
    const admitted = await admitAttempt(limiter, [
      { action: 'external_sign_in', scope: 'ip', value: input.ip },
    ]);
    if (!admitted.ok) return admitted;
    const request = vouchedFor(staffExternal, input);
    if (!request.ok) return request;
    const profile = await redeemed(request.value.external, input.code, request.value.request);
    if (!profile.ok) return profile;
    const { issuer, subject } = profile.value;
    const user = await store.transaction(async ({ externalAccounts, users }) => {
      const linked = await externalAccounts.find(issuer, subject);
      return linked === null ? null : users.findById(linked.userId);
    });
    return user?.status === 'active' && user.hasSecondFactor
      ? ok(user)
      : { ok: false, error: INVALID_CREDENTIALS };
  }
}
