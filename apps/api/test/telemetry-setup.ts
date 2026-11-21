// Every API test file runs with telemetry, as the API and the worker do (src/telemetry.ts):
// requests and jobs get real trace context, pg and ioredis are instrumented, and tests read the
// recorded spans with `testTelemetry()` (test/telemetry.ts). Vitest runs this before each test
// file; test files never import it.
import { startTestTelemetry, type TestTelemetry } from '@sb/telemetry/testing';
import { register } from 'import-in-the-middle/register-hooks.mjs';
import { afterAll } from 'vitest';

import {
  apiInstrumentations,
  INSTRUMENTED_MODULES,
} from '../src/runtime/telemetry/instrumentations.ts';

const IMPORT_HOOKS = Symbol.for('sb.test.import-hooks');
const TELEMETRY = Symbol.for('sb.test.telemetry');

const state = globalThis as {
  [IMPORT_HOOKS]?: true;
  [TELEMETRY]?: TestTelemetry | undefined;
};

// The import hook lives as long as the process; it is registered once.
if (state[IMPORT_HOOKS] === undefined) {
  register({ include: [...INSTRUMENTED_MODULES] });
  state[IMPORT_HOOKS] = true;
}

const telemetry = startTestTelemetry({ service: 'api', instrumentations: apiInstrumentations() });
state[TELEMETRY] = telemetry;

afterAll(async () => {
  await telemetry.shutdown();
  state[TELEMETRY] = undefined;
});
