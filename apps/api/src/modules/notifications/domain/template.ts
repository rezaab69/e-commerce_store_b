// The words a merchant gives an email (NTF-002; P6.6.1; security §6.1): plain text with variables,
// `{{order_name}}`, and nothing else: no condition, no loop, no markup, no code. A variable is
// replaced once, by text; what stands in its value is never read again. The layout escapes all of
// it, and a subject is one line, so that no value can add a header.
import type { NotificationType } from './notification.ts';

export interface TemplateText {
  readonly subject: string;
  readonly title: string;
  /** Paragraphs, with an empty line between two. */
  readonly body: string;
}

const OF_AN_ORDER = ['store_name', 'order_name', 'order_total', 'customer_name'] as const;

/** What each email can say, and nothing beyond what its recipient may know. */
export const TEMPLATE_VARIABLES = Object.freeze({
  order_confirmation: OF_AN_ORDER,
  shipping_confirmation: [...OF_AN_ORDER, 'tracking_company', 'tracking_number'],
  shipping_update: [...OF_AN_ORDER, 'tracking_company', 'tracking_number'],
  order_cancelled: OF_AN_ORDER,
  order_refunded: [...OF_AN_ORDER, 'refund_amount'],
  sign_in_code: ['store_name', 'code'],
  staff_new_order: OF_AN_ORDER,
  staff_contact_message: ['store_name', 'sender_name', 'sender_email'],
  abandoned_checkout: ['store_name', 'cart_total', 'discount_code'],
  order_invoice: ['store_name', 'order_name', 'order_total'],
  ready_for_pickup: [...OF_AN_ORDER, 'pickup_instructions'],
  staff_capture_reminder: OF_AN_ORDER,
  staff_low_stock: ['store_name', 'product_count'],
  review_request: ['store_name', 'order_name', 'customer_name'],
} as const satisfies Readonly<Record<NotificationType, readonly string[]>>);

export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[NotificationType][number];

export type TemplateValues = Readonly<Partial<Record<TemplateVariable, string>>>;

const VARIABLE = /(?<!\{)\{\{\s*([a-z_]{1,40})\s*\}\}(?!\})/g;

const variablesIn = (text: string): readonly string[] =>
  [...text.matchAll(VARIABLE)].map(([, name = '']) => name);

type TemplateField = keyof TemplateText;

export interface TemplateIssue {
  readonly field: TemplateField;
  readonly code: 'unknown_variable' | 'malformed_variable';
  /** What stands there. */
  readonly found: string;
}

/** Why the text cannot be used; empty when it can. */
export function templateIssues(
  type: NotificationType,
  text: TemplateText,
): readonly TemplateIssue[] {
  const known = new Set<string>(TEMPLATE_VARIABLES[type]);
  return (['subject', 'title', 'body'] as const).flatMap((field): readonly TemplateIssue[] => {
    const unknown = variablesIn(text[field]).filter((name) => !known.has(name));
    // Braces that are left over were meant to be a variable: better said now than sent.
    const rest = /\{\{[^\n]{0,60}|\}\}/.exec(text[field].replace(VARIABLE, ''));
    return [
      ...unknown.map((name) => ({ field, code: 'unknown_variable' as const, found: name })),
      ...(rest === null
        ? []
        : [{ field, code: 'malformed_variable' as const, found: rest[0].trim() }]),
    ];
  });
}

/** Replaces the variables; one without a value gives nothing. */
const filled = (text: string, values: TemplateValues): string =>
  text.replace(VARIABLE, (_whole, name: string) =>
    Object.hasOwn(values, name) ? (values[name as TemplateVariable] ?? '') : '',
  );

/** One line: whatever could end a header line becomes a space. */
export const oneLine = (text: string): string =>
  text
    // eslint-disable-next-line no-control-regex -- control characters are what must not stay
    .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();

const SUBJECT_MAX = 250;

export interface FilledTemplate {
  readonly subject: string;
  readonly title: string;
  readonly paragraphs: readonly string[];
}

/**
 * The words with their values. A paragraph around a variable that has nothing to say, such as the
 * code of a store that offers none, is left out.
 */
export function fillTemplate(
  { subject, title, body }: TemplateText,
  values: TemplateValues,
): FilledTemplate {
  const isEmpty = (name: string) => (values[name as TemplateVariable] ?? '') === '';
  return {
    subject: oneLine(filled(subject, values)).slice(0, SUBJECT_MAX),
    title: oneLine(filled(title, values)),
    paragraphs: body
      .split(/\n[^\S\n]*\n\s*/)
      .filter((paragraph) => paragraph.trim() !== '' && !variablesIn(paragraph).some(isEmpty))
      .map((paragraph) => filled(paragraph, values).trim()),
  };
}
