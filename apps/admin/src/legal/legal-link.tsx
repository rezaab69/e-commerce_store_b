// A link to one of the platform's legal documents, in a tab of its own: whoever is asked to accept
// a text, or is filling in a form, keeps the page they are on.
import type { LegalDocument } from '@sb/contracts';
import { Link } from '@tanstack/react-router';
import type { JSX, ReactNode } from 'react';

/** The document's name in addresses: `acceptable-use`. */
export const slugOf = (document: LegalDocument): string => document.replaceAll('_', '-');

export function LegalLink({
  document,
  children,
}: {
  readonly document: LegalDocument;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <Link
      to="/legal/$document"
      params={{ document: slugOf(document) }}
      target="_blank"
      className="font-medium text-accent underline"
    >
      {children}
    </Link>
  );
}
