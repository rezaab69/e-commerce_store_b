// What the platform console asks of the identity module (P7-WP4): who a member of the staff is, and
// visits to a store's admin. Its own sessions, and who is staff, are the platform module's.
import { Inject, Injectable } from '@nestjs/common';
import type { AppError, Result, Uuid } from '@sb/core';

import type { ExternalVisit } from '../application/external-sign-in.ts';
import type { ExternalSignInRequest, SupportVisit, User } from '../application/ports.ts';
import type { NewVisit } from '../application/support-visits.ts';
import type { IdentityUseCases } from '../application/use-cases.ts';
import { IDENTITY_USE_CASES } from '../identity.tokens.ts';

export type { ExternalSignInRequest } from '../application/ports.ts';

/** A person of the staff, without anything secret. */
export interface StaffAccount {
  readonly id: Uuid;
  readonly email: string;
  readonly name: string;
  readonly locale: string;
}

const accountOf = ({ id, email, name, locale }: User): StaffAccount => ({
  id,
  email,
  name,
  locale,
});

function accountResult(result: Result<User, AppError>): Result<StaffAccount, AppError> {
  return result.ok ? { ok: true, value: accountOf(result.value) } : result;
}

@Injectable()
export class ConsoleIdentity {
  readonly #useCases: IdentityUseCases;

  constructor(@Inject(IDENTITY_USE_CASES) useCases: IdentityUseCases) {
    this.#useCases = useCases;
  }

  get providerName(): string | null {
    return this.#useCases.staffIdentity.providerName;
  }

  /** Null unless the account is active and has a second factor. */
  async find(userId: Uuid): Promise<StaffAccount | null> {
    const user = await this.#useCases.staffIdentity.find(userId);
    return user === null ? null : accountOf(user);
  }

  async checkPassword(input: {
    readonly email: string;
    readonly password: string;
    readonly ip: string;
    readonly userAgent: string | null;
  }): Promise<Result<StaffAccount, AppError>> {
    return accountResult(await this.#useCases.staffIdentity.checkPassword(input));
  }

  checkCode(userId: Uuid, code: string): Promise<Result<void, AppError>> {
    return this.#useCases.staffIdentity.checkCode(userId, code);
  }

  startExternal(): Promise<Result<ExternalVisit, AppError>> {
    return this.#useCases.staffIdentity.startExternal();
  }

  async completeExternal(input: {
    readonly code: string;
    readonly state: string;
    readonly request: ExternalSignInRequest | null;
    readonly ip: string;
  }): Promise<Result<StaffAccount, AppError>> {
    return accountResult(await this.#useCases.staffIdentity.completeExternal(input));
  }

  beginVisit(visit: NewVisit): Promise<{ readonly visit: SupportVisit; readonly code: string }> {
    return this.#useCases.supportVisits.begin(visit);
  }

  /** With `staffUserId`, only that person's own visit. */
  endVisit(visitId: Uuid, staffUserId: Uuid | null): Promise<Result<SupportVisit, AppError>> {
    return this.#useCases.supportVisits.end(visitId, staffUserId);
  }
}
