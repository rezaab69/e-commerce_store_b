// The codes shoppers asked for, for the worker that emails them (P4-WP3, P4-WP10): the notifications
// module writes the email, and this module makes the code, at the last moment.
import type { Uuid } from '@sb/core';

import type { IssuedCode, SignInUseCases } from './sign-in.ts';

export class SignInCodes {
  readonly #signIn: Pick<SignInUseCases, 'issueCode'>;

  constructor(signIn: Pick<SignInUseCases, 'issueCode'>) {
    this.#signIn = signIn;
  }

  /** In the store's open unit of work; `null` when there is none to send any more. */
  issue(codeId: Uuid): Promise<IssuedCode | null> {
    return this.#signIn.issueCode(codeId);
  }
}
