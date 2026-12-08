// A context in which nothing is traced: for work that must not start or join a trace.
export { suppressTracing } from '@opentelemetry/core';
export {
  createErrorReporter,
  type ErrorReport,
  type ErrorReporter,
  type ErrorReporterOptions,
  type ErrorTags,
  NO_ERROR_REPORTER,
} from './error-reporter.ts';
export {
  redactQueryParameters,
  type SerializedError,
  serializeError,
  toSafeError,
} from './safe-error.ts';
export { releaseName, TELEMETRY_ENV_SHAPE, type TelemetrySettings } from './settings.ts';
export {
  type DiagnosticLevel,
  startTelemetry,
  type Telemetry,
  TELEMETRY_SCOPE,
  type TelemetryOptions,
} from './telemetry.ts';
