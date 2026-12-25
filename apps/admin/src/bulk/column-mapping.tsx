// What the columns of an import's file are (P6.10.2): where the file comes from, and for each column
// what it is read as, as the platform it comes from calls it unless the merchant says otherwise. The
// worker maps the file by the same rules (`importColumns` of the contracts).
import {
  IMPORT_SOURCES,
  type ImportColumn,
  importColumns,
  type ImportField,
  importFields,
  type ImportMapping,
  type ImportSource,
  type MappedImportKind,
  requiredImportFields,
} from '@sb/contracts';
import {
  Banner,
  Label,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@sb/ui';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import { type CsvHead, exampleOf } from './csv-head.ts';

/** How the merchant says the file is to be read. */
export interface FileOrigin {
  readonly source: ImportSource;
  readonly mapping: ImportMapping;
  readonly amountsIn: 'currency' | 'toman';
}

/** The fields the file still has to have a column for, and those two columns are read as. */
export function mappingProblems(
  kind: MappedImportKind,
  head: CsvHead,
  { source, mapping }: Pick<FileOrigin, 'source' | 'mapping'>,
): { readonly missing: readonly ImportField[]; readonly doubled: readonly ImportField[] } {
  const fields = importColumns(kind, source, head.header, mapping).flatMap(({ field }) =>
    field === null ? [] : [field],
  );
  return {
    missing: requiredImportFields(kind, source).filter((field) => !fields.includes(field)),
    doubled: [...new Set(fields.filter((field, index) => fields.indexOf(field) !== index))],
  };
}

const SELECT =
  'h-9 w-full rounded-md border border-border bg-surface px-2 text-sm focus-visible:outline-2 focus-visible:outline-accent';

export interface ColumnMappingProps {
  readonly kind: MappedImportKind;
  readonly head: CsvHead;
  readonly origin: FileOrigin;
  /** No platform is known to write such a file. */
  readonly isUnknown: boolean;
  /** Whether the store sells in rials, whose prices are often written in toman. */
  readonly sellsInRials: boolean;
  readonly showProblems: boolean;
  readonly onChange: (origin: FileOrigin) => void;
}

export function ColumnMapping({
  kind,
  head,
  origin,
  isUnknown,
  sellsInRials,
  showProblems,
  onChange,
}: ColumnMappingProps): JSX.Element {
  const t = useTranslations('admin.bulk.mapping');
  const sourceId = useId();
  const amountsId = useId();
  const { source, mapping } = origin;
  const columns = importColumns(kind, source, head.header, mapping);
  const { missing, doubled } = mappingProblems(kind, head, origin);
  const attributes = columns.filter(({ attribute }) => attribute !== null);
  return (
    <div className="flex flex-col gap-4">
      {isUnknown ? (
        <Banner tone="info" title={t('unknown')} description={t('unknownHelp')} />
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={sourceId}>{t('source')}</Label>
        <select
          id={sourceId}
          className={SELECT}
          value={source}
          onChange={(event) => {
            const next = IMPORT_SOURCES.find((name) => name === event.target.value);
            // What was said of the columns was said of another platform's.
            if (next !== undefined) onChange({ ...origin, source: next, mapping: {} });
          }}
        >
          {IMPORT_SOURCES.map((name) => (
            <option key={name} value={name}>
              {t(`sources.${name}`)}
            </option>
          ))}
        </select>
        {source === 'storebuilder' ? null : (
          <p className="text-sm text-fg-muted">
            {t(kind === 'product_import' ? 'productNotes' : 'customerNotes', { source })}
          </p>
        )}
      </div>
      {kind === 'product_import' && sellsInRials ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">{t('amounts')}</legend>
          {(['currency', 'toman'] as const).map((unit) => (
            <label key={unit} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={amountsId}
                value={unit}
                checked={origin.amountsIn === unit}
                onChange={() => {
                  onChange({ ...origin, amountsIn: unit });
                }}
              />
              {t(unit === 'toman' ? 'toman' : 'rials')}
            </label>
          ))}
        </fieldset>
      ) : null}
      {showProblems && (missing.length > 0 || doubled.length > 0) ? (
        <ul role="alert" className="list-disc ps-5 text-sm text-danger">
          {missing.map((field) => (
            <li key={`missing-${field}`}>{t('missing', { field: t(`fields.${field}`) })}</li>
          ))}
          {doubled.map((field) => (
            <li key={`doubled-${field}`}>{t('doubled', { field: t(`fields.${field}`) })}</li>
          ))}
        </ul>
      ) : null}
      <div className="max-h-[40vh] overflow-y-auto rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('column')}</TableHead>
              <TableHead>{t('readAs')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {columns.map((column, index) =>
              column.attribute !== null || column.name === '' ? null : (
                <MappedColumn
                  key={`${String(index)}-${column.name}`}
                  column={column}
                  example={exampleOf(head, index)}
                  fields={importFields(kind, source)}
                  onChange={(field) => {
                    onChange({ ...origin, mapping: { ...mapping, [column.name]: field } });
                  }}
                />
              ),
            )}
          </TableBody>
        </Table>
      </div>
      {attributes.length > 0 ? (
        <p className="text-sm text-fg-muted">
          {t('attributes', { count: new Set(attributes.map((of) => of.attribute?.number)).size })}
        </p>
      ) : null}
    </div>
  );
}

function MappedColumn({
  column,
  example,
  fields,
  onChange,
}: {
  readonly column: ImportColumn;
  readonly example: string;
  readonly fields: readonly ImportField[];
  readonly onChange: (field: ImportField | null) => void;
}): JSX.Element {
  const t = useTranslations('admin.bulk.mapping');
  return (
    <TableRow>
      <TableCell className="align-top">
        <span className="block font-medium break-words">{column.name}</span>
        {example === '' ? null : (
          <span className="block text-sm break-all text-fg-muted">{example}</span>
        )}
      </TableCell>
      <TableCell className="align-top">
        <select
          className={SELECT}
          aria-label={t('readAsOf', { column: column.name })}
          value={column.field ?? ''}
          onChange={(event) => {
            onChange(fields.find((field) => field === event.target.value) ?? null);
          }}
        >
          <option value="">{t('leftOut')}</option>
          {fields.map((field) => (
            <option key={field} value={field}>
              {t(`fields.${field}`)}
            </option>
          ))}
        </select>
      </TableCell>
    </TableRow>
  );
}
