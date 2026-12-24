// Preview sessions (storefront §11; P5.1.3): the token with which the editor, and the storefront in
// its frame, show one theme of the library with its unpublished changes. Nothing is stored: the
// token says what it opens and until when, and is signed.
import { type KeyRing, signToken } from '@sb/contracts/signed-token';
import {
  type AppError,
  encodeTypeId,
  err,
  ID_PREFIXES,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import type { ThemesDependencies } from './ports.ts';
import { PREVIEW_TOKEN } from './preview-token.ts';

export interface PreviewSession {
  readonly token: string;
  readonly expiresAt: Date;
}

export class PreviewSessions {
  readonly #deps: Pick<ThemesDependencies, 'themes' | 'clock'> & { readonly keys: KeyRing };

  constructor(deps: Pick<ThemesDependencies, 'themes' | 'clock'> & { readonly keys: KeyRing }) {
    this.#deps = deps;
  }

  /** A session of the staff member `userId` for a theme of the library; never a working copy's. */
  async create(
    themeId: Uuid,
    { storeId, userId }: { readonly storeId: Uuid; readonly userId: Uuid },
  ): Promise<Result<PreviewSession, AppError>> {
    const instance = await this.#deps.themes().find(themeId);
    if (instance?.workingCopyOf !== null) return err(notFoundError('Theme'));
    const now = this.#deps.clock.now();
    const claims = {
      storeId: encodeTypeId(ID_PREFIXES.store, storeId),
      themeId: encodeTypeId(ID_PREFIXES.themeInstance, themeId),
      userId: encodeTypeId(ID_PREFIXES.user, userId),
    };
    // Tokens count whole seconds.
    const issued = Math.floor(now.getTime() / 1_000);
    return ok({
      token: signToken(PREVIEW_TOKEN, this.#deps.keys, claims, now),
      expiresAt: new Date((issued + PREVIEW_TOKEN.lifetimeSeconds) * 1_000),
    });
  }
}
