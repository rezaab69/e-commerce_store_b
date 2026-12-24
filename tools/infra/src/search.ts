import { createHmac } from 'node:crypto';

import { z } from 'zod';

/**
 * The API key the api and worker processes use instead of the master key. Meilisearch derives a
 * key's value from its uid and the master key, so a fixed uid gives the same value on every
 * machine that uses the same master key, and replacing the key keeps the value.
 */
export const SEARCH_KEY = Object.freeze({
  uid: '3a85bb4c-b950-44ee-82af-3aabbfdf8db9',
  name: 'storebuilder-app',
  description: 'For the api and worker processes. Managed by pnpm infra:bootstrap.',
  actions: Object.freeze([
    'documents.*',
    'indexes.*',
    'search',
    'settings.*',
    'stats.get',
    'tasks.get',
  ]),
  indexes: Object.freeze(['*']),
  expiresAt: null,
});

/** The application key's value, as Meilisearch derives it: the settings need it before it exists. */
export function searchKeyValue(masterKey: string): string {
  return createHmac('sha256', masterKey).update(SEARCH_KEY.uid).digest('hex');
}

const storedKeySchema = z.object({
  key: z.string(),
  name: z.string().nullable(),
  description: z.string().nullable(),
  actions: z.array(z.string()),
  indexes: z.array(z.string()),
  expiresAt: z.string().nullable(),
});

export interface SearchKeyResult {
  readonly key: string;
  readonly outcome: 'created' | 'unchanged' | 'replaced';
}

/** Makes sure the application key exists with exactly the permissions of SEARCH_KEY. */
export async function bootstrapSearch(
  fetchFn: typeof fetch,
  baseUrl: string,
  masterKey: string,
): Promise<SearchKeyResult> {
  const headers = { Authorization: `Bearer ${masterKey}`, 'Content-Type': 'application/json' };
  const keyUrl = `${baseUrl}/keys/${SEARCH_KEY.uid}`;

  const create = async (): Promise<string> => {
    const response = await fetchFn(`${baseUrl}/keys`, {
      method: 'POST',
      headers,
      body: JSON.stringify(SEARCH_KEY),
    });
    if (response.status !== 201) throw await unexpected(response, 'creating the application key');
    return storedKeySchema.parse(await response.json()).key;
  };

  const current = await fetchFn(keyUrl, { headers });
  if (current.status === 404) return { key: await create(), outcome: 'created' };
  if (current.status !== 200) throw await unexpected(current, 'reading the application key');
  const stored = storedKeySchema.parse(await current.json());
  if (matches(stored)) return { key: stored.key, outcome: 'unchanged' };

  // A key's actions and indexes cannot be changed in place.
  const deleted = await fetchFn(keyUrl, { method: 'DELETE', headers });
  if (deleted.status !== 204) throw await unexpected(deleted, 'replacing the application key');
  return { key: await create(), outcome: 'replaced' };
}

function matches(stored: z.output<typeof storedKeySchema>): boolean {
  return (
    stored.name === SEARCH_KEY.name &&
    stored.description === SEARCH_KEY.description &&
    stored.expiresAt === SEARCH_KEY.expiresAt &&
    sameItems(stored.actions, SEARCH_KEY.actions) &&
    sameItems(stored.indexes, SEARCH_KEY.indexes)
  );
}

function sameItems(a: readonly string[], b: readonly string[]): boolean {
  const sorted = (items: readonly string[]): string =>
    items.toSorted((x, y) => (x < y ? -1 : x > y ? 1 : 0)).join('\n');
  return sorted(a) === sorted(b);
}

async function unexpected(response: Response, action: string): Promise<Error> {
  const body = (await response.text()).slice(0, 300);
  return new Error(`Meilisearch answered ${response.status} when ${action}: ${body}`);
}
