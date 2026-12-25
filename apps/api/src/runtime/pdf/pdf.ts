// Printed documents (ORD-006; P6.7.1; system architecture §11): what a page says, and the port that
// makes a file of it. A module decides what is on a document; how it is laid out, in either
// direction, is the renderer's.
import type { TextDirection } from '@sb/i18n';

interface PrintedColumn {
  readonly label: string;
  /** Numbers end where the line ends. */
  readonly align: 'start' | 'end';
  /** Its part of the width, beside those of the others. */
  readonly share: number;
}

export interface PrintedCell {
  readonly text: string;
  /** Under it, smaller. */
  readonly details?: readonly string[];
}

export interface PrintedBlock {
  readonly title: string;
  readonly lines: readonly string[];
}

export interface PrintedDocument {
  /** A BCP 47 tag, kept in the file for screen readers. */
  readonly locale: string;
  readonly direction: TextDirection;
  readonly title: string;
  readonly issuer: string;
  /** What must not be overlooked, such as that it is a test. */
  readonly warning: string | null;
  /** The number, the date and the like. */
  readonly facts: readonly { readonly label: string; readonly value: string }[];
  /** Beside one another. */
  readonly parties: readonly PrintedBlock[];
  readonly table: {
    readonly columns: readonly PrintedColumn[];
    readonly rows: readonly (readonly PrintedCell[])[];
  };
  readonly totals: readonly {
    readonly label: string;
    readonly amount: string;
    readonly strong?: boolean;
  }[];
  readonly notes: readonly PrintedBlock[];
  readonly footer: string;
  readonly pageLabel: (page: number, pages: number) => string;
  readonly createdAt: Date;
}

export interface PdfRenderer {
  render(document: PrintedDocument): Promise<Uint8Array>;
}
