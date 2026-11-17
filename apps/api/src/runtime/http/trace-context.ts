// W3C Trace Context (https://www.w3.org/TR/trace-context/): the `traceparent` header carries a
// trace ID across services. The API continues the caller's trace, or starts one, and puts its
// identifiers on every log line. OpenTelemetry (P0-WP7) takes over propagation and export.
import type { RandomSource } from '@sb/core';

export interface ParsedTraceparent {
  readonly traceId: string;
  readonly parentId: string;
  readonly sampled: boolean;
}

/** The span of this server in a trace. */
export interface TraceContext {
  readonly traceId: string;
  readonly spanId: string;
  /** The caller's span, or `null` when this request starts the trace. */
  readonly parentSpanId: string | null;
  readonly sampled: boolean;
}

const TRACEPARENT =
  /^(?<version>[0-9a-f]{2})-(?<traceId>[0-9a-f]{32})-(?<parentId>[0-9a-f]{16})-(?<flags>[0-9a-f]{2})(?<rest>-.*)?$/;
const SAMPLED_FLAG = 0x01;

/**
 * The fields of a `traceparent` header, or `null` when it is absent or invalid. A repeated header
 * is invalid. A later version is read by its version-00 fields, ignoring what follows them.
 */
export function parseTraceparent(
  header: string | readonly string[] | undefined,
): ParsedTraceparent | null {
  if (typeof header !== 'string') return null;
  const groups = TRACEPARENT.exec(header)?.groups;
  if (groups === undefined) return null;
  const { version, traceId, parentId, flags, rest } = groups;
  if (
    version === undefined ||
    traceId === undefined ||
    parentId === undefined ||
    flags === undefined
  ) {
    return null;
  }
  if (version === 'ff' || (version === '00' && rest !== undefined)) return null;
  if (isAllZero(traceId) || isAllZero(parentId)) return null;
  return { traceId, parentId, sampled: (Number.parseInt(flags, 16) & SAMPLED_FLAG) !== 0 };
}

/**
 * The span of this server for a request: it continues the trace of a valid `traceparent` header,
 * or starts a new, unsampled trace. Sampling decisions belong to OpenTelemetry (P0-WP7).
 */
export function startServerSpan(
  header: string | readonly string[] | undefined,
  random: RandomSource,
): TraceContext {
  const parent = parseTraceparent(header);
  return {
    traceId: parent?.traceId ?? randomHex(16, random),
    spanId: randomHex(8, random),
    parentSpanId: parent?.parentId ?? null,
    sampled: parent?.sampled ?? false,
  };
}

/** `bytes` random bytes as lower-case hexadecimal, never all zero (which the spec forbids). */
function randomHex(bytes: number, random: RandomSource): string {
  const buffer = new Uint8Array(bytes);
  let hex: string;
  do {
    random(buffer);
    hex = Array.from(buffer, (byte) => byte.toString(16).padStart(2, '0')).join('');
  } while (isAllZero(hex));
  return hex;
}

function isAllZero(hex: string): boolean {
  return /^0+$/.test(hex);
}
