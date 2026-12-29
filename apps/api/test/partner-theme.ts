// A partner with a development store, and a theme of theirs, for integration tests of what partners
// submit (P8-WP4). The theme is the one `sb-theme init` makes, under a name of its own.
import { randomUUID } from 'node:crypto';

import { readThemeFolder, STARTER } from '@sb/theme-cli';
import type { ThemeFiles } from '@sb/theme-check';
import type { Pool } from 'pg';
import { expect } from 'vitest';

import type { Harness, Merchant, Person } from './api-harness.ts';

/** Confirms the merchant's email address and fills in the partner profile. */
export async function makePartner(harness: Harness, system: Pool, person: Merchant): Promise<void> {
  await system.query('update platform.users set email_verified_at = now() where email = $1', [
    person.email,
  ]);
  const reply = await harness.call(
    'PUT',
    `/admin/v1/organizations/${person.organizationId}/partner`,
    { cookie: person.cookie, body: { name: 'Studio North', contactEmail: 'hello@studio.example' } },
  );
  expect(reply.status, reply.text).toBe(200);
}

export async function developmentStore(harness: Harness, partner: Merchant): Promise<string> {
  const reply = await harness.call(
    'POST',
    `/admin/v1/organizations/${partner.organizationId}/stores`,
    {
      cookie: partner.cookie,
      body: {
        name: 'Theme workshop',
        handle: `workshop-${randomUUID().slice(0, 8)}`,
        countryCode: 'DE',
        currencyCode: 'EUR',
        timezone: 'Europe/Berlin',
        defaultLocale: 'en',
        isDevelopment: true,
      },
    },
  );
  expect(reply.status, reply.text).toBe(201);
  return String(reply.body.id);
}

/** The starter's files as a theme called `slug`, in this version. */
export function themeFiles(slug: string, version = '1.0.0'): ThemeFiles {
  const files = readThemeFolder(STARTER);
  const renamed = (path: string, change: (text: string) => string) => ({
    [path]: change(files[path] ?? ''),
  });
  return {
    ...files,
    ...renamed('theme.json', (text) => text.replace('"starter"', JSON.stringify(slug))),
    ...renamed('manifest.json', (text) =>
      text
        .replace('"name": "starter"', `"name": ${JSON.stringify(slug)}`)
        .replace('"version": "1.0.0"', `"version": ${JSON.stringify(version)}`),
    ),
  };
}

export const submit = (
  harness: Harness,
  person: Pick<Person, 'cookie'>,
  storeId: string,
  files: ThemeFiles,
): ReturnType<Harness['call']> =>
  harness.call('POST', `/admin/v1/stores/${storeId}/theme-submissions`, {
    cookie: person.cookie,
    body: { format: 1, files },
  });
