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

/**
 * The link to `path` in the latest email to `to`, waiting until the worker has sent it: the
 * admin's address with the token in the fragment, as in `/verify-email#token=…`.
 */
export async function emailedLink(to: string, path: string): Promise<string> {
  const pattern = new RegExp(`https?://[^\\s"<>]+${path}#token=[^\\s"<>]+`);
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const { messages } = await getJson<{ messages: readonly MessageSummary[] }>(
          `/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
        );
        for (const summary of messages) {
          const message = await getJson<Message>(`/api/v1/message/${summary.ID}`);
          link = pattern.exec(message.Text)?.[0];
          if (link !== undefined) return link;
        }
        return undefined;
      },
      { message: `an email to ${to} with a link to ${path}`, timeout: 30_000 },
    )
    .toBeDefined();
  return link ?? '';
}
