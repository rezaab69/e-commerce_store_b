#!/usr/bin/env node
// `sb-theme`: see `USAGE` in run.ts.
import process, { argv, env, exit, stderr, stdout } from 'node:process';

import { run } from './run.ts';

try {
  exit(
    await run(argv.slice(2), {
      print: (line) => void stdout.write(`${line}\n`),
      fetch: globalThis.fetch,
      env,
      stopped: () =>
        new Promise((resolve) => {
          process.once('SIGINT', resolve);
          process.once('SIGTERM', resolve);
        }),
    }),
  );
} catch (error) {
  stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  exit(1);
}
