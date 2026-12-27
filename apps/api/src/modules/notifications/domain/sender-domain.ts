// The address a store's emails come from, when it is the merchant's own (NTF-003, P7.8.4). One DNS
// record is asked for: the public half of a DKIM key made for this store. Whoever can publish it
// controls the domain, so the record proves that and signs the email at once, and with it the email
// passes DMARC, whose `From` domain must match a signature (RFC 7489 §3.1). The envelope stays the
// platform's, where bounces are read, so the merchant's SPF record is not asked for.
import { type AppError, err, ok, type Result, validationError } from '@sb/core';

type SenderStatus = 'pending' | 'verified' | 'failed';
type SenderProblem = 'missing' | 'mismatch' | 'dns_unavailable';

/** What DNS said about the record; `unknown` when it did not answer. */
export type RecordSeen = 'found' | 'missing' | 'mismatch' | 'unknown';

export interface SenderState {
  readonly status: SenderStatus;
  readonly problem: SenderProblem | null;
  /** Since when the record of a verified domain has been gone. */
  readonly failingSince: Date | null;
  readonly verifiedAt: Date | null;
  /** When the look began that `pending` is waiting for. */
  readonly requestedAt: Date;
  readonly lastCheckedAt: Date | null;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** A verified domain whose record is gone for this long is not sent from any more. */
export const GRACE_MS = 6 * HOUR_MS;
/** Nobody is made to wait for a record that was never created. */
export const GIVES_UP_AFTER_MS = 14 * DAY_MS;

const ADDRESS =
  /^(?=.{3,254}$)([a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?)@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9]))$/;

/** Mailboxes for everybody: nobody but their provider can publish a record there. */
const MAILBOX_PROVIDERS: ReadonlySet<string> = new Set([
  'aol.com',
  'chmail.ir',
  'gmail.com',
  'gmx.com',
  'gmx.net',
  'googlemail.com',
  'hotmail.com',
  'icloud.com',
  'live.com',
  'mail.com',
  'mail.ru',
  'mailfa.com',
  'me.com',
  'msn.com',
  'outlook.com',
  'proton.me',
  'protonmail.com',
  'rocketmail.com',
  'yahoo.com',
  'yandex.com',
  'yandex.ru',
  'ymail.com',
]);

export interface SenderAddress {
  /** `hello@brand.com`, in lower case. */
  readonly address: string;
  readonly domain: string;
}

const refusal = (code: string, message: string) =>
  err(validationError([{ path: 'address', code, message }]));

/** The address in what a merchant typed, when their store may send from it. */
export function senderAddress(
  input: string,
  /** The platform's own domains: they and every name under them are refused. */
  platformDomains: readonly string[],
): Result<SenderAddress, AppError> {
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- the length is checked first, at most 254, and every label is bounded
  const address = input.trim().toLowerCase();
  const match = ADDRESS.exec(address);
  const domain = match?.[2];
  if (domain === undefined || address.includes('..')) {
    return refusal('invalid_address', 'Must be an email address, such as hello@brand.com.');
  }
  if (MAILBOX_PROVIDERS.has(domain)) {
    return refusal('mailbox_provider', 'Must be an address at a domain of your own.');
  }
  if (platformDomains.some((own) => domain === own || domain.endsWith(`.${own}`))) {
    return refusal('address_not_allowed', 'This address cannot be used.');
  }
  return ok({ address, domain });
}

export interface DnsText {
  readonly name: string;
  readonly value: string;
}

/** The record the merchant creates (RFC 6376 §3.6.1). */
export function dkimRecord(sender: {
  readonly domain: string;
  readonly selector: string;
  readonly publicKey: string;
}): DnsText {
  return {
    name: `${sender.selector}._domainkey.${sender.domain}`,
    value: `v=DKIM1; k=rsa; p=${sender.publicKey}`,
  };
}

/** What a domain without a DMARC policy is advised to publish; large mailbox providers want one. */
export function dmarcRecord(domain: string): DnsText {
  return { name: `_dmarc.${domain}`, value: 'v=DMARC1; p=none' };
}

const publicKeyOf = (record: string): string | undefined =>
  record
    .split(';')
    .map((tag) => tag.replaceAll(/\s/g, ''))
    .find((tag) => tag.startsWith('p='))
    ?.slice(2);

/** Whether one of the TXT records found at the name is the key, however it is written. */
export function keySeen(records: readonly string[] | null, publicKey: string): RecordSeen {
  if (records === null) return 'unknown';
  const keys = records.map(publicKeyOf).filter((key) => key !== undefined);
  if (keys.includes(publicKey)) return 'found';
  return keys.length === 0 ? 'missing' : 'mismatch';
}

/** What a look at DNS makes of the domain. */
export function afterLook(state: SenderState, seen: RecordSeen, now: Date): SenderState {
  const looked = { ...state, lastCheckedAt: now };
  if (seen === 'found') {
    return {
      ...looked,
      status: 'verified',
      problem: null,
      failingSince: null,
      verifiedAt: state.verifiedAt ?? now,
    };
  }
  // A server that does not answer says nothing about the record.
  if (seen === 'unknown') return { ...looked, problem: state.problem ?? 'dns_unavailable' };
  if (state.status === 'verified') {
    const since = state.failingSince ?? now;
    if (now.getTime() - since.getTime() < GRACE_MS) {
      return { ...looked, problem: seen, failingSince: since };
    }
    return { ...looked, status: 'failed', problem: seen, failingSince: since };
  }
  const waited = now.getTime() - state.requestedAt.getTime();
  return { ...looked, status: waited >= GIVES_UP_AFTER_MS ? 'failed' : 'pending', problem: seen };
}

/**
 * How long until the next look; `null` when the nightly one is soon enough. Often at first, while
 * the merchant is watching.
 */
export function nextLookIn(state: SenderState, now: Date): number | null {
  if (state.status === 'failed') return null;
  if (state.status === 'verified') return state.failingSince === null ? null : HOUR_MS;
  const waited = now.getTime() - state.requestedAt.getTime();
  if (waited < HOUR_MS) return MINUTE_MS;
  return waited < DAY_MS ? 15 * MINUTE_MS : HOUR_MS;
}
