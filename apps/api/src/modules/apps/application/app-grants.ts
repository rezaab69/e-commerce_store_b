// The token endpoint (P8.3.1; RFC 6749, RFC 7636, RFC 7009; ADR-027): an app proves itself with its
// client secret and trades a code, which installs it, or a refresh token. Every refusal says no more
// than the standard's name for it.
import { createHash, timingSafeEqual } from 'node:crypto';

import {
  APP_ACCESS_TOKEN_SECONDS,
  APP_CODE_PATTERN,
  APP_REFRESH_GRACE_SECONDS,
  APP_REFRESH_TOKEN_DAYS,
  APP_REFRESH_TOKEN_PATTERN,
  type ApiTokenPermission,
} from '@sb/contracts';
import { err, ok, type Uuid } from '@sb/core';

import { stillActive } from './app-extensions.ts';
import type {
  AppDependencies,
  AppRecord,
  Granted,
  GrantRefusal,
  InstallationRecord,
  TokenRecord,
} from './app-ports.ts';
import { storeOfSecret, storeSecret } from './store-secret.ts';

const SECOND = 1_000;
const DAY_MS = 24 * 60 * 60 * SECOND;

/** An app has a few processes, each with an access token of its own at most. */
const ACCESS_TOKENS_KEPT = 20;

const INVALID_CLIENT: GrantRefusal = {
  error: 'invalid_client',
  description: 'The client is unknown, or its secret is wrong.',
};

const INVALID_GRANT: GrantRefusal = {
  error: 'invalid_grant',
  description: 'The code or refresh token is unknown, over or used, or it is of another client.',
};

export interface AppTokens {
  readonly storeId: Uuid;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly permissions: readonly ApiTokenPermission[];
}

type InStore = <T>(storeId: Uuid, work: () => Promise<T>) => Promise<T>;

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Whether the verifier is the one the challenge was made from (RFC 7636 §4.6). */
function provesChallenge(verifier: string, challenge: string): boolean {
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored, one class without nested repetition, at most 128 characters
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  return timingSafeEqual(digest(digest(verifier).toString('base64url')), digest(challenge));
}

/** What the app may do: what was agreed to, less what it is no longer registered for. */
export function permissionsOf(
  installation: Pick<InstallationRecord, 'permissions'>,
  app: Pick<AppRecord, 'permissions'>,
): readonly ApiTokenPermission[] {
  return installation.permissions.filter((permission) => app.permissions.includes(permission));
}

/** The secrets an app may prove itself with, and whose signatures it checks, the newest first. */
export async function secretsOf(
  { clock, secrets }: Pick<AppDependencies, 'clock' | 'secrets'>,
  app: AppRecord,
): Promise<readonly string[]> {
  const { previousSecret: previous } = app;
  const sealed = [
    app.secret,
    ...(previous !== null && previous.until > clock.now() ? [previous] : []),
  ];
  return Promise.all(sealed.map((secret) => secrets.open(app.id, secret)));
}

export class AppGrants {
  readonly #deps: AppDependencies;
  readonly #inStore: InStore;

  /** `inStore` runs work in a unit of work of the store; what it answers is committed. */
  constructor(deps: AppDependencies, inStore: InStore) {
    this.#deps = deps;
    this.#inStore = inStore;
  }

  /** The app of a client identifier and its secret. */
  async client(appId: Uuid | null, secret: string): Granted<AppRecord> {
    const app =
      appId === null ? null : await this.#deps.registry.transaction(({ apps }) => apps.find(appId));
    if (app === null) return err(INVALID_CLIENT);
    const given = digest(secret);
    const known = await secretsOf(this.#deps, app);
    return known.some((one) => timingSafeEqual(digest(one), given)) ? ok(app) : err(INVALID_CLIENT);
  }

  async exchangeCode(
    app: AppRecord,
    given: { readonly code: string; readonly redirectUri: string; readonly verifier: string },
  ): Granted<AppTokens> {
    const storeId = storeOfSecret(APP_CODE_PATTERN, given.code);
    if (storeId === null) return err(INVALID_GRANT);
    return this.#inStore(storeId, async () => {
      const { clock, codes, installations, secrets, tokens } = this.#deps;
      const now = clock.now();
      const code = await codes().find(secrets.hash(given.code));
      if (code?.appId !== app.id) return err(INVALID_GRANT);
      const installed = await installations().ofApp(app.id);
      if (code.usedAt !== null) {
        // Somebody else has it too: what it gave ends (RFC 6749 §4.1.2).
        if (installed !== null) await tokens().end(installed.id);
        return err(INVALID_GRANT);
      }
      await codes().markUsed(code.id, now);
      if (
        code.expiresAt <= now ||
        code.redirectUrl !== given.redirectUri ||
        !provesChallenge(given.verifier, code.codeChallenge)
      ) {
        return err(INVALID_GRANT);
      }
      const installation: InstallationRecord = {
        id: installed?.id ?? this.#deps.ids.next(),
        appId: app.id,
        permissions: code.permissions,
        extensions: code.extensions,
        activeExtensions: stillActive(installed, code.extensions),
        installedBy: code.grantedBy,
        installedAt: installed?.installedAt ?? now,
        updatedAt: now,
        lastUsedAt: now,
      };
      if (installed === null) await installations().insert(installation);
      else await installations().update(installation);
      // It starts again: what it had from an earlier agreement is over.
      await tokens().end(installation.id);
      await this.#deps.announce('app.installed', installation);
      return ok(await this.#issue(storeId, app, installation, now));
    });
  }

  async refresh(app: AppRecord, refreshToken: string): Granted<AppTokens> {
    const storeId = storeOfSecret(APP_REFRESH_TOKEN_PATTERN, refreshToken);
    if (storeId === null) return err(INVALID_GRANT);
    return this.#inStore(storeId, async () => {
      const { clock, installations, secrets, tokens } = this.#deps;
      const now = clock.now();
      const found = await tokens().findRefresh(secrets.hash(refreshToken));
      if (found?.installation.appId !== app.id) return err(INVALID_GRANT);
      const { installation, token } = found;
      if (token.expiresAt <= now) return err(INVALID_GRANT);
      if (token.replacedAt === null) {
        await tokens().markReplaced(token.id, now);
      } else if (now.getTime() - token.replacedAt.getTime() > APP_REFRESH_GRACE_SECONDS * SECOND) {
        // The app has had the next one for a while, so this one was copied.
        await tokens().end(installation.id);
        return err(INVALID_GRANT);
      }
      await installations().update({ ...installation, lastUsedAt: now });
      return ok(await this.#issue(storeId, app, installation, now));
    });
  }

  /** What is unknown, over or of another app is answered as if it had been ended (RFC 7009 §2.2). */
  async revoke(app: AppRecord, refreshToken: string): Promise<void> {
    const storeId = storeOfSecret(APP_REFRESH_TOKEN_PATTERN, refreshToken);
    if (storeId === null) return;
    await this.#inStore(storeId, async () => {
      const { secrets, tokens } = this.#deps;
      const found = await tokens().findRefresh(secrets.hash(refreshToken));
      if (found?.installation.appId === app.id) await tokens().end(found.installation.id);
    });
  }

  async #issue(
    storeId: Uuid,
    app: AppRecord,
    installation: InstallationRecord,
    now: Date,
  ): Promise<AppTokens> {
    const { ids, secrets, tokens } = this.#deps;
    const access = secrets.create('sba_');
    const refresh = storeSecret(secrets, 'sbr', storeId);
    const record = (
      kind: TokenRecord['kind'],
      tokenHash: string,
      lifetimeMs: number,
    ): TokenRecord => ({
      id: ids.next(),
      appInstallationId: installation.id,
      kind,
      tokenHash,
      createdAt: now,
      expiresAt: new Date(now.getTime() + lifetimeMs),
      replacedAt: null,
    });
    await tokens().insert([
      record('access', access.hash, APP_ACCESS_TOKEN_SECONDS * SECOND),
      record('refresh', refresh.hash, APP_REFRESH_TOKEN_DAYS * DAY_MS),
    ]);
    await tokens().tidy(installation.id, now, ACCESS_TOKENS_KEPT);
    return {
      storeId,
      accessToken: access.token,
      refreshToken: refresh.token,
      permissions: permissionsOf(installation, app),
    };
  }
}
