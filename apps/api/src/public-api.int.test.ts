// P8-WP1 Verify: programs that know only the public documentation. The commands of the guide
// “Getting started” are run as they are printed, and the SDK's sample integration keeps a store the
// same as a warehouse. Both are processes of their own, with an address and a token.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { setApiAccess } from '../test/staff-limit.ts';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

let harness: Harness;
let merchant: Merchant;

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('documented');
  await setApiAccess(harness.api, inject('testServices').database.system, merchant.storeUuid);
});

afterAll(async () => {
  await harness.close();
});

/** A token made in the admin, and the environment of the program that it is for. */
async function environment(permissions: readonly string[]): Promise<Record<string, string>> {
  const made = await harness.call('POST', `/admin/v1/stores/${merchant.storeId}/api-tokens`, {
    cookie: merchant.cookie,
    body: { name: 'Documented', permissions },
  });
  expect(made.status, made.text).toBe(201);
  return {
    // eslint-disable-next-line no-restricted-properties -- where the programs find `curl` and `node`
    PATH: process.env.PATH ?? '',
    API_URL: harness.url,
    STORE_ID: merchant.storeId,
    STORE_TOKEN: String(made.body.secret),
  };
}

describe('a program made from the public documentation', () => {
  it('follows the guide “Getting started” to the letter', async () => {
    const guide = await readFile(`${ROOT}apps/web/content/developers/getting-started.md`, 'utf8');
    const [setup, ...commands] = [...guide.matchAll(/^```sh\n([\s\S]*?)\n```$/gm)].map(
      ([, code = '']) => code.replaceAll('{API_URL}', harness.url),
    );
    expect(setup).toMatch(/^export STORE_ID=.*\nexport STORE_TOKEN=/);
    expect(commands).toHaveLength(2);

    const env = await environment(['store:read', 'products:read', 'products:write']);
    const answers: Record<string, unknown>[] = [];
    // The last one twice: its Idempotency-Key makes that harmless, as the guide says.
    for (const command of [...commands, ...commands.slice(-1)]) {
      const { stdout } = await run('bash', ['-c', command], { env });
      answers.push(JSON.parse(stdout) as Record<string, unknown>);
    }

    expect(answers[0]).toMatchObject({ id: merchant.storeId });
    expect(answers[1]).toMatchObject({ title: 'Desk lamp', status: 'draft' });
    expect(answers[2]?.id).toBe(answers[1]?.id);
  });

  it('keeps a store the same as a warehouse, with the SDK', async () => {
    const env = await environment([
      'products:read',
      'products:write',
      'inventory:read',
      'inventory:write',
    ]);
    const sync = async () => {
      const { stdout } = await run('node', ['examples/warehouse.ts'], {
        cwd: `${ROOT}packages/sdk`,
        env,
      });
      return JSON.parse(stdout) as unknown;
    };

    expect(await sync()).toEqual({ added: 3, corrected: 3 });
    // Nothing is left to do, which it can only know by reading what it wrote.
    expect(await sync()).toEqual({ added: 0, corrected: 0 });
  });
});
