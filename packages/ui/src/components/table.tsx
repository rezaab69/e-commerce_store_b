import { type ComponentProps, type JSX, useEffect, useRef, useState } from 'react';

import { cn } from '../cn.ts';

/**
 * A semantic data table; wide tables scroll inside their container, not the page. While one is wider
 * than its container, the container can be focused, so that the arrow keys scroll it.
 */
export function Table({ className, ...props }: ComponentProps<'table'>): JSX.Element {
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
      className="relative w-full overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      {...(scrolls ? { tabIndex: 0 } : {})}
    >
      <table
        data-slot="table"
        className={cn('w-full caption-bottom text-sm', className)}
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
      className={cn(
        'overflow-hidden rounded-lg border border-border bg-surface-raised shadow-sm',
        className,
      )}
      {...props}
    />
  );
}

export function TableHeader({ className, ...props }: ComponentProps<'thead'>): JSX.Element {
  return <thead data-slot="table-header" className={cn('bg-canvas', className)} {...props} />;
}

export function TableBody({ className, ...props }: ComponentProps<'tbody'>): JSX.Element {
  return <tbody data-slot="table-body" className={cn(className)} {...props} />;
}

export function TableRow({ className, ...props }: ComponentProps<'tr'>): JSX.Element {
  return (
    <tr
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
      data-slot="table-head"
      className={cn(
        'h-10 px-3 text-start align-middle text-xs font-medium whitespace-nowrap text-fg-muted first:ps-4 last:pe-4',
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({ className, ...props }: ComponentProps<'td'>): JSX.Element {
  return (
    <td
      data-slot="table-cell"
      className={cn('px-3 py-2.5 align-middle first:ps-4 last:pe-4', className)}
      {...props}
    />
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
