// Shareable preview links (storefront §11; THM-011; P5.4.5): a random token that shows one theme of
// the library, with its unpublished changes, to whoever has it. Only its hash is stored, so the link
// is answered once, when it is made; it ends when it expires or is revoked.
import {
  type AppError,
  appError,
  type Clock,
  err,
  type IdGenerator,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import { PREVIEW_LINKS_MAX } from '@sb/contracts';

import type { PreviewLinkRecord, PreviewLinkRepository, ThemeRepository } from './ports.ts';

const DAY_MS = 86_400_000;

/** The shape of a link's token, 256 bits in base64url: never that of a signed preview token. */
const LINK_TOKEN = /^[\w-]{43}$/;

const TOO_MANY = appError(
  'conflict',
  `A theme has at most ${String(PREVIEW_LINKS_MAX)} preview links. Revoke one first.`,
  { meta: { reason: 'too_many_links', limit: PREVIEW_LINKS_MAX } },
);

export interface PreviewLinksDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly tokens: {
    create(): { readonly token: string; readonly hash: string };
    hash(token: string): string;
  };
  /** The repositories of the open unit's store. */
  readonly themes: () => Pick<ThemeRepository, 'find' | 'lock'>;
  readonly links: () => PreviewLinkRepository;
}

export class PreviewLinks {
  readonly #deps: PreviewLinksDependencies;

  constructor(deps: PreviewLinksDependencies) {
    this.#deps = deps;
  }

  /** The theme's links that still open it, newest first. */
  async list(themeId: Uuid): Promise<Result<readonly PreviewLinkRecord[], AppError>> {
    if (!(await this.#inLibrary(themeId))) return err(notFoundError('Theme'));
    return ok(await this.#deps.links().valid(themeId, this.#deps.clock.now()));
  }

  async create(
    themeId: Uuid,
    { days, userId }: { readonly days: number; readonly userId: Uuid | null },
  ): Promise<Result<{ readonly link: PreviewLinkRecord; readonly token: string }, AppError>> {
    if (!(await this.#inLibrary(themeId))) return err(notFoundError('Theme'));
    // One link is made at a time, so that the count holds.
    await this.#deps.themes().lock(themeId);
    const now = this.#deps.clock.now();
    const links = this.#deps.links();
    await links.deleteEnded(themeId, now);
    if ((await links.valid(themeId, now)).length >= PREVIEW_LINKS_MAX) return err(TOO_MANY);
    const { token, hash } = this.#deps.tokens.create();
    const link: PreviewLinkRecord = {
      id: this.#deps.ids.next(),
      createdAt: now,
      expiresAt: new Date(now.getTime() + days * DAY_MS),
    };
    await links.insert({ ...link, themeId, tokenHash: hash, createdBy: userId });
    return ok({ link, token });
  }

  async revoke(themeId: Uuid, linkId: Uuid): Promise<Result<void, AppError>> {
    return (await this.#deps.links().revoke(themeId, linkId, this.#deps.clock.now()))
      ? ok(undefined)
      : err(notFoundError('Preview link'));
  }

  /** The theme that `token` opens in the open unit's store; `null` when it opens none. */
  async themeOf(token: string): Promise<Uuid | null> {
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored, one class, 43 characters
    if (!LINK_TOKEN.test(token)) return null;
    return this.#deps.links().themeOf(this.#deps.tokens.hash(token), this.#deps.clock.now());
  }

  async #inLibrary(themeId: Uuid): Promise<boolean> {
    return (await this.#deps.themes().find(themeId))?.workingCopyOf === null;
  }
}
