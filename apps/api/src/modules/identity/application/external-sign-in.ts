// Sign-in at an external identity provider (IDN-010; security §5.1). The provider vouches for an
// email address; an account here is opened by the account there that is linked to it, not by the
// address, which can change hands. A first visit links the account that has the verified address, or
// makes one.
import { type AppError, appError, notFoundError, ok, type Result, validationError } from '@sb/core';

import { normalizeEmail } from '../domain/account.ts';
import { admitAttempt, INVALID_CREDENTIALS, BY_INVITATION } from './outcomes.ts';
import type {
  ExternalIdentityProvider,
  ExternalProfile,
  ExternalSignInRequest,
  IdentityDependencies,
  IdentityRepositories,
  User,
} from './ports.ts';
import { type SignedIn, type SignInRequest, startSession } from './session-start.ts';

const NO_PROVIDER = notFoundError('External identity provider');

const UNREACHABLE = appError(
  'provider_unavailable',
  'The identity provider does not answer. Try again in a moment, or sign in with your password.',
);

const NOT_VOUCHED = validationError([
  {
    path: 'code',
    code: 'incorrect',
    message: 'This sign-in has expired or was already used. Start again.',
  },
]);

const UNVERIFIED_ADDRESS = appError(
  'forbidden',
  'The identity provider has not verified your email address.',
  { meta: { reason: 'email_not_verified' } },
);

/** Where to send the browser, and what it has to bring back. */
export interface ExternalVisit {
  readonly redirectUrl: string;
  readonly request: ExternalSignInRequest;
}

export async function startAt(
  external: ExternalIdentityProvider | null,
  tokens: IdentityDependencies['tokens'],
): Promise<Result<ExternalVisit, AppError>> {
  if (external === null) return { ok: false, error: NO_PROVIDER };
  const request = {
    state: tokens.create().token,
    nonce: tokens.create().token,
    codeVerifier: tokens.create().token,
  };
  try {
    return ok({ redirectUrl: await external.authorizationUrl(request), request });
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}

/** The visit this browser began: somebody else's does not sign it in to their account. */
export function vouchedFor(
  external: ExternalIdentityProvider | null,
  input: { readonly state: string; readonly request: ExternalSignInRequest | null },
): Result<
  { readonly external: ExternalIdentityProvider; readonly request: ExternalSignInRequest },
  AppError
> {
  if (external === null) return { ok: false, error: NO_PROVIDER };
  const { request } = input;
  if (request?.state !== input.state) return { ok: false, error: NOT_VOUCHED };
  return ok({ external, request });
}

export class ExternalSignIn {
  readonly #deps: IdentityDependencies;

  constructor(deps: IdentityDependencies) {
    this.#deps = deps;
  }

  /** The provider's name for the button, if there is one. */
  get providerName(): string | null {
    return this.#deps.external?.name ?? null;
  }

  start(): Promise<Result<ExternalVisit, AppError>> {
    return startAt(this.#deps.external, this.#deps.tokens);
  }

  /** `request` is the one of this browser's cookie; without it nothing began here. */
  async complete(
    input: SignInRequest & {
      readonly code: string;
      readonly state: string;
      readonly request: ExternalSignInRequest | null;
    },
  ): Promise<Result<SignedIn, AppError>> {
    const { external, limiter, hasher, tokens, store } = this.#deps;
    if (external === null) return { ok: false, error: NO_PROVIDER };
    const admitted = await admitAttempt(limiter, [
      { action: 'external_sign_in', scope: 'ip', value: input.ip },
    ]);
    if (!admitted.ok) return admitted;
    const visit = vouchedFor(external, input);
    if (!visit.ok) return visit;
    const profile = await redeemed(visit.value.external, input.code, visit.value.request);
    if (!profile.ok) return profile;
    const { email } = profile.value;
    const invited = email !== null && (await this.#deps.admits(normalizeEmail(email)));
    // For an account made or taken over here: a password nobody knows, until one is chosen.
    const passwordHash = await hasher.hash(tokens.create().token);
    const user = await store.transaction((repositories) =>
      this.#accountOf(repositories, profile.value, { invited, passwordHash }),
    );
    if (!user.ok) return user;
    if (user.value.status !== 'active') return { ok: false, error: INVALID_CREDENTIALS };
    return ok(
      await startSession(this.#deps, user.value, input, {
        method: 'external',
        secondFactor: false,
      }),
    );
  }

  async #accountOf(
    repositories: IdentityRepositories,
    profile: ExternalProfile,
    { invited, passwordHash }: { readonly invited: boolean; readonly passwordHash: string },
  ): Promise<Result<User, AppError>> {
    const { clock, ids, locales } = this.#deps;
    const { users, externalAccounts, passkeys, sessions, secondFactors, audit } = repositories;
    const linked = await externalAccounts.find(profile.issuer, profile.subject);
    if (linked !== null) {
      const user = await users.findById(linked.userId);
      return user === null ? { ok: false, error: INVALID_CREDENTIALS } : ok(user);
    }
    if (profile.email === null || !profile.emailVerified) {
      return { ok: false, error: UNVERIFIED_ADDRESS };
    }
    const now = clock.now();
    const email = normalizeEmail(profile.email);
    if (!invited && (await users.findByEmail(email)) === null) {
      return { ok: false, error: BY_INVITATION };
    }
    const name = (profile.name ?? '').trim().slice(0, 100) || (email.split('@')[0] ?? email);
    const account = await users.insertIfAbsent({
      id: ids.next(),
      email,
      name,
      locale: locales[0],
      passwordHash,
      now,
    });
    const before = await users.findById(account.id);
    if (before === null) return { ok: false, error: INVALID_CREDENTIALS };
    if (account.created) {
      await repositories.announceAccountCreated({ userId: account.id, email, name, now });
    } else if (before.emailVerifiedAt === null) {
      // Whoever made this account never proved the address is theirs: they may have been waiting
      // for its owner. Nothing they set up survives.
      await users.setPasswordHash(account.id, passwordHash, now);
      await sessions.revokeAll(account.id, now);
      await secondFactors.remove(account.id);
      await passkeys.removeAll(account.id);
    }
    await users.markEmailVerified(account.id, now);
    await externalAccounts.link({
      id: ids.next(),
      userId: account.id,
      issuer: profile.issuer,
      subject: profile.subject,
      email,
      createdAt: now,
    });
    await audit.record({
      action: 'user.external_account_linked',
      actorId: account.id,
      resourceType: 'user',
      resourceId: account.id,
      occurredAt: now,
    });
    const user = await users.findById(account.id);
    return user === null ? { ok: false, error: INVALID_CREDENTIALS } : ok(user);
  }
}

/** The adapter reports what went wrong; the person learns that they can try again. */
export async function redeemed(
  external: ExternalIdentityProvider,
  code: string,
  request: ExternalSignInRequest,
): Promise<Result<ExternalProfile, AppError>> {
  try {
    const profile = await external.redeem(code, request);
    return profile === null ? { ok: false, error: NOT_VOUCHED } : ok(profile);
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}
