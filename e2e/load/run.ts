// Runs the storefront's load baseline (P3.10.4, `storefront.k6.js`) in the image of the `k6`
// stage of tools/ci/scanners.Dockerfile, against the storefront listening on this machine:
// `pnpm load:storefront [store handle]`, `demo-large` by default. The full k6 summary goes to
// `.quality/load/storefront-load.json`; the baseline is kept in docs/operations/load-baseline.md.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { asCurrentUser, scannerImage } from '../quality/docker.ts';
import { QUALITY_DIR } from '../quality/store.ts';
import { STORES_PORT } from '../support/urls.ts';

const SCRIPT = fileURLToPath(new URL('storefront.k6.js', import.meta.url));
const REPORTS = `${QUALITY_DIR}load`;
mkdirSync(REPORTS, { recursive: true });

const result = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--init',
    ...asCurrentUser(),
    // k6 reaches the storefront on the host's loopback address.
    '--network=host',
    '--env',
    `STORE_HANDLE=${process.argv[2] ?? 'demo-large'}`,
    '--env',
    `STORES_PORT=${STORES_PORT}`,
    '--volume',
    `${SCRIPT}:/scripts/storefront.k6.js:ro`,
    '--volume',
    `${REPORTS}:/reports`,
    scannerImage('k6'),
    'run',
    '/scripts/storefront.k6.js',
  ],
  { stdio: 'inherit' },
);

process.exit(result.status ?? 1);
