// Sending email (system architecture §13): the `EmailProvider` port and its SMTP adapter, which
// reaches Mailpit locally and any SMTP relay elsewhere (decision D8, ADR-022). The notifications
// module writes the emails of stores and keeps their log; account emails of the identity and
// tenancy modules use it directly.
import { createTransport } from 'nodemailer';

export interface SignedSender {
  readonly address: string;
  readonly domain: string;
  /** The DNS name of the public key: `<selector>._domainkey.<domain>`. */
  readonly selector: string;
  /** PEM. */
  readonly privateKey: string;
}

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  /** Whose name the recipient sees; the address stays the platform's. The platform's by default. */
  readonly fromName?: string | undefined;
  /**
   * The address of a store's own that it comes from, instead of the platform's, with the key that
   * signs it (DKIM): without the signature mail servers would take it for a forgery.
   */
  readonly sender?: SignedSender | undefined;
  /** Where an answer goes, when not to the sender. */
  readonly replyTo?: string | undefined;
  /**
   * Names the email in the `Message-ID`, unique for ever: a bounce brings it back, and the same
   * email sent twice keeps it. The provider's own by default.
   */
  readonly reference?: string | undefined;
  /**
   * Where the reader of a marketing email gets no more of them: a page, and what a mail program
   * posts to for its own button (RFC 2369, RFC 8058).
   */
  readonly unsubscribeUrl?: string | undefined;
}

/** The mail server will not deliver this email, however often it is asked. */
export class EmailRefusedError extends Error {
  override readonly name = 'EmailRefusedError';
}

export interface EmailProvider {
  /** As the email log names it. */
  readonly name: string;
  /**
   * Hands the message to the provider and answers the `Message-ID` it was sent with.
   *
   * @throws {EmailRefusedError} when the recipient or the message was refused for good.
   * @throws any other error when it may work later.
   */
  send(message: EmailMessage): Promise<string>;
  close(): void;
}

export interface SmtpOptions {
  /** `smtp://` or `smtps://`, with credentials if the relay needs them. */
  readonly url: string;
  /** The `From` header, for example `StoreBuilder <no-reply@example.com>`. */
  readonly from: string;
  /** Where undeliverable email is returned to (the envelope's sender); the sender by default. */
  readonly bounceAddress?: string | undefined;
}

/** Bounds every step, so a stalled relay fails the job, which then retries with backoff. */
const TIMEOUT_MS = 15_000;

/** The address in `Name <address>`, or the text itself. */
function addressOf(from: string): string {
  const start = from.lastIndexOf('<');
  const end = from.lastIndexOf('>');
  return start !== -1 && end > start ? from.slice(start + 1, end).trim() : from.trim();
}

/** The steps of SMTP whose refusal is about this email, not about the relay's own setup. */
const ABOUT_THE_EMAIL: ReadonlySet<unknown> = new Set(['RCPT TO', 'DATA']);

function refusalOf(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const { permanent, command, response } = error as Error & {
    readonly permanent?: unknown;
    readonly command?: unknown;
    readonly response?: unknown;
  };
  if (permanent !== true || !ABOUT_THE_EMAIL.has(command)) return null;
  return typeof response === 'string' ? response : error.message;
}

export function createSmtpEmailProvider(options: SmtpOptions): EmailProvider {
  const url = new URL(options.url);
  url.searchParams.set('connectionTimeout', String(TIMEOUT_MS));
  url.searchParams.set('greetingTimeout', String(TIMEOUT_MS));
  url.searchParams.set('socketTimeout', String(TIMEOUT_MS));
  const transport = createTransport(url.toString(), { from: options.from });
  const address = addressOf(options.from);
  const domain = address.slice(address.lastIndexOf('@') + 1);
  return {
    name: 'smtp',
    send: async ({
      to,
      subject,
      text,
      html,
      fromName,
      replyTo,
      reference,
      unsubscribeUrl,
      sender,
    }) => {
      try {
        const { messageId } = await transport.sendMail({
          to,
          subject,
          text,
          html,
          ...(fromName === undefined && sender === undefined
            ? {}
            : { from: { name: fromName ?? '', address: sender?.address ?? address } }),
          ...(sender === undefined
            ? {}
            : {
                dkim: {
                  domainName: sender.domain,
                  keySelector: sender.selector,
                  privateKey: sender.privateKey,
                },
              }),
          ...(replyTo === undefined ? {} : { replyTo }),
          ...(reference === undefined ? {} : { messageId: `<${reference}@${domain}>` }),
          // Where it is returned to is always the platform's, also for a store's own address.
          envelope: { from: options.bounceAddress ?? address, to },
          // No holiday notices in answer (RFC 3834).
          headers: {
            'Auto-Submitted': 'auto-generated',
            ...(unsubscribeUrl === undefined
              ? {}
              : {
                  'List-Unsubscribe': `<${unsubscribeUrl}>`,
                  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
                }),
          },
        });
        return messageId;
      } catch (error) {
        const refusal = refusalOf(error);
        throw refusal === null ? error : new EmailRefusedError(refusal, { cause: error });
      }
    },
    close: () => {
      transport.close();
    },
  };
}
