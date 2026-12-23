// Runs a script of this folder in the image of the `k6` stage of tools/ci/scanners.Dockerfile,
// against servers on this machine. The reports go to `.quality/load/`.
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { asCurrentUser, scannerImage } from '../quality/docker.ts';
import { QUALITY_DIR } from '../quality/store.ts';

export const REPORTS = `${QUALITY_DIR}load`;
mkdirSync(REPORTS, { recursive: true });

/** k6's exit code: 99 when a threshold failed. */
export function runK6(script: string, env: Readonly<Record<string, string>>): number {
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--init',
      ...asCurrentUser(),
      // k6 reaches the servers on the host's loopback address.
      '--network=host',
      ...Object.entries(env).flatMap(([name, value]) => ['--env', `${name}=${value}`]),
      '--volume',
      `${fileURLToPath(new URL(script, import.meta.url))}:/scripts/${script}:ro`,
      '--volume',
      `${REPORTS}:/reports`,
      scannerImage('k6'),
      'run',
      `/scripts/${script}`,
    ],
    { stdio: 'inherit' },
  );
  return result.status ?? 1;
}
