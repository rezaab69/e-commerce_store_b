import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps, JSX } from 'react';

import { cn } from '../cn.ts';

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow] duration-(--sb-duration-fast) select-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-on-accent shadow-sm hover:bg-accent-hover',
        secondary:
          'border border-border bg-surface-raised text-fg shadow-sm hover:border-border-strong hover:bg-canvas active:bg-surface-sunken aria-expanded:bg-canvas',
        ghost: 'text-fg hover:bg-surface-sunken aria-expanded:bg-surface-sunken',
        /* What destroys: filled where it is the last word, as in its dialog; outlined where it asks. */
        danger: 'bg-danger text-on-danger shadow-sm hover:bg-danger-hover',
        'danger-outline':
          'border border-danger/40 bg-surface-raised text-danger shadow-sm hover:border-danger hover:bg-danger-soft hover:text-on-danger-soft',
        'danger-ghost': 'text-danger hover:bg-danger-soft hover:text-on-danger-soft',
      },
      // Touch targets are at least 44 px on touch screens (UX §10).
      size: {
        md: 'h-9 px-3.5 pointer-coarse:h-11',
        sm: 'h-8 px-3 pointer-coarse:h-11',
        icon: 'size-9 pointer-coarse:size-11',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  /** Styles the single child instead, for example a router link that looks like a button. */
  readonly asChild?: boolean;
}

/** A button. Its label names the action ("Save product", not "OK"; UX §9). */
export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = 'button',
  ...props
}: ButtonProps): JSX.Element {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild) return <Slot.Root data-slot="button" className={classes} {...props} />;
  return <button data-slot="button" type={type} className={classes} {...props} />;
}
