// P3.10.1: Lighthouse CI on the home, product and collection pages of the store the setup created,
// on a phone with Lighthouse's simulated mobile network, three runs each; each metric's median
// over the three is judged, so that one slow trace on a busy machine does not decide alone.
//
// NFR-PERF-01 in the lab (`lighthouserc.json`): LCP at most 2.5 s, CLS at most 0.1, and an
// accessibility score of at least 0.9. INP needs a shopper's input, so it is measured in the
// field (P3.10.5). Total blocking time, its lab counterpart, scales with the machine's CPU, as
// Lighthouse simulates a phone from a recorded trace: it fails above 600 ms, which catches a
// regression such as a theme's heavy script, and the performance score warns below 0.9; the
// 200 ms of a good score is not met yet (P3-WP10's notes).
//
// Lighthouse runs in the image of the `lighthouse` stage of tools/ci/scanners.Dockerfile, so
// every machine runs the same Chrome; the browser in the container reaches the storefront on the
// host. Reports go to `.quality/lighthouse/`.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { storeUrl } from '../support/urls.ts';
import { asCurrentUser, scannerImage } from './docker.ts';
import { QUALITY_DIR, readQualityStore } from './store.ts';

const CONFIG = fileURLToPath(new URL('lighthouserc.json', import.meta.url));
const REPORTS = `${QUALITY_DIR}lighthouse`;

/** The pages Lighthouse measures (P3.10.1). */
const TEMPLATES = ['index', 'product', 'collection'] as const;

const { handle, paths } = readQualityStore();
mkdirSync(REPORTS, { recursive: true });

const result = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '--init',
    ...asCurrentUser(),
    // The stores domain resolves to the host, where the storefront listens.
    '--add-host=host.docker.internal:host-gateway',
    // Lighthouse CI writes its working files to the current directory; the image's own is not
    // writable by a user other than its `lhci`, such as CI's runner.
    '--workdir',
    '/tmp',
    '--env',
    'HOME=/tmp',
    '--volume',
    `${CONFIG}:/config/lighthouserc.json:ro`,
    '--volume',
    `${REPORTS}:/reports`,
    scannerImage('lighthouse'),
    'lhci',
    'autorun',
    '--config=/config/lighthouserc.json',
    ...TEMPLATES.map((template) => `--collect.url=${storeUrl(handle, paths[template])}`),
    '--collect.settings.chromeFlags=--headless=new --no-sandbox --disable-dev-shm-usage --host-resolver-rules="MAP *.stores.localhost host.docker.internal"',
  ],
  { stdio: 'inherit' },
);

process.exit(result.status ?? 1);
