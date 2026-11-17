// Entry point of `pnpm infra:<command>` (root package.json): wires the real dependencies into
// commands.ts. Node.js runs this file directly through its built-in type stripping.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from './commands.ts';
import { composeEnvironment, readInfraEnv } from './env.ts';
import { runProcess } from './process.ts';
import { createStorageClient } from './storage.ts';

const root = join(import.meta.dirname, '..', '..', '..');

process.exitCode = await main(process.argv.slice(2), {
  composeFile: join(root, 'infra', 'docker', 'compose.yaml'),
  envFile: join(root, '.env'),
  bootstrapSqlFile: join(root, 'infra', 'docker', 'postgres', 'bootstrap.sql'),
  run: runProcess,
  fetch,
  storageClient: createStorageClient,
  readConfig: readInfraEnv,
  composeEnvironment,
  readText: (path) => readFileSync(path, 'utf8'),
  print: (text) => {
    process.stdout.write(`${text}\n`);
  },
});
