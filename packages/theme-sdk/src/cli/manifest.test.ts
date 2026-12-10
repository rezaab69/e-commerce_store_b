// @vitest-environment node
// The manifest command (P3.1.3), run as a theme's build runs it: in its own Node.js process.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { theme } from '../../test/fixture-theme/theme.tsx';
import { serializeManifest } from '../document/manifest.ts';

const run = promisify(execFile);
const ROOT = join(import.meta.dirname, '..', '..');
const COMMAND = join(ROOT, 'src', 'cli', 'manifest.ts');
const THEME = join(ROOT, 'test', 'fixture-theme', 'theme.tsx');

async function manifestCommand(...args: string[]) {
  try {
    const { stdout, stderr } = await run(process.execPath, [COMMAND, ...args], { cwd: ROOT });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

let directory = '';
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'sb-theme-manifest-'));
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

// Each test starts up to three Node.js processes, about a second each alone and several times
// that while every package's tests run at once.
describe('sb-theme-manifest', { timeout: 30_000 }, () => {
  it('writes the manifest of a theme’s entry module', async () => {
    const output = join(directory, 'manifest.json');
    const result = await manifestCommand(THEME, output);
    expect(result).toMatchObject({ code: 0, stdout: `Wrote ${output}.\n` });
    expect(await readFile(output, 'utf8')).toBe(serializeManifest(theme.manifest));
  });

  it('checks a committed manifest against the code', async () => {
    const output = join(directory, 'checked.json');
    await writeFile(output, serializeManifest(theme.manifest));
    expect(await manifestCommand(THEME, output, '--check')).toMatchObject({
      code: 0,
      stdout: `${output} is up to date.\n`,
    });
    await writeFile(output, '{}\n');
    const stale = await manifestCommand(THEME, output, '--check');
    expect(stale.code).toBe(1);
    expect(stale.stderr).toContain('is not the manifest of');
    const missing = await manifestCommand(THEME, join(directory, 'missing.json'), '--check');
    expect(missing.code).toBe(1);
  });

  it('refuses a module that exports no theme, and explains its usage', async () => {
    const notTheme = join(directory, 'not-theme.ts');
    await writeFile(notTheme, 'export const theme = { kind: "section" };\n');
    const refused = await manifestCommand(notTheme, join(directory, 'x.json'));
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('exports no theme');
    const usage = await manifestCommand();
    expect(usage.code).toBe(2);
    expect(usage.stderr).toContain('Usage: sb-theme-manifest');
  });
});
