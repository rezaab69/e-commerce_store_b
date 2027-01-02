import { type ComponentProps, type JSX, type ReactNode, useEffect, useRef, useState } from 'react';

import { cn } from '../cn.ts';

const STACKED =
  '@max-2xl/stack:block @max-2xl/stack:[&_thead]:sr-only @max-2xl/stack:[&_tbody]:block @max-2xl/stack:[&_tbody_tr]:flex @max-2xl/stack:[&_tbody_tr]:flex-wrap @max-2xl/stack:[&_tbody_tr]:items-center @max-2xl/stack:[&_tbody_tr]:gap-x-4 @max-2xl/stack:[&_tbody_tr]:gap-y-1.5 @max-2xl/stack:[&_tbody_tr]:px-4 @max-2xl/stack:[&_tbody_tr]:py-3 @max-2xl/stack:[&_td]:p-0! @max-2xl/stack:[&_td:empty]:hidden @max-2xl/stack:[&_td:first-child]:basis-full @max-2xl/stack:[&_td>div]:justify-start';

/**
 * A semantic data table; wide tables scroll inside their container, not the page. While one is wider
 * than its container, the container can be focused, so that the arrow keys scroll it.
 */
export function Table({
  className,
  stickyStart = false,
  stacked = false,
  ...props
}: ComponentProps<'table'> & {
  /**
   * Where there is no room for the columns, each row is a block: its first cell on top, the last,
   * which has the actions, below. The heads are then for assistive
   * technology alone; `label` of a cell stands in for the eye.
   */
  readonly stacked?: boolean;
  /** Keeps the first column, which names the rows, in sight while the others scroll. */
  readonly stickyStart?: boolean;
}): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const element = containerRef.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      setScrolls(element.scrollWidth > element.clientWidth);
    });
    observer.observe(element);
    // The table grows with its rows while the container keeps its width.
    if (element.firstElementChild !== null) observer.observe(element.firstElementChild);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div
      ref={containerRef}
      data-slot="table-container"
      className={cn(
        'relative w-full overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent',
        stacked && '@container/stack',
      )}
      {...(scrolls ? { tabIndex: 0 } : {})}
    >
      {/* Rows laid out as blocks lose their meaning in some browsers: each part names its role. */}
      <table
        role="table"
        data-slot="table"
        className={cn(
          'w-full caption-bottom text-sm',
          stacked && STACKED,
          stickyStart &&
            '[&_tr>*:first-child]:sticky [&_tr>*:first-child]:start-0 [&_tr>*:first-child]:z-10 [&_tr>*:first-child]:after:absolute [&_tr>*:first-child]:after:inset-y-0 [&_tr>*:first-child]:after:end-0 [&_tr>*:first-child]:after:w-px [&_tr>*:first-child]:after:bg-border [&_tbody_tr>*:first-child]:bg-surface-raised [&_thead_tr>*:first-child]:bg-canvas',
          className,
        )}
        {...props}
      />
    </div>
  );
}

/** The card a table stands in when it is the page's content rather than a part of another card. */
export function TableCard({ className, ...props }: ComponentProps<'div'>): JSX.Element {
  return (
    <div
      data-slot="table-card"
      className={cn('surface-card overflow-hidden [&_th]:rounded-none!', className)}
      {...props}
    />
  );
}

export function TableHeader({ className, ...props }: ComponentProps<'thead'>): JSX.Element {
  return (
    <thead
      role="rowgroup"
      data-slot="table-header"
      className={cn(
        'bg-canvas',
        // Within another card the head is a band of its own, with the corners of one.
        '[&_th:first-child]:rounded-s-md [&_th:last-child]:rounded-e-md',
        className,
      )}
      {...props}
    />
  );
}

export function TableBody({ className, ...props }: ComponentProps<'tbody'>): JSX.Element {
  return <tbody role="rowgroup" data-slot="table-body" className={cn(className)} {...props} />;
}

export function TableRow({ className, ...props }: ComponentProps<'tr'>): JSX.Element {
  return (
    <tr
      role="row"
      data-slot="table-row"
      className={cn(
        'border-b border-border transition-colors duration-(--sb-duration-fast) last:border-b-0 hover:bg-canvas in-data-[slot=table-header]:last:border-b',
        className,
      )}
      {...props}
    />
  );
}

export function TableHead({ className, ...props }: ComponentProps<'th'>): JSX.Element {
  return (
    <th
      role={props.scope === 'row' ? 'rowheader' : 'columnheader'}
      data-slot="table-head"
      className={cn(
        'h-10 px-3 text-start align-middle text-xs font-medium whitespace-nowrap text-fg-muted first:ps-4 last:pe-4',
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({
  className,
  label,
  children,
  ...props
}: ComponentProps<'td'> & {
  /** What the value is, shown where a `stacked` table has no heads. */
  readonly label?: string;
}): JSX.Element {
  return (
    <td
      role="cell"
      data-slot="table-cell"
      className={cn('px-3 py-3 align-middle first:ps-4 last:pe-4', className)}
      {...props}
    >
      {label === undefined ? null : (
        <span aria-hidden className="me-1.5 hidden text-fg-muted @max-2xl/stack:inline">
          {label}
        </span>
      )}
      {children}
    </td>
  );
}

export function TableCaption({ className, ...props }: ComponentProps<'caption'>): JSX.Element {
  return (
    <caption
      data-slot="table-caption"
      className={cn('mt-3 text-sm text-fg-muted', className)}
      {...props}
    />
  );
}

export interface RowTitleProps {
  /** The name of the row, usually as the link that opens it. */
  readonly children: ReactNode;
  /** A small picture before it. */
  readonly media?: ReactNode;
  /** A line of its own below the name. */
  readonly detail?: ReactNode;
}

/**
 * What a row is about: a picture and a name in its own direction, in two lines at most, so that long
 * names leave the rows alike.
 */
export function RowTitle({ children, media, detail }: RowTitleProps): JSX.Element {
  return (
    <div data-slot="row-title" className="flex min-w-0 items-center gap-3">
      {media === undefined ? null : (
        <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-sunken text-fg-muted [&_img]:size-full [&_img]:object-cover [&_svg]:size-4">
          {media}
        </span>
      )}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="line-clamp-2 min-w-0 break-words">
          <bdi>{children}</bdi>
        </span>
        {detail === undefined ? null : <span className="text-xs text-fg-muted">{detail}</span>}
      </span>
    </div>
  );
}
