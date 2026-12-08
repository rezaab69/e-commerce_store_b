// Sending email (system architecture §13): the `EmailProvider` port and its SMTP adapter, which
// reaches Mailpit locally and any SMTP relay elsewhere. The notifications module (P4-WP10) adds
// templates and a delivery log on top; account emails of the identity module use it directly.
import { createTransport } from 'nodemailer';

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

export interface EmailProvider {
  /** Hands the message to the provider; rejects when it was not accepted. */
  send(message: EmailMessage): Promise<void>;
  close(): void;
}

export interface SmtpOptions {
  /** `smtp://` or `smtps://`, with credentials if the relay needs them. */
  readonly url: string;
  /** The `From` header, for example `StoreBuilder <no-reply@example.com>`. */
  readonly from: string;
}

/** Bounds every step, so a stalled relay fails the job, which then retries with backoff. */
const TIMEOUT_MS = 15_000;

export function createSmtpEmailProvider(options: SmtpOptions): EmailProvider {
  const url = new URL(options.url);
  url.searchParams.set('connectionTimeout', String(TIMEOUT_MS));
  url.searchParams.set('greetingTimeout', String(TIMEOUT_MS));
  url.searchParams.set('socketTimeout', String(TIMEOUT_MS));
  const transport = createTransport(url.toString(), { from: options.from });
  return {
    send: async (message) => {
      await transport.sendMail({
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    },
    close: () => {
      transport.close();
    },
  };
}
