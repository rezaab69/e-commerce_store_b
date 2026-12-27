// What a person chooses for their own account (P7.9.2, P7.9.4): the language of the admin and of the
// emails to them, and whether the platform helps them along with emails while a store is new.
import { type AppError, err, notFoundError, ok, type Result } from '@sb/core';

import { readTipsToken } from '../../../runtime/security/tips-token.ts';
import type { IdentityDependencies } from './ports.ts';
import type { Authenticated } from './sessions.ts';

export interface AccountPreferences {
  readonly locale: string;
  readonly tips: boolean;
}

export class UpdatePreferences {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  read({ user }: Authenticated): AccountPreferences {
    return { locale: user.locale, tips: user.wantsTips };
  }

  async execute(
    { user }: Authenticated,
    change: { readonly locale?: string | undefined; readonly tips?: boolean | undefined },
  ): Promise<AccountPreferences> {
    const next = { locale: change.locale ?? user.locale, tips: change.tips ?? user.wantsTips };
    if (next.locale !== user.locale || next.tips !== user.wantsTips) {
      const now = this.#deps.clock.now();
      await this.#deps.store.transaction(({ users }) => users.setPreferences(user.id, next, now));
    }
    return next;
  }

  /** From the link at the end of such an email, which needs no session. */
  async stopTips(keyRing: string, token: string): Promise<Result<void, AppError>> {
    const id = readTipsToken(keyRing, token);
    if (id === null) return err(notFoundError('Link'));
    const now = this.#deps.clock.now();
    await this.#deps.store.transaction(async ({ users }) => {
      const user = await users.findById(id);
      if (user?.wantsTips === true) {
        await users.setPreferences(id, { locale: user.locale, tips: false }, now);
      }
    });
    return ok(undefined);
  }
}
