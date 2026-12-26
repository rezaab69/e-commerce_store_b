import { InvoiceSettings } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { readInvoiceDocument } from './invoice-settings.ts';

describe('the invoice settings as stored (ORD-006)', () => {
  it('number invoices as their orders until the merchant says otherwise', () => {
    const none = { numbering: 'order', prefix: '', taxId: '', footer: '' };
    expect(readInvoiceDocument(null)).toEqual(none);
    expect(readInvoiceDocument({ numbering: 'random', prefix: 5 })).toEqual(none);
    expect(InvoiceSettings.parse({ ...none, version: 1 })).toMatchObject(none);
  });

  it('are what the merchant chose', () => {
    const chosen = { numbering: 'own', prefix: 'F-', taxId: '10102', footer: 'Thank you' };
    expect(readInvoiceDocument({ ...chosen, later: 1 })).toEqual(chosen);
  });
});
