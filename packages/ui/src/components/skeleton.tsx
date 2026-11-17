import type { ComponentProps, JSX } from 'react';

import { cn } from '../cn.ts';

/**
 * A placeholder shaped like the content it stands for, so nothing shifts when data arrives
 * (UX §10). It is hidden from screen readers; mark the loading region with `aria-busy`.
 */
export function Skeleton({ className, ...props }: ComponentProps<'div'>): JSX.Element {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn('rounded-md bg-surface-sunken motion-safe:animate-pulse', className)}
      {...props}
    />
  );
}
