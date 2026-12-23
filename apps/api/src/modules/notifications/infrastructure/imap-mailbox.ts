// The mailbox that returned email arrives in, over IMAP (P4.10.4; ADR-022). Of each unread message
// only the machine-readable parts of a report are fetched, and no more than a bounded size of them:
// anyone can write to the address. What was understood is deleted, since it names shoppers; the rest
// is marked as read and left to a person.
import { buffer } from 'node:stream/consumers';

import { ImapFlow, type MessageStructureObject } from 'imapflow';

import type { MailReport } from '../domain/mail-report.ts';

export interface ReturnedMail {
  /**
   * Hands every unread message's report to `handle`, which answers whether it was understood; a
   * message without one is not handed over. Returns how many messages there were.
   */
  read(handle: (report: MailReport) => Promise<boolean>): Promise<number>;
}

const TIMEOUT_MS = 15_000;
/** Messages of one visit; the next one takes more. */
const VISIT = 100;
const PART_MAX_BYTES = 64 * 1024;

const STATUS_PARTS: ReadonlyMap<string, MailReport['kind']> = new Map([
  ['message/delivery-status', 'delivery'],
  ['message/feedback-report', 'feedback'],
]);
const ORIGINAL_PARTS: ReadonlySet<string> = new Set([
  'text/rfc822-headers',
  'message/rfc822-headers',
  'message/rfc822',
]);

interface ReportParts {
  readonly kind: MailReport['kind'];
  readonly status: string;
  readonly original: string;
}

function partsOf(structure: MessageStructureObject | undefined): ReportParts | null {
  // The parts of the report itself: what is inside the original is not looked at.
  const parts = structure?.childNodes ?? [];
  const status = parts.find(({ type }) => STATUS_PARTS.has(type.toLowerCase()));
  const original = parts.find(({ type }) => ORIGINAL_PARTS.has(type.toLowerCase()));
  const kind = STATUS_PARTS.get(status?.type.toLowerCase() ?? '');
  if (kind === undefined || status?.part === undefined || original?.part === undefined) return null;
  return { kind, status: status.part, original: original.part };
}

export class ImapMailbox implements ReturnedMail {
  readonly #url: URL;

  constructor(url: string) {
    this.#url = new URL(url);
  }

  async read(handle: (report: MailReport) => Promise<boolean>): Promise<number> {
    const { hostname, port, protocol, username, password, pathname } = this.#url;
    const secure = protocol === 'imaps:';
    const client = new ImapFlow({
      host: hostname,
      port: port === '' ? (secure ? 993 : 143) : Number(port),
      secure,
      auth: { user: decodeURIComponent(username), pass: decodeURIComponent(password) },
      logger: false,
      disableAutoIdle: true,
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    });
    // Without a listener a connection that breaks later would end the process; the call in
    // progress rejects as well, and that is what the job reports.
    client.on('error', () => undefined);
    await client.connect();
    try {
      const folder = decodeURIComponent(pathname.slice(1));
      const lock = await client.getMailboxLock(folder === '' ? 'INBOX' : folder);
      try {
        const unread = await client.search({ seen: false }, { uid: true });
        const visited = Array.isArray(unread) ? unread.slice(0, VISIT) : [];
        for (const uid of visited) await this.#visit(client, String(uid), handle);
        return visited.length;
      } finally {
        lock.release();
      }
    } finally {
      await client.logout().catch(() => {
        client.close();
      });
    }
  }

  async #visit(
    client: ImapFlow,
    uid: string,
    handle: (report: MailReport) => Promise<boolean>,
  ): Promise<void> {
    const message = await client.fetchOne(uid, { bodyStructure: true }, { uid: true });
    const parts = message === false ? null : partsOf(message.bodyStructure);
    const understood =
      parts !== null &&
      (await handle({
        kind: parts.kind,
        status: await this.#part(client, uid, parts.status),
        original: await this.#part(client, uid, parts.original),
      }));
    if (understood) await client.messageDelete(uid, { uid: true });
    else await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
  }

  async #part(client: ImapFlow, uid: string, part: string): Promise<string> {
    const { content } = await client.download(uid, part, { uid: true, maxBytes: PART_MAX_BYTES });
    return content === undefined ? '' : (await buffer(content)).toString('utf8');
  }
}
