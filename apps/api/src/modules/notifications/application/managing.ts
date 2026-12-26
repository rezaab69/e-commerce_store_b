// What staff do with notifications (P4.10.5; NTF-001): see what each email looks like, send one to
// themselves, read the log, and choose what they are told about. The tenant interceptor has admitted
// the caller and opened the store's unit of work.
import { type AppError, appError, err, invariant, ok, type Result, type Uuid } from '@sb/core';

import { NOTIFICATIONS, type NotificationType, type StoreLook } from '../domain/notification.ts';
import { sampleNotification } from './sample.ts';
import type { EmailLog, EmailRecord, NotificationDependencies } from './ports.ts';
import { audienceOf, writeEmail, type WrittenEmail } from './rendering.ts';
import type { TemplateText } from '../domain/template.ts';
import { canonicalLocale, draftOf, EmailTemplates, wordsFor } from './templates.ts';

/** Tests a store may send in an hour: staff's addresses are nobody's to flood (security T15). */
export const TESTS_PER_HOUR = 20;
const HOUR_MS = 60 * 60_000;

/** The email log is kept for 90 days (security §9). */
const RETENTION_MS = 90 * 24 * HOUR_MS;
export const RETENTION_BATCH = 1_000;

export interface EmailPreview extends WrittenEmail {
  readonly from: string;
  readonly replyTo: string;
}

export class ManageNotifications {
  readonly #deps: NotificationDependencies;
  /** The words of each email (NTF-002). */
  readonly words: EmailTemplates;

  constructor(deps: NotificationDependencies) {
    this.#deps = deps;
    this.words = new EmailTemplates(deps);
  }

  async templates(): Promise<
    readonly {
      readonly type: NotificationType;
      readonly audience: 'shopper' | 'staff';
      readonly customizedLocales: readonly string[];
    }[]
  > {
    const customized = await this.words.customized();
    // Verified boundary: the keys of the constant are its types.
    return (Object.keys(NOTIFICATIONS) as NotificationType[]).map((type) => ({
      type,
      audience: audienceOf(type),
      customizedLocales: customized.get(type) ?? [],
    }));
  }

  async preview(storeId: Uuid, type: NotificationType, locale?: string): Promise<EmailPreview> {
    const look = await this.#look(storeId);
    return this.#preview(type, look, locale ?? look.locale, null);
  }

  /** With words that are not saved yet. */
  async previewOf(
    storeId: Uuid,
    type: NotificationType,
    locale: string,
    text: TemplateText,
  ): Promise<Result<EmailPreview, AppError>> {
    const draft = draftOf(type, text);
    if (!draft.ok) return draft;
    return ok(await this.#preview(type, await this.#look(storeId), locale, draft.value));
  }

  async #preview(
    type: NotificationType,
    look: StoreLook,
    locale: string,
    draft: TemplateText | null,
  ): Promise<EmailPreview> {
    const { senderName, contactEmail } = await this.#deps.stores.sender();
    const templates = this.#deps.templates();
    const words = await wordsFor(
      draft === null
        ? templates
        : {
            // The draft stands for what would be saved in its language.
            find: (_type, candidate) =>
              Promise.resolve(
                candidate === canonicalLocale(locale)
                  ? { ...draft, type, locale: candidate, version: 0, updatedAt: new Date(0) }
                  : null,
              ),
          },
      type,
      locale,
    );
    return {
      ...writeEmail(sampleNotification(type, look), look, words.language, {
        template: words.template,
      }),
      from: senderName === '' ? look.storeName : senderName,
      replyTo: audienceOf(type) === 'shopper' ? contactEmail : '',
    };
  }

  /** To the caller's own address and nowhere else. */
  async sendTest(
    type: NotificationType,
    toEmail: string,
    locale?: string,
  ): Promise<Result<EmailRecord, AppError>> {
    const { clock, ids, requests } = this.#deps;
    const emails = this.#deps.emails();
    const now = clock.now();
    if ((await emails.testsSince(new Date(now.getTime() - HOUR_MS))) >= TESTS_PER_HOUR) {
      return err(
        appError('rate_limited', 'The store sent many tests. Wait before sending another.', {
          meta: { retryAfterSeconds: HOUR_MS / 1_000 },
        }),
      );
    }
    const id = ids.next();
    await emails.add(
      {
        id,
        type,
        isTest: true,
        toEmail,
        related: null,
        detailId: null,
        dedupeKey: `test:${id}`,
        ...(locale === undefined ? {} : { locale }),
      },
      now,
    );
    await requests.request(id);
    const added = await emails.find(id);
    invariant(added !== null, 'The email was added in this unit of work');
    return ok(added);
  }

  messages(query: Parameters<EmailLog['list']>[0]): Promise<readonly EmailRecord[]> {
    return this.#deps.emails().list(query);
  }

  /** What they are told of: owners of everything until they say no, others once they ask. */
  async choicesOf(
    userId: Uuid,
    isOwner: boolean,
  ): Promise<{ readonly newOrder: boolean; readonly lowStock: boolean }> {
    const chosen = (await this.#deps.preferences().all()).get(userId);
    return {
      newOrder: chosen?.newOrder ?? isOwner,
      lowStock: chosen?.lowStock ?? isOwner,
    };
  }

  /** What is left out stays as it is. */
  async choose(
    userId: Uuid,
    isOwner: boolean,
    chosen: { readonly newOrder: boolean; readonly lowStock?: boolean | undefined },
  ): Promise<{ readonly newOrder: boolean; readonly lowStock: boolean }> {
    await this.#deps.preferences().set(userId, chosen, this.#deps.clock.now());
    return this.choicesOf(userId, isOwner);
  }

  /** One batch of the nightly deletion; how many were deleted. */
  deleteOld(): Promise<number> {
    const before = new Date(this.#deps.clock.now().getTime() - RETENTION_MS);
    return this.#deps.emails().deleteBefore(before, RETENTION_BATCH);
  }

  async #look(storeId: Uuid): Promise<StoreLook> {
    const look = await this.#deps.stores.look(storeId);
    invariant(look !== null, 'The store of the unit of work exists');
    return look;
  }
}
