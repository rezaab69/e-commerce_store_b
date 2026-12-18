// Real-user Core Web Vitals (P3.10.5; NFR-PERF-01; infrastructure §8): what the browser side and
// the server side share. A sampled page view sends each of its measurements to the store's own
// host, first-party, where `web-vitals-server.ts` records it as a metric.

/** Where browsers send their measurements, on the store's host (`app/live/[store]/web-vitals`). */
export const WEB_VITALS_PATH = '/web-vitals';

/** A measurement as `next/web-vitals` reports it; only these fields are sent. */
export interface ReportedVital {
  readonly name: string;
  readonly value: number;
  readonly rating: string;
}

/**
 * Whether a page view is in the sample: `random` draws from [0, 1), as `crypto.getRandomValues`
 * does in the browser; a page view decides once.
 */
export function isSampled(rate: number, random: () => number): boolean {
  return random() < rate;
}

/** The body of a measurement's beacon: no identifier of the shopper or the page view. */
export function vitalPayload(vital: ReportedVital, path: string): string {
  return JSON.stringify({ name: vital.name, value: vital.value, rating: vital.rating, path });
}
