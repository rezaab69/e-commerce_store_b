import { readFileSync } from 'node:fs';

import { z } from 'zod';

export interface VersionInfo {
  readonly service: string;
  readonly version: string;
  readonly commit: string | null;
}

const PackageJson = z.object({ version: z.string().min(1) });

/** The version in apps/api/package.json, which is two levels above both src/runtime and dist/runtime. */
export function readPackageVersion(): string {
  const text = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
  return PackageJson.parse(JSON.parse(text)).version;
}
