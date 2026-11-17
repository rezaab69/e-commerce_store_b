import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runProcess } from './process.ts';

// Runs the real entry point with Node.js type stripping, as `pnpm infra:<command>` does.
const cli = join(import.meta.dirname, 'cli.ts');

function infra(args: readonly string[], env: Record<string, string> = {}) {
  return runProcess(process.execPath, [cli, ...args], { env, capture: true });
}

// Each test starts a Node.js process, which takes seconds when every package's tests run at once.
describe('pnpm infra:<command>', { timeout: 30_000 }, () => {
  it('prints the usage', async () => {
    const result = await infra(['help']);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Usage: pnpm infra:<command>');
  });

  it('rejects an unknown command', async () => {
    const result = await infra(['start']);
    expect(result.code).toBe(2);
    expect(result.stdout).toContain('Unknown command: start');
  });

  it('refuses to start with an invalid configuration, naming every problem', async () => {
    const result = await infra(['status'], {
      SB_POSTGRES_PORT: '99999',
      SB_STORAGE_BUCKET: 'Bad_Bucket',
    });
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('Invalid environment configuration:');
    expect(result.stdout).toContain('SB_POSTGRES_PORT: must be a whole number from 1 to 65535');
    expect(result.stdout).toContain('SB_STORAGE_BUCKET: must be a valid S3 bucket name');
  });
});
