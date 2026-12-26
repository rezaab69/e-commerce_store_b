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
  /** Set for a visit of platform staff (`visitor`): the store it opens, and nothing else. */
  readonly support: SupportVisitOf | null;
}

interface SupportVisitOf {
  readonly storeId: Uuid;
  readonly elevated: boolean;
  readonly expiresAt: Date;
}

@Injectable()
export class SessionAuthenticator {
  readonly #useCases: IdentityUseCases;
  readonly #clock: Clock;

  constructor(@Inject(IDENTITY_USE_CASES) useCases: IdentityUseCases, @Inject(CLOCK) clock: Clock) {
    this.#useCases = useCases;
    this.#clock = clock;
  }

  /**
   * From the request's `Cookie` header; `unauthenticated` without an active session, and for a
   * visit of platform staff, which is nobody's account.
   */
  authenticate(cookieHeader: string | undefined): Promise<Result<SignedInUser, AppError>> {
    return this.#authenticate(cookieHeader, false);
  }

  /** The same for what a visit of platform staff may open too: the caller looks at `support`. */
  visitor(cookieHeader: string | undefined): Promise<Result<SignedInUser, AppError>> {
    return this.#authenticate(cookieHeader, true);
  }

  async #authenticate(
    cookieHeader: string | undefined,
    visits: boolean,
  ): Promise<Result<SignedInUser, AppError>> {
    const result = await this.#useCases.authenticate.execute(readSessionToken(cookieHeader), {
      visits,
    });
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
      recentlyProven: session.support === null && recentProof(result.value, this.#clock.now()).ok,
      support:
        session.support === null
          ? null
          : {
              storeId: session.support.storeId,
              elevated: session.support.elevated,
              expiresAt: session.expiresAt,
            },
    });
  }
}
