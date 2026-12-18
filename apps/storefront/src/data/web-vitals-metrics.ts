// The metrics of shoppers' Core Web Vitals (P3.10.5; NFR-PERF-01; infrastructure §8), from the
// sampled page views that send them: durations in milliseconds, and the layout shift's score, with
// buckets at the thresholds of a good and a poor rating.
import { metrics } from '@opentelemetry/api';

import type { VitalsRecorder } from '../render/web-vitals-server.ts';

const meter = metrics.getMeter('@sb/storefront');

const durations = meter.createHistogram('sb.storefront.web_vitals.duration', {
  unit: 'ms',
  description:
    "Shoppers' Core Web Vitals in milliseconds (LCP, INP, FCP, TTFB), from sampled page views, by store, metric, rating and template (P3.10.5)",
  advice: {
    explicitBucketBoundaries: [
      100, 200, 500, 800, 1_000, 1_800, 2_500, 3_000, 4_000, 6_000, 10_000,
    ],
  },
});

const layoutShifts = meter.createHistogram('sb.storefront.web_vitals.layout_shift', {
  unit: '1',
  description:
    "Shoppers' cumulative layout shift, from sampled page views, by store, rating and template (P3.10.5)",
  advice: { explicitBucketBoundaries: [0.01, 0.05, 0.1, 0.15, 0.25, 0.5, 1] },
});

export const webVitalsMetrics: VitalsRecorder = {
  record({ storeId, name, value, rating, template }) {
    const attributes = {
      'sb.store_id': storeId,
      'sb.web_vital.name': name,
      'sb.web_vital.rating': rating,
      'sb.template': template,
    };
    if (name === 'CLS') layoutShifts.record(value, attributes);
    else durations.record(value, attributes);
  },
};
