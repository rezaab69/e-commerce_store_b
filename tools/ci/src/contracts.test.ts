import { describe, expect, it } from 'vitest';

import { formatSeverityLevels, planContractDiff } from './contracts.ts';

describe('planContractDiff', () => {
  it('compares the surfaces present on both sides', () => {
    expect(
      planContractDiff(['storefront.json', 'admin.json'], ['admin.json', 'storefront.json']),
    ).toEqual({
      compared: ['admin', 'storefront'],
      added: [],
      removed: [],
    });
  });

  it('lists a new surface as added, which breaks no client', () => {
    expect(planContractDiff(['admin.json'], ['admin.json', 'platform.json'])).toEqual({
      compared: ['admin'],
      added: ['platform'],
      removed: [],
    });
  });

  it('lists a surface that disappeared as removed, which breaks every client', () => {
    expect(planContractDiff(['admin.json', 'storefront.json'], ['admin.json'])).toEqual({
      compared: ['admin'],
      added: [],
      removed: ['storefront'],
    });
  });

  it('ignores files that are not OpenAPI documents', () => {
    expect(planContractDiff(['admin.json', '.DS_Store'], ['admin.json', 'README.md'])).toEqual({
      compared: ['admin'],
      added: [],
      removed: [],
    });
  });
});

describe('formatSeverityLevels', () => {
  it('writes one oasdiff check and its level per line', () => {
    expect(
      formatSeverityLevels({
        warnings: [
          { rule: 'response-property-enum-value-added', reason: 'additive' },
          { rule: 'response-media-type-enum-value-added', reason: 'additive' },
        ],
      }),
    ).toBe(
      'response-property-enum-value-added\tWARN\nresponse-media-type-enum-value-added\tWARN\n',
    );
  });

  it('writes an empty file when no check is downgraded', () => {
    expect(formatSeverityLevels({ warnings: [] })).toBe('');
  });
});
