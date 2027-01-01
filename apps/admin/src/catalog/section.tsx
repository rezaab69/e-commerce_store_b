import { cn } from '@sb/ui';
import { type JSX, type ReactNode, useId } from 'react';

/** A titled part of an editor page, named for assistive technology by its heading. */
export function Section({
  title,
  description,
  children,
  actions,
  className,
}: {
  readonly title: string;
  readonly description?: string;
  readonly children: ReactNode;
  readonly actions?: ReactNode;
  readonly className?: string;
}): JSX.Element {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(
        'flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface-raised p-4 shadow-sm md:p-6',
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={id} className="text-base font-semibold">
            {title}
          </h2>
          {description === undefined ? null : (
            <p className="text-sm text-fg-muted">{description}</p>
          )}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}
