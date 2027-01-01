import {
  EmptyState,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@sb/ui';
import type { JSX, ReactNode } from 'react';

export interface Column<T> {
  readonly name: string;
  readonly cell: (row: T) => ReactNode;
}

/** A table of what the API answered, or one line that there is nothing. */
export function Rows<T>({
  caption,
  columns,
  empty,
  rowKey,
  rows,
}: {
  readonly caption: string;
  readonly columns: readonly Column<T>[];
  readonly empty: string;
  readonly rowKey: (row: T) => string;
  readonly rows: readonly T[];
}): JSX.Element {
  if (rows.length === 0) return <EmptyState title={empty} />;
  return (
    <TableCard>
      <Table>
        <TableCaption className="sr-only">{caption}</TableCaption>
        <TableHeader>
          <TableRow>
            {columns.map(({ name }) => (
              <TableHead key={name} scope="col">
                {name}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={rowKey(row)}>
              {columns.map(({ cell, name }) => (
                <TableCell key={name}>{cell(row)}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}
