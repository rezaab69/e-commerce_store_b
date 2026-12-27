import { expect, it } from 'vitest';

import { legalDocumentOf, PATHS } from './paths.ts';

it('has an address for every article and document, each once', () => {
  expect(new Set(PATHS).size).toBe(PATHS.length);
  expect(PATHS).toContain('/help/payments');
  expect(PATHS).toContain('/legal/acceptable-use');
  expect(legalDocumentOf('acceptable-use')).toBe('acceptable_use');
  expect(legalDocumentOf('nothing')).toBeUndefined();
});
