import { trace } from '@opentelemetry/api';
import { describe, expect, it } from 'vitest';

import { startTestTelemetry } from './testing.ts';

describe('startTestTelemetry', () => {
  it('keeps spans and metrics in memory until reset or shutdown', async () => {
    const telemetry = startTestTelemetry({ service: 'api' });
    try {
      trace.getTracer('test').startSpan('first').end();

      expect(telemetry.spans().map(({ name }) => name)).toEqual(['first']);
      expect(telemetry.spans()[0]?.resource.attributes['service.name']).toBe('api');
      telemetry.reset();
      expect(telemetry.spans()).toEqual([]);
      await expect(telemetry.metrics()).resolves.toEqual(expect.any(Array));
    } finally {
      await telemetry.shutdown();
    }
  });
});
