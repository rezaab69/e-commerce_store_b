// The telemetry of this process. The preload (src/telemetry.ts) starts it before the application
// loads and leaves it here; the entry points shut it down as the last step of a shutdown, so that
// buffered spans and metrics are exported.
import type { Telemetry } from '@sb/telemetry';

const NOT_STARTED: Telemetry = Object.freeze({
  forceFlush: () => Promise.resolve(),
  shutdown: () => Promise.resolve(),
});

let current: Telemetry = NOT_STARTED;

export function setProcessTelemetry(telemetry: Telemetry): void {
  current = telemetry;
}

/** The process's telemetry; one that does nothing when the process started without the preload. */
export function processTelemetry(): Telemetry {
  return current;
}
