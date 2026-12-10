#!/usr/bin/env node
// Manifest extraction at build time (P3.1.3): loads a theme's entry module, which exports the
// result of `defineTheme` as `theme`, and writes its manifest as JSON. With `--check`, it compares
// instead and fails when the file is missing or stale, so a pipeline can prove the committed
// manifest matches the code.
//
//   sb-theme-manifest <theme entry> <manifest.json> [--check]
//
// The entry is TypeScript with JSX, which Node.js cannot run by itself: Vite's module runner
// (`runnerImport`, experimental in Vite 8) transforms it.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { argv, exit, stderr, stdout } from 'node:process';

import { runnerImport } from 'vite';

import { serializeManifest } from '../document/manifest.ts';
import type { ThemeDefinition } from '../define.ts';

function isTheme(value: unknown): value is ThemeDefinition {
  return (
    typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'theme'
  );
}

async function main(args: readonly string[]): Promise<number> {
  const check = args.includes('--check');
  const [entry, output] = args.filter((arg) => arg !== '--check');
  if (entry === undefined || output === undefined) {
    stderr.write('Usage: sb-theme-manifest <theme entry> <manifest.json> [--check]\n');
    return 2;
  }
  const { module } = await runnerImport<{ readonly theme?: unknown }>(resolve(entry), {
    configFile: false,
    logLevel: 'error',
    mode: 'production',
  });
  if (!isTheme(module.theme)) {
    stderr.write(`${entry} exports no theme: export the result of defineTheme as \`theme\`.\n`);
    return 1;
  }
  const manifest = serializeManifest(module.theme.manifest);
  if (check) {
    const existing = await readFile(output, 'utf8').catch(() => null);
    if (existing !== manifest) {
      stderr.write(
        `${output} is not the manifest of ${entry}: run sb-theme-manifest without --check.\n`,
      );
      return 1;
    }
    stdout.write(`${output} is up to date.\n`);
    return 0;
  }
  await writeFile(output, manifest);
  stdout.write(`Wrote ${output}.\n`);
  return 0;
}

exit(await main(argv.slice(2)));
