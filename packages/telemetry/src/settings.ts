// The observability settings every server process reads (infrastructure §8). Each app spreads
// them into its own environment schema, so the names and rules are the same everywhere:
// `z.object({ ...ownSettings, ...TELEMETRY_ENV_SHAPE })`.
import { envInteger, envUrl } from '@sb/config/env';
import { z } from 'zod';

const RATIO_ERROR = 'must be a number from 0 to 1, such as 0.25';

/** A share from 0 to 1, written as a plain decimal. */
function envRatio(): z.ZodType<number, string> {
  return z
    .string()
    .regex(/^(?:0(?:\.\d{1,6})?|1(?:\.0{1,6})?)$/, { error: RATIO_ERROR })
    .transform(Number);
}

export const TELEMETRY_ENV_SHAPE = {
  /**
   * The OTLP/HTTP endpoint of the collector, such as `http://127.0.0.1:4318`; `/v1/traces` and
   * `/v1/metrics` are appended. Unset: nothing is exported, but traces are still started and
   * propagated, so log lines keep their trace identifiers.
   */
  OTEL_EXPORTER_OTLP_ENDPOINT: envUrl({ protocols: ['http', 'https'] }).optional(),
  /**
   * The share of new traces this process keeps. Continued traces follow the caller's decision.
   * The default keeps every trace: sampling happens in the collector, which keeps every trace
   * with an error and a share of the rest (infrastructure §8).
   */
  TRACE_SAMPLE_RATIO: envRatio().default(1),
  /** How often metrics are exported. */
  METRIC_EXPORT_INTERVAL_MS: envInteger({ min: 1_000, max: 300_000 }).default(60_000),
  /** The DSN of a Sentry-compatible error tracker. Unset: errors are only logged. */
  ERROR_TRACKING_DSN: envUrl({ protocols: ['http', 'https'] }).optional(),
  /** The Git commit of the build, set by the delivery pipeline. */
  RELEASE_COMMIT: z
    .string()
    .regex(/^[0-9a-f]{7,40}$/, { error: 'must be a Git commit hash' })
    .optional(),
} as const;

export type TelemetrySettings = Readonly<z.output<z.ZodObject<typeof TELEMETRY_ENV_SHAPE>>>;

/**
 * The release that errors and telemetry are grouped by: one per commit, shared by the API, the
 * worker and the storefront built from it.
 */
export function releaseName(commit: string | undefined): string {
  return `storebuilder@${commit ?? 'development'}`;
}
