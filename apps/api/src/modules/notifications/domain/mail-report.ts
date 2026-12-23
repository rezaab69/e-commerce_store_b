// What mail servers send back about an email (P4.10.4): that it could not be delivered (a delivery
// status notification, RFC 3464) or that its recipient called it spam (a feedback report, RFC 5965).
// Both bring the headers of the original along, whose `Message-ID` names the email in the log. A
// report comes from outside, so it is only ever looked up: it changes the status of one email.
import { isUuid, type Uuid } from '@sb/core';

export interface MailReport {
  /** The machine-readable part. */
  readonly status: string;
  /** The headers of the email it is about, or the whole of it. */
  readonly original: string;
  readonly kind: 'delivery' | 'feedback';
}

interface MailReturn {
  readonly storeId: Uuid;
  readonly messageId: Uuid;
  readonly status: 'bounced' | 'complained';
  /** What the mail server said. */
  readonly error: string | null;
}

/** `ignored`: understood, and nothing to do, such as a delay. `unknown`: for a person to read. */
export type ReportOutcome =
  | { readonly kind: 'returned'; readonly mail: MailReturn }
  | { readonly kind: 'ignored' }
  | { readonly kind: 'unknown' };

const HEX = 32;

/** The first part of the `Message-ID` of a store's email: which one it is, of which store. */
export function referenceOf(storeId: Uuid, messageId: Uuid): string {
  return `${storeId.replaceAll('-', '')}.${messageId.replaceAll('-', '')}`;
}

function uuidOf(hex: string): Uuid | null {
  if (hex.length !== HEX) return null;
  const text = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
  return isUuid(text) ? text : null;
}

function readReference(messageId: string): Pick<MailReturn, 'storeId' | 'messageId'> | null {
  const start = messageId.lastIndexOf('<') + 1;
  const [store = '', message = ''] = (messageId.slice(start).split('@')[0] ?? '')
    .toLowerCase()
    .split('.');
  const [storeId, id] = [uuidOf(store), uuidOf(message)];
  return storeId === null || id === null ? null : { storeId, messageId: id };
}

/** The fields of a header block, by lowercase name; the first of a name counts, folds are joined. */
function fieldsOf(text: string): ReadonlyMap<string, string> {
  const fields = new Map<string, string>();
  let last: string | null = null;
  for (const line of text.split('\n').map((raw) => raw.replace('\r', ''))) {
    if (line.startsWith(' ') || line.startsWith('\t')) {
      if (last !== null) fields.set(last, `${fields.get(last) ?? ''} ${line.trim()}`);
      continue;
    }
    const colon = line.indexOf(':');
    const name = line.slice(0, Math.max(colon, 0)).trim().toLowerCase();
    last = colon > 0 && !fields.has(name) ? name : null;
    if (last !== null) fields.set(last, line.slice(colon + 1).trim());
  }
  return fields;
}

/** The headers of a message: up to its first empty line. */
function headersOf(original: string): ReadonlyMap<string, string> {
  const [headers = ''] = original.replaceAll('\r\n', '\n').trimStart().split('\n\n');
  return fieldsOf(headers);
}

export function readReport({ kind, status, original }: MailReport): ReportOutcome {
  const report = fieldsOf(status);
  if (kind === 'feedback') {
    if (report.get('feedback-type')?.toLowerCase() === 'not-spam') return { kind: 'ignored' };
  } else {
    const action = report.get('action')?.toLowerCase();
    if (action === undefined) return { kind: 'unknown' };
    // Delayed, relayed or delivered: it may still arrive, or has.
    if (action !== 'failed') return { kind: 'ignored' };
  }
  const named = readReference(headersOf(original).get('message-id') ?? '');
  if (named === null) return { kind: 'unknown' };
  return {
    kind: 'returned',
    mail: {
      ...named,
      status: kind === 'feedback' ? 'complained' : 'bounced',
      error:
        kind === 'feedback'
          ? null
          : (report.get('diagnostic-code') ?? report.get('status') ?? null),
    },
  };
}
