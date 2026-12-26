// The signed-in user of a request, for the controllers of other modules (the Admin API). The
// tenant interceptor of P1.3.1 builds on it.
import { Inject, Injectable } from '@nestjs/common';
import { type AppError, type Clock, ok, type Result, type Uuid } from '@sb/core';

import { CLOCK } from '../../../runtime/tokens.ts';
import { recentProof } from '../application/second-factor.ts';
import type { IdentityUseCases } from '../application/use-cases.ts';
import { IDENTITY_USE_CASES } from '../identity.tokens.ts';
import { readSessionToken } from './session-cookie.ts';

export interface SignedInUser {
  readonly userId: Uuid;
  readonly sessionId: Uuid;
  readonly email: string;
  readonly name: string;
  readonly locale: string;
  readonly emailVerified: boolean;
  readonly hasSecondFactor: boolean;
  /** Whether they proved who they are in the last minutes, as sensitive actions need. */
  readonly recentlyProven: boolean;
}

@Injectable()
export class SessionAuthenticator {
  readonly #useCases: IdentityUseCases;
  readonly #clock: Clock;

  constructor(@Inject(IDENTITY_USE_CASES) useCases: IdentityUseCases, @Inject(CLOCK) clock: Clock) {
    this.#useCases = useCases;
    this.#clock = clock;
  }

  /** From the request's `Cookie` header; `unauthenticated` without an active session. */
  async authenticate(cookieHeader: string | undefined): Promise<Result<SignedInUser, AppError>> {
    const result = await this.#useCases.authenticate.execute(readSessionToken(cookieHeader));
    if (!result.ok) return result;
    const { user, session } = result.value;
    return ok({
      userId: user.id,
      sessionId: session.id,
      email: user.email,
      name: user.name,
      locale: user.locale,
      emailVerified: user.emailVerifiedAt !== null,
      hasSecondFactor: user.hasSecondFactor,
      recentlyProven: recentProof(result.value, this.#clock.now()).ok,
    });
  }
}
