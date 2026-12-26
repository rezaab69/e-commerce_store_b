// The words of printed documents, invoices and packing slips (ORD-006). They are apart from the
// catalogs of the admin and the storefront, since an invoice has to be in its store's language also
// where the platform itself does not speak it yet; a language is one file here.
import en from './documents/en.json' with { type: 'json' };
import fa from './documents/fa.json' with { type: 'json' };

export type DocumentMessages = typeof en;

const DOCUMENTS: ReadonlyMap<string, DocumentMessages> = new Map([
  ['en', en],
  ['fa', fa],
]);

export const DOCUMENT_LANGUAGES: readonly string[] = Object.freeze([...DOCUMENTS.keys()]);

/** The words for a store's locale; English ones in a language that has none. */
export function documentMessages(locale: string): DocumentMessages {
  return DOCUMENTS.get(new Intl.Locale(locale).language) ?? en;
}
