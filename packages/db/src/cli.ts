// Entry point of `pnpm db:migrate`, `pnpm db:seed` and the lint step of `pnpm db:check`.
// Node.js runs this file directly through its type stripping.
import { EnvValidationError } from '@sb/config/env';

import { loadDbCommandUrls } from './env.ts';
import { readMigrations } from './migrations/files.ts';
import { lintMigrations } from './migrations/lint.ts';
import { applyMigrations } from './migrations/runner.ts';
import { runSeeds } from './seed/seed.ts';
import { seedSteps } from './seed/steps.ts';
import { createSystemDatabase } from './system.ts';

function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

async function main(command: string): Promise<number> {
  switch (command) {
    case 'lint': {
      const issues = lintMigrations(readMigrations());
      for (const { tag, rule, message } of issues) print(`${tag}  ${rule}  ${message}`);
      print(
        issues.length === 0
          ? 'Migration lint: no issues.'
          : `Migration lint: ${String(issues.length)} issue(s).`,
      );
      return issues.length === 0 ? 0 : 1;
    }
    case 'migrate': {
      const report = await applyMigrations(loadDbCommandUrls().migrator, readMigrations());
      for (const tag of report.applied) print(`applied  ${tag}`);
      print(
        `${String(report.applied.length)} applied, ${String(report.alreadyApplied)} already applied.`,
      );
      return 0;
    }
    case 'seed': {
      const urls = loadDbCommandUrls();
      const { db, close } = createSystemDatabase({
        url: urls.system,
        applicationName: 'sb-seed',
        onIdleError: (error) => {
          process.stderr.write(`${error.message}\n`);
        },
      });
      try {
        const names = await runSeeds(seedSteps({ storesDomain: urls.storesDomain }), db);
        print(names.length === 0 ? 'No seed steps yet.' : `Seeded: ${names.join(', ')}`);
      } finally {
        await close();
      }
      return 0;
    }
    default:
      process.stderr.write('Usage: node packages/db/src/cli.ts migrate | seed | lint\n');
      return 2;
  }
}

try {
  process.exitCode = await main(process.argv[2] ?? '');
} catch (error) {
  if (!(
    error instanceof EnvValidationError ||
    (error instanceof Error && error.name === 'MigrationError')
  )) {
    throw error;
  }
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
