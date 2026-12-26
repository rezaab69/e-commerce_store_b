// Account emails, sent by the worker (IDN-001, IDN-003). The job names the account and the kind of
// email; the token is created here, so no secret travels through the queue. Each email retires
// the earlier links of its kind. The token is committed before the email is sent: no transaction
// stays open across the network call (engineering standards §4.2).
import type { Uuid } from '@sb/core';

import { type EmailedTokenKind, emailedTokenExpiry } from '../domain/sessions.ts';
import type {
  AccountEmailKind,
  IdentityDependencies,
  IdentityRepositories,
  User,
} from './ports.ts';

const TOKEN_KIND: Readonly<Partial<Record<AccountEmailKind, EmailedTokenKind>>> = {
  verify_email: 'email_verification',
  password_reset: 'password_reset',
};

export class IssueAccountEmail {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /** `skipped` when the account is gone, disabled, or no longer needs this email. */
  async execute(job: {
    readonly kind: AccountEmailKind;
    readonly userId: Uuid;
    readonly signInId?: Uuid | undefined;
  }): Promise<'sent' | 'skipped'> {
    const prepared = await this.#deps.store.transaction(async (repositories) => {
      const user = await repositories.users.findById(job.userId);
      if (user?.status !== 'active') return null;
      if (job.kind === 'verify_email' && user.emailVerifiedAt !== null) return null;
      const signIn =
        job.signInId === undefined ? null : await repositories.signIns.find(job.signInId);
      return { user, signIn, link: await this.#link(repositories, user, job.kind) };
    });
    if (prepared === null) return 'skipped';
    const { user, link, signIn } = prepared;
    await this.#deps.emailSender.send({
      kind: job.kind,
      to: user.email,
      name: user.name,
      locale: user.locale,
      link,
      signIn,
    });
    return 'sent';
  }

  async #link(
    repositories: IdentityRepositories,
    user: User,
    kind: AccountEmailKind,
  ): Promise<string> {
    const { clock, ids, tokens, links } = this.#deps;
    const tokenKind = TOKEN_KIND[kind];
    if (tokenKind === undefined) {
      return kind === 'account_exists' ? links.signIn() : links.security();
    }
    const now = clock.now();
    const secret = tokens.create();
    await repositories.tokens.retireUnused(user.id, tokenKind, now);
    await repositories.tokens.insert({
      id: ids.next(),
      userId: user.id,
      kind: tokenKind,
      tokenHash: secret.hash,
      createdAt: now,
      expiresAt: emailedTokenExpiry(tokenKind, now),
      usedAt: null,
    });
    return tokenKind === 'email_verification'
      ? links.verifyEmail(secret.token)
      : links.resetPassword(secret.token);
  }
}
