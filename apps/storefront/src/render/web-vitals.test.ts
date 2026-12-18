import { describe, expect, it } from 'vitest';

import { isSampled, vitalPayload } from './web-vitals.ts';
import {
  templateOfPath,
  type VitalRecord,
  type VitalsRecorder,
  webVitalsResponse,
} from './web-vitals-server.ts';

const STORE = 'store_01jxq6fd1ve7t9w5a8m2b3c4d5';

function recorder(): VitalsRecorder & { readonly records: VitalRecord[] } {
  const records: VitalRecord[] = [];
  return { records, record: (entry) => records.push(entry) };
}

function post(body: string): Request {
  return new Request('http://store.test/web-vitals', { method: 'POST', body });
}

const LCP = { name: 'LCP', value: 1834.5, rating: 'good', path: '/products/brass-lamp' };

describe('isSampled', () => {
  it('takes a page view when the random draw is below the rate', () => {
    expect(isSampled(0.1, () => 0.05)).toBe(true);
    expect(isSampled(0.1, () => 0.1)).toBe(false);
    expect(isSampled(0.1, () => 0.9)).toBe(false);
  });

  it('takes none at 0 and every one at 1', () => {
    expect(isSampled(0, () => 0)).toBe(false);
    expect(isSampled(1, () => 0.999_999)).toBe(true);
  });
});

describe('vitalPayload', () => {
  it('keeps the measurement, its rating and the path, and nothing else', () => {
    // As `next/web-vitals` reports it, with fields that are not sent.
    const reported = {
      name: 'INP',
      value: 120,
      rating: 'good',
      delta: 4,
      id: 'v5-1',
      navigationType: 'navigate',
    };
    const payload = vitalPayload(reported, '/collections/lamps');
    expect(JSON.parse(payload)).toEqual({
      name: 'INP',
      value: 120,
      rating: 'good',
      path: '/collections/lamps',
    });
  });
});

describe('templateOfPath', () => {
  it('names the template of the route the path takes', () => {
    expect(templateOfPath('/')).toBe('index');
    expect(templateOfPath('/products/brass-lamp')).toBe('product');
    expect(templateOfPath('/collections/lamps')).toBe('collection');
    expect(templateOfPath('/collections')).toBe('list-collections');
    expect(templateOfPath('/search')).toBe('search');
  });

  it('takes a path no route serves, or one that does not decode, for the 404 page', () => {
    expect(templateOfPath('/no/such/page')).toBe('404');
    expect(templateOfPath('/products/%E0%A4%A')).toBe('404');
  });
});

describe('webVitalsResponse', () => {
  it('records a measurement under its store, metric, rating and template', async () => {
    const vitals = recorder();
    const response = await webVitalsResponse(STORE, post(JSON.stringify(LCP)), vitals);

    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(vitals.records).toEqual([
      { storeId: STORE, name: 'LCP', value: 1834.5, rating: 'good', template: 'product' },
    ]);
  });

  it('records a layout shift, which has no unit', async () => {
    const vitals = recorder();
    const cls = { name: 'CLS', value: 0.042, rating: 'good', path: '/' };
    await webVitalsResponse(STORE, post(JSON.stringify(cls)), vitals);
    expect(vitals.records).toEqual([
      { storeId: STORE, name: 'CLS', value: 0.042, rating: 'good', template: 'index' },
    ]);
  });

  it('refuses what is not a measurement, and records nothing', async () => {
    for (const body of [
      '',
      'not json',
      '[]',
      JSON.stringify({ ...LCP, name: 'FID' }),
      JSON.stringify({ ...LCP, value: -1 }),
      JSON.stringify({ ...LCP, value: 10_000_000 }),
      JSON.stringify({ ...LCP, rating: 'great' }),
      JSON.stringify({ ...LCP, path: 'https://elsewhere.test/' }),
      JSON.stringify({ ...LCP, extra: 1 }),
    ]) {
      const vitals = recorder();
      const response = await webVitalsResponse(STORE, post(body), vitals);
      expect(response.status, body).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(vitals.records, body).toEqual([]);
    }
  });

  it('refuses a body longer than a measurement could be, without reading it all', async () => {
    const vitals = recorder();
    const long = JSON.stringify({ ...LCP, path: `/${'a'.repeat(4_000)}` });
    const response = await webVitalsResponse(STORE, post(long), vitals);
    expect(response.status).toBe(413);
    expect(vitals.records).toEqual([]);
  });
});
