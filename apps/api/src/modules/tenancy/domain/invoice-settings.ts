// Settings → Invoices (ORD-006): how a store numbers its invoices, and what is printed on them. Kept
// as the `invoices` document of `store_settings`, read here with a default for every part a store
// has not set.

/** The same list as the contract's (`@sb/contracts` invoice settings). */
const NUMBERINGS = ['order', 'own'] as const;

export interface InvoiceDocument {
  /** With the number of the order, or one after another. */
  readonly numbering: (typeof NUMBERINGS)[number];
  /** Before a number of their own. */
  readonly prefix: string;
  readonly taxId: string;
  readonly footer: string;
}

/** The document as stored, with the default for what is missing or malformed. */
export function readInvoiceDocument(stored: unknown): InvoiceDocument {
  const document: Record<string, unknown> =
    typeof stored === 'object' && stored !== null ? { ...stored } : {};
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    numbering: NUMBERINGS.find((known) => known === document.numbering) ?? 'order',
    prefix: text(document.prefix),
    taxId: text(document.taxId),
    footer: text(document.footer),
  };
}
