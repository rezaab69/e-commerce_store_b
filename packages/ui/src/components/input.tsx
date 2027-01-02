import { ChevronDownIcon } from 'lucide-react';
import { Label as LabelPrimitive } from 'radix-ui';
import type { ComponentProps, JSX } from 'react';

import { cn } from '../cn.ts';

/** The look shared by text fields and select triggers. */
export const FIELD_CLASSES =
  'h-9 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-fg transition-[border-color,box-shadow] duration-(--sb-duration-fast) outline-none hover:border-fg-muted focus-visible:border-accent focus-visible:ring-3 focus-visible:ring-accent/25 aria-invalid:focus-visible:ring-danger/25 pointer-coarse:h-11 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger';

/** A single-line text field. Give it a `Label`; a placeholder is not a label. */
export function Input({
  className,
  type = 'text',
  ...props
}: ComponentProps<'input'>): JSX.Element {
  return (
    <input
      data-slot="input"
      type={type}
      className={cn(FIELD_CLASSES, 'placeholder:text-fg-muted', className)}
      {...props}
    />
  );
}

/** A multi-line text field. Give it a `Label`. */
export function Textarea({ className, ...props }: ComponentProps<'textarea'>): JSX.Element {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        FIELD_CLASSES,
        'h-auto min-h-20 py-2 placeholder:text-fg-muted pointer-coarse:h-auto',
        className,
      )}
      {...props}
    />
  );
}

/**
 * The browser's own select in the look of the others, for where many stand in a table or a form reads
 * them as plain fields. Give it a `Label`; `className` is for its place.
 */
export function NativeSelect({ className, ...props }: ComponentProps<'select'>): JSX.Element {
  return (
    <span className={cn('relative block', className)}>
      <select
        data-slot="native-select"
        className={cn(FIELD_CLASSES, 'cursor-pointer appearance-none pe-9')}
        {...props}
      />
      <ChevronDownIcon
        aria-hidden
        className="pointer-events-none absolute inset-y-0 end-3 my-auto size-4 text-fg-muted"
      />
    </span>
  );
}

/** The visible label of a control; `htmlFor` names the control's `id`. */
export function Label({
  className,
  ...props
}: ComponentProps<typeof LabelPrimitive.Root>): JSX.Element {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn('text-sm font-medium text-fg', className)}
      {...props}
    />
  );
}
