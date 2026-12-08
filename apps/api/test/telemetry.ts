// The telemetry the setup file (telemetry-setup.ts) started for the running test file.
import type { TestTelemetry } from '@sb/telemetry/testing';

const TELEMETRY = Symbol.for('sb.test.telemetry');

export function testTelemetry(): TestTelemetry {
  const current = (globalThis as { [TELEMETRY]?: TestTelemetry })[TELEMETRY];
  if (current === undefined) throw new Error('Telemetry is not running: is the setup file set?');
  return current;
}
