// The data table of list pages (UX §5 "List page", §9 composites) on TanStack Table: semantic rows,
// a checkbox per row with one for the page, and a click on a row that opens it. Sorting, filtering
// and paging happen in the API, so the table shows the rows it is given, in their order.
import {
  type ColumnDef,
  createColumnHelper,
  type ColumnHelper,
  flexRender,
  type RowData,
  type RowSelectionState,
  rowSelectionFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import type { JSX, MouseEvent, ReactNode } from 'react';

import { cn } from '../cn.ts';
import { Button } from './button.tsx';
import { Checkbox } from './checkbox.tsx';
import {
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './table.tsx';

const features = tableFeatures({ rowSelectionFeature });

/** Columns of figures: their heads and cells stand at the inline end, digit under digit. */
const END = 'text-end whitespace-nowrap tabular-nums';

type DataTableFeatures = typeof features;

export type DataTableColumn<TData extends RowData> = ColumnDef<DataTableFeatures, TData>;

export type { RowSelectionState };

/** The helper that defines a table's columns: `columns.accessor(...)`, `columns.display(...)`. */
export function dataTableColumns<TData extends RowData>(): ColumnHelper<DataTableFeatures, TData> {
  return createColumnHelper<DataTableFeatures, TData>();
}

export interface DataTableSelection<TData extends RowData> {
  readonly selected: RowSelectionState;
  readonly onChange: (selected: RowSelectionState) => void;
  /** The accessible name of a row's checkbox: "Select Linen shirt". */
  readonly rowLabel: (row: TData) => string;
  readonly pageLabel: string;
}

export interface DataTableProps<TData extends RowData> {
  readonly data: readonly TData[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- columns of any value type
  readonly columns: readonly ColumnDef<DataTableFeatures, TData, any>[];
  /** A stable identifier: selection is kept by it, across pages. */
  readonly getRowId: (row: TData) => string;
  /** What the table lists, for assistive technology. */
  readonly caption: string;
  readonly selection?: DataTableSelection<TData>;
  /** A click on a row, outside its controls, opens it. Keyboard users use the row's link. */
  readonly onOpenRow?: (row: TData) => void;
  /** The columns, by id, that hold figures to compare down the column. */
  readonly endColumns?: readonly string[];
  /**
   * How a row looks as a card, where there is no room for columns. The first column comes on top; then
   * those of `inline`, in that order, side by side and without their heads; then the others, a line
   * each with its head; those of `hidden` are left to the row's own page.
   */
  readonly card?: {
    readonly inline?: readonly string[];
    readonly hidden?: readonly string[];
  };
  readonly className?: string;
}

/** What makes cards of the rows when the table has less than 42rem. */
const CARD = {
  block: '@max-2xl:block',
  row: '@max-2xl:flex @max-2xl:flex-wrap @max-2xl:items-center @max-2xl:gap-x-3 @max-2xl:gap-y-2 @max-2xl:px-4 @max-2xl:py-3',
  cell: '@max-2xl:order-1 @max-2xl:min-w-0 @max-2xl:p-0 @max-2xl:first:ps-0 @max-2xl:last:pe-0',
  labelled:
    '@max-2xl:flex @max-2xl:w-full @max-2xl:items-baseline @max-2xl:justify-between @max-2xl:gap-4 @max-2xl:text-end',
} as const;

/** Clicks on links, buttons and fields act on themselves, not on the row. */
function fromControl(event: MouseEvent): boolean {
  return (
    event.target instanceof Element &&
    event.target.closest('a, button, input, select, textarea, label, [role="checkbox"]') !== null
  );
}

export function DataTable<TData extends RowData>({
  data,
  columns,
  getRowId,
  caption,
  selection,
  onOpenRow,
  endColumns = [],
  card = {},
  className,
}: DataTableProps<TData>): JSX.Element {
  const table = useTable({
    features,
    columns: [...columns],
    data: [...data],
    getRowId: (row) => getRowId(row),
    enableRowSelection: selection !== undefined,
    enableRowRangeSelection: false,
    state: { rowSelection: selection?.selected ?? {} },
    onRowSelectionChange: (updater) => {
      if (selection === undefined) return;
      selection.onChange(typeof updater === 'function' ? updater(selection.selected) : updater);
    },
  });
  const rows = table.getRowModel().rows;
  const onPage = rows.filter((row) => row.getIsSelected()).length;
  const { inline = [], hidden = [] } = card;
  const heads = new Map(
    table
      .getHeaderGroups()
      .flatMap(({ headers }) =>
        headers.map((header) => [
          header.column.id,
          flexRender(header.column.columnDef.header, header.getContext()),
        ]),
      ),
  );
  /** The cell's place in the card; `order` and the widths mean nothing to a table. */
  const cardClasses = (id: string, index: number): string => {
    if (index === 0) {
      return cn(
        CARD.cell,
        selection === undefined
          ? '@max-2xl:w-full'
          : // All of the first line but the checkbox.
            '@max-2xl:grow @max-2xl:basis-[calc(100%-3rem)]',
      );
    }
    if (hidden.includes(id)) return '@max-2xl:hidden';
    const place = inline.indexOf(id);
    if (place < 0) return cn(CARD.cell, CARD.labelled, '@max-2xl:order-9');
    return cn(CARD.cell, place === 0 && selection !== undefined && '@max-2xl:ms-8');
  };
  return (
    <TableCard data-slot="data-table" className="@container">
      <Table className={cn(CARD.block, className)}>
        <TableCaption className="sr-only">{caption}</TableCaption>
        <TableHeader className={selection === undefined ? '@max-2xl:sr-only' : CARD.block}>
          {table.getHeaderGroups().map((group) => (
            <TableRow
              key={group.id}

              className="hover:bg-transparent @max-2xl:flex @max-2xl:items-center"
            >
              {selection === undefined ? null : (
                <TableHead className="w-10 @max-2xl:flex @max-2xl:w-full @max-2xl:items-center @max-2xl:gap-3">
                  <Checkbox
                    aria-label={selection.pageLabel}
                    checked={rows.length > 0 && onPage === rows.length}
                    indeterminate={onPage > 0 && onPage < rows.length}
                    disabled={rows.length === 0}
                    onChange={table.getToggleAllPageRowsSelectedHandler()}
                  />
                  <span aria-hidden className="hidden @max-2xl:inline">
                    {selection.pageLabel}
                  </span>
                </TableHead>
              )}
              {group.headers.map((header) => (
                <TableHead
                  key={header.id}

                  scope="col"
                  className={cn(
                    hidden.includes(header.column.id) ? '@max-2xl:hidden' : '@max-2xl:sr-only',
                    endColumns.includes(header.column.id) && END,
                  )}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody className={CARD.block}>
          {rows.map((row) => (
            <TableRow
              key={row.id}

              data-state={row.getIsSelected() ? 'selected' : undefined}
              className={cn(
                'data-[state=selected]:bg-accent-soft/60',
                CARD.row,
                onOpenRow === undefined ? undefined : 'cursor-pointer',
              )}
              onClick={
                onOpenRow === undefined
                  ? undefined
                  : (event) => {
                      if (!fromControl(event)) onOpenRow(row.original);
                    }
              }
            >
              {selection === undefined ? null : (
                <TableCell className={cn('w-10', CARD.cell, '@max-2xl:w-auto')}>
                  <Checkbox
                    aria-label={selection.rowLabel(row.original)}
                    checked={row.getIsSelected()}
                    onChange={row.getToggleSelectedHandler()}
                  />
                </TableCell>
              )}
              {row.getAllCells().map((cell, index) => {
                const { id } = cell.column;
                const place = inline.indexOf(id);
                return (
                  <TableCell
                    key={cell.id}

                    className={cn(endColumns.includes(id) && END, cardClasses(id, index))}
                    {...(place < 0 ? {} : { style: { order: place + 2 } })}
                  >
                    {index === 0 || place >= 0 || hidden.includes(id) ? null : (
                      <span aria-hidden className="hidden text-fg-muted @max-2xl:inline">
                        {heads.get(id)}
                      </span>
                    )}
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}

export interface PaginationProps {
  /** The navigation landmark's name: "Pages of products". */
  readonly label: string;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
}

/** "Previous / next" over cursor pages (UX §5). The chevrons point the reading direction's way. */
export function Pagination({
  label,
  previousLabel,
  nextLabel,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
}: PaginationProps): JSX.Element | null {
  if (!hasPrevious && !hasNext) return null;
  return (
    <nav aria-label={label} className="flex justify-end gap-2">
      <Button variant="secondary" size="sm" disabled={!hasPrevious} onClick={onPrevious}>
        <ChevronLeftIcon aria-hidden className="rtl:rotate-180" />
        {previousLabel}
      </Button>
      <Button variant="secondary" size="sm" disabled={!hasNext} onClick={onNext}>
        {nextLabel}
        <ChevronRightIcon aria-hidden className="rtl:rotate-180" />
      </Button>
    </nav>
  );
}

export interface BulkActionBarProps {
  /** "3 selected". */
  readonly summary: string;
  readonly clearLabel: string;
  readonly onClear: () => void;
  /** The actions on the selection. */
  readonly children: ReactNode;
}

/** Shown while rows are selected: what is selected, the actions on it, and a way out. */
export function BulkActionBar({
  summary,
  clearLabel,
  onClear,
  children,
}: BulkActionBarProps): JSX.Element {
  return (
    <section
      aria-label={summary}
      className="sticky top-16 z-20 flex animate-rise flex-wrap items-center gap-3 rounded-lg border border-accent/30 bg-accent-soft p-2 ps-4 text-on-accent-soft shadow-sm"
    >
      <p className="text-sm font-medium" role="status">
        {summary}
      </p>
      <div className="flex flex-wrap gap-2">{children}</div>
      <Button variant="ghost" className="ms-auto" onClick={onClear}>
        {clearLabel}
      </Button>
    </section>
  );
}
