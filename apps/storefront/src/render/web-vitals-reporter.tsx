'use client';
// Sends a sampled page view's Core Web Vitals to the store's own host (P3.10.5), as each is known:
// LCP, INP, CLS, FCP and TTFB, through `next/web-vitals`. A page view decides once whether it is
// in the sample; one outside it does not measure at all.
import { useReportWebVitals } from 'next/web-vitals';
import { type JSX, useState } from 'react';

import { isSampled, type ReportedVital, vitalPayload, WEB_VITALS_PATH } from './web-vitals.ts';

/** A draw from [0, 1) from the browser's random source. */
function browserRandom(): number {
  return (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32;
}

/** Stable, as `useReportWebVitals` subscribes again whenever its callback changes. */
function send(vital: ReportedVital): void {
  navigator.sendBeacon(WEB_VITALS_PATH, vitalPayload(vital, location.pathname));
}

function Reporter(): null {
  useReportWebVitals(send);
  return null;
}

export function WebVitalsReporter({
  sampleRate,
}: {
  readonly sampleRate: number;
}): JSX.Element | null {
  const [sampled] = useState(() => isSampled(sampleRate, browserRandom));
  return sampled ? <Reporter /> : null;
}
