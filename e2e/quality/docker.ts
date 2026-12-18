// The quality and load tools run in the images of tools/ci/scanners.Dockerfile, pinned by digest
// and kept current by Dependabot, so every machine runs the same tool.
import { readFileSync } from 'node:fs';

const DOCKERFILE = new URL('../../tools/ci/scanners.Dockerfile', import.meta.url);

/** The image of a stage of tools/ci/scanners.Dockerfile, by digest. */
export function scannerImage(stage: string): string {
  const line = new RegExp(`^\\s*FROM\\s+(\\S+@sha256:[0-9a-f]{64})\\s+AS\\s+${stage}\\s*$`, 'im');
  const image = line.exec(readFileSync(DOCKERFILE, 'utf8'))?.[1];
  if (image === undefined) {
    throw new Error(`tools/ci/scanners.Dockerfile has no ${stage} stage pinned by digest`);
  }
  return image;
}

/** Runs the container as the current user, so that the reports it writes are the user's. */
export function asCurrentUser(): readonly string[] {
  return typeof process.getuid === 'function' && typeof process.getgid === 'function'
    ? ['--user', `${String(process.getuid())}:${String(process.getgid())}`]
    : [];
}
