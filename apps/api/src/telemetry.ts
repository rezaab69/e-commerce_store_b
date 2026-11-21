// Loaded before the application: `node --import ./dist/telemetry.js dist/main.js` (or
// dist/worker.js). It registers the import hook through which instrumentations patch the
// libraries the application imports, then starts telemetry (infrastructure §8). Both must be in
// place before any application module loads: ES modules are all linked before the first one runs,
// so this cannot happen from inside main.ts.
import { basename } from 'node:path';

import { startTelemetry } from '@sb/telemetry';
import { register } from 'import-in-the-middle/register-hooks.mjs';

import { loadEnvOrExit } from './runtime/lifecycle/startup.ts';
import { type ApiService, createLogger } from './runtime/logging/logger.ts';
import { apiInstrumentations, INSTRUMENTED_MODULES } from './runtime/telemetry/instrumentations.ts';
import { setProcessTelemetry } from './runtime/telemetry/process-telemetry.ts';
import { readPackageVersion } from './runtime/version.ts';

/** The service each entry point runs. */
const SERVICES: Readonly<Partial<Record<string, ApiService>>> = {
  'main.js': 'api',
  'worker.js': 'worker',
};

register({ include: [...INSTRUMENTED_MODULES] });

const entry = basename(process.argv[1] ?? '');
const service = SERVICES[entry];
if (service === undefined) {
  process.stderr.write(`telemetry.js preloads dist/main.js or dist/worker.js, not "${entry}"\n`);
  process.exit(1);
}
const env = loadEnvOrExit();
const version = readPackageVersion();
const logger = createLogger({ service, level: env.LOG_LEVEL, environment: env.APP_ENV, version });

setProcessTelemetry(
  startTelemetry({
    service,
    version,
    environment: env.APP_ENV,
    settings: env,
    instrumentations: apiInstrumentations(),
    onDiagnostic: (level, message) => {
      logger[level]({ event: 'telemetry.diagnostic' }, message);
    },
  }),
);
