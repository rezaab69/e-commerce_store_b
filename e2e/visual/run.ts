// `pnpm --filter @sb/e2e test:visual [-- --update-snapshots]`: the visual baselines in the
// Playwright image of the version this package uses, so that every machine renders the same
// pixels. The browser in the container reaches the development servers of `pnpm dev` on the host.
// Extra arguments go to `playwright test`.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const { version } = JSON.parse(
  readFileSync(new URL('../node_modules/@playwright/test/package.json', import.meta.url), 'utf8'),
) as { version: string };

const user =
  typeof process.getuid === 'function' && typeof process.getgid === 'function'
    ? ['--user', `${String(process.getuid())}:${String(process.getgid())}`]
    : [];

const result = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--init',
    '--ipc=host',
    ...user,
    '--add-host=host.docker.internal:host-gateway',
    '--env',
    'SB_VISUAL_HOST=host.docker.internal',
    '--env',
    'HOME=/tmp',
    '--volume',
    `${ROOT}:/work`,
    '--workdir',
    '/work/e2e',
    `mcr.microsoft.com/playwright:v${version}-noble`,
    'node',
    'node_modules/@playwright/test/cli.js',
    'test',
    '--config',
    'playwright.visual.config.ts',
    ...process.argv.slice(2),
  ],
  { stdio: 'inherit' },
);

process.exit(result.status ?? 1);
