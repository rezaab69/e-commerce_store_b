import { type ComponentProps, type JSX, useEffect, useImperativeHandle, useRef } from 'react';

import { cn } from '../cn.ts';

export interface CheckboxProps extends Omit<ComponentProps<'input'>, 'type'> {
  /** Some, not all, of what it stands for is checked: shown as a dash, announced as mixed. */
  readonly indeterminate?: boolean;
}

/** A native checkbox, so that labels, forms and assistive technology work as they always do. */
export function Checkbox({
  indeterminate = false,
  className,
  ref,
  ...props
}: CheckboxProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  // `indeterminate` is a property of the element only: no attribute sets it.
  useEffect(() => {
    if (inputRef.current !== null) inputRef.current.indeterminate = indeterminate;
  }, [indeterminate]);
  // Forms see the input itself, as with any other field.
  useImperativeHandle<HTMLInputElement | null, HTMLInputElement | null>(
    ref,
    () => inputRef.current,
    [],
  );
  return (
    <input
      type="checkbox"
      data-slot="checkbox"
      ref={inputRef}
      className={cn(
        'size-4 shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:size-5',
        className,
      )}
      {...props}
    />
  );
}

/** A native radio button, in the same look. Its group is a `fieldset` with a `legend`. */
export function Radio({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>): JSX.Element {
  return (
    <input
      type="radio"
      data-slot="radio"
      className={cn(
        'size-4 shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:size-5',
        className,
      )}
      {...props}
    />
  );
}
