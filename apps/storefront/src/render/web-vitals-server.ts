// The store's `/web-vitals` endpoint (P3.10.5): a sampled browser's measurement, checked and
// recorded as a metric under the store, the metric, its rating and the page's template, which the
// server derives from the path so that a browser cannot add labels. It reads no cookie or header,
// and answers nothing to keep.
import { z } from 'zod';

import { matchRoute, pathSegments } from './routes.ts';

/** A measurement is about 100 bytes; a longer body is not one. */
const MAX_BODY_BYTES = 1_024;

/** Longer than any page would take; a value past it is not a measurement. */
const MAX_MILLISECONDS = 600_000;

const vitalSchema = z.strictObject({
  name: z.enum(['CLS', 'FCP', 'INP', 'LCP', 'TTFB']),
  value: z.number().min(0).max(MAX_MILLISECONDS),
  rating: z.enum(['good', 'needs-improvement', 'poor']),
  path: z.string().startsWith('/').max(MAX_BODY_BYTES),
});

export interface VitalRecord {
  readonly storeId: string;
  readonly name: z.output<typeof vitalSchema>['name'];
  /** Milliseconds, except the layout shift's score, which has no unit. */
  readonly value: number;
  readonly rating: z.output<typeof vitalSchema>['rating'];
  readonly template: string;
}

export interface VitalsRecorder {
  record(entry: VitalRecord): void;
}

/** The template of the page at `path`; `404` for a path no route serves. */
export function templateOfPath(path: string): string {
  const segments = pathSegments(path);
  const match = segments === null ? null : matchRoute(segments);
  return match === null || match.kind === 'not-found' ? '404' : match.templateKey;
}

const NO_STORE = { 'cache-control': 'no-store' };

/** The body, as text; `null` once it is longer than `max` bytes, without reading the rest. */
async function bodyOf(request: Request, max: number): Promise<string | null> {
  if (request.body === null) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export async function webVitalsResponse(
  storeId: string,
  request: Request,
  recorder: VitalsRecorder,
): Promise<Response> {
  const text = await bodyOf(request, MAX_BODY_BYTES);
  if (text === null) return new Response(null, { status: 413, headers: NO_STORE });
  const vital = vitalSchema.safeParse(parsed(text));
  if (!vital.success) return new Response(null, { status: 400, headers: NO_STORE });
  const { name, value, rating, path } = vital.data;
  recorder.record({ storeId, name, value, rating, template: templateOfPath(path) });
  return new Response(null, { status: 204, headers: NO_STORE });
}
