// The emails the worker sent, read from Mailpit's API (infrastructure §3), and the links in them.
import { expect } from '@playwright/test';

import { MAIL_URL } from './urls.ts';

interface MessageSummary {
  readonly ID: string;
  readonly Subject: string;
}

interface Message {
  readonly Text: string;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${MAIL_URL}${path}`);
  if (!response.ok) throw new Error(`Mailpit answered ${String(response.status)} for ${path}`);
  return (await response.json()) as T;
}

/** The first match of `pattern` in the emails to `to`, newest first, once the worker sent one. */
async function emailed(to: string, pattern: RegExp, what: string): Promise<string> {
  let found: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = await getJson<{ messages: readonly MessageSummary[] }>(
          `/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
        );
        for (const summary of messages) {
          const message = await getJson<Message>(`/api/v1/message/${summary.ID}`);
          found = pattern.exec(message.Text)?.[0];
          if (found !== undefined) return found;
        }
        return undefined;
      },
      { message: `an email to ${to} with ${what}`, timeout: 30_000 },
    )
    .toBeDefined();
  return found ?? '';
}

/**
 * The link to `path` in the latest email to `to`: the admin's address with the token in the
 * fragment, as in `/verify-email#token=…`.
 */
export function emailedLink(to: string, path: string): Promise<string> {
  const pattern = new RegExp(`https?://[^\\s"<>]+${path}#token=[^\\s"<>]+`);
  return emailed(to, pattern, `a link to ${path}`);
}

/** The sign-in code in the only email a store sent to `to`. */
export function emailedCode(to: string): Promise<string> {
  return emailed(to, /\b[0-9]{6}\b/, 'a sign-in code');
}

/** The address of the order's page in a store's email to `to`. */
export function emailedOrderPage(to: string): Promise<string> {
  return emailed(to, /https?:\/\/[^\s"<>]+\/orders\/[^\s"<>]+/, 'the page of an order');
}

/**
 * The subjects of all the emails to `to`, in alphabetical order. Each email is a job of its own, so
 * two that were asked for moments apart may arrive either way around (commerce flows §13).
 */
export async function emailedSubjects(to: string): Promise<string[]> {
  const { messages } = await getJson<{ messages: readonly MessageSummary[] }>(
    `/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
  );
  return messages.map(({ Subject }) => Subject).sort();
}
