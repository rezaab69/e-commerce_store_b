// The platform's own format under other names (P6.10.2): a file whose columns the merchant mapped by
// hand is read as if it had the format's names, and its problems are told by the file's.
import {
  CUSTOMER_FIELD_COLUMNS,
  type ImportColumn,
  type MappedImportKind,
  PRODUCT_FIELD_COLUMNS,
} from '@sb/contracts';

export interface MappedHeader {
  /** The format's names in the file's order; `null` for a column the merchant left out. */
  readonly names: readonly (string | null)[];
  readonly columnOf: (column: string | null) => string | null;
}

export function mappedHeader(
  kind: MappedImportKind,
  columns: readonly ImportColumn[],
): MappedHeader {
  const formats: Readonly<Record<string, string>> =
    kind === 'product_import' ? PRODUCT_FIELD_COLUMNS : CUSTOMER_FIELD_COLUMNS;
  const names = columns.map(({ name, field, isChosen }) =>
    // A column nobody mapped keeps its name, for the format to refuse or to pass over.
    field === null ? (isChosen ? null : name) : (formats[field] ?? name),
  );
  const chosen = new Map(
    columns.flatMap(({ name, isChosen }, index) => {
      const format = names[index];
      return isChosen && typeof format === 'string' ? [[format, name] as const] : [];
    }),
  );
  return {
    names,
    columnOf: (column) => (column === null ? null : (chosen.get(column) ?? column)),
  };
}
