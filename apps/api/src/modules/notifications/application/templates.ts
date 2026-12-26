// The words of each email in each language (NTF-002; P6.6.1): the store's own, or the platform's.
// A template is plain text with variables (`domain/template.ts`). What the platform adds stays: the
// items and totals, the button, a note that only holds sometimes, and how to unsubscribe.
import {
  type AppError,
  type Clock,
  err,
  type IdGenerator,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';
import { IntlMessageFormat } from 'intl-messageformat';

import type { NotificationType } from '../domain/notification.ts';
import {
  TEMPLATE_VARIABLES,
  type TemplateIssue,
  templateIssues,
  type TemplateVariable,
  type TemplateText,
} from '../domain/template.ts';
import { type EmailLanguage, emailLanguage } from './rendering.ts';

/** Of a language without words of the store's own; the first save makes version 2. */
const UNSAVED_VERSION = 1;

export interface SavedTemplate extends TemplateText {
  readonly type: NotificationType;
  readonly locale: string;
  readonly version: number;
  readonly updatedAt: Date;
}

export interface TemplateRepository {
  /** Which are saved, without their text. */
  list(): Promise<readonly Pick<SavedTemplate, 'type' | 'locale'>[]>;
  find(type: NotificationType, locale: string): Promise<SavedTemplate | null>;
  /** The first save; false when somebody saved it meanwhile. */
  insert(id: Uuid, template: SavedTemplate): Promise<boolean>;
  /** False when its version is not `expectedVersion`. */
  update(template: SavedTemplate, expectedVersion: number): Promise<boolean>;
  delete(type: NotificationType, locale: string): Promise<void>;
}

export interface EditableTemplate extends TemplateText {
  readonly type: NotificationType;
  readonly locale: string;
  readonly isCustomized: boolean;
  readonly variables: readonly TemplateVariable[];
  readonly version: number;
  readonly updatedAt: Date | null;
}

export type TemplateChange =
  | { readonly kind: 'changed'; readonly template: EditableTemplate }
  | { readonly kind: 'conflict'; readonly current: EditableTemplate };

/** The platform's words, with a variable wherever a value stands. */
export function defaultTemplate(
  type: NotificationType,
  { locale, messages }: EmailLanguage,
): TemplateText {
  const { email: t } = messages;
  const says = (message: string, values: Readonly<Record<string, string>> = {}): string =>
    String(
      new IntlMessageFormat(message, locale).format({ storeName: '{{store_name}}', ...values }),
    );
  const order = { name: '{{order_name}}' };
  const text = (
    words: { readonly subject: string; readonly title: string },
    paragraphs: readonly string[],
    values: Readonly<Record<string, string>> = {},
  ): TemplateText => ({
    subject: says(words.subject, values),
    title: says(words.title, values),
    body: paragraphs.map((paragraph) => says(paragraph, values)).join('\n\n'),
  });
  switch (type) {
    case 'order_confirmation':
      return text(t.orderConfirmation, [t.orderConfirmation.body], order);
    case 'shipping_confirmation':
      return text(t.shippingConfirmation, [t.shippingConfirmation.body], {
        ...order,
        complete: 'yes',
      });
    case 'shipping_update':
      return text(t.shippingUpdate, [t.shippingUpdate.body], order);
    case 'order_cancelled':
      return text(t.orderCancelled, [t.orderCancelled.body], { ...order, reason: 'other' });
    case 'order_refunded':
      return text(t.orderRefunded, [t.orderRefunded.body], {
        ...order,
        amount: '{{refund_amount}}',
      });
    case 'sign_in_code':
      return text(t.signInCode, [t.signInCode.body, t.signInCode.ignore], { code: '{{code}}' });
    case 'staff_new_order':
      return text(t.staffNewOrder, [t.staffNewOrder.body], {
        ...order,
        total: '{{order_total}}',
        customer: '{{customer_name}}',
      });
    case 'staff_contact_message':
      return text(t.staffContactMessage, [t.staffContactMessage.body], {
        name: '{{sender_name}}',
        email: '{{sender_email}}',
      });
    case 'order_invoice':
      return text(t.orderInvoice, [t.orderInvoice.body], order);
    case 'ready_for_pickup':
      return text(t.readyForPickup, [t.readyForPickup.body], order);
    case 'staff_capture_reminder':
      return text(t.staffCaptureReminder, [t.staffCaptureReminder.body], {
        ...order,
        total: '{{order_total}}',
      });
    case 'staff_low_stock':
      return text(t.staffLowStock, [t.staffLowStock.body]);
    case 'review_request':
      return text(t.reviewRequest, [t.reviewRequest.body], order);
    case 'abandoned_checkout':
      return text(t.abandonedCheckout, [t.abandonedCheckout.body, t.abandonedCheckout.discount], {
        code: '{{discount_code}}',
      });
  }
}

/** `fa-IR` as a browser would write it, or `null` for what is no language. */
export function canonicalLocale(locale: string): string | null {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? null;
  } catch {
    return null;
  }
}

const SAID: Readonly<Record<TemplateIssue['code'], string>> = Object.freeze({
  unknown_variable: 'This email has no such variable',
  malformed_variable: 'Write a variable as {{name}}',
});

function refusalOf(issues: readonly TemplateIssue[]): AppError {
  return validationError(
    issues.map(({ field, code, found }) => ({
      path: field,
      code,
      message: `${SAID[code]}: ${found}`,
    })),
    'The words cannot be used.',
  );
}

export class EmailTemplates {
  readonly #deps: {
    readonly clock: Clock;
    readonly ids: IdGenerator;
    readonly templates: () => TemplateRepository;
  };

  constructor(deps: {
    readonly clock: Clock;
    readonly ids: IdGenerator;
    readonly templates: () => TemplateRepository;
  }) {
    this.#deps = deps;
  }

  /** The languages with words of the store's own, by type. */
  async customized(): Promise<ReadonlyMap<NotificationType, readonly string[]>> {
    const saved = await this.#deps.templates().list();
    return Map.groupBy(saved, ({ type }) => type)
      .entries()
      .reduce(
        (all, [type, found]) => all.set(type, found.map(({ locale }) => locale).sort()),
        new Map<NotificationType, readonly string[]>(),
      );
  }

  async get(type: NotificationType, locale: string): Promise<Result<EditableTemplate, AppError>> {
    const canonical = canonicalLocale(locale);
    if (canonical === null) return err(noLanguage());
    return ok(await this.#read(type, canonical));
  }

  /** Behind the `settings:write` permission, which the tenant interceptor checks. */
  async replace(
    type: NotificationType,
    locale: string,
    expectedVersion: number,
    text: TemplateText,
  ): Promise<Result<TemplateChange, AppError>> {
    const canonical = canonicalLocale(locale);
    if (canonical === null) return err(noLanguage());
    const issues = templateIssues(type, text);
    if (issues.length > 0) return err(refusalOf(issues));
    const { clock, ids } = this.#deps;
    const templates = this.#deps.templates();
    const { subject, title, body } = text;
    const template: SavedTemplate = {
      type,
      locale: canonical,
      subject,
      title,
      body,
      version: expectedVersion + 1,
      updatedAt: clock.now(),
    };
    const saved =
      expectedVersion === UNSAVED_VERSION
        ? await templates.insert(ids.next(), template)
        : await templates.update(template, expectedVersion);
    const current = await this.#read(type, canonical);
    return ok(saved ? { kind: 'changed', template: current } : { kind: 'conflict', current });
  }

  async restore(
    type: NotificationType,
    locale: string,
  ): Promise<Result<EditableTemplate, AppError>> {
    const canonical = canonicalLocale(locale);
    if (canonical === null) return err(noLanguage());
    await this.#deps.templates().delete(type, canonical);
    return ok(await this.#read(type, canonical));
  }

  async #read(type: NotificationType, locale: string): Promise<EditableTemplate> {
    const saved = await this.#deps.templates().find(type, locale);
    const { subject, title, body } = saved ?? defaultTemplate(type, emailLanguage(locale));
    return {
      type,
      locale,
      subject,
      title,
      body,
      isCustomized: saved !== null,
      variables: TEMPLATE_VARIABLES[type],
      version: saved?.version ?? UNSAVED_VERSION,
      updatedAt: saved?.updatedAt ?? null,
    };
  }
}

/** Checked words that are not saved, for a preview. */
export function draftOf(
  type: NotificationType,
  text: TemplateText,
): Result<TemplateText, AppError> {
  const issues = templateIssues(type, text);
  return issues.length > 0 ? err(refusalOf(issues)) : ok(text);
}

const noLanguage = (): AppError =>
  validationError([{ path: 'locale', code: 'invalid_format', message: 'This is no language' }]);

/**
 * How an email is written to somebody who reads `locale`: with the store's words for it, or for
 * the language without its region; else in the platform's. The words of the platform between them,
 * such as "Total", are in the closest language there is.
 */
export async function wordsFor(
  templates: Pick<TemplateRepository, 'find'>,
  type: NotificationType,
  locale: string,
): Promise<{ readonly language: EmailLanguage; readonly template: TemplateText | null }> {
  const canonical = canonicalLocale(locale);
  const candidates =
    canonical === null ? [] : [...new Set([canonical, canonical.split('-')[0] ?? canonical])];
  for (const candidate of candidates) {
    const template = await templates.find(type, candidate);
    if (template !== null) {
      return {
        // Laid out and formatted in the merchant's language, whether or not the platform speaks it.
        language: { locale: candidate, messages: emailLanguage(candidate).messages },
        template,
      };
    }
  }
  return { language: emailLanguage(locale), template: null };
}
