// Entry point of `pnpm gen:module <name>` (root package.json). Node.js runs this file directly.
import { join } from 'node:path';

import { GenModuleError, generateModule } from './gen-module.ts';

const apiRoot = join(import.meta.dirname, '..', '..', '..', 'apps', 'api');
const [generator, name, ...rest] = process.argv.slice(2);

if (generator !== 'module' || name === undefined || rest.length > 0) {
  process.stderr.write('Usage: pnpm gen:module <name>, for example pnpm gen:module catalog\n');
  process.exitCode = 2;
} else {
  try {
    const { created, updated } = generateModule(apiRoot, name);
    const lines = [
      ...created.map((path) => `created  apps/api/${path}`),
      ...updated.map((path) => `updated  apps/api/${path}`),
      '',
      'Next: describe the module in its README.md, then add its first contract in',
      'packages/contracts and its use case under application/.',
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
  } catch (error) {
    if (!(error instanceof GenModuleError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
